import { defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { authorIds, shortcodeOf, type MessageRecord } from '../shared/teams'
import { callerFor, hasScope, idsFor, kindOf, mentionedApps, messageObject, type Caller } from './slack-api'
import { allApps, appsInChannel, sendSigned, type SlackAppRecord } from './slack-apps'
import { channelSlackId, messageTs, newSlackId, slackUserIds, type ChannelRecord, type Ctx } from './slack-ids'

export const DELIVER_TRIGGER = 'slackDelivered'

/** Slack tries again after about a minute and after five; the first retry follows at once. */
const RETRY_AFTER_MS = [0, 60_000, 5 * 60_000]
const MAX_BODY = 100_000

type Delivery = { id: string; app: string; type: string; body: string; attempt: number; problem?: string | null }

const KIND_TYPE = { channels: 'channel', groups: 'group', im: 'im', mpim: 'mpim' } as const

/** The subscription and scope a message event needs, by kind of conversation. */
const messageEvent = (c: ChannelRecord) => `message.${kindOf(c)}`
const historyScope = (c: ChannelRecord) => `${kindOf(c)}:history`
const readScope = (c: ChannelRecord) => `${kindOf(c) === 'channels' ? 'channels' : kindOf(c) === 'groups' ? 'groups' : kindOf(c)}:read`

const subscribed = (a: SlackAppRecord, event: string) => !a.disabled && Boolean(a.eventsUrl) && (a.events ?? []).includes(event)

/** The envelope Slack wraps every event in (`event_callback`). */
export function envelope(caller: Caller, event: Record<string, unknown>, at = Date.now()): Record<string, unknown> {
  return {
    token: '',
    team_id: caller.team,
    api_app_id: caller.app.appId,
    event: { ...event, event_ts: event.event_ts ?? `${Math.floor(at / 1000)}.${String((at % 1000) * 1000).padStart(6, '0')}` },
    type: 'event_callback',
    event_id: newSlackId('Ev'),
    event_time: Math.floor(at / 1000),
    authorizations: [{ enterprise_id: null, team_id: caller.team, user_id: caller.app.botUser, is_bot: true, is_enterprise_install: false }],
    is_ext_shared_channel: false,
  }
}

async function queue(ctx: Ctx, caller: Caller, event: Record<string, unknown>): Promise<void> {
  const body = JSON.stringify(envelope(caller, event))
  if (body.length > MAX_BODY) return
  const row = (await ctx.db.collection('slackDeliveries').insert({ app: caller.app.id, type: String(event.type), body, attempt: 0 })) as unknown as Delivery
  await ctx.timers.set({ trigger: DELIVER_TRIGGER, key: `slack:${row.id}:0`, at: new Date(), data: { id: row.id } })
}

async function channelOf(ctx: Ctx, id: string): Promise<ChannelRecord | null> {
  return (await ctx.db.collection('channels').get(id).catch(() => null)) as unknown as ChannelRecord | null
}

/** The apps in a conversation, each with what the event needs to know about the workspace. */
async function membersOf(ctx: Ctx, c: ChannelRecord): Promise<{ apps: SlackAppRecord[]; inChannel: SlackAppRecord[] }> {
  const ids = new Set(await appsInChannel(ctx, c.id))
  if (!ids.size) return { apps: [], inChannel: [] }
  const apps = await allApps(ctx)
  return { apps, inChannel: apps.filter((a) => ids.has(a.id) && !a.disabled && a.eventsUrl) }
}

/** `message.*` for the apps in the conversation that subscribed, and `app_mention` for the apps the message names. */
async function messageEvents(ctx: Ctx, m: MessageRecord): Promise<void> {
  if (m.kind === 'system' || m.deleted || m.echo) return
  const c = await channelOf(ctx, m.channel)
  if (!c) return
  const { apps, inChannel } = await membersOf(ctx, c)
  if (!inChannel.length) return
  const named = new Set(mentionedApps(m.text ?? '', inChannel).map((a) => a.id))
  const ids = await idsFor(ctx, [m])
  const channel = await channelSlackId(ctx, c)
  for (const a of inChannel) {
    if (m.app === a.id) continue
    const wantsMessage = subscribed(a, messageEvent(c)) && hasScope(a, historyScope(c))
    const wantsMention = named.has(a.id) && subscribed(a, 'app_mention') && hasScope(a, 'app_mentions:read')
    if (!wantsMessage && !wantsMention) continue
    const caller = await callerFor(ctx, a, apps)
    const message = await messageObject(ctx, caller, m, ids)
    const base = { ...message, channel, event_ts: message.ts }
    if (wantsMessage) await queue(ctx, caller, { ...base, type: 'message', channel_type: KIND_TYPE[kindOf(c)] })
    if (wantsMention) await queue(ctx, caller, { ...base, type: 'app_mention' })
  }
}

const sentMessage = defineTrigger(
  app,
  { on: { collection: 'messages', event: 'created' }, as: 'app', description: 'Sends a new message to the Slack apps in its conversation that subscribed to messages or are named in it' },
  async (e, ctx) => {
    if (e.kind !== 'record') return
    const m = (await ctx.db.collection('messages').get(e.recordId).catch(() => null)) as unknown as MessageRecord | null
    if (m) await messageEvents(ctx, m)
  },
)

type Reaction = { message: string; emoji: string; person?: string; app?: string; added: boolean }

const REACTED_TRIGGER = 'slackReacted'

/**
 * `reaction_added` or `reaction_removed`, after a person or an app reacted. A person's action may not
 * write deliveries, so it only sets a timer when an app in the conversation wants the event; the app does the rest.
 */
export async function reactionEvent(ctx: Ctx, m: MessageRecord, emoji: string, by: { person: string } | { app: SlackAppRecord }, added: boolean): Promise<void> {
  const c = await channelOf(ctx, m.channel)
  if (!c) return
  const type = added ? 'reaction_added' : 'reaction_removed'
  const { inChannel } = await membersOf(ctx, c)
  if (!inChannel.some((a) => subscribed(a, type) && hasScope(a, 'reactions:read') && !('app' in by && by.app.id === a.id))) return
  const data: Reaction = { message: m.id, emoji, added, ...('person' in by ? { person: by.person } : { app: by.app.id }) }
  await ctx.timers.set({ trigger: REACTED_TRIGGER, key: `react:${m.id}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`, at: new Date(), data })
}

const reacted = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Tells the Slack apps in a conversation that someone reacted to a message or took a reaction back' },
  async (e, ctx) => {
    if (e.kind !== 'timer') return
    const r = e.data as Reaction
    const m = (await ctx.db.collection('messages').get(r.message).catch(() => null)) as unknown as MessageRecord | null
    const c = m ? await channelOf(ctx, m.channel) : null
    if (!m || !c) return
    const type = r.added ? 'reaction_added' : 'reaction_removed'
    const { apps, inChannel } = await membersOf(ctx, c)
    const by = r.app ? apps.find((a) => a.id === r.app) : undefined
    const to = inChannel.filter((a) => subscribed(a, type) && hasScope(a, 'reactions:read') && a.id !== r.app)
    if (!to.length || (r.app && !by)) return
    const ids = await slackUserIds(ctx, [r.person ?? '', ...authorIds(m)].filter(Boolean))
    const posting = m.app ? apps.find((a) => a.id === m.app) : undefined
    const event = {
      type,
      user: by ? by.botUser : ids.get(r.person ?? '') ?? null,
      reaction: shortcodeOf(r.emoji),
      item_user: posting ? posting.botUser : m.bot || !m.author ? null : ids.get(m.author) ?? null,
      item: { type: 'message', channel: await channelSlackId(ctx, c), ts: await messageTs(ctx, m) },
    }
    for (const a of to) await queue(ctx, await callerFor(ctx, a, apps), event)
  },
)

