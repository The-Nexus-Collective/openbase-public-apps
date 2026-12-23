import { defineEndpoint, OpenBaseError, type EndpointRequest, type EndpointResponse } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { systemText, type SystemEvent } from '../shared/system'
import { authorIds, type MessageRecord, mentionsIn, mrkdwn, reachFields, reactionOf, shortcodeOf, slackReach, toMrkdwn, urlsIn, webhookText, type Reach, type SlackBlocks } from '../shared/teams'
import { allApps, appInChannel, appsInChannel, type SlackAppRecord } from './slack-apps'
import { reactionEvent } from './slack-events'
import { viewsOpen, viewsUpdate } from './slack-interactive'
import { channelBySlackId, channelSlackId, messageByTs, messageTs, newSlackId, personOfSlack, slackUserIds, type ChannelRecord, type Ctx } from './slack-ids'
import { replied } from './threads'

type Params = Record<string, unknown>
type Answer = Record<string, unknown>

/** An error Slack clients know, answered as Slack does: HTTP 200 with `ok: false`. */
export class SlackError extends Error {
  constructor(
    readonly code: string,
    readonly extra: Answer = {},
  ) {
    super(code)
  }
}

const MAX_TEXT = 10000
const LIMIT = 1000

/** What each method needs; for conversations the scope depends on the kind of conversation. */
const SCOPES: Record<string, string | null> = {
  'auth.test': null,
  'api.test': null,
  'team.info': 'team:read',
  'bots.info': 'users:read',
  'chat.postMessage': 'chat:write',
  'chat.update': 'chat:write',
  'chat.delete': 'chat:write',
  'chat.postEphemeral': 'chat:write',
  'chat.getPermalink': null,
  'conversations.list': null,
  'conversations.info': 'read',
  'conversations.history': 'history',
  'conversations.replies': 'history',
  'conversations.members': 'read',
  'conversations.join': 'channels:join',
  'conversations.open': 'im:write',
  'users.list': 'users:read',
  'users.info': 'users:read',
  'users.lookupByEmail': 'users:read.email',
  'reactions.add': 'reactions:write',
  'reactions.remove': 'reactions:write',
  'reactions.get': 'reactions:read',
  'views.open': null,
  'views.push': null,
  'views.update': null,
}

export type Caller = { app: SlackAppRecord; apps: Map<string, SlackAppRecord>; team: string; base: string }

/** What the Web API and the events know about the workspace and its apps, for one app. */
export async function callerFor(ctx: Ctx, a: SlackAppRecord, apps: SlackAppRecord[]): Promise<Caller> {
  const { apiUrl } = await ctx.apiKeys.address()
  const base = apiUrl.replace(/\/api\/v1\/?$/, '')
  return { app: a, apps: new Map(apps.map((x) => [x.id, x])), team: teamId(base), base }
}

const escapeRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const appMention = (a: SlackAppRecord) => new RegExp(`(^|[^\\w@])@${escapeRegex(a.name)}(?![\\w-])`, 'g')

/** The apps a message names with @ and their name, as people write it in the composer. */
export function mentionedApps(text: string, apps: Iterable<SlackAppRecord>): SlackAppRecord[] {
  return [...apps].filter((a) => a.name && appMention(a).test(text))
}

function withAppMentions(text: string, apps: Iterable<SlackAppRecord>): string {
  let out = text
  for (const a of apps) if (a.name) out = out.replace(appMention(a), (_m, before: string) => `${before}<@${a.botUser}>`)
  return out
}

function paramsOf(request: EndpointRequest): Params {
  const out: Params = Object.fromEntries(new URLSearchParams(request.query))
  if (!request.body) return out
  const type = (request.headers['content-type'] ?? '').toLowerCase()
  if (type.includes('application/json')) {
    try {
      const parsed = JSON.parse(request.body) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) Object.assign(out, parsed)
    } catch {
      throw new SlackError('invalid_json')
    }
  } else {
    Object.assign(out, Object.fromEntries(new URLSearchParams(request.body)))
  }
  return out
}

const str = (p: Params, name: string, max = 200): string => {
  const v = p[name]
  if (v == null) return ''
  if (typeof v !== 'string' && typeof v !== 'number') throw new SlackError('invalid_arguments', { response_metadata: { messages: [`[ERROR] ${name} must be a string`] } })
  return String(v).slice(0, max)
}
const bool = (p: Params, name: string): boolean => p[name] === true || p[name] === 'true' || p[name] === '1' || p[name] === 1
const num = (p: Params, name: string, fallback: number, max: number): number => {
  const n = Number(p[name])
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback
}
const need = (p: Params, name: string): string => {
  const v = str(p, name, MAX_TEXT)
  if (!v) throw new SlackError(name === 'channel' ? 'channel_not_found' : 'invalid_arguments', { response_metadata: { messages: [`[ERROR] missing required field: ${name}`] } })
  return v
}

