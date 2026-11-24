import { parse as parseYaml } from 'yaml'
import { defineAction, OpenBaseError, type HttpResponse } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { systemText, type SystemEvent } from '../shared/system'
import type { SlackAppAdmin, SlackAppRow, SlackCommand } from '../shared/teams'
import { channelSlackId, newSlackId, type ChannelRecord, type Ctx } from './slack-ids'

async function mention(ctx: Ctx): Promise<string> {
  return `@[${((await ctx.people.get(ctx.user.id))?.name ?? '').replace(/[[\]]/g, '')}](person:${ctx.user.id})`
}

async function systemLine(ctx: Ctx, channel: string, event: SystemEvent): Promise<void> {
  await ctx.db.collection('messages').insert({ channel, author: ctx.user.id, kind: 'system', event, text: systemText(event, 'en') })
}

export type SlackAppRecord = {
  id: string
  version: number
  createdAt: string
  name: string
  description?: string | null
  color?: string | null
  appId: string
  botId: string
  botUser: string
  scopes?: string[] | null
  events?: string[] | null
  eventsUrl?: string | null
  interactivityUrl?: string | null
  commands?: SlackCommand[] | null
  keyId?: string | null
  installedBy: string
  verifiedAt?: string | null
  disabled?: boolean | null
  problem?: string | null
  problemAt?: string | null
  openbaseApp?: string[] | null
}

type SecretRow = { id: string; app: string; secret: string }

/** What OpenTeams takes from a Slack app manifest. */
export type SlackManifest = {
  name: string
  description: string
  color: string
  scopes: string[]
  events: string[]
  eventsUrl: string
  interactivityUrl: string
  commands: SlackCommand[]
}

export const SUPPORTED_EVENTS = ['message.channels', 'message.groups', 'message.im', 'message.mpim', 'app_mention', 'reaction_added', 'reaction_removed', 'member_joined_channel', 'channel_created'] as const

const SCOPE = /^[a-z_]+(:[a-z_.]+)*$/
const COMMAND = /^\/[a-z0-9][a-z0-9_-]{0,31}$/

function httpsUrl(raw: unknown, what: string, issues: string[]): string {
  if (raw == null || raw === '') return ''
  if (typeof raw !== 'string' || raw.length > 500) {
    issues.push(`${what}: an https address of at most 500 characters`)
    return ''
  }
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('not https')
    return url.toString()
  } catch {
    issues.push(`${what}: an https address without user or password`)
    return ''
  }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** A Slack app manifest, as JSON or YAML from the app's settings at api.slack.com, read into what OpenTeams keeps. */
