import { defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f, type Language } from '@openbase/app-sdk'
import app from '../openbase.app'
import { blockControls, type Control, valueOf, viewFields } from '../shared/blocks'
import { toMrkdwn, type MessageRecord, type SlackBlocks } from '../shared/teams'
import { callerFor, contentOf, idsFor, insertAppMessage, messageObject, rootByTs, SlackError, type Caller } from './slack-api'
import { allApps, commandsOf, sendSigned, type SlackAppRecord } from './slack-apps'
import { channelSlackId, messageTs, newSlackId, slackUserIds, tsFor, type ChannelRecord, type Ctx } from './slack-ids'

const TEXT: Record<Language, { required: string; theAction: string; open: string; close: string; notArrived: (what: string, problem: string) => string }> = {
  en: { required: 'Please fill in', theAction: 'The action', open: '“', close: '”', notArrived: (what, problem) => `${what} did not arrive: ${problem}` },
  de: { required: 'Bitte ausfüllen', theAction: 'Die Aktion', open: '„', close: '“', notArrived: (what, problem) => `${what} ist nicht angekommen: ${problem}` },
  pl: { required: 'Wypełnij to pole', theAction: 'Akcja', open: '„', close: '”', notArrived: (what, problem) => `${what}: nie dotarło (${problem})` },
  nb: { required: 'Fyll ut', theAction: 'Handlingen', open: '«', close: '»', notArrived: (what, problem) => `${what} kom ikke frem: ${problem}` },
}

async function languageOf(ctx: Ctx, person: string): Promise<Language> {
  return (await ctx.people.get(person).catch(() => null))?.locale ?? 'en'
}

export type Interaction = {
  id: string
  createdAt: string
  person: string
  app: string | null
  kind: 'command' | 'block_actions' | 'view_submission' | 'view_closed'
  channel?: string | null
  input?: Record<string, unknown> | null
  responseUrl?: string | null
  triggerId?: string | null
  triggerUsed?: boolean | null
  status: 'waiting' | 'sent' | 'failed'
}

export type ViewRecord = {
  id: string
  createdAt: string
  version: number
  person: string
  app: string | null
  channel?: string | null
  viewId: string
  rootViewId: string
  previousViewId?: string | null
  externalId?: string | null
  hash: string
  view: Record<string, unknown>
  values?: Record<string, unknown> | null
  errors?: Record<string, string> | null
  status: 'open' | 'submitting' | 'closed'
  problem?: string | null
}