/** `member_joined_channel`, when a person or an app joined a channel. */
export async function joinedEvent(ctx: Ctx, c: ChannelRecord, who: { person: string } | { app: SlackAppRecord }, inviter: string | null, at: string): Promise<void> {
  if (c.kind !== 'channel') return
  const { apps, inChannel } = await membersOf(ctx, c)
  const since = new Map(((await ctx.db.collection('appChannels').list({ where: { channel: c.id }, limit: 200 })) as unknown as { app: string; createdAt: string }[]).map((r) => [r.app, r.createdAt]))
  const to = inChannel.filter((a) => subscribed(a, 'member_joined_channel') && hasScope(a, readScope(c)) && (since.get(a.id) ?? at) <= at)
  if (!to.length) return
  const ids = await slackUserIds(ctx, ['person' in who ? who.person : '', inviter ?? ''].filter(Boolean))
  const channel = await channelSlackId(ctx, c)
  for (const a of to) {
    const caller = await callerFor(ctx, a, apps)
    await queue(ctx, caller, {
      type: 'member_joined_channel',
      user: 'person' in who ? ids.get(who.person) ?? null : who.app.botUser,
      channel,
      channel_type: c.public ? 'C' : 'G',
      team: caller.team,
      ...(inviter && ids.get(inviter) ? { inviter: ids.get(inviter) } : {}),
    })
  }
}