export function readManifest(text: string): SlackManifest {
  let raw: unknown
  try {
    raw = text.trim().startsWith('{') ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50 })
  } catch {
    throw new OpenBaseError(400, 'invalid', 'The manifest is neither JSON nor YAML', ['paste it from your app’s settings, App Manifest'])
  }
  const m = obj(raw)
  const issues: string[] = []
  const display = obj(m.display_information)
  const features = obj(m.features)
  const settings = obj(m.settings)
  const name = str(obj(features.bot_user).display_name, 80) || str(display.name, 80)
  if (!name) issues.push('display_information.name: the app needs a name')
  if (settings.socket_mode_enabled === true) issues.push('settings.socket_mode_enabled: OpenTeams sends events over HTTP; switch the app to request URLs')
  const scopes = [...new Set(strings(obj(obj(m.oauth_config).scopes).bot))]
  for (const s of scopes) if (!SCOPE.test(s)) issues.push(`oauth_config.scopes.bot: ${s.slice(0, 40)} is not a scope`)
  const subscriptions = obj(settings.event_subscriptions)
  const events = [...new Set(strings(subscriptions.bot_events))]
  const unknownEvents = events.filter((e) => !(SUPPORTED_EVENTS as readonly string[]).includes(e))
  const eventsUrl = httpsUrl(subscriptions.request_url, 'settings.event_subscriptions.request_url', issues)
  if (events.length && !eventsUrl) issues.push('settings.event_subscriptions.request_url: events need an address')
  const interactivity = obj(settings.interactivity)
  const interactivityUrl = interactivity.is_enabled === false ? '' : httpsUrl(interactivity.request_url, 'settings.interactivity.request_url', issues)
  const commands: SlackCommand[] = []
  for (const [i, c] of (Array.isArray(features.slash_commands) ? features.slash_commands : []).slice(0, 25).entries()) {
    const o = obj(c)
    const command = str(o.command, 32).toLowerCase()
    if (!COMMAND.test(command)) {
      issues.push(`features.slash_commands[${i}].command: a slash and a word, e.g. /deploy`)
      continue
    }
    const url = httpsUrl(o.url, `features.slash_commands[${i}].url`, issues)
    if (!url) issues.push(`features.slash_commands[${i}].url: the command needs an address`)
    commands.push({ command, url, description: str(o.description, 200), usageHint: str(o.usage_hint, 200) })
  }
  if (issues.length) throw new OpenBaseError(400, 'invalid', 'The manifest cannot be used as it is', issues.slice(0, 20))
  return {
    name,
    description: str(display.description, 300) || str(display.long_description, 300),
    color: /^#[0-9a-fA-F]{6}$/.test(str(display.background_color, 7)) ? str(display.background_color, 7) : '#4a154b',
    scopes,
    events: events.filter((e) => !unknownEvents.includes(e)),
    eventsUrl,
    interactivityUrl,
    commands,
  }
}

/* ---------- Signing ---------- */

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')

/** Slack's request signature v0: HMAC-SHA256 over `v0:<timestamp>:<body>` with the app's signing secret. */
export async function slackSignature(secret: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return `v0=${hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`v0:${timestamp}:${body}`)))}`
}

export async function secretOf(ctx: Ctx, appId: string): Promise<string | null> {
  const row = ((await ctx.db.collection('slackSecrets').list({ where: { app: appId }, limit: 1 }))[0] as unknown as SecretRow | undefined) ?? null
  return row?.secret ?? null
}

/** Sends a signed request to one of the app's addresses, as Slack does. */
export async function sendSigned(ctx: Ctx, a: SlackAppRecord, url: string, body: string, contentType: string, headers: Record<string, string> = {}): Promise<HttpResponse> {
  const secret = await secretOf(ctx, a.id)
  if (!secret) throw new OpenBaseError(409, 'conflict', 'The app has no signing secret')
  const timestamp = Math.floor(Date.now() / 1000)
  return ctx.http.fetch({
    method: 'POST',
    url,
    timeoutMs: 3000,
    body,
    headers: {
      ...headers,
      'content-type': contentType,
      'x-slack-request-timestamp': String(timestamp),
      'x-slack-signature': await slackSignature(secret, timestamp, body),
      'user-agent': 'OpenTeams (Slack-compatible)',
    },
  })
}

/* ---------- Reading ---------- */

export async function appRecord(ctx: Ctx, id: string): Promise<SlackAppRecord> {
  const a = (await ctx.db.collection('slackApps').get(id).catch(() => null)) as unknown as SlackAppRecord | null
  if (!a) throw new OpenBaseError(404, 'not_found', 'No such Slack app')
  return { ...a, commands: await commandsOf(ctx, a.id) }
}

type CommandRow = SlackCommand & { id: string; app: string }

const commandOf = (r: CommandRow): SlackCommand => ({ command: r.command, url: r.url, description: r.description ?? '', usageHint: r.usageHint ?? '' })

/** The apps with their slash commands. */
export async function allApps(ctx: Ctx): Promise<SlackAppRecord[]> {
  const apps = (await ctx.db.collection('slackApps').list({ orderBy: { field: 'name' }, limit: 200 })) as unknown as SlackAppRecord[]
  const rows = (await ctx.db.collection('slackCommands').list({ orderBy: { field: 'command' }, limit: 1000 })) as unknown as CommandRow[]
  return apps.map((a) => ({ ...a, commands: rows.filter((r) => r.app === a.id).map(commandOf) }))
}