/** Blocks and attachments arrive as JSON text in forms and as arrays in JSON bodies. */
function jsonParam(p: Params, name: string): unknown[] | null {
  const v = p[name]
  if (v == null || v === '') return null
  if (Array.isArray(v)) return v
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v) as unknown
      if (Array.isArray(parsed)) return parsed
    } catch {
      // fall through
    }
  }
  throw new SlackError(name === 'blocks' ? 'invalid_blocks_format' : 'invalid_attachments')
}

const cursorOf = (p: Params): number => {
  const raw = str(p, 'cursor', 100)
  if (!raw) return 0
  const n = Number(atob(raw).replace(/^offset:/, ''))
  if (!Number.isInteger(n) || n < 0) throw new SlackError('invalid_cursor')
  return n
}
const nextCursor = (offset: number) => btoa(`offset:${offset}`)

/* ---------- Conversations ---------- */

type Kind = 'channels' | 'groups' | 'im' | 'mpim'

const appDmKey = (appId: string, person: string) => `app:${appId}:${person}`
const isAppDm = (c: ChannelRecord) => (c.dmKey ?? '').startsWith('app:')

export function kindOf(c: ChannelRecord): Kind {
  if (c.kind === 'channel') return c.public ? 'channels' : 'groups'
  if (isAppDm(c)) return 'im'
  return (c.dmKey ?? '').split(',').length > 2 ? 'mpim' : 'im'
}

export function hasScope(a: SlackAppRecord, scope: string): boolean {
  return (a.scopes ?? []).includes(scope)
}

function requireScope(a: SlackAppRecord, scope: string): void {
  if (!hasScope(a, scope)) throw new SlackError('missing_scope', { needed: scope, provided: (a.scopes ?? []).join(',') })
}

async function conversation(ctx: Ctx, caller: Caller, id: string, access: 'read' | 'history' | 'write'): Promise<ChannelRecord> {
  const c = await channelBySlackId(ctx, id)
  if (!c) throw new SlackError('channel_not_found')
  const kind = kindOf(c)
  if (access !== 'write') requireScope(caller.app, `${kind}:${access}`)
  const member = await appInChannel(ctx, caller.app.id, c.id)
  if (!member && !(kind === 'channels' && access === 'read')) {
    if (access === 'write' && kind === 'channels' && hasScope(caller.app, 'chat:write.public')) return c
    throw new SlackError(kind === 'channels' ? 'not_in_channel' : 'channel_not_found')
  }
  return c
}

async function peopleOf(ctx: Ctx, c: ChannelRecord): Promise<string[]> {
  return ((await ctx.db.collection('memberships').list({ where: { channel: c.id }, limit: LIMIT })) as unknown as { person: string }[]).map((m) => m.person)
}

async function conversationObject(ctx: Ctx, caller: Caller, c: ChannelRecord, opts: { members?: boolean } = {}): Promise<Answer> {
  const kind = kindOf(c)
  const created = Math.floor(Date.parse(c.createdAt) / 1000)
  const ids = await slackUserIds(ctx, [c.owner])
  const member = await appInChannel(ctx, caller.app.id, c.id)
  const base: Answer = {
    id: await channelSlackId(ctx, c),
    created,
    is_archived: Boolean(c.archived),
    is_org_shared: false,
    context_team_id: caller.team,
    is_member: member,
  }
  if (kind === 'im') {
    const person = isAppDm(c) ? (c.dmKey ?? '').split(':')[2] ?? '' : (await peopleOf(ctx, c))[0] ?? ''
    return { ...base, is_im: true, is_private: true, user: (await slackUserIds(ctx, [person])).get(person) ?? null, is_user_deleted: false }
  }
  const people = opts.members || kind === 'mpim' ? await peopleOf(ctx, c) : []
  const name = kind === 'mpim' ? `mpdm-${people.length}` : c.name ?? ''
  return {
    ...base,
    name,
    name_normalized: name,
    is_channel: kind === 'channels',
    is_group: kind === 'groups',
    is_im: false,
    is_mpim: kind === 'mpim',
    is_private: kind !== 'channels',
    is_general: false,
    is_shared: false,
    is_ext_shared: false,
    creator: ids.get(c.owner) ?? null,
    topic: { value: c.topic ?? '', creator: '', last_set: 0 },
    purpose: { value: c.purpose ?? '', creator: '', last_set: 0 },
    ...(opts.members ? { num_members: people.length + (await appsInChannel(ctx, c.id)).length } : {}),
  }
}

/* ---------- Messages ---------- */

