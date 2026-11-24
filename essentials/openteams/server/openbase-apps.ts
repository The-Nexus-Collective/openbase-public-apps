import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { MessageRecord, OpenbaseAppRequest } from '../shared/teams'
import { callerFor, dispatch, markdownFromSlack, SlackError, type Caller } from './slack-api'
import { allApps, requireWorkspaceAdmin, type SlackAppRecord } from './slack-apps'
import { channelSlackId, messageByTs, messageTs, newSlackId, type ChannelRecord, type Ctx } from './slack-ids'

const SCOPE_OF: Record<string, string> = { 'chat-message@1': 'chat:write', 'chat-channel@1': 'channels:read' }
const SCOPES = Object.values(SCOPE_OF)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function scopesOf(asks: string[]): string[] {
  return [...new Set(asks.map((k) => SCOPE_OF[k]).filter((s): s is string => Boolean(s)))]
}

function recordOf(ref: string, what: string): string {
  const id = ref.split(':').pop() ?? ''
  if (!UUID.test(id)) throw new OpenBaseError(400, 'invalid', `${what}: not a reference OpenTeams gave`)
  return id
}

type People = {
  post: (input: { channel: string; text: string; parent?: string }, ctx: Ctx) => Promise<{ id: string }>
  edit: (input: { id: string; text: string }, ctx: Ctx) => Promise<{ id: string }>
  remove: (input: { id: string }, ctx: Ctx) => Promise<{ id: string }>
}

async function callingApp(ctx: Ctx): Promise<Caller | null> {
  const caller = ctx.user.app
  if (!caller) return null
  const apps = await allApps(ctx)
  const a = apps.find((x) => x.openbaseApp?.includes(caller.id))
  if (!a) throw new OpenBaseError(403, 'forbidden', `${caller.name} was not added to OpenTeams; a workspace admin adds it under Apps`)
  if (a.disabled) throw new OpenBaseError(403, 'forbidden', `${caller.name} is switched off in OpenTeams`)
  return callerFor(ctx, a, apps)
}

async function slack(ctx: Ctx, caller: Caller, method: string, p: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    return await dispatch(ctx, caller, method, p)
  } catch (err) {
    if (!(err instanceof SlackError)) throw err
    if (err.code === 'channel_not_found' || err.code === 'message_not_found' || err.code === 'thread_not_found') throw new OpenBaseError(404, 'not_found', err.code)
    if (err.code === 'not_in_channel' || err.code === 'missing_scope' || err.code.startsWith('cant_')) throw new OpenBaseError(403, 'forbidden', err.code)
    if (err.code === 'is_archived') throw new OpenBaseError(409, 'conflict', err.code)
    throw new OpenBaseError(400, 'invalid', err.code)
  }
}

async function channelRecord(ctx: Ctx, id: string): Promise<ChannelRecord> {
  const c = (await ctx.db.collection('channels').get(id).catch(() => null)) as unknown as ChannelRecord | null
  if (!c) throw new OpenBaseError(404, 'not_found', 'channel_not_found')
  return c
}

async function messageRecord(ctx: Ctx, id: string): Promise<MessageRecord> {
  const m = (await ctx.db.collection('messages').get(id).catch(() => null)) as unknown as MessageRecord | null
  if (!m) throw new OpenBaseError(404, 'not_found', 'message_not_found')
  return m
}

async function named(ctx: Ctx, ids: string[]): Promise<{ id: string; name: string }[]> {
  const channels: { id: string; name: string }[] = []
  for (const id of ids) {
    const c = (await ctx.db.collection('channels').get(id).catch(() => null)) as unknown as ChannelRecord | null
    if (c && c.kind === 'channel' && !c.archived) channels.push({ id: c.id, name: c.name ?? '' })
  }
  return channels
}

const chatChannels = defineAction(
  app,
  { description: 'chat-channel@1 list: the channels the calling person is a member of, or the calling app was added to', effect: 'read', input: { limit: f.number({ integer: true, min: 1, max: 200 }) } },
  async (input, ctx): Promise<{ channels: { id: string; name: string }[] }> => {
    const limit = input.limit ?? 200
    const caller = await callingApp(ctx)
    if (!caller) {
      const rows = (await ctx.db.collection('memberships').list({ where: { person: ctx.user.id }, limit })) as unknown as { channel: string }[]
      return { channels: await named(ctx, rows.map((r) => r.channel)) }
    }
    if (!(caller.app.scopes ?? []).includes('channels:read')) throw new OpenBaseError(403, 'forbidden', 'missing_scope')
    const rows = (await ctx.db.collection('appChannels').list({ where: { app: caller.app.id }, limit })) as unknown as { channel: string }[]
    return { channels: await named(ctx, rows.map((r) => r.channel)) }
  },
)