export async function commandsOf(ctx: Ctx, appId: string): Promise<SlackCommand[]> {
  return ((await ctx.db.collection('slackCommands').list({ where: { app: appId }, limit: 100 })) as unknown as CommandRow[]).map(commandOf)
}

async function dropCommands(ctx: Ctx, appId: string): Promise<void> {
  for (;;) {
    const rows = await ctx.db.collection('slackCommands').list({ where: { app: appId }, limit: 200 })
    if (!rows.length) break
    for (const r of rows) await ctx.db.collection('slackCommands').delete(r.id)
  }
}

async function setCommands(ctx: Ctx, appId: string, commands: SlackCommand[]): Promise<void> {
  await dropCommands(ctx, appId)
  for (const c of commands) await ctx.db.collection('slackCommands').insert({ app: appId, ...c })
}

export async function appsInChannel(ctx: Ctx, channel: string): Promise<string[]> {
  return ((await ctx.db.collection('appChannels').list({ where: { channel }, limit: 200 })) as unknown as { app: string }[]).map((r) => r.app)
}

export async function appInChannel(ctx: Ctx, appId: string, channel: string): Promise<boolean> {
  return (await ctx.db.collection('appChannels').count({ app: appId, channel })) > 0
}

export const rowOf = (a: SlackAppRecord): SlackAppRow => ({
  id: a.id,
  name: a.name,
  description: a.description ?? '',
  color: a.color ?? '#4a154b',
  botUser: a.botUser,
  commands: a.disabled ? [] : (a.commands ?? []).map((c) => ({ ...c, url: '' })),
})

export function originsOf(m: Pick<SlackManifest, 'eventsUrl' | 'interactivityUrl' | 'commands'>): string[] {
  return [...new Set([m.eventsUrl, m.interactivityUrl, ...m.commands.map((c) => c.url)].filter(Boolean).map((u) => new URL(u).origin))]
}

async function adminView(ctx: Ctx, a: SlackAppRecord): Promise<SlackAppAdmin> {
  const known = new Map((await ctx.http.origins.list()).map((o) => [o.origin, o.status]))
  const m = { eventsUrl: a.eventsUrl ?? '', interactivityUrl: a.interactivityUrl ?? '', commands: a.commands ?? [] }
  return {
    ...rowOf(a),
    commands: a.commands ?? [],
    appId: a.appId,
    botId: a.botId,
    scopes: a.scopes ?? [],
    events: a.events ?? [],
    eventsUrl: a.eventsUrl ?? '',
    interactivityUrl: a.interactivityUrl ?? '',
    origins: originsOf(m).map((origin) => ({ origin, status: known.get(origin) ?? 'missing' })),
    verifiedAt: a.verifiedAt ?? null,
    disabled: Boolean(a.disabled),
    openbase: Boolean(a.openbaseApp?.length),
    channels: await ctx.db.collection('appChannels').count({ app: a.id }),
    problem: a.problem ?? null,
    problemAt: a.problemAt ?? null,
    pending: await ctx.db.collection('slackDeliveries').count({ app: a.id }),
  }
}

export async function requireWorkspaceAdmin(ctx: Ctx): Promise<void> {
  if (ctx.user.role === 'visitor' || ctx.user.agent || (await ctx.access.me().catch(() => null))?.isAdmin !== true) {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins manage Slack apps')
  }
}

async function requestOrigins(ctx: Ctx, m: SlackManifest): Promise<void> {
  for (const origin of originsOf(m)) await ctx.http.origins.request({ origin, purpose: `Slack app ${m.name}: events, commands and clicks` })
}

/** The address Slack clients take as their API base (`slackApiUrl`, `base_url`). */
async function apiBase(ctx: Ctx): Promise<string> {
  const { apiUrl } = await ctx.apiKeys.address()
  return `${apiUrl.replace(/\/v1\/?$/, '')}/endpoints/slack/`
}