export async function messageObject(ctx: Ctx, caller: Caller, m: MessageRecord, slackIds: Map<string, string>, opts: { replies?: number } = {}): Promise<Answer> {
  const ts = await messageTs(ctx, m)
  const posting = m.app ? caller.apps.get(m.app) : undefined
  const parent = m.parent ? ((await ctx.db.collection('messages').get(m.parent).catch(() => null)) as unknown as MessageRecord | null) : null
  const reactions = new Map<string, Set<string>>()
  for (const [emoji, people] of Object.entries(m.reactions ?? {})) for (const p of people) if (slackIds.get(p)) (reactions.get(emoji) ?? reactions.set(emoji, new Set()).get(emoji)!).add(slackIds.get(p)!)
  for (const [emoji, users] of Object.entries(m.slackReactions ?? {})) for (const u of users) (reactions.get(emoji) ?? reactions.set(emoji, new Set()).get(emoji)!).add(u)
  const out: Answer = {
    type: 'message',
    ts,
    text: m.deleted ? '' : withAppMentions(toMrkdwn(m.kind === 'meeting' ? `${m.text ?? ''} ${m.meetingUrl ?? ''}`.trim() : m.text ?? '', (p) => slackIds.get(p)), caller.apps.values()),
    team: caller.team,
  }
  if (posting) Object.assign(out, { user: posting.botUser, bot_id: posting.botId, app_id: posting.appId })
  else if (m.bot) Object.assign(out, { subtype: 'bot_message', username: m.bot, bot_id: null })
  else if (m.from) Object.assign(out, { user: m.fromSlack ?? null, user_profile: { real_name: m.from, display_name: m.from } })
  else out.user = m.author ? slackIds.get(m.author) ?? null : null
  if (m.blocks?.length) out.blocks = m.blocks
  if (m.edited) out.edited = { user: out.user ?? null, ts: tsOfTime(m.updatedAt) }
  if (m.deleted) out.subtype = 'tombstone'
  if (parent) {
    out.thread_ts = await messageTs(ctx, parent)
    out.parent_user_id = parent.app ? caller.apps.get(parent.app)?.botUser ?? null : parent.bot || !parent.author ? null : slackIds.get(parent.author) ?? null
  } else if (m.lastReplyAt || opts.replies) {
    out.thread_ts = ts
    out.reply_count = opts.replies ?? 0
    out.reply_users = (m.repliers ?? []).map((p) => slackIds.get(p)).filter(Boolean)
    out.reply_users_count = (m.repliers ?? []).length
    if (m.lastReplyAt) out.latest_reply = tsOfTime(m.lastReplyAt)
  }
  if (reactions.size) out.reactions = [...reactions].map(([emoji, users]) => ({ name: shortcodeOf(emoji), users: [...users], count: users.size }))
  if (m.pinned) out.pinned_to = [m.channel]
  return out
}

const tsOfTime = (iso: string) => {
  const ms = Date.parse(iso)
  return `${Math.floor(ms / 1000)}.${String((ms % 1000) * 1000).padStart(6, '0')}`
}

export async function idsFor(ctx: Ctx, messages: MessageRecord[]): Promise<Map<string, string>> {
  const people = messages.flatMap((m) => [...authorIds(m), ...(m.repliers ?? []), ...Object.values(m.reactions ?? {}).flat(), ...mentionsIn(m.text ?? '').people])
  return slackUserIds(ctx, people)
}

/** mrkdwn from a Slack app as the Markdown a message keeps: user ids become mentions of the people they stand for. */
async function textFromSlack(ctx: Ctx, caller: Caller, text: string): Promise<string> {
  return markdownFromSlack(ctx, text, [...caller.apps.values()])
}

export async function markdownFromSlack(ctx: Ctx, text: string, apps: SlackAppRecord[]): Promise<string> {
  const users = [...new Set([...text.matchAll(/<@([UW][A-Z0-9]{1,19})(?:\|[^>]*)?>/g)].map((m) => m[1]!))]
  const named = new Map<string, string>()
  const bots = new Map(apps.map((a) => [a.botUser, a.name]))
  const persons = new Map<string, string>()
  for (const u of users) {
    const person = await personOfSlack(ctx, u)
    if (person) persons.set(u, person)
  }
  const people = persons.size ? await ctx.people.list({ ids: [...new Set(persons.values())], limit: persons.size }) : []
  for (const p of people) named.set(p.id, p.name)
  const replaced = text
    .replace(/<@([UW][A-Z0-9]{1,19})(?:\|([^>]*))?>/g, (_m, u: string, label?: string) => {
      const person = persons.get(u)
      if (person) return `@[${(named.get(person) ?? label ?? '').replace(/[[\]]/g, '')}](person:${person})`
      return `@${bots.get(u) ?? label ?? u}`
    })
    .replace(/<#([CDG][A-Z0-9]{1,19})(?:\|([^>]*))?>/g, (_m, _id: string, label?: string) => `#${label ?? 'channel'}`)
  return mrkdwn(replaced)
}

/** What an app posts: the text as Teams keeps it, its blocks and whom `<!channel>` or `<!here>` addresses. */
export type AppContent = { text: string; blocks: SlackBlocks | null } & Reach

export async function contentOf(ctx: Ctx, caller: Caller, p: Params): Promise<AppContent> {
  const raw = str(p, 'text', 40000)
  const blocks = jsonParam(p, 'blocks')?.slice(0, 50) as SlackBlocks | undefined
  const attachments = jsonParam(p, 'attachments')?.slice(0, 20)
  let text = raw ? await textFromSlack(ctx, caller, raw) : ''
  if (!text && (blocks?.length || attachments?.length)) text = webhookText({ blocks, attachments }).text
  else if (attachments?.length) text = [text, webhookText({ attachments }).text].filter(Boolean).join('\n\n')
  if (text.length > MAX_TEXT) throw new SlackError('msg_too_long')
  if (!text && !blocks?.length) throw new SlackError('no_text')
  return { text, blocks: blocks?.length ? blocks : null, ...slackReach(raw) }
}

async function freeTs(ctx: Ctx, channel: string): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const ms = Date.now()
    const ts = `${Math.floor(ms / 1000)}.${String((ms % 1000) * 1000 + Math.floor(Math.random() * 1000)).padStart(6, '0')}`
    if (!(await messageByTs(ctx, channel, ts))) return ts
  }
  throw new SlackError('ratelimited')
}