const joined = defineTrigger(
  app,
  { on: { collection: 'memberships', event: 'created' }, as: 'app', description: 'Tells the Slack apps in a channel that someone joined it' },
  async (e, ctx) => {
    if (e.kind !== 'record') return
    const row = (await ctx.db.collection('memberships').get(e.recordId).catch(() => null)) as unknown as { channel: string; person: string; createdAt: string } | null
    const c = row ? await channelOf(ctx, row.channel) : null
    if (row && c) await joinedEvent(ctx, c, { person: row.person }, e.by && e.by !== row.person ? e.by : null, row.createdAt)
  },
)

const appJoined = defineTrigger(
  app,
  { on: { collection: 'appChannels', event: 'created' }, as: 'app', description: 'Tells the Slack apps in a channel, the new one included, that an app joined it' },
  async (e, ctx) => {
    if (e.kind !== 'record') return
    const row = (await ctx.db.collection('appChannels').get(e.recordId).catch(() => null)) as unknown as { app: string; channel: string; addedBy: string; createdAt: string } | null
    if (!row) return
    const [c, a] = await Promise.all([channelOf(ctx, row.channel), ctx.db.collection('slackApps').get(row.app).catch(() => null) as Promise<SlackAppRecord | null>])
    if (c && a) await joinedEvent(ctx, c, { app: a }, row.addedBy, row.createdAt)
  },
)

const channelCreated = defineTrigger(
  app,
  { on: { collection: 'channels', event: 'created' }, as: 'app', description: 'Tells the Slack apps that subscribed that a public channel was made' },
  async (e, ctx) => {
    if (e.kind !== 'record') return
    const c = await channelOf(ctx, e.recordId)
    if (!c || c.kind !== 'channel' || !c.public) return
    const apps = await allApps(ctx)
    const to = apps.filter((a) => subscribed(a, 'channel_created') && hasScope(a, 'channels:read'))
    if (!to.length) return
    const creator = (await slackUserIds(ctx, [c.owner])).get(c.owner) ?? null
    const channel = { id: await channelSlackId(ctx, c), name: c.name ?? '', created: Math.floor(Date.parse(c.createdAt) / 1000), creator }
    for (const a of to) await queue(ctx, await callerFor(ctx, a, apps), { type: 'channel_created', channel })
  },
)

async function noteProblem(ctx: Ctx, a: SlackAppRecord, problem: string | null): Promise<void> {
  if (problem === null && !a.problem) return
  await ctx.db.collection('slackApps').update(a.id, problem === null ? { problem: null } : { problem: problem.slice(0, 300), problemAt: new Date().toISOString() }).catch(() => undefined)
}

type Outcome = { ok: true } | { ok: false; problem: string; reason: string; again: boolean; wait?: boolean }

