import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { AppDefinition } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { MessageRecord } from '../shared/teams'

export type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

export type ChannelRecord = {
  id: string
  version: number
  createdAt: string
  name?: string | null
  topic?: string | null
  purpose?: string | null
  kind: 'channel' | 'direct'
  public?: boolean | null
  owner: string
  archived?: boolean | null
  dmKey?: string | null
  slackId?: string | null
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

/** A Slack-style id: the kind's letter and ten letters or digits, e.g. C0123ABCDE. */
export function newSlackId(prefix: 'A' | 'B' | 'C' | 'D' | 'U' | 'T' | 'V' | 'Ev'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return prefix + [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('')
}

function hash3(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h % 1000
}

/** The Slack timestamp of a message made here: its time to the millisecond and three digits from its id, the same every time. */
export function tsFor(createdAt: string, id: string): string {
  const ms = Date.parse(createdAt)
  const micro = (ms % 1000) * 1000 + hash3(id)
  return `${Math.floor(ms / 1000)}.${String(micro).padStart(6, '0')}`
}

export const isTs = (v: string) => /^\d{1,12}\.\d{6}$/.test(v)

const conflict = (err: unknown) => err instanceof OpenBaseError && err.code === 'conflict'

/** The Slack id of a conversation, made and kept the first time a Slack app needs it. */
export async function channelSlackId(ctx: Ctx, c: ChannelRecord): Promise<string> {
  if (c.slackId) return c.slackId
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = newSlackId(c.kind === 'direct' ? 'D' : 'C')
    try {
      await ctx.db.collection('channels').update(c.id, { slackId: id })
      c.slackId = id
      return id
    } catch (err) {
      if (!conflict(err)) throw err
      const now = (await ctx.db.collection('channels').get(c.id)) as unknown as ChannelRecord | null
      if (now?.slackId) return (c.slackId = now.slackId)
    }
  }
  throw new OpenBaseError(409, 'conflict', 'No free Slack id for the conversation; try again')
}

export async function channelBySlackId(ctx: Ctx, slackId: string): Promise<ChannelRecord | null> {
  if (!/^[A-Z][A-Z0-9]{1,19}$/.test(slackId)) return null
  return ((await ctx.db.collection('channels').list({ where: { slackId }, limit: 1 }))[0] as unknown as ChannelRecord | undefined) ?? null
}

/** The Slack timestamp of a message, kept on it the first time it is needed; an imported one keeps Slack's. */
export async function messageTs(ctx: Ctx, m: MessageRecord): Promise<string> {
  if (m.ts) return m.ts
  let ts = tsFor(m.createdAt, m.id)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await ctx.db.collection('messages').update(m.id, { ts })
      m.ts = ts
      return ts
    } catch (err) {
      if (!conflict(err)) throw err
      const now = (await ctx.db.collection('messages').get(m.id)) as unknown as MessageRecord | null
      if (now?.ts) return (m.ts = now.ts)
      const [sec, micro] = ts.split('.')
      ts = `${sec}.${String((Number(micro) + 1) % 1_000_000).padStart(6, '0')}`
    }
  }
  throw new OpenBaseError(409, 'conflict', 'No free timestamp for the message; try again')
}

export async function messageByTs(ctx: Ctx, channel: string, ts: string): Promise<MessageRecord | null> {
  if (!isTs(ts)) return null
  return ((await ctx.db.collection('messages').list({ where: { channel, ts }, limit: 1 }))[0] as unknown as MessageRecord | undefined) ?? null
}

type SlackUserRow = { id: string; person: string; slackId: string }

/** The Slack user ids of people, made and kept the first time a Slack app needs them; only the app and admins write them. */
export async function slackUserIds(ctx: Ctx, people: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(people.filter(Boolean))]
  const out = new Map<string, string>()
  for (let i = 0; i < unique.length; i += 16) {
    const rows = await Promise.all(unique.slice(i, i + 16).map((person) => ctx.db.collection('slackUsers').list({ where: { person }, limit: 1 }) as unknown as Promise<SlackUserRow[]>))
    for (const r of rows.flat()) out.set(r.person, r.slackId)
  }
  for (const person of unique) {
    if (out.has(person)) continue
    for (let attempt = 0; attempt < 3 && !out.has(person); attempt++) {
      try {
        const row = (await ctx.db.collection('slackUsers').insert({ person, slackId: newSlackId('U') })) as unknown as SlackUserRow
        out.set(person, row.slackId)
      } catch (err) {
        if (!conflict(err)) throw err
        const found = ((await ctx.db.collection('slackUsers').list({ where: { person }, limit: 1 }))[0] as unknown as SlackUserRow | undefined) ?? null
        if (found) out.set(person, found.slackId)
      }
    }
  }
  return out
}

export async function slackUserId(ctx: Ctx, person: string): Promise<string> {
  const id = (await slackUserIds(ctx, [person])).get(person)
  if (!id) throw new OpenBaseError(409, 'conflict', 'No free Slack id for the person; try again')
  return id
}

/** Who a Slack user id is here, or null. */
export async function personOfSlack(ctx: Ctx, slackId: string): Promise<string | null> {
  if (!/^[UW][A-Z0-9]{1,19}$/.test(slackId)) return null
  const row = ((await ctx.db.collection('slackUsers').list({ where: { slackId }, limit: 1 }))[0] as unknown as SlackUserRow | undefined) ?? null
  return row?.person ?? null
}

/** Keeps who a Slack user of an import is here, unless either side already has an id. */
export async function keepSlackUser(ctx: Ctx, person: string, slackId: string): Promise<void> {
  await ctx.db
    .collection('slackUsers')
    .insert({ person, slackId })
    .catch((err: unknown) => {
      if (!conflict(err)) throw err
    })
}