export async function rootByTs(ctx: Ctx, c: ChannelRecord, ts: string): Promise<MessageRecord> {
  const m = await messageByTs(ctx, c.id, ts)
  if (!m || m.deleted) throw new SlackError('thread_not_found')
  if (!m.parent) return m
  const root = (await ctx.db.collection('messages').get(m.parent).catch(() => null)) as unknown as MessageRecord | null
  if (!root) throw new SlackError('thread_not_found')
  return root
}

/** Writes a message of the app; the caller checked where it may write. */
export async function insertAppMessage(
  ctx: Ctx,
  caller: Caller,
  c: ChannelRecord,
  content: AppContent,
  parent: MessageRecord | null,
  broadcast = false,
): Promise<MessageRecord> {
  const { text, blocks } = content
  const { people } = mentionsIn(text)
  const ts = await freeTs(ctx, c.id)
  const a = caller.app
  const m = (await ctx.db.collection('messages').insert({
    channel: c.id,
    author: a.installedBy,
    kind: 'message',
    text,
    bot: a.name,
    app: a.id,
    ts,
    ...(blocks ? { blocks } : {}),
    ...(parent ? { parent: parent.id, inThread: true } : {}),
    ...(urlsIn(text).length ? { hasLink: true } : {}),
    ...(people.length ? { mentions: people } : {}),
    ...reachFields(content, c.kind === 'channel'),
  })) as unknown as MessageRecord
  if (parent) {
    await replied(ctx, parent.id, m, null)
    if (broadcast) {
      const echo = (await ctx.db.collection('messages').insert({ channel: c.id, author: a.installedBy, kind: 'message', text, bot: a.name, app: a.id, echo: m.id, echoRoot: parent.id, ...(blocks ? { blocks } : {}) })) as unknown as MessageRecord
      await ctx.db.collection('messages').update(m.id, { alsoInChannel: true })
      await ctx.db.collection('channels').update(c.id, { lastMessageAt: echo.createdAt })
    }
  } else {
    await ctx.db.collection('channels').update(c.id, { lastMessageAt: m.createdAt })
  }
  return m
}

async function postMessage(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const target = need(p, 'channel')
  let c: ChannelRecord
  if (/^[UW]/.test(target)) c = await openDm(ctx, caller, target)
  else c = await conversation(ctx, caller, target, 'write')
  if (c.archived) throw new SlackError('is_archived')
  const content = await contentOf(ctx, caller, p)
  const threadTs = str(p, 'thread_ts', 20)
  const parent = threadTs ? await rootByTs(ctx, c, threadTs) : null
  const m = await insertAppMessage(ctx, caller, c, content, parent, bool(p, 'reply_broadcast'))
  const ids = await idsFor(ctx, [m])
  return { channel: await channelSlackId(ctx, c), ts: m.ts, message: await messageObject(ctx, caller, m, ids) }
}

async function ownMessage(ctx: Ctx, caller: Caller, p: Params, refusal: string): Promise<{ c: ChannelRecord; m: MessageRecord }> {
  const c = await conversation(ctx, caller, need(p, 'channel'), 'write')
  const m = await messageByTs(ctx, c.id, need(p, 'ts'))
  if (!m || m.deleted) throw new SlackError('message_not_found')
  if (m.app !== caller.app.id) throw new SlackError(refusal)
  return { c, m }
}

async function updateMessage(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const { c, m } = await ownMessage(ctx, caller, p, 'cant_update_message')
  if (c.archived) throw new SlackError('is_archived')
  const { text, blocks } = await contentOf(ctx, caller, p)
  const { people } = mentionsIn(text)
  const layout = p.blocks != null ? { blocks } : {}
  const next = (await ctx.db.collection('messages').update(m.id, { text, ...layout, edited: true, mentions: people, hasLink: urlsIn(text).length > 0 })) as unknown as MessageRecord
  const echo = m.alsoInChannel ? (await ctx.db.collection('messages').list({ where: { echo: m.id }, limit: 1 }))[0] : null
  if (echo) await ctx.db.collection('messages').update(echo.id, { text, ...layout, edited: true })
  return { channel: await channelSlackId(ctx, c), ts: await messageTs(ctx, m), text: toMrkdwn(text, () => undefined), message: await messageObject(ctx, caller, next, await idsFor(ctx, [next])) }
}

