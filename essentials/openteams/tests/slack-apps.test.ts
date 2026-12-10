import { describe, expect, it } from 'vitest'
import { createApiTestClient, createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { toMrkdwn, type MessageRecord, type SlackAppAdmin, type SlackAppRow } from '../shared/teams'

type Failure = { status?: number; code?: string; message?: string; issues?: string[] }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const admin = () => createTestClient(app, { as: 'admin' })
const colleague = () => createTestClient(app, { as: 'colleague' })
const employee = () => createTestClient(app, { as: 'employee' })
const COLLEAGUE = TEST_PEOPLE.colleague.id

const unique = (base: string) => `${base}-${Math.random().toString(36).slice(2, 8)}`
// Slack's documented example signing secret, split so the publish check does not take it for a real one.
const SECRET = ['8f742231b10e8888', 'abcd99yyyzzz85a5'].join('')

function manifest(name: string, opts: { scopes?: string[]; events?: string[]; host?: string; socket?: boolean } = {}): string {
  const host = opts.host ?? `${name.toLowerCase()}.bots.example`
  return [
    'display_information:',
    `  name: ${name}`,
    '  description: Hilft beim Deployen',
    '  background_color: "#123456"',
    'features:',
    '  bot_user:',
    `    display_name: ${name}`,
    '  slash_commands:',
    '    - command: /deploy',
    `      url: https://${host}/slack/events`,
    '      description: Startet ein Deployment',
    '      usage_hint: "[service]"',
    'oauth_config:',
    '  scopes:',
    '    bot:',
    ...(opts.scopes ?? ['chat:write', 'channels:read', 'channels:history', 'groups:read', 'groups:history', 'users:read', 'reactions:read', 'reactions:write', 'channels:join', 'im:write', 'im:read', 'im:history']).map((s) => `      - ${s}`),
    'settings:',
    '  event_subscriptions:',
    `    request_url: https://${host}/slack/events`,
    '    bot_events:',
    ...(opts.events ?? ['app_mention', 'message.channels']).map((e) => `      - ${e}`),
    '  interactivity:',
    '    is_enabled: true',
    `    request_url: https://${host}/slack/events`,
    `  socket_mode_enabled: ${opts.socket ? 'true' : 'false'}`,
  ].join('\n')
}

type Added = { app: SlackAppAdmin; token: string; apiBase: string }

async function addApp(name = unique('Deploy'), opts: Parameters<typeof manifest>[1] = {}): Promise<Added> {
  return admin().action<Added>('addSlackApp', { manifest: manifest(name, opts), signingSecret: SECRET })
}

type SlackAnswer = Record<string, unknown> & { ok: boolean; error?: string }

/** Calls the Slack Web API of Teams as a Slack client does: JSON or a form, the bot token as bearer. */
/**
 * A revoked token is turned away by the platform (401), or, while the
 * platform still knows the key for a few seconds, by Teams as Slack does.
 */
async function refused(token: string): Promise<boolean> {
  const r = await slack(token, 'auth.test').catch(() => ({ status: 401, ok: false, error: 'invalid_auth' }))
  return r.status === 401 || (r.ok === false && r.error === 'invalid_auth')
}

async function slack(token: string, method: string, args: Record<string, unknown> = {}, form = false): Promise<SlackAnswer & { status: number }> {
  const body = form ? new URLSearchParams(Object.entries(args).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])).toString() : JSON.stringify(args)
  const res = await createApiTestClient({ key: token }).endpoint('slack', `/${method}`, {
    body,
    headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8' },
  })
  return { status: res.status, ...((await res.json()) as SlackAnswer) }
}

async function newChannel(opts: { public?: boolean; members?: string[] } = {}) {
  return admin().action<{ id: string; name: string }>('createChannel', { name: unique('bots'), public: opts.public ?? true, members: opts.members ?? [] })
}