async function attempt(ctx: Ctx, a: SlackAppRecord & { eventsUrl: string }, d: Delivery): Promise<Outcome> {
  try {
    const retry: Record<string, string> = d.attempt > 0 ? { 'x-slack-retry-num': String(d.attempt), 'x-slack-retry-reason': /\((\w+)\)$/.exec(d.problem ?? '')?.[1] ?? 'http_error' } : {}
    const res = await sendSigned(ctx, a, a.eventsUrl, d.body, 'application/json', retry)
    if (res.status >= 200 && res.status < 300) return { ok: true }
    return { ok: false, problem: `The events address answered ${res.status}`, reason: 'http_error', again: (res.headers['x-slack-no-retry'] ?? '') !== '1' }
  } catch (err) {
    const code = err instanceof OpenBaseError ? err.code : ''
    if (code === 'rate_limited') return { ok: false, problem: 'Too many events a minute; it waits', reason: 'http_error', again: true, wait: true }
    const problem = code === 'forbidden' ? 'Its address is not approved yet' : err instanceof OpenBaseError ? err.message : 'The events address did not answer'
    return { ok: false, problem, reason: code === 'unavailable' ? 'http_timeout' : 'connection_failed', again: true }
  }
}

/** Waits for the next try: a timer, or the hourly round when a timer would go deeper than triggers may. */
async function later(ctx: Ctx, d: Delivery, key: string, inMs: number, change: { attempt?: number; problem?: string } = {}): Promise<void> {
  const at = new Date(Date.now() + inMs)
  await ctx.db.collection('slackDeliveries').update(d.id, { ...change, nextAt: at.toISOString(), sweep: false })
  const timer = await ctx.timers.set({ trigger: DELIVER_TRIGGER, key, at, data: { id: d.id } })
  if (timer.status === 'skipped') await ctx.db.collection('slackDeliveries').update(d.id, { sweep: true })
}

/** Sends one queued event, signed as Slack signs. On an error or no answer it tries again at once, after a minute and after five, then drops it. */
async function deliver(ctx: Ctx, id: string): Promise<void> {
  let d = (await ctx.db.collection('slackDeliveries').get(id).catch(() => null)) as unknown as Delivery | null
  if (!d) return
  const a = (await ctx.db.collection('slackApps').get(d.app).catch(() => null)) as unknown as SlackAppRecord | null
  if (!a || a.disabled || !a.eventsUrl) {
    await ctx.db.collection('slackDeliveries').delete(d.id)
    return
  }
  const target = a as SlackAppRecord & { eventsUrl: string }
  for (;;) {
    const out = await attempt(ctx, target, d)
    if (out.ok) {
      await ctx.db.collection('slackDeliveries').delete(d.id)
      await noteProblem(ctx, a, null)
      return
    }
    await noteProblem(ctx, a, out.problem)
    if (out.wait) return later(ctx, d, `slack:${d.id}:${d.attempt}:wait:${Date.now()}`, 30_000)
    const next: number = d.attempt + 1
    if (!out.again || next > RETRY_AFTER_MS.length) {
      await ctx.db.collection('slackDeliveries').delete(d.id)
      console.log(JSON.stringify({ event: 'slack.delivery.dropped', type: d.type, attempts: next }))
      return
    }
    const problem = `${out.problem} (${out.reason})`.slice(0, 300)
    const wait = RETRY_AFTER_MS[next - 1]!
    if (wait > 0) return later(ctx, d, `slack:${d.id}:${next}`, wait, { attempt: next, problem })
    d = { ...d, attempt: next, problem }
    await ctx.db.collection('slackDeliveries').update(d.id, { attempt: next, problem })
  }
}

const delivered = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Sends a queued event to its Slack app and tries again when the app does not take it' },
  async (e, ctx) => {
    if (e.kind !== 'timer') return
    const id = (e.data as { id?: unknown } | null)?.id
    if (typeof id === 'string') await deliver(ctx, id)
  },
)

/** Retries whose timer would have gone deeper than triggers may; the round may send them before their time, never after the next hour. */
const retried = defineTrigger(
  app,
  { on: { schedule: 'hourly' }, as: 'app', description: 'Tries again the events for Slack apps that wait for their next attempt' },
  async (_e, ctx) => {
    const due = (await ctx.db.collection('slackDeliveries').list({ where: { sweep: true }, orderBy: { field: 'nextAt' }, limit: 100 })) as unknown as Delivery[]
    for (const d of due) await deliver(ctx, d.id)
  },
)

export const slackEventTriggers = { slackMessageSent: sentMessage, slackJoined: joined, slackAppJoined: appJoined, slackChannelCreated: channelCreated, [DELIVER_TRIGGER]: delivered, [REACTED_TRIGGER]: reacted, slackRetried: retried }