async function deleteMessage(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const { c, m } = await ownMessage(ctx, caller, p, 'cant_delete_message')
  const ts = await messageTs(ctx, m)
  const echo = m.alsoInChannel ? (await ctx.db.collection('messages').list({ where: { echo: m.id }, limit: 1 }))[0] : null
  if (echo) await ctx.db.collection('messages').delete(echo.id)
  if (!m.parent && (await ctx.db.collection('messages').count({ parent: m.id })) > 0) {
    await ctx.db.collection('messages').update(m.id, { deleted: true, text: '', blocks: null, reactions: {}, slackReactions: {}, mentions: [], pinned: false })
  } else {
    await ctx.db.collection('messages').delete(m.id)
  }
  return { channel: await channelSlackId(ctx, c), ts }
}

async function postEphemeral(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const c = await conversation(ctx, caller, need(p, 'channel'), 'write')
  const person = await personOfSlack(ctx, need(p, 'user'))
  if (!person || !(await peopleOf(ctx, c)).includes(person)) throw new SlackError('user_not_in_channel')
  const { text, blocks } = await contentOf(ctx, caller, p)
  const threadTs = str(p, 'thread_ts', 20)
  const parent = threadTs ? await rootByTs(ctx, c, threadTs) : null
  const ts = tsOfTime(new Date().toISOString())
  await ctx.db.collection('ephemerals').insert({ person, channel: c.id, app: caller.app.id, text, ts, ...(blocks ? { blocks } : {}), ...(parent ? { parent: parent.id } : {}) })
  return { message_ts: ts }
}

async function permalink(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const c = await channelBySlackId(ctx, need(p, 'channel'))
  if (!c) throw new SlackError('channel_not_found')
  const m = await messageByTs(ctx, c.id, need(p, 'message_ts'))
  if (!m) throw new SlackError('message_not_found')
  return { channel: await channelSlackId(ctx, c), permalink: `${caller.base}/${m.parent ? `t/${m.parent}` : `c/${c.id}`}/m/${m.id}` }
}

/* ---------- Conversations ---------- */

async function listConversations(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const types = new Set((str(p, 'types', 100) || 'public_channel').split(',').map((t) => t.trim()))
  const wanted = new Set<Kind>()
  if (types.has('public_channel')) wanted.add('channels')
  if (types.has('private_channel')) wanted.add('groups')
  if (types.has('im')) wanted.add('im')
  if (types.has('mpim')) wanted.add('mpim')
  for (const k of wanted) requireScope(caller.app, `${k}:read`)
  const offset = cursorOf(p)
  const limit = num(p, 'limit', 100, 1000)
  const mine = new Set(await appChannelIds(ctx, caller))
  const all = (await ctx.db.collection('channels').list({ orderBy: { field: 'createdAt' }, limit: LIMIT })) as unknown as ChannelRecord[]
  const visible = all.filter((c) => wanted.has(kindOf(c)) && (kindOf(c) === 'channels' || mine.has(c.id)) && !(bool(p, 'exclude_archived') && c.archived))
  const page = visible.slice(offset, offset + limit)
  const channels: Answer[] = []
  for (const c of page) channels.push(await conversationObject(ctx, caller, c))
  return { channels, response_metadata: { next_cursor: offset + limit < visible.length ? nextCursor(offset + limit) : '' } }
}

async function appChannelIds(ctx: Ctx, caller: Caller): Promise<string[]> {
  return ((await ctx.db.collection('appChannels').list({ where: { app: caller.app.id }, limit: LIMIT })) as unknown as { channel: string }[]).map((r) => r.channel)
}

async function history(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const c = await conversation(ctx, caller, need(p, 'channel'), 'history')
  const offset = cursorOf(p)
  const limit = num(p, 'limit', 100, 999)
  const oldest = Number(str(p, 'oldest', 20) || 0)
  const latest = Number(str(p, 'latest', 20) || Infinity)
  const inclusive = bool(p, 'inclusive')
  const rows = (await ctx.db.collection('messages').list({ where: { channel: c.id, parent: null }, orderBy: { field: 'createdAt', direction: 'desc' }, offset, limit: limit + 1 })) as unknown as MessageRecord[]
  const shown = rows.filter((m) => m.kind !== 'system')
  const messages: MessageRecord[] = []
  for (const m of shown.slice(0, limit)) {
    const ts = Number(await messageTs(ctx, m))
    if (inclusive ? ts < oldest || ts > latest : ts <= oldest || ts >= latest) continue
    messages.push(m)
  }
  const ids = await idsFor(ctx, messages)
  const out: Answer[] = []
  for (const m of messages) out.push(await messageObject(ctx, caller, m, ids, { replies: m.lastReplyAt ? await ctx.db.collection('messages').count({ parent: m.id }) : 0 }))
  const more = rows.length > limit
  return { messages: out, has_more: more, pin_count: 0, response_metadata: { next_cursor: more ? nextCursor(offset + limit) : '' } }
}