/* ---------- Actions ---------- */

const slackAppList = defineAction(
  app,
  { description: 'The Slack apps of the workspace that are switched on, with their slash commands, for the composer and their messages', effect: 'read', input: {} },
  async (_input, ctx): Promise<SlackAppRow[]> => (await allApps(ctx)).filter((a) => !a.disabled).map(rowOf),
)

const slackAppsAdmin = defineAction(
  app,
  { description: 'For workspace admins: the Slack apps with scopes, events, addresses, which addresses are approved and the API address their clients use', effect: 'read', input: {} },
  async (_input, ctx): Promise<{ apps: SlackAppAdmin[]; apiBase: string }> => {
    await requireWorkspaceAdmin(ctx)
    const apps: SlackAppAdmin[] = []
    for (const a of await allApps(ctx)) apps.push(await adminView(ctx, a))
    return { apps, apiBase: await apiBase(ctx) }
  },
)

const addSlackApp = defineAction(
  app,
  {
    description: 'Adds a Slack app from its manifest and signing secret; returns its bot token once and asks for approval of the addresses it calls',
    effect: 'write',
    input: { manifest: f.text({ required: true, maxLength: 50000 }), signingSecret: f.string({ required: true, maxLength: 200 }) },
  },
  async (input, ctx): Promise<{ app: SlackAppAdmin; token: string; apiBase: string }> => {
    await requireWorkspaceAdmin(ctx)
    const m = readManifest(input.manifest)
    const secret = input.signingSecret.trim()
    if (secret.length < 16) throw new OpenBaseError(400, 'invalid', 'The signing secret is the long value under Basic Information, App Credentials')
    const a = (await ctx.db.collection('slackApps').insert({
      name: m.name,
      description: m.description,
      color: m.color,
      appId: newSlackId('A'),
      botId: newSlackId('B'),
      botUser: newSlackId('U'),
      scopes: m.scopes,
      events: m.events,
      eventsUrl: m.eventsUrl,
      interactivityUrl: m.interactivityUrl,
      installedBy: ctx.user.id,
    })) as unknown as SlackAppRecord
    await setCommands(ctx, a.id, m.commands)
    await ctx.db.collection('slackSecrets').insert({ app: a.id, secret })
    const made = await ctx.apiKeys.create({ name: `Slack: ${m.name}`.slice(0, 80), expiresInDays: null })
    const saved = { ...((await ctx.db.collection('slackApps').update(a.id, { keyId: made.apiKey.id })) as unknown as SlackAppRecord), commands: m.commands }
    await requestOrigins(ctx, m)
    return { app: await adminView(ctx, saved), token: made.key, apiBase: await apiBase(ctx) }
  },
)

const updateSlackApp = defineAction(
  app,
  {
    description: 'Takes a changed manifest of a Slack app, and a new signing secret when one is given; the token stays',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }), manifest: f.text({ maxLength: 50000 }), signingSecret: f.string({ maxLength: 200 }) },
  },
  async (input, ctx): Promise<SlackAppAdmin> => {
    await requireWorkspaceAdmin(ctx)
    let a = await appRecord(ctx, input.id)
    if (a.openbaseApp?.length) throw new OpenBaseError(409, 'conflict', 'An app of this workspace has no manifest or signing secret')
    if (input.manifest) {
      const m = readManifest(input.manifest)
      const moved = (m.eventsUrl || '') !== (a.eventsUrl || '')
      a = (await ctx.db.collection('slackApps').update(a.id, {
        name: m.name,
        description: m.description,
        color: m.color,
        scopes: m.scopes,
        events: m.events,
        eventsUrl: m.eventsUrl,
        interactivityUrl: m.interactivityUrl,
        ...(moved ? { verifiedAt: null } : {}),
      })) as unknown as SlackAppRecord
      await setCommands(ctx, a.id, m.commands)
      a = { ...a, commands: m.commands }
      await requestOrigins(ctx, m)
    }
    const secret = input.signingSecret?.trim()
    if (secret) {
      if (secret.length < 16) throw new OpenBaseError(400, 'invalid', 'The signing secret is the long value under Basic Information, App Credentials')
      const row = ((await ctx.db.collection('slackSecrets').list({ where: { app: a.id }, limit: 1 }))[0] as unknown as SecretRow | undefined) ?? null
      if (row) await ctx.db.collection('slackSecrets').update(row.id, { secret })
      else await ctx.db.collection('slackSecrets').insert({ app: a.id, secret })
    }
    return adminView(ctx, a)
  },
)