describe('Slack apps', () => {
  it('[S34] an admin adds a Slack app from its manifest: the token is shown once, the secret stays with admins and the app', async () => {
    const added = await addApp('Deployer')
    expect(added.token).toBeTruthy()
    expect(added.apiBase).toMatch(/\/api\/endpoints\/slack\/$/)
    expect(added.app).toMatchObject({ name: 'Deployer', color: '#123456', events: ['app_mention', 'message.channels'], commands: [{ command: '/deploy', usageHint: '[service]' }] })
    expect(added.app.botUser).toMatch(/^U[A-Z0-9]{10}$/)
    expect(added.app.origins).toEqual([{ origin: 'https://deployer.bots.example', status: 'pending' }])

    const seen = await colleague().action<SlackAppRow[]>('slackAppList', {})
    const row = seen.find((a) => a.id === added.app.id)!
    expect(row).toMatchObject({ name: 'Deployer', commands: [{ command: '/deploy', url: '' }] })
    expect(JSON.stringify(seen)).not.toContain(SECRET)
    expect(await colleague().collection('slackSecrets').list({})).toEqual([])
    expect((await failure(colleague().action('slackAppsAdmin', {}))).status).toBe(403)
    expect((await failure(colleague().action('addSlackApp', { manifest: manifest('Nope'), signingSecret: SECRET }))).status).toBe(403)

    const listed = await admin().action<{ apps: SlackAppAdmin[] }>('slackAppsAdmin', {})
    expect(listed.apps.find((a) => a.id === added.app.id)).toMatchObject({ scopes: expect.arrayContaining(['chat:write']), channels: 0 })
  })

  it('[S35] a manifest in Socket Mode or without a name is refused with what to change', async () => {
    const socket = await failure(admin().action('addSlackApp', { manifest: manifest('Sock', { socket: true }), signingSecret: SECRET }))
    expect(socket.status).toBe(400)
    expect(socket.issues?.join(' ')).toMatch(/socket_mode_enabled/)
    const json = await failure(admin().action('addSlackApp', { manifest: '{"display_information":{}}', signingSecret: SECRET }))
    expect(json.issues?.join(' ')).toMatch(/needs a name/)
    expect((await failure(admin().action('addSlackApp', { manifest: manifest('Short'), signingSecret: 'kurz' }))).status).toBe(400)
  })

  it('[S36] the bot token works with the Slack Web API, as JSON and as a form, and answers errors as Slack does', async () => {
    const { app: a, token } = await addApp()
    const auth = await slack(token, 'auth.test')
    expect(auth).toMatchObject({ status: 200, ok: true, user_id: a.botUser, bot_id: a.botId, app_id: a.appId })
    expect(auth.team_id).toMatch(/^T/)
    expect(await slack(token, 'auth.test', {}, true)).toMatchObject({ ok: true, user_id: a.botUser })
    expect(await slack(token, 'nope.method')).toMatchObject({ status: 200, ok: false, error: 'unknown_method' })
    expect(await slack(token, 'chat.postMessage', { text: 'ohne Kanal' })).toMatchObject({ ok: false, error: 'channel_not_found' })
    const request = { method: 'POST', path: '/auth.test', query: '', headers: {}, body: '' }
    expect((await failure(colleague().action('slackApi', { request }))).status).toBe(403)
  })

  it('[S37] an app reads and writes only in conversations it was added to', async () => {
    const [{ app: a, token }, other, c] = await Promise.all([addApp(), addApp(), newChannel({ members: [COLLEAGUE] })])
    const listed = await slack(token, 'conversations.list', { types: 'public_channel' })
    const found = (listed.channels as { id: string; name: string; is_member: boolean }[]).find((x) => x.name === c.name)!
    expect(found).toMatchObject({ is_member: false })
    const [post, read, outsider, users] = await Promise.all([
      slack(token, 'chat.postMessage', { channel: found.id, text: 'Hallo' }),
      slack(token, 'conversations.history', { channel: found.id }),
      failure(employee().action('inviteSlackApp', { channel: c.id, app: a.id })),
      slack(token, 'users.list'),
    ])
    expect(post).toMatchObject({ ok: false, error: 'not_in_channel' })
    expect(read).toMatchObject({ ok: false, error: 'not_in_channel' })
    expect(outsider.status).toBe(403)
    await colleague().action('inviteSlackApp', { channel: c.id, app: a.id })
    expect((await colleague().action<SlackAppRow[]>('channelApps', { channel: c.id })).map((x) => x.id)).toEqual([a.id])

    const colli = (users.members as { id: string; real_name: string; is_bot: boolean }[]).find((u) => u.real_name === TEST_PEOPLE.colleague.name)!
    expect(colli.id).toMatch(/^U/)
    expect((users.members as { id: string; is_bot: boolean }[]).find((u) => u.id === a.botUser)).toMatchObject({ is_bot: true })

    const posted = await slack(token, 'chat.postMessage', { channel: found.id, text: `Deploy *fertig* für <@${colli.id}>`, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Deploy *fertig*' } }] }, true)
    expect(posted).toMatchObject({ ok: true, channel: found.id, message: { bot_id: a.botId, user: a.botUser } })
    const ts = posted.ts as string
    expect(ts).toMatch(/^\d+\.\d{6}$/)
    const [m] = (await colleague().collection('messages').list({ where: { channel: c.id, ts } })) as unknown as MessageRecord[]
    expect(m).toMatchObject({ bot: a.name, app: a.id, text: `Deploy **fertig** für @[${TEST_PEOPLE.colleague.name}](person:${COLLEAGUE})`, mentions: [COLLEAGUE], blocks: [{ type: 'section' }] })

    const reply = await slack(token, 'chat.postMessage', { channel: found.id, text: 'Details im Thread', thread_ts: ts })
    expect(reply).toMatchObject({ ok: true, message: { thread_ts: ts } })
    await colleague().action('post', { channel: c.id, text: 'Danke!' })

    const history = await slack(token, 'conversations.history', { channel: found.id, limit: 10 })
    const texts = (history.messages as { text: string; ts: string; reply_count?: number }[])
    expect(texts[0]!.text).toBe('Danke!')
    expect(texts.find((x) => x.ts === ts)).toMatchObject({ reply_count: 1, text: `Deploy *fertig* für <@${colli.id}>` })
    const thread = await slack(token, 'conversations.replies', { channel: found.id, ts })
    expect((thread.messages as { text: string }[]).map((x) => x.text)).toEqual([`Deploy *fertig* für <@${colli.id}>`, 'Details im Thread'])

    expect(await slack(token, 'reactions.add', { channel: found.id, timestamp: ts, name: 'tada' })).toMatchObject({ ok: true })
    expect(await slack(token, 'reactions.add', { channel: found.id, timestamp: ts, name: 'tada' })).toMatchObject({ ok: false, error: 'already_reacted' })
    expect(await slack(token, 'reactions.get', { channel: found.id, timestamp: ts })).toMatchObject({ ok: true, message: { reactions: [{ name: 'tada', users: [a.botUser], count: 1 }] } })
    expect(await slack(token, 'reactions.remove', { channel: found.id, timestamp: ts, name: 'tada' })).toMatchObject({ ok: true })

    expect(await slack(token, 'chat.update', { channel: found.id, ts, text: 'Deploy erledigt' })).toMatchObject({ ok: true })
    expect(((await colleague().collection('messages').get(m!.id)) as unknown as MessageRecord)).toMatchObject({ text: 'Deploy erledigt', edited: true })
    const members = await slack(token, 'conversations.members', { channel: found.id })
    expect(members.members).toEqual(expect.arrayContaining([colli.id, a.botUser]))

    await colleague().action('inviteSlackApp', { channel: c.id, app: other.app.id })
    const [hijack, wipe] = await Promise.all([slack(other.token, 'chat.update', { channel: found.id, ts, text: 'gekapert' }), slack(other.token, 'chat.delete', { channel: found.id, ts })])
    expect(hijack).toMatchObject({ ok: false, error: 'cant_update_message' })
    expect(wipe).toMatchObject({ ok: false, error: 'cant_delete_message' })
    expect(await slack(token, 'chat.delete', { channel: found.id, ts })).toMatchObject({ ok: true })

    expect((await failure(employee().action('removeSlackAppFromChannel', { channel: c.id, app: a.id }))).status).toBe(403)
    expect(await colleague().action('removeSlackAppFromChannel', { channel: c.id, app: a.id })).toMatchObject({ removed: true })
    expect(await slack(token, 'chat.postMessage', { channel: found.id, text: 'Noch da?' })).toMatchObject({ ok: false, error: 'not_in_channel' })
  })

  it('[S38] an app without a scope is refused that method, and a private channel stays hidden until it is added', async () => {
    const { app: a, token } = await addApp(unique('Reader'), { scopes: ['channels:read'] })
    const c = await newChannel({ public: false, members: [COLLEAGUE] })
    await admin().action('post', { channel: c.id, text: 'Geheim' })
    expect(await slack(token, 'users.list')).toMatchObject({ ok: false, error: 'missing_scope', needed: 'users:read', provided: 'channels:read' })
    const hidden = await slack(token, 'conversations.list', { types: 'public_channel' })
    expect((hidden.channels as { name: string }[]).some((x) => x.name === c.name)).toBe(false)
    expect(await slack(token, 'conversations.list', { types: 'private_channel' })).toMatchObject({ ok: false, error: 'missing_scope', needed: 'groups:read' })
    await admin().action('inviteSlackApp', { channel: c.id, app: a.id })
    const general = (await slack(token, 'conversations.list', {})).channels as { id: string }[]
    expect(await slack(token, 'chat.postMessage', { channel: general[0]?.id ?? 'C0', text: 'x' })).toMatchObject({ ok: false, error: 'missing_scope', needed: 'chat:write' })
  })

  it('[S39] an app opens a direct message with a person, and joins public channels itself', async () => {
    const { app: a, token } = await addApp()
    const users = await slack(token, 'users.list')
    const emp = (users.members as { id: string; real_name: string }[]).find((u) => u.real_name === TEST_PEOPLE.employee.name)!
    const opened = await slack(token, 'conversations.open', { users: emp.id })
    expect(opened).toMatchObject({ ok: true, channel: { id: expect.stringMatching(/^D/) } })
    const dm = (opened.channel as { id: string }).id
    expect(await slack(token, 'chat.postMessage', { channel: dm, text: 'Hallo von der App' })).toMatchObject({ ok: true })
    expect((await slack(token, 'conversations.open', { users: emp.id })).channel).toMatchObject({ id: dm })
    const sidebar = await employee().action<{ direct: { name: string; people: string[] }[] }>('sidebar', {})
    expect(sidebar.direct.find((r) => r.name === a.name)).toMatchObject({ people: [] })
    const viaUser = await slack(token, 'chat.postMessage', { channel: emp.id, text: 'Direkt an die Person' })
    expect(viaUser).toMatchObject({ ok: true, channel: dm })

    const c = await newChannel()
    const listed = await slack(token, 'conversations.list', {})
    const found = (listed.channels as { id: string; name: string }[]).find((x) => x.name === c.name)!
    expect(await slack(token, 'conversations.join', { channel: found.id })).toMatchObject({ ok: true, channel: { is_member: true } })
    expect(await slack(token, 'chat.postMessage', { channel: found.id, text: 'Ich bin da' })).toMatchObject({ ok: true })
    expect(await slack(token, 'chat.postEphemeral', { channel: found.id, user: emp.id, text: 'Nur für dich' })).toMatchObject({ ok: false, error: 'user_not_in_channel' })
    await employee().action('joinChannel', { id: c.id })
    expect(await slack(token, 'chat.postEphemeral', { channel: found.id, user: emp.id, text: 'Nur für dich' })).toMatchObject({ ok: true })
    expect(((await employee().collection('ephemerals').list({ where: { channel: c.id } })) as { text: string }[]).map((e) => e.text)).toEqual(['Nur für dich'])
    expect(await colleague().collection('ephemerals').list({ where: { channel: c.id } })).toEqual([])
  })

  it('[S40] a switched-off app loses its token; a new token works again', async () => {
    const { app: a, token } = await addApp()
    expect(await slack(token, 'auth.test')).toMatchObject({ ok: true })
    await admin().action('disableSlackApp', { id: a.id })
    expect(await refused(token)).toBe(true)
    expect((await colleague().action<SlackAppRow[]>('slackAppList', {})).some((x) => x.id === a.id)).toBe(false)
    const { token: next } = await admin().action<{ token: string }>('newSlackToken', { id: a.id })
    expect(await slack(next, 'auth.test')).toMatchObject({ ok: true, user_id: a.botUser })
    await admin().action('removeSlackApp', { id: a.id })
    expect(await refused(next)).toBe(true)
  })

  it('[S50] an admin changes the manifest of an app and the token stays; the events address must answer the signed challenge', async () => {
    const { app: a, token } = await addApp()
    const host = `${unique('neu')}.bots.example`
    expect((await failure(colleague().action('updateSlackApp', { id: a.id, manifest: manifest('Fremd') }))).status).toBe(403)
    const changed = await admin().action<SlackAppAdmin>('updateSlackApp', { id: a.id, manifest: manifest('Umbenannt', { host }) })
    expect(changed).toMatchObject({ name: 'Umbenannt', eventsUrl: `https://${host}/slack/events`, commands: [{ command: '/deploy', url: `https://${host}/slack/events` }] })
    expect(changed.origins).toEqual([{ origin: `https://${host}`, status: 'pending' }])
    expect(await slack(token, 'auth.test')).toMatchObject({ ok: true, user_id: a.botUser })
    expect((await colleague().action<SlackAppRow[]>('slackAppList', {})).find((x) => x.id === a.id)).toMatchObject({ name: 'Umbenannt', commands: [{ command: '/deploy', url: '' }] })

    expect((await failure(colleague().action('verifySlackApp', { id: a.id }))).status).toBe(403)
    await admin().http.decide(`https://${host}`, 'approved')
    await admin().http.script([{ match: `POST https://${host}/slack/events`, status: 200, body: '{"challenge":"falsch"}' }], { reset: true })
    expect(await admin().action('verifySlackApp', { id: a.id })).toMatchObject({ ok: false, problem: expect.stringMatching(/without the challenge/) })
    expect((await admin().action<{ apps: SlackAppAdmin[] }>('slackAppsAdmin', {})).apps.find((x) => x.id === a.id)?.verifiedAt).toBeNull()
  })

  it('turns Markdown into mrkdwn for Slack apps', () => {
    const ids = new Map([['p1', 'U111']])
    expect(toMrkdwn('**fett** und *kursiv*, ~~weg~~ @[Ada](person:p1) @[Bob](person:p2) [Doku](https://x.example/a?b=1) a<b & c', (p) => ids.get(p))).toBe(
      '*fett* und _kursiv_, ~weg~ <@U111> @Bob <https://x.example/a?b=1|Doku> a&lt;b &amp; c',
    )
  })
})