async function replies(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const c = await conversation(ctx, caller, need(p, 'channel'), 'history')
  const root = await rootByTs(ctx, c, need(p, 'ts'))
  const offset = cursorOf(p)
  const limit = num(p, 'limit', 100, 1000)
  const thread = (await ctx.db.collection('messages').list({ where: { parent: root.id }, orderBy: { field: 'createdAt' }, offset: Math.max(0, offset - 1), limit: limit + 1 })) as unknown as MessageRecord[]
  const all = offset === 0 ? [root, ...thread] : thread
  const page = all.slice(0, limit)
  const ids = await idsFor(ctx, page)
  const count = await ctx.db.collection('messages').count({ parent: root.id })
  const messages: Answer[] = []
  for (const m of page) messages.push(await messageObject(ctx, caller, m, ids, m.id === root.id ? { replies: count } : {}))
  const more = all.length > limit
  return { messages, has_more: more, response_metadata: { next_cursor: more ? nextCursor(offset + limit) : '' } }
}

async function members(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const c = await conversation(ctx, caller, need(p, 'channel'), 'read')
  const ids = await slackUserIds(ctx, await peopleOf(ctx, c))
  const bots = (await appsInChannel(ctx, c.id)).map((id) => caller.apps.get(id)?.botUser).filter((u): u is string => Boolean(u))
  const all = [...ids.values(), ...bots]
  const offset = cursorOf(p)
  const limit = num(p, 'limit', 100, 1000)
  return { members: all.slice(offset, offset + limit), response_metadata: { next_cursor: offset + limit < all.length ? nextCursor(offset + limit) : '' } }
}

async function join(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const c = await channelBySlackId(ctx, need(p, 'channel'))
  if (!c) throw new SlackError('channel_not_found')
  if (kindOf(c) !== 'channels') throw new SlackError('method_not_supported_for_channel_type')
  if (c.archived) throw new SlackError('is_archived')
  const already = await appInChannel(ctx, caller.app.id, c.id)
  if (!already) {
    await ctx.db.collection('appChannels').insert({ app: caller.app.id, channel: c.id, addedBy: caller.app.installedBy })
    const event: SystemEvent = { kind: 'appJoined', name: caller.app.name }
    await ctx.db.collection('messages').insert({ channel: c.id, author: caller.app.installedBy, kind: 'system', event, text: systemText(event, 'en') })
  }
  return { channel: await conversationObject(ctx, caller, c), ...(already ? { warning: 'already_in_channel', response_metadata: { warnings: ['already_in_channel'] } } : {}) }
}

async function openDm(ctx: Ctx, caller: Caller, user: string): Promise<ChannelRecord> {
  requireScope(caller.app, 'im:write')
  const person = await personOfSlack(ctx, user)
  if (!person || !(await ctx.people.get(person))) throw new SlackError('user_not_found')
  const key = appDmKey(caller.app.id, person)
  const found = ((await ctx.db.collection('channels').list({ where: { dmKey: key }, limit: 1 }))[0] as unknown as ChannelRecord | undefined) ?? null
  if (found) return found
  const c = (await ctx.db.collection('channels').insert({ kind: 'direct', public: false, owner: person, dmKey: key, name: caller.app.name.slice(0, 80), lastMessageAt: new Date().toISOString(), slackId: newSlackId('D') })) as unknown as ChannelRecord
  await ctx.db.collection('memberships').insert({ channel: c.id, person, role: 'member' })
  await ctx.db.collection('appChannels').insert({ app: caller.app.id, channel: c.id, addedBy: person })
  return c
}

async function open(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const channel = str(p, 'channel', 20)
  if (channel) return { channel: await conversationObject(ctx, caller, await conversation(ctx, caller, channel, 'read')) }
  const users = str(p, 'users', 1000).split(',').map((u) => u.trim()).filter(Boolean)
  if (!users.length) throw new SlackError('users_list_not_supplied')
  if (users.length > 1) throw new SlackError('not_supported', { detail: 'Slack apps open direct messages with one person here' })
  const c = await openDm(ctx, caller, users[0]!)
  const object = await conversationObject(ctx, caller, c)
  return { channel: bool(p, 'return_im') ? object : { id: object.id }, ...(c.createdAt > new Date(Date.now() - 2000).toISOString() ? {} : { already_open: true }) }
}

/* ---------- People ---------- */