const RESPONSE_MINUTES = 30
/** How long an app may open a form after a command or click; Slack allows three seconds, a round trip through the queue takes longer. */
const TRIGGER_SECONDS = 120
const EXPIRE_TRIGGER = 'slackHookExpired'
const RESPONSE_TARGET = 'r:'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function newTriggerId(): string {
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${Date.now()}.${Math.floor(Math.random() * 1e9)}.${hex}`
}

const newHash = () => `${Math.floor(Date.now() / 1000)}.${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('')}`

async function channelFor(ctx: Ctx, id: string): Promise<ChannelRecord> {
  const c = (await ctx.db.collection('channels').get(id).catch(() => null)) as unknown as ChannelRecord | null
  if (!c) throw new OpenBaseError(404, 'not_found', 'No such conversation, or it is not shared with you')
  return c
}

async function requireMember(ctx: Ctx, c: ChannelRecord): Promise<void> {
  if ((await ctx.db.collection('memberships').count({ channel: c.id, person: ctx.user.id })) === 0) throw new OpenBaseError(403, 'forbidden', 'Only members use apps in a conversation')
}

async function appFor(ctx: Ctx, id: string | null | undefined): Promise<SlackAppRecord> {
  const a = id ? ((await ctx.db.collection('slackApps').get(id).catch(() => null)) as unknown as SlackAppRecord | null) : null
  if (!a || a.disabled) throw new OpenBaseError(409, 'conflict', 'The app is switched off or removed')
  return a
}

/**
 * The address the app answers a command or click at, for 30 minutes (Slack's `response_url`). Each is a
 * hook of its own; when the app holds too many, the oldest of these go first, never a channel integration.
 */
async function responseUrl(ctx: Ctx, a: SlackAppRecord, triggerId: string): Promise<string> {
  const name = `${a.name}: response`.slice(0, 80)
  const create = () => ctx.hooks.create({ action: 'slackRespond', target: `${RESPONSE_TARGET}${triggerId}`, name })
  let made: Awaited<ReturnType<typeof create>>
  try {
    made = await create()
  } catch (err) {
    if (!(err instanceof OpenBaseError && err.code === 'limit')) throw err
    const old = (await ctx.hooks.list()).filter((h) => h.target.startsWith(RESPONSE_TARGET)).sort((x, y) => x.createdAt.localeCompare(y.createdAt))
    for (const h of old.slice(0, 20)) await ctx.hooks.revoke(h.id).catch(() => undefined)
    made = await create()
  }
  await ctx.timers.set({ trigger: EXPIRE_TRIGGER, key: `hook:${made.hook.id}`, at: new Date(Date.now() + RESPONSE_MINUTES * 60_000), data: { hook: made.hook.id } })
  return made.url
}

async function record(ctx: Ctx, a: SlackAppRecord, kind: Interaction['kind'], channel: string | null, input: Record<string, unknown>, withResponse: boolean): Promise<{ triggerId: string }> {
  const triggerId = newTriggerId()
  const url = withResponse ? await responseUrl(ctx, a, triggerId) : ''
  await ctx.db.collection('slackInteractions').insert({ person: ctx.user.id, app: a.id, kind, ...(channel ? { channel } : {}), input, ...(url ? { responseUrl: url } : {}), triggerId, status: 'waiting' })
  return { triggerId }
}

/* ---------- What people do ---------- */

const slackCommand = defineAction(
  app,
  {
    description: 'Runs the slash command of a Slack app in a conversation, e.g. /deploy production; the app answers in the conversation or to the person alone',
    effect: 'write',
    input: {
      channel: f.string({ required: true, maxLength: 64 }),
      command: f.string({ required: true, maxLength: 33 }),
      text: f.text({ maxLength: 4000 }),
      parent: f.string({ maxLength: 64 }),
    },
  },
  async (input, ctx) => {
    const c = await channelFor(ctx, input.channel)
    await requireMember(ctx, c)
    if (c.archived) throw new OpenBaseError(409, 'conflict', 'The conversation is archived')
    const command = input.command.trim().toLowerCase()
    const a = (await allApps(ctx)).find((x) => !x.disabled && (x.commands ?? []).some((k) => k.command === command && k.url))
    if (!a) throw new OpenBaseError(404, 'not_found', `No app answers ${command}`)
    if (input.parent) {
      const p = (await ctx.db.collection('messages').get(input.parent).catch(() => null)) as unknown as MessageRecord | null
      if (!p || p.channel !== c.id) throw new OpenBaseError(404, 'not_found', 'No such thread in this conversation')
    }
    await record(ctx, a, 'command', c.id, { command, text: (input.text ?? '').trim(), ...(input.parent ? { parent: input.parent } : {}) }, true)
    return { app: a.name, command }
  },
)

function validPick(control: Control, value: string | string[] | null | undefined): string | string[] | null {
  const one = Array.isArray(value) ? value[0] : value
  if (control.type === 'button') return control.value ?? null
  if (control.type === 'checkboxes') {
    const many = (Array.isArray(value) ? value : value ? [value] : []).filter((v) => control.options?.some((o) => o.value === v))
    return many
  }
  if (control.type === 'static_select' || control.type === 'overflow' || control.type === 'radio_buttons') {
    if (!one || !control.options?.some((o) => o.value === one)) throw new OpenBaseError(400, 'invalid', 'Choose one of the options')
    return one
  }
  if (control.type === 'datepicker' && one && !/^\d{4}-\d{2}-\d{2}$/.test(one)) throw new OpenBaseError(400, 'invalid', 'A date as YYYY-MM-DD')
  if (control.type === 'timepicker' && one && !/^\d{2}:\d{2}$/.test(one)) throw new OpenBaseError(400, 'invalid', 'A time as HH:MM')
  return one ? one.slice(0, 200) : null
}

const slackAction = defineAction(
  app,
  {
    description: 'A click or choice on a button, menu or date of a Slack app, in a message, in a message only the person sees, or in a form',
    effect: 'write',
    input: {
      message: f.string({ maxLength: 64 }),
      ephemeral: f.string({ maxLength: 64 }),
      view: f.string({ maxLength: 64 }),
      blockId: f.string({ required: true, maxLength: 255 }),
      actionId: f.string({ required: true, maxLength: 255 }),
      value: f.json<string | string[] | null>({ description: 'What the person chose: the value of a button or option, a list for several options, a date as YYYY-MM-DD, a time as HH:mm, or null' }),
      values: f.json<Record<string, string | string[] | null>>({ description: 'For a form: what the person entered so far, by action id' }),
    },
  },
  async (input, ctx) => {
    let a: SlackAppRecord
    let channel: string | null = null
    let blocks: unknown
    let container: Record<string, unknown>
    if (input.message) {
      const m = (await ctx.db.collection('messages').get(input.message).catch(() => null)) as unknown as MessageRecord | null
      if (!m || m.deleted || !m.app) throw new OpenBaseError(404, 'not_found', 'No such message of an app')
      const c = await channelFor(ctx, m.channel)
      await requireMember(ctx, c)
      a = await appFor(ctx, m.app)
      channel = c.id
      blocks = m.blocks
      container = { type: 'message', message: m.id }
    } else if (input.ephemeral) {
      const e = (await ctx.db.collection('ephemerals').get(input.ephemeral).catch(() => null)) as unknown as { id: string; person: string; app?: string | null; channel: string; blocks?: unknown } | null
      if (!e || e.person !== ctx.user.id) throw new OpenBaseError(404, 'not_found', 'No such message')
      a = await appFor(ctx, e.app)
      channel = e.channel
      blocks = e.blocks
      container = { type: 'ephemeral', ephemeral: e.id }
    } else if (input.view) {
      const v = (await ctx.db.collection('slackViews').get(input.view).catch(() => null)) as unknown as ViewRecord | null
      if (!v || v.person !== ctx.user.id || v.status === 'closed') throw new OpenBaseError(404, 'not_found', 'No such open form')
      a = await appFor(ctx, v.app)
      channel = v.channel ?? null
      blocks = v.view.blocks
      container = { type: 'view', view: v.id }
      if (input.values) await ctx.db.collection('slackViews').update(v.id, { values: input.values })
    } else {
      throw new OpenBaseError(400, 'invalid', 'Name the message, the message only you see, or the form')
    }
    if (!a.interactivityUrl) throw new OpenBaseError(409, 'conflict', 'The app takes no clicks')
    const fields = input.view ? viewFields(blocks).map((x) => ({ blockId: x.blockId, actionId: x.actionId, type: x.type, label: x.label, options: x.options }) as Control) : []
    const control = [...blockControls(blocks), ...fields].find((c) => c.blockId === input.blockId && c.actionId === input.actionId)
    if (!control) throw new OpenBaseError(404, 'not_found', 'The app no longer offers this')
    const value = validPick(control, input.value)
    await record(ctx, a, 'block_actions', channel, { container, blockId: control.blockId, actionId: control.actionId, value }, !input.view)
    return { ok: true }
  },
)

const slackSubmitView = defineAction(
  app,
  {
    description: 'Sends a form of a Slack app with what the person entered; the app may close it, show errors, or show the next step',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }), values: f.json<Record<string, string | string[] | null>>({ description: 'By action id of each field' }) },
  },
  async (input, ctx) => {
    const v = (await ctx.db.collection('slackViews').get(input.view).catch(() => null)) as unknown as ViewRecord | null
    if (!v || v.person !== ctx.user.id || v.status !== 'open') throw new OpenBaseError(409, 'conflict', 'The form is no longer open')
    const a = await appFor(ctx, v.app)
    if (!a.interactivityUrl) throw new OpenBaseError(409, 'conflict', 'The app takes no forms')
    const values = obj(input.values) as Record<string, string | string[] | null>
    const missing: Record<string, string> = {}
    const required = TEXT[await languageOf(ctx, ctx.user.id)].required
    for (const field of viewFields(v.view.blocks)) {
      const got = values[field.actionId]
      if (!field.optional && (got == null || got === '' || (Array.isArray(got) && !got.length))) missing[field.blockId] = required
    }
    if (Object.keys(missing).length) {
      await ctx.db.collection('slackViews').update(v.id, { values, errors: missing })
      return { ok: false, errors: missing }
    }
    await ctx.db.collection('slackViews').update(v.id, { values, errors: null, status: 'submitting', problem: null }, { expectedVersion: v.version })
    await record(ctx, a, 'view_submission', v.channel ?? null, { view: v.id }, false)
    return { ok: true, errors: null }
  },
)

const slackCloseView = defineAction(
  app,
  { description: 'Closes a form of a Slack app without sending it; the form below it, if any, shows again', effect: 'write', input: { view: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const v = (await ctx.db.collection('slackViews').get(input.view).catch(() => null)) as unknown as ViewRecord | null
    if (!v || v.person !== ctx.user.id || v.status === 'closed') return { closed: false }
    await ctx.db.collection('slackViews').update(v.id, { status: 'closed' })
    if (v.view.notify_on_close === true) {
      const a = v.app ? ((await ctx.db.collection('slackApps').get(v.app).catch(() => null)) as unknown as SlackAppRecord | null) : null
      if (a && !a.disabled && a.interactivityUrl) await record(ctx, a, 'view_closed', v.channel ?? null, { view: v.id }, false)
    }
    return { closed: true }
  },
)

const dismissEphemeral = defineAction(
  app,
  { description: 'Takes away an answer of a Slack app that only the person sees', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const e = (await ctx.db.collection('ephemerals').get(input.id).catch(() => null)) as unknown as { person: string } | null
    if (!e || e.person !== ctx.user.id) return { removed: false }
    await ctx.db.collection('ephemerals').delete(input.id)
    return { removed: true }
  },
)

/* ---------- Answers of the app ---------- */

type Ephemeral = { id: string; person: string; channel: string; parent?: string | null; app?: string | null }

async function asCaller(ctx: Ctx, a: SlackAppRecord): Promise<Caller> {
  return callerFor(ctx, a, await allApps(ctx))
}

async function ephemeral(ctx: Ctx, it: Interaction, a: SlackAppRecord, content: { text: string; blocks: SlackBlocks | null }, parent: string | null): Promise<void> {
  if (!it.channel) return
  await ctx.db.collection('ephemerals').insert({ person: it.person, channel: it.channel, app: a.id, text: content.text, ...(content.blocks ? { blocks: content.blocks } : {}), ...(parent ? { parent } : {}), ts: tsFor(new Date().toISOString(), newSlackId('V')) })
}

async function original(ctx: Ctx, it: Interaction): Promise<{ message?: MessageRecord; ephemeral?: Ephemeral }> {
  const container = obj(obj(it.input).container)
  if (container.type === 'message') return { message: ((await ctx.db.collection('messages').get(str(container.message)).catch(() => null)) as unknown as MessageRecord | null) ?? undefined }
  if (container.type === 'ephemeral') return { ephemeral: ((await ctx.db.collection('ephemerals').get(str(container.ephemeral)).catch(() => null)) as unknown as Ephemeral | null) ?? undefined }
  return {}
}

/** What an app sends to a response address, or answers a command with: a message for the conversation or for the person alone, or a change of the original. */
export async function applyResponse(ctx: Ctx, it: Interaction, a: SlackAppRecord, body: Record<string, unknown>): Promise<void> {
  const caller = await asCaller(ctx, a)
  const { message, ephemeral: own } = await original(ctx, it)
  if (body.delete_original === true || body.delete_original === 'true') {
    if (message && message.app === a.id && !message.deleted) await ctx.db.collection('messages').update(message.id, { deleted: true, text: '', blocks: null, reactions: {}, mentions: [], pinned: false })
    if (own) await ctx.db.collection('ephemerals').delete(own.id)
    return
  }
  let content: { text: string; blocks: SlackBlocks | null; everyone: boolean }
  try {
    content = await contentOf(ctx, caller, body)
  } catch (err) {
    if (err instanceof SlackError) return
    throw err
  }
  if (body.replace_original === true || body.replace_original === 'true') {
    if (message && message.app === a.id && !message.deleted) {
      await ctx.db.collection('messages').update(message.id, { text: content.text, blocks: content.blocks, edited: true })
      return
    }
    if (own) {
      await ctx.db.collection('ephemerals').update(own.id, { text: content.text, blocks: content.blocks })
      return
    }
  }
  const input = obj(it.input)
  const parentId = str(input.parent) || (message ? message.parent ?? null : own?.parent ?? null) || null
  if (body.response_type === 'in_channel' && it.channel) {
    const c = (await ctx.db.collection('channels').get(it.channel).catch(() => null)) as unknown as ChannelRecord | null
    if (!c || c.archived) return
    const threadTs = str(body.thread_ts)
    const parent = threadTs ? await rootByTs(ctx, c, threadTs).catch(() => null) : parentId ? ((await ctx.db.collection('messages').get(parentId).catch(() => null)) as unknown as MessageRecord | null) : null
    await insertAppMessage(ctx, caller, c, content, parent)
    return
  }
  await ephemeral(ctx, it, a, content, parentId)
}

const slackRespond = defineAction(
  app,
  {
    description: 'Where a Slack app answers a command or click later (its response_url): a message for the conversation, for the person alone, or a change of the original',
    effect: 'write',
    hook: true,
    input: { target: f.string({ required: true, maxLength: 200 }), payload: f.json({ description: 'Slack response: { text, blocks, response_type, replace_original, delete_original, thread_ts }' }) },
  },
  async (input, ctx) => {
    if (!input.target.startsWith(RESPONSE_TARGET)) throw new OpenBaseError(404, 'not_found', 'Unknown address')
    const triggerId = input.target.slice(RESPONSE_TARGET.length)
    const it = ((await ctx.db.collection('slackInteractions').list({ where: { triggerId }, limit: 1 }))[0] as unknown as Interaction | undefined) ?? null
    if (!it || Date.parse(it.createdAt) < Date.now() - RESPONSE_MINUTES * 60_000) throw new OpenBaseError(404, 'not_found', 'The address expired')
    const a = await appFor(ctx, it.app)
    await applyResponse(ctx, it, a, obj(input.payload))
    return { ok: true }
  },
)

/* ---------- Sending to the app ---------- */

async function userOf(ctx: Ctx, caller: Caller, person: string): Promise<Record<string, unknown>> {
  const id = (await slackUserIds(ctx, [person])).get(person) ?? null
  const p = await ctx.people.get(person).catch(() => null)
  const name = (p?.name ?? '').toLowerCase().replace(/[^a-z0-9._-]+/g, '.')
  return { id, username: name, name, team_id: caller.team }
}

export function viewObject(caller: Caller, v: ViewRecord): Record<string, unknown> {
  const fields = viewFields(v.view.blocks)
  const values: Record<string, Record<string, unknown>> = {}
  const entered = obj(v.values)
  for (const field of fields) {
    const raw = entered[field.actionId] as string | string[] | null | undefined
    ;(values[field.blockId] ??= {})[field.actionId] = valueOf(field.type, raw === undefined ? field.initial : raw, field.options)
  }
  return {
    id: v.viewId,
    team_id: caller.team,
    type: 'modal',
    title: v.view.title ?? null,
    submit: v.view.submit ?? null,
    close: v.view.close ?? null,
    blocks: v.view.blocks ?? [],
    private_metadata: str(v.view.private_metadata),
    callback_id: str(v.view.callback_id),
    external_id: v.externalId ?? '',
    state: { values },
    hash: v.hash,
    clear_on_close: v.view.clear_on_close === true,
    notify_on_close: v.view.notify_on_close === true,
    root_view_id: v.rootViewId,
    previous_view_id: v.previousViewId ?? null,
    app_id: caller.app.appId,
    app_installed_team_id: caller.team,
    bot_id: caller.app.botId,
  }
}

async function commandBody(ctx: Ctx, caller: Caller, it: Interaction): Promise<string> {
  const input = obj(it.input)
  const c = it.channel ? ((await ctx.db.collection('channels').get(it.channel).catch(() => null)) as unknown as ChannelRecord | null) : null
  const user = await userOf(ctx, caller, it.person)
  const ids = await slackUserIds(ctx, [...str(input.text).matchAll(/\(person:([^)\s]+)\)/g)].map((m) => m[1]!))
  const host = new URL(caller.base).host
  const form = {
    token: '',
    team_id: caller.team,
    team_domain: host.split('.')[0] ?? host,
    channel_id: c ? await channelSlackId(ctx, c) : '',
    channel_name: c ? (c.kind === 'channel' ? c.name ?? '' : 'directmessage') : '',
    user_id: String(user.id ?? ''),
    user_name: String(user.name ?? ''),
    command: str(input.command),
    text: toMrkdwn(str(input.text), (p) => ids.get(p)),
    api_app_id: caller.app.appId,
    is_enterprise_install: 'false',
    response_url: it.responseUrl ?? '',
    trigger_id: it.triggerId ?? '',
  }
  return new URLSearchParams(form).toString()
}

async function actionsBody(ctx: Ctx, caller: Caller, it: Interaction): Promise<Record<string, unknown>> {
  const input = obj(it.input)
  const container = obj(input.container)
  const user = await userOf(ctx, caller, it.person)
  const host = new URL(caller.base).host
  const c = it.channel ? ((await ctx.db.collection('channels').get(it.channel).catch(() => null)) as unknown as ChannelRecord | null) : null
  const channel = c ? { id: await channelSlackId(ctx, c), name: c.kind === 'channel' ? c.name ?? '' : 'directmessage' } : null
  const value = input.value as string | string[] | null
  let blocks: unknown = []
  const out: Record<string, unknown> = {
    type: 'block_actions',
    user,
    api_app_id: caller.app.appId,
    token: '',
    trigger_id: it.triggerId ?? '',
    team: { id: caller.team, domain: host.split('.')[0] ?? host },
    is_enterprise_install: false,
    enterprise: null,
    ...(channel ? { channel } : {}),
    ...(it.responseUrl ? { response_url: it.responseUrl } : {}),
  }
  if (container.type === 'message') {
    const m = (await ctx.db.collection('messages').get(str(container.message)).catch(() => null)) as unknown as MessageRecord | null
    if (m) {
      blocks = m.blocks
      const ts = await messageTs(ctx, m)
      out.container = { type: 'message', message_ts: ts, channel_id: channel?.id ?? '', is_ephemeral: false }
      out.message = await messageObject(ctx, caller, m, await idsFor(ctx, [m]))
    }
  } else if (container.type === 'ephemeral') {
    const e = (await ctx.db.collection('ephemerals').get(str(container.ephemeral)).catch(() => null)) as unknown as { ts?: string; blocks?: unknown } | null
    blocks = e?.blocks
    out.container = { type: 'message', message_ts: e?.ts ?? '', channel_id: channel?.id ?? '', is_ephemeral: true }
  } else if (container.type === 'view') {
    const v = (await ctx.db.collection('slackViews').get(str(container.view)).catch(() => null)) as unknown as ViewRecord | null
    if (v) {
      blocks = v.view.blocks
      const view = viewObject(caller, v)
      out.container = { type: 'view', view_id: v.viewId }
      out.view = view
      out.state = view.state
    }
  }
  const fields = viewFields(blocks)
  const control = blockControls(blocks).find((x) => x.blockId === input.blockId && x.actionId === input.actionId)
  const field = fields.find((x) => x.blockId === input.blockId && x.actionId === input.actionId)
  const type = control?.type ?? field?.type ?? 'button'
  const picked = type === 'button' ? (value == null ? {} : { value }) : (({ type: _t, ...rest }) => rest)(valueOf(type, value, control?.options ?? field?.options ?? []))
  out.actions = [
    {
      type,
      action_id: input.actionId,
      block_id: input.blockId,
      action_ts: tsFor(it.createdAt, it.id),
      ...(control?.label ? { text: { type: 'plain_text', text: control.label, emoji: true } } : {}),
      ...picked,
    },
  ]
  return out
}

async function viewBody(ctx: Ctx, caller: Caller, it: Interaction, type: 'view_submission' | 'view_closed'): Promise<Record<string, unknown> | null> {
  const v = (await ctx.db.collection('slackViews').get(str(obj(it.input).view)).catch(() => null)) as unknown as ViewRecord | null
  if (!v) return null
  const host = new URL(caller.base).host
  return {
    type,
    team: { id: caller.team, domain: host.split('.')[0] ?? host },
    user: await userOf(ctx, caller, it.person),
    api_app_id: caller.app.appId,
    token: '',
    trigger_id: it.triggerId ?? '',
    view: viewObject(caller, v),
    ...(type === 'view_submission' ? { response_urls: [] } : { is_cleared: false }),
    is_enterprise_install: false,
  }
}

async function closeStack(ctx: Ctx, v: ViewRecord, all: boolean): Promise<void> {
  if (!all) {
    await ctx.db.collection('slackViews').update(v.id, { status: 'closed' })
    return
  }
  const stack = (await ctx.db.collection('slackViews').list({ where: { rootViewId: v.rootViewId }, limit: 50 })) as unknown as ViewRecord[]
  for (const x of stack) if (x.status !== 'closed') await ctx.db.collection('slackViews').update(x.id, { status: 'closed' })
}

/** A form the app sends, checked as Slack checks it. */
export function cleanView(raw: unknown): Record<string, unknown> {
  const v = obj(raw)
  const issues: string[] = []
  if (v.type !== 'modal') issues.push('view.type must be modal')
  const title = obj(v.title)
  if (!str(title.text) || str(title.text).length > 24) issues.push('view.title: plain_text of at most 24 characters')
  if (!Array.isArray(v.blocks) || v.blocks.length > 100) issues.push('view.blocks: at most 100 blocks')
  if (JSON.stringify(v).length > 100_000) issues.push('view: at most 100 KB')
  if (issues.length) throw new SlackError('invalid_arguments', { response_metadata: { messages: issues.map((i) => `[ERROR] ${i}`) } })
  return { type: 'modal', title: v.title, ...(v.submit ? { submit: v.submit } : {}), ...(v.close ? { close: v.close } : {}), blocks: v.blocks, private_metadata: str(v.private_metadata).slice(0, 3000), callback_id: str(v.callback_id).slice(0, 255), clear_on_close: v.clear_on_close === true, notify_on_close: v.notify_on_close === true }
}

export async function openView(ctx: Ctx, caller: Caller, it: Interaction, view: Record<string, unknown>, externalId: string, on: ViewRecord | null): Promise<ViewRecord> {
  const viewId = newSlackId('V')
  return (await ctx.db.collection('slackViews').insert({
    person: it.person,
    app: caller.app.id,
    ...(it.channel ? { channel: it.channel } : {}),
    viewId,
    rootViewId: on?.rootViewId ?? viewId,
    ...(on ? { previousViewId: on.viewId } : {}),
    ...(externalId ? { externalId } : {}),
    hash: newHash(),
    view,
    status: 'open',
  })) as unknown as ViewRecord
}

async function viewAnswer(ctx: Ctx, caller: Caller, it: Interaction, v: ViewRecord, body: Record<string, unknown>): Promise<void> {
  const action = str(body.response_action)
  if (action === 'errors') {
    const errors = Object.fromEntries(Object.entries(obj(body.errors)).map(([k, m]) => [k.slice(0, 255), str(m).slice(0, 300)]))
    await ctx.db.collection('slackViews').update(v.id, { status: 'open', errors })
    return
  }
  if (action === 'update' || action === 'push') {
    let view: Record<string, unknown>
    try {
      view = cleanView(body.view)
    } catch {
      await ctx.db.collection('slackViews').update(v.id, { status: 'open', problem: 'The app answered with a form that cannot be shown' })
      return
    }
    if (action === 'update') await ctx.db.collection('slackViews').update(v.id, { status: 'open', view, hash: newHash(), errors: null, values: null })
    else {
      await ctx.db.collection('slackViews').update(v.id, { status: 'open', errors: null })
      await openView(ctx, caller, it, view, '', v)
    }
    return
  }
  await closeStack(ctx, v, action === 'clear')
}

async function failed(ctx: Ctx, it: Interaction, a: SlackAppRecord, problem: string): Promise<void> {
  await ctx.db.collection('slackInteractions').update(it.id, { status: 'failed', problem: problem.slice(0, 300) })
  const input = obj(it.input)
  if (it.kind === 'view_submission' || it.kind === 'block_actions') {
    const view = str(obj(input.container).view) || str(input.view)
    if (view) {
      await ctx.db.collection('slackViews').update(view, { status: 'open', problem: `${a.name}: ${problem}` }).catch(() => undefined)
      return
    }
  }
  if (it.kind === 'view_closed' || !it.channel) return
  const x = TEXT[await languageOf(ctx, it.person)]
  const what = it.kind === 'command' ? `${x.open}${str(input.command)}${x.close}` : x.theAction
  await ctx.db.collection('ephemerals').insert({ person: it.person, channel: it.channel, app: a.id, text: x.notArrived(what, problem), ...(str(input.parent) ? { parent: str(input.parent) } : {}) })
}

function parsed(body: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(body) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function viewParam(p: Record<string, unknown>): Record<string, unknown> {
  const raw = p.view
  if (typeof raw === 'string') {
    const v = parsed(raw)
    if (!v) throw new SlackError('invalid_arguments', { response_metadata: { messages: ['[ERROR] view: JSON'] } })
    return v
  }
  return obj(raw)
}

/** `views.open` and `views.push`: a form for the person whose command or click gave the app this trigger id. */
export async function viewsOpen(ctx: Ctx, caller: Caller, p: Record<string, unknown>, push: boolean): Promise<Record<string, unknown>> {
  const triggerId = str(p.trigger_id).slice(0, 80)
  if (!triggerId) throw new SlackError('invalid_trigger_id')
  const raw = viewParam(p)
  const view = cleanView(raw)
  const it = ((await ctx.db.collection('slackInteractions').list({ where: { triggerId }, limit: 1 }))[0] as unknown as Interaction | undefined) ?? null
  if (!it || it.app !== caller.app.id) throw new SlackError('invalid_trigger_id')
  if (it.triggerUsed || Date.parse(it.createdAt) < Date.now() - TRIGGER_SECONDS * 1000) throw new SlackError('expired_trigger_id')
  await ctx.db.collection('slackInteractions').update(it.id, { triggerUsed: true })
  let on: ViewRecord | null = null
  if (push) {
    const input = obj(it.input)
    const from = str(obj(input.container).view) || str(input.view)
    on = from ? ((await ctx.db.collection('slackViews').get(from).catch(() => null)) as unknown as ViewRecord | null) : null
    if (!on || on.status === 'closed') throw new SlackError('push_limit_reached')
    const depth = ((await ctx.db.collection('slackViews').list({ where: { rootViewId: on.rootViewId, status: 'open' }, limit: 10 })) as unknown[]).length
    if (depth >= 3) throw new SlackError('push_limit_reached')
  }
  const v = await openView(ctx, caller, it, view, str(raw.external_id).slice(0, 255), on)
  return { view: viewObject(caller, v) }
}

/** `views.update`: changes an open form, by view id or the app's own id; a hash that no longer matches is refused. */
export async function viewsUpdate(ctx: Ctx, caller: Caller, p: Record<string, unknown>): Promise<Record<string, unknown>> {
  const raw = viewParam(p)
  const view = cleanView(raw)
  const viewId = str(p.view_id).slice(0, 20)
  const externalId = str(p.external_id).slice(0, 255)
  if (!viewId && !externalId) throw new SlackError('invalid_arguments', { response_metadata: { messages: ['[ERROR] view_id or external_id'] } })
  const found = ((await ctx.db.collection('slackViews').list({ where: viewId ? { viewId } : { externalId, app: caller.app.id }, limit: 1 }))[0] as unknown as ViewRecord | undefined) ?? null
  if (!found || found.app !== caller.app.id || found.status === 'closed') throw new SlackError('not_found')
  if (str(p.hash) && str(p.hash) !== found.hash) throw new SlackError('hash_conflict')
  const v = (await ctx.db.collection('slackViews').update(found.id, { view, hash: newHash(), errors: null, ...(externalId && !found.externalId ? { externalId } : {}) })) as unknown as ViewRecord
  return { view: viewObject(caller, v) }
}

const interacted = defineTrigger(
  app,
  { on: { collection: 'slackInteractions', event: 'created' }, as: 'app', description: 'Sends a slash command, click or form to its Slack app, signed as Slack signs, and shows what the app answers' },
  async (e, ctx) => {
    if (e.kind !== 'record') return
    const it = (await ctx.db.collection('slackInteractions').get(e.recordId).catch(() => null)) as unknown as Interaction | null
    if (!it || it.status !== 'waiting') return
    const a = it.app ? ((await ctx.db.collection('slackApps').get(it.app).catch(() => null)) as unknown as SlackAppRecord | null) : null
    if (!a || a.disabled) return failed(ctx, it, a ?? ({ name: 'App' } as SlackAppRecord), 'the app is switched off')
    const caller = await asCaller(ctx, a)
    let url: string
    let body: string
    let type: string
    if (it.kind === 'command') {
      url = (await commandsOf(ctx, a.id)).find((k) => k.command === str(obj(it.input).command))?.url ?? ''
      body = await commandBody(ctx, caller, it)
      type = 'application/x-www-form-urlencoded'
    } else {
      url = a.interactivityUrl ?? ''
      const payload = it.kind === 'block_actions' ? await actionsBody(ctx, caller, it) : await viewBody(ctx, caller, it, it.kind)
      if (!payload) return
      body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString()
      type = 'application/x-www-form-urlencoded'
    }
    if (!url) return failed(ctx, it, a, 'the app has no address for it')
    let res: Awaited<ReturnType<typeof sendSigned>>
    try {
      res = await sendSigned(ctx, a, url, body, type)
    } catch (err) {
      const problem = err instanceof OpenBaseError && err.code === 'forbidden' ? 'its address is not approved yet' : err instanceof OpenBaseError && err.code === 'unavailable' ? 'the app did not answer in time' : 'the app could not be reached'
      return failed(ctx, it, a, problem)
    }
    if (res.status < 200 || res.status >= 300) return failed(ctx, it, a, `the app answered ${res.status}`)
    await ctx.db.collection('slackInteractions').update(it.id, { status: 'sent' })
    const text = res.body.trim()
    const json = text ? parsed(text) : null
    if (it.kind === 'command') {
      if (json) await applyResponse(ctx, it, a, json)
      else if (text) await applyResponse(ctx, it, a, { text })
      return
    }
    if (it.kind === 'view_submission') {
      const v = (await ctx.db.collection('slackViews').get(str(obj(it.input).view)).catch(() => null)) as unknown as ViewRecord | null
      if (v) await viewAnswer(ctx, caller, it, v, json ?? {})
    }
  },
)

const hookExpired = defineTrigger(
  app,
  { on: { timer: true }, as: 'actor', description: 'Closes the address a Slack app answers a command or click at, 30 minutes after' },
  async (e, ctx) => {
    if (e.kind !== 'timer') return
    const hook = str(obj(e.data).hook)
    if (hook) await ctx.hooks.revoke(hook).catch(() => undefined)
  },
)

export const slackInteractiveActions = { slackCommand, slackAction, slackSubmitView, slackCloseView, dismissEphemeral, slackRespond }
/** The forms of a removed app can no longer be sent; they close for the people who had them open. */
const appRemoved = defineTrigger(
  app,
  { on: { collection: 'slackApps', event: 'deleted' }, as: 'app', description: 'Closes the open forms of a Slack app that was removed' },
  async (e, ctx) => {
    if (e.kind !== 'record') return
    for (;;) {
      const open = (await ctx.db.collection('slackViews').list({ where: { app: null, status: 'open' }, limit: 100 })) as unknown as ViewRecord[]
      if (!open.length) break
      for (const v of open) await ctx.db.collection('slackViews').update(v.id, { status: 'closed' })
    }
  },
)

export const slackInteractiveTriggers = { slackInteracted: interacted, [EXPIRE_TRIGGER]: hookExpired, slackAppRemoved: appRemoved }