const newSlackToken = defineAction(
  app,
  { description: 'Gives a Slack app a new bot token, shown once; the old one stops working at once', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<{ token: string }> => {
    await requireWorkspaceAdmin(ctx)
    const a = await appRecord(ctx, input.id)
    if (a.openbaseApp?.length) throw new OpenBaseError(409, 'conflict', 'An app of this workspace calls through its contracts, without a token')
    if (a.keyId) await ctx.apiKeys.revoke(a.keyId).catch(() => undefined)
    const made = await ctx.apiKeys.create({ name: `Slack: ${a.name}`.slice(0, 80), expiresInDays: null })
    await ctx.db.collection('slackApps').update(a.id, { keyId: made.apiKey.id, disabled: false })
    return { token: made.key }
  },
)

const disableSlackApp = defineAction(
  app,
  { description: 'Switches a Slack app off: its token is revoked and it gets no events, commands or clicks until it gets a new token', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    await requireWorkspaceAdmin(ctx)
    const a = await appRecord(ctx, input.id)
    if (a.keyId) await ctx.apiKeys.revoke(a.keyId).catch(() => undefined)
    await ctx.db.collection('slackApps').update(a.id, { disabled: true, keyId: null })
    return { id: a.id, disabled: true }
  },
)

const removeSlackApp = defineAction(
  app,
  { description: 'Removes a Slack app: its token, secret and channel memberships go; its messages stay under its name', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    await requireWorkspaceAdmin(ctx)
    const a = await appRecord(ctx, input.id)
    if (a.keyId) await ctx.apiKeys.revoke(a.keyId).catch(() => undefined)
    for (;;) {
      const rows = await ctx.db.collection('appChannels').list({ where: { app: a.id }, limit: 200 })
      if (!rows.length) break
      for (const r of rows) await ctx.db.collection('appChannels').delete(r.id)
    }
    for (const r of await ctx.db.collection('slackSecrets').list({ where: { app: a.id }, limit: 10 })) await ctx.db.collection('slackSecrets').delete(r.id)
    for (;;) {
      const rows = await ctx.db.collection('slackDeliveries').list({ where: { app: a.id }, limit: 200 })
      if (!rows.length) break
      for (const r of rows) await ctx.db.collection('slackDeliveries').delete(r.id)
    }
    await dropCommands(ctx, a.id)
    await ctx.db.collection('slackApps').delete(a.id)
    return { id: a.id, removed: true }
  },
)

const verifySlackApp = defineAction(
  app,
  {
    description: 'Checks the events address of a Slack app as Slack does: it must answer a signed challenge with the challenge',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<{ ok: boolean; problem: string | null }> => {
    await requireWorkspaceAdmin(ctx)
    const a = await appRecord(ctx, input.id)
    if (!a.eventsUrl) return { ok: false, problem: 'The app has no events address' }
    const challenge = newSlackId('V') + newSlackId('V')
    const body = JSON.stringify({ token: 'openteams', challenge, type: 'url_verification' })
    let res: HttpResponse
    try {
      res = await sendSigned(ctx, a, a.eventsUrl, body, 'application/json')
    } catch (err) {
      return { ok: false, problem: err instanceof OpenBaseError ? err.message : 'The address did not answer' }
    }
    let answered = res.body.trim()
    try {
      const parsed = JSON.parse(answered) as { challenge?: unknown }
      if (typeof parsed.challenge === 'string') answered = parsed.challenge
    } catch {
      // A plain-text answer is the challenge itself.
    }
    if (res.status !== 200 || answered !== challenge) return { ok: false, problem: `The address answered ${res.status} without the challenge` }
    await ctx.db.collection('slackApps').update(a.id, { verifiedAt: new Date().toISOString() })
    return { ok: true, problem: null }
  },
)

/* ---------- Channels ---------- */

async function channelFor(ctx: Ctx, id: string): Promise<ChannelRecord> {
  const c = (await ctx.db.collection('channels').get(id).catch(() => null)) as unknown as ChannelRecord | null
  if (!c) throw new OpenBaseError(404, 'not_found', 'No such channel, or it is not shared with you')
  return c
}

async function isMember(ctx: Ctx, channel: string): Promise<boolean> {
  return (await ctx.db.collection('memberships').count({ channel, person: ctx.user.id })) > 0
}

const channelApps = defineAction(
  app,
  { description: 'The Slack apps in a conversation', effect: 'read', input: { channel: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<SlackAppRow[]> => {
    const c = await channelFor(ctx, input.channel)
    const ids = new Set(await appsInChannel(ctx, c.id))
    return (await allApps(ctx)).filter((a) => ids.has(a.id)).map(rowOf)
  },
)

/** Lets a Slack app read and write in a channel; any member may, as `/invite @app` in Slack. */
const inviteSlackApp = defineAction(
  app,
  { description: 'Adds a Slack app to a channel, so it reads and writes there and gets its events', effect: 'write', input: { channel: f.string({ required: true, maxLength: 64 }), app: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const c = await channelFor(ctx, input.channel)
    if (c.archived) throw new OpenBaseError(409, 'conflict', 'The channel is archived')
    if (!(await isMember(ctx, c.id))) throw new OpenBaseError(403, 'forbidden', 'Only members add apps to a conversation')
    const a = await appRecord(ctx, input.app)
    if (a.disabled) throw new OpenBaseError(409, 'conflict', 'The app is switched off')
    if (await appInChannel(ctx, a.id, c.id)) return { channel: c.id, app: a.id, added: false }
    await channelSlackId(ctx, c)
    await ctx.db.collection('appChannels').insert({ app: a.id, channel: c.id, addedBy: ctx.user.id })
    await systemLine(ctx, c.id, { kind: 'appAdded', who: await mention(ctx), name: a.name })
    return { channel: c.id, app: a.id, added: true }
  },
)

const removeSlackAppFromChannel = defineAction(
  app,
  { description: 'Takes a Slack app out of a channel; it no longer reads, writes or gets events there', effect: 'write', input: { channel: f.string({ required: true, maxLength: 64 }), app: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const c = await channelFor(ctx, input.channel)
    if (!(await isMember(ctx, c.id))) throw new OpenBaseError(403, 'forbidden', 'Only members take apps out of a conversation')
    const row = (await ctx.db.collection('appChannels').list({ where: { app: input.app, channel: c.id }, limit: 1 }))[0]
    if (!row) return { channel: c.id, removed: false }
    await ctx.db.collection('appChannels').delete(row.id)
    const a = (await ctx.db.collection('slackApps').get(input.app).catch(() => null)) as unknown as SlackAppRecord | null
    await systemLine(ctx, c.id, { kind: 'appRemoved', who: await mention(ctx), name: a?.name ?? 'App' })
    return { channel: c.id, removed: true }
  },
)

export const slackAppActions = {
  slackAppList,
  slackAppsAdmin,
  addSlackApp,
  updateSlackApp,
  newSlackToken,
  disableSlackApp,
  removeSlackApp,
  verifySlackApp,
  channelApps,
  inviteSlackApp,
  removeSlackAppFromChannel,
}