async function userObject(ctx: Ctx, caller: Caller, person: { id: string; name: string; role: string; statusText?: string }, slackId: string): Promise<Answer> {
  const handle = person.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '.').replace(/^\.+|\.+$/g, '') || slackId.toLowerCase()
  return {
    id: slackId,
    team_id: caller.team,
    name: handle,
    real_name: person.name,
    deleted: false,
    is_bot: false,
    is_app_user: false,
    is_admin: person.role === 'admin',
    is_owner: false,
    tz: 'Europe/Berlin',
    profile: { real_name: person.name, display_name: person.name, real_name_normalized: person.name, display_name_normalized: person.name, status_text: person.statusText ?? '', team: caller.team },
  }
}

function botUserObject(caller: Caller, a: SlackAppRecord): Answer {
  return {
    id: a.botUser,
    team_id: caller.team,
    name: a.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'),
    real_name: a.name,
    deleted: Boolean(a.disabled),
    is_bot: true,
    is_app_user: false,
    profile: { real_name: a.name, display_name: a.name, bot_id: a.botId, api_app_id: a.appId, always_active: false, team: caller.team },
  }
}

async function usersList(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const people = (await ctx.people.list({ limit: 200 })).filter((x) => x.role !== 'visitor')
  const ids = await slackUserIds(ctx, people.map((x) => x.id))
  const all: Answer[] = []
  for (const person of people) all.push(await userObject(ctx, caller, person, ids.get(person.id)!))
  for (const a of caller.apps.values()) all.push(botUserObject(caller, a))
  const offset = cursorOf(p)
  const limit = num(p, 'limit', 200, 1000)
  return { members: all.slice(offset, offset + limit), cache_ts: Math.floor(Date.now() / 1000), response_metadata: { next_cursor: offset + limit < all.length ? nextCursor(offset + limit) : '' } }
}

async function usersInfo(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const user = need(p, 'user')
  const bot = [...caller.apps.values()].find((a) => a.botUser === user)
  if (bot) return { user: botUserObject(caller, bot) }
  const person = await personOfSlack(ctx, user)
  const found = person ? await ctx.people.get(person) : null
  if (!found) throw new SlackError('user_not_found')
  return { user: await userObject(ctx, caller, found, user) }
}

async function lookupByEmail(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const email = need(p, 'email').trim().toLowerCase()
  const found = await ctx.people.byEmail([email]).catch(() => [])
  const person = found[0]?.person
  if (!person) throw new SlackError('users_not_found')
  return { user: { ...(await userObject(ctx, caller, person, (await slackUserIds(ctx, [person.id])).get(person.id)!)), profile: { real_name: person.name, display_name: person.name, email } } }
}

/* ---------- Reactions ---------- */

async function reactionTarget(ctx: Ctx, caller: Caller, p: Params, access: 'history' | 'write'): Promise<{ c: ChannelRecord; m: MessageRecord }> {
  const c = await conversation(ctx, caller, need(p, 'channel'), access === 'write' ? 'history' : access)
  const m = await messageByTs(ctx, c.id, need(p, 'timestamp'))
  if (!m || m.deleted || m.kind === 'system') throw new SlackError('message_not_found')
  return { c, m }
}

async function react(ctx: Ctx, caller: Caller, p: Params, on: boolean): Promise<Answer> {
  const { c, m } = await reactionTarget(ctx, caller, p, 'write')
  if (on && c.archived) throw new SlackError('is_archived')
  const name = need(p, 'name').replace(/^:|:$/g, '')
  const emoji = reactionOf(`:${name}:`) ?? reactionOf(name)
  if (!emoji) throw new SlackError('invalid_name')
  const bot = caller.app.botUser
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = (await ctx.db.collection('messages').get(m.id)) as unknown as MessageRecord
    const all = { ...(cur.slackReactions ?? {}) }
    const users = all[emoji] ?? []
    if (on && users.includes(bot)) throw new SlackError('already_reacted')
    if (!on && !users.includes(bot)) throw new SlackError('no_reaction')
    if (on) all[emoji] = [...users, bot]
    else if (users.length > 1) all[emoji] = users.filter((u) => u !== bot)
    else delete all[emoji]
    try {
      await ctx.db.collection('messages').update(m.id, { slackReactions: all }, { expectedVersion: cur.version })
      await reactionEvent(ctx, cur, emoji, { app: caller.app }, on)
      return {}
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.code === 'conflict') || attempt === 4) throw err
    }
  }
  return {}
}

async function reactionsGet(ctx: Ctx, caller: Caller, p: Params): Promise<Answer> {
  const { c, m } = await reactionTarget(ctx, caller, p, 'history')
  return { type: 'message', channel: await channelSlackId(ctx, c), message: await messageObject(ctx, caller, m, await idsFor(ctx, [m])) }
}

/* ---------- Workspace ---------- */

function teamId(base: string): string {
  let h = 0
  for (const ch of new URL(base).host) h = (h * 33 + ch.charCodeAt(0)) >>> 0
  return `T${h.toString(36).toUpperCase().padStart(8, '0').slice(0, 10)}`
}