function chatActions(people: People) {
  const chatPost = defineAction(
    app,
    {
      description: 'chat-message@1 post: a person or an app posts into a channel, as chat.postMessage; text in Slack mrkdwn',
      effect: 'write',
      input: { channel: f.string({ required: true, maxLength: 200 }), text: f.string({ required: true, maxLength: 10000 }), thread: f.string({ maxLength: 200 }) },
    },
    async (input, ctx): Promise<{ id: string }> => {
      const caller = await callingApp(ctx)
      const c = await channelRecord(ctx, recordOf(input.channel, 'channel'))
      const thread = input.thread ? await messageRecord(ctx, recordOf(input.thread, 'thread')) : null
      if (!caller) {
        const text = await markdownFromSlack(ctx, input.text, await allApps(ctx))
        return { id: (await people.post({ channel: c.id, text, ...(thread ? { parent: thread.id } : {}) }, ctx)).id }
      }
      const out = await slack(ctx, caller, 'chat.postMessage', {
        channel: await channelSlackId(ctx, c),
        text: input.text,
        ...(thread ? { thread_ts: await messageTs(ctx, thread) } : {}),
      })
      const m = await messageByTs(ctx, c.id, String(out.ts))
      if (!m) throw new OpenBaseError(500, 'internal', 'The message was not kept')
      return { id: m.id }
    },
  )

  const chatUpdate = defineAction(
    app,
    { description: 'chat-message@1 update: a person or an app changes its own message, as chat.update', effect: 'write', input: { message: f.string({ required: true, maxLength: 64 }), text: f.string({ required: true, maxLength: 10000 }) } },
    async (input, ctx): Promise<{ id: string }> => {
      const caller = await callingApp(ctx)
      if (!caller) return { id: (await people.edit({ id: input.message, text: await markdownFromSlack(ctx, input.text, await allApps(ctx)) }, ctx)).id }
      const m = await messageRecord(ctx, input.message)
      const c = await channelRecord(ctx, m.channel)
      await slack(ctx, caller, 'chat.update', { channel: await channelSlackId(ctx, c), ts: await messageTs(ctx, m), text: input.text })
      return { id: m.id }
    },
  )

  const chatDelete = defineAction(
    app,
    { description: 'chat-message@1 delete: a person or an app deletes its own message, channel admins any, as chat.delete', effect: 'write', input: { message: f.string({ required: true, maxLength: 64 }) } },
    async (input, ctx): Promise<{ id: string }> => {
      const caller = await callingApp(ctx)
      if (!caller) return { id: (await people.remove({ id: input.message }, ctx)).id }
      const m = await messageRecord(ctx, input.message)
      const c = await channelRecord(ctx, m.channel)
      await slack(ctx, caller, 'chat.delete', { channel: await channelSlackId(ctx, c), ts: await messageTs(ctx, m) })
      return { id: m.id }
    },
  )

  return { chatPost, chatUpdate, chatDelete }
}

const openbaseAppRequests = defineAction(
  app,
  { description: 'For workspace admins: apps of the workspace that ask for OpenTeams channels or messages and were not added yet', effect: 'read', input: {} },
  async (_input, ctx): Promise<OpenbaseAppRequest[]> => {
    await requireWorkspaceAdmin(ctx)
    const added = new Set((await allApps(ctx)).flatMap((a) => a.openbaseApp ?? []))
    return (await ctx.apps.list())
      .filter((a) => !added.has(a.id) && scopesOf(a.asks).length > 0)
      .map((a) => ({ id: a.id, name: a.name, scopes: scopesOf(a.asks) }))
  },
)

const addOpenbaseApp = defineAction(
  app,
  {
    description: 'Adds an app of the workspace to OpenTeams with the scopes it may use; members then add it to channels',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 64 }), scopes: f.json({ description: 'Scopes, of chat:write and channels:read; default: what its contracts ask for' }) },
  },
  async (input, ctx): Promise<{ id: string }> => {
    await requireWorkspaceAdmin(ctx)
    const target = (await ctx.apps.list()).find((a) => a.id === input.app)
    if (!target) throw new OpenBaseError(404, 'not_found', 'No running app of this workspace has this id')
    if ((await allApps(ctx)).some((a) => a.openbaseApp?.includes(target.id))) throw new OpenBaseError(409, 'conflict', `${target.name} was already added`)
    const asked = input.scopes === undefined || input.scopes === null ? scopesOf(target.asks) : input.scopes
    if (!Array.isArray(asked) || !asked.every((s): s is string => typeof s === 'string' && SCOPES.includes(s))) {
      throw new OpenBaseError(400, 'invalid', 'Invalid input', [`scopes: a list of ${SCOPES.join(', ')}`])
    }
    const a = (await ctx.db.collection('slackApps').insert({
      name: target.name.slice(0, 80),
      description: '',
      appId: newSlackId('A'),
      botId: newSlackId('B'),
      botUser: newSlackId('U'),
      scopes: [...new Set(asked)],
      events: [],
      installedBy: ctx.user.id,
      openbaseApp: [target.id],
    })) as unknown as SlackAppRecord
    return { id: a.id }
  },
)

export function openbaseAppActions(people: People) {
  return { chatChannels, ...chatActions(people), openbaseAppRequests, addOpenbaseApp }
}