async function authTest(ctx: Ctx, caller: Caller): Promise<Answer> {
  const host = new URL(caller.base).host
  return {
    url: `${caller.base}/`,
    team: host.split('.')[0] ?? host,
    user: caller.app.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'),
    team_id: caller.team,
    user_id: caller.app.botUser,
    bot_id: caller.app.botId,
    app_id: caller.app.appId,
    is_enterprise_install: false,
  }
}

export async function dispatch(ctx: Ctx, caller: Caller, method: string, p: Params): Promise<Answer> {
  const scope = SCOPES[method]
  if (scope === undefined) throw new SlackError('unknown_method')
  if (scope && scope.includes(':')) requireScope(caller.app, scope)
  switch (method) {
    case 'auth.test':
      return authTest(ctx, caller)
    case 'api.test':
      return { args: p }
    case 'team.info': {
      const host = new URL(caller.base).host
      return { team: { id: caller.team, name: host.split('.')[0] ?? host, domain: host.split('.')[0] ?? host, url: `${caller.base}/` } }
    }
    case 'bots.info': {
      const bot = [...caller.apps.values()].find((a) => a.botId === str(p, 'bot', 20))
      if (!bot) throw new SlackError('bot_not_found')
      return { bot: { id: bot.botId, deleted: Boolean(bot.disabled), name: bot.name, app_id: bot.appId, user_id: bot.botUser, updated: Math.floor(Date.parse(bot.createdAt) / 1000) } }
    }
    case 'chat.postMessage':
      return postMessage(ctx, caller, p)
    case 'chat.update':
      return updateMessage(ctx, caller, p)
    case 'chat.delete':
      return deleteMessage(ctx, caller, p)
    case 'chat.postEphemeral':
      return postEphemeral(ctx, caller, p)
    case 'chat.getPermalink':
      return permalink(ctx, caller, p)
    case 'conversations.list':
      return listConversations(ctx, caller, p)
    case 'conversations.info':
      return { channel: await conversationObject(ctx, caller, await conversation(ctx, caller, need(p, 'channel'), 'read'), { members: bool(p, 'include_num_members') }) }
    case 'conversations.history':
      return history(ctx, caller, p)
    case 'conversations.replies':
      return replies(ctx, caller, p)
    case 'conversations.members':
      return members(ctx, caller, p)
    case 'conversations.join':
      return join(ctx, caller, p)
    case 'conversations.open':
      return open(ctx, caller, p)
    case 'users.list':
      return usersList(ctx, caller, p)
    case 'users.info':
      return usersInfo(ctx, caller, p)
    case 'users.lookupByEmail':
      return lookupByEmail(ctx, caller, p)
    case 'reactions.add':
      return react(ctx, caller, p, true)
    case 'reactions.remove':
      return react(ctx, caller, p, false)
    case 'reactions.get':
      return reactionsGet(ctx, caller, p)
    case 'views.open':
      return viewsOpen(ctx, caller, p, false)
    case 'views.push':
      return viewsOpen(ctx, caller, p, true)
    case 'views.update':
      return viewsUpdate(ctx, caller, p)
    default:
      throw new SlackError('unknown_method')
  }
}

const answer = (status: number, body: Answer, headers: Record<string, string> = {}): EndpointResponse => ({ status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body })

/** The Slack Web API for the workspace's Slack apps: their bot token is a server key of Teams. */
export const slackApi = defineEndpoint(
  app,
  { name: 'slack', description: 'The Slack Web API for Slack apps the workspace connected; each runs with the bot token an admin made for it', server: true },
  async (request, ctx): Promise<EndpointResponse> => {
    const method = request.path.replace(/^\/+/, '').replace(/\/+$/, '')
    try {
      const keyId = ctx.user.agent?.id
      const apps = await allApps(ctx)
      const caller = apps.find((a) => a.keyId && a.keyId === keyId && !a.disabled)
      if (!caller) throw new SlackError('invalid_auth')
      const p = paramsOf(request)
      const out = await dispatch(ctx, await callerFor(ctx, caller, apps), method, p)
      return answer(200, { ok: true, ...out })
    } catch (err) {
      if (err instanceof SlackError) return answer(200, { ok: false, error: err.code, ...err.extra })
      if (err instanceof OpenBaseError && err.code === 'rate_limited') return answer(429, { ok: false, error: 'ratelimited' }, { 'retry-after': '30' })
      if (err instanceof OpenBaseError && err.status === 404) return answer(200, { ok: false, error: 'not_found' })
      if (err instanceof OpenBaseError && err.status === 403) return answer(200, { ok: false, error: 'not_allowed_token_type' })
      if (err instanceof OpenBaseError && err.status === 400) return answer(200, { ok: false, error: 'invalid_arguments', response_metadata: { messages: [`[ERROR] ${err.message}`] } })
      console.error(JSON.stringify({ event: 'slack.api', method, error: err instanceof OpenBaseError ? err.code : 'internal' }))
      return answer(500, { ok: false, error: 'internal_error' })
    }
  },
)

