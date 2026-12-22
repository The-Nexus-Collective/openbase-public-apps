import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { SlackAppAdmin } from '../shared/teams'
import { slackSignature } from '../server/slack-apps'

const admin = () => createTestClient(app, { as: 'admin' })
const colleague = () => createTestClient(app, { as: 'colleague' })
const COLLEAGUE = TEST_PEOPLE.colleague.id

const unique = (base: string) => `${base}-${Math.random().toString(36).slice(2, 8)}`
// Slack's documented example signing secret, split so the publish check does not take it for a real one.
const SECRET = ['8f742231b10e8888', 'abcd99yyyzzz85a5'].join('')

type Delivery = { id: string; app: string; type: string; body: string; attempt: number; problem?: string | null; sweep?: boolean | null }
type Envelope = { type: string; api_app_id: string; team_id: string; event_id: string; authorizations: { user_id: string; is_bot: boolean }[]; event: Record<string, unknown> & { type: string } }

function manifest(name: string, host: string, events: string[], scopes: string[]): string {
  return JSON.stringify({
    display_information: { name },
    features: { bot_user: { display_name: name } },
    oauth_config: { scopes: { bot: scopes } },
    settings: { event_subscriptions: { request_url: `https://${host}/slack/events`, bot_events: events }, socket_mode_enabled: false },
  })
}

const ALL_SCOPES = ['chat:write', 'channels:read', 'channels:history', 'groups:read', 'groups:history', 'app_mentions:read', 'reactions:read', 'reactions:write']
const ALL_EVENTS = ['message.channels', 'message.groups', 'app_mention', 'reaction_added', 'reaction_removed', 'member_joined_channel', 'channel_created']

async function addApp(opts: { events?: string[]; scopes?: string[] } = {}): Promise<SlackAppAdmin & { host: string }> {
  const name = unique('Listener')
  const host = `${name.toLowerCase()}.bots.example`
  const added = await admin().action<{ app: SlackAppAdmin }>('addSlackApp', { manifest: manifest(name, host, opts.events ?? ALL_EVENTS, opts.scopes ?? ALL_SCOPES), signingSecret: SECRET })
  return { ...added.app, host }
}

async function deliveries(appId: string, settled = false): Promise<(Delivery & { envelope: Envelope })[]> {
  if (!settled) await admin().triggers.settle()
  const rows = (await admin().collection('slackDeliveries').list({ where: { app: appId }, limit: 200 })) as unknown as Delivery[]
  return rows.map((r) => ({ ...r, envelope: JSON.parse(r.body) as Envelope }))
}

const seen = new Set<string>()

/** The events queued for an app since the last look. */
async function events(appId: string, settled = false): Promise<Envelope['event'][]> {
  const fresh = (await deliveries(appId, settled)).filter((d) => !seen.has(d.id))
  for (const d of fresh) seen.add(d.id)
  return fresh.map((d) => d.envelope.event)
}

async function slackUserOf(person: string): Promise<string> {
  const [row] = (await admin().collection('slackUsers').list({ where: { person } })) as unknown as { slackId: string }[]
  return row!.slackId
}

async function channelWith(appId: string, members: string[] = [COLLEAGUE]) {
  const c = await admin().action<{ id: string; name: string }>('createChannel', { name: unique('events'), public: true, members })
  await admin().action('inviteSlackApp', { channel: c.id, app: appId })
  await admin().triggers.settle()
  const slackId = ((await admin().collection('channels').get(c.id)) as { slackId: string }).slackId
  return { ...c, slackId }
}

describe('Slack events', () => {
  it('signs as Slack signs (v0, HMAC-SHA256 over v0:timestamp:body)', async () => {
    const body =
      'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c'
    expect(await slackSignature(SECRET, 1531420618, body)).toBe('v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503')
  })

  it('[S41] a message in a channel goes to the apps there that subscribed, and an app named in it gets app_mention', async () => {
    const a = await addApp()
    const c = await channelWith(a.id)
    await events(a.id, true)

    await colleague().action('post', { channel: c.id, text: `Kannst du deployen, @${a.name}?` })
    const sent = (await deliveries(a.id)).filter((d) => !seen.has(d.id))
    const user = await slackUserOf(COLLEAGUE)
    expect(sent.map((d) => d.type).sort()).toEqual(['app_mention', 'message'])
    const message = sent.find((d) => d.type === 'message')!.envelope
    expect(message).toMatchObject({ type: 'event_callback', api_app_id: a.appId, authorizations: [{ user_id: a.botUser, is_bot: true }] })
    expect(message.team_id).toMatch(/^T/)
    expect(message.event_id).toMatch(/^Ev/)
    expect(message.event).toMatchObject({ type: 'message', channel: c.slackId, channel_type: 'channel', user, text: `Kannst du deployen, <@${a.botUser}>?` })
    expect(message.event.ts).toBe(message.event.event_ts)
    expect(sent.find((d) => d.type === 'app_mention')!.envelope.event).toMatchObject({ type: 'app_mention', channel: c.slackId, user })
  })

  it('[S41] an app gets no message it did not subscribe to or may not read, only the mention it asked for', async () => {
    const [quiet, blind] = await Promise.all([addApp({ events: ['app_mention'], scopes: ['app_mentions:read'] }), addApp({ scopes: ['chat:write'] })])
    const c = await channelWith(quiet.id)
    await admin().action('inviteSlackApp', { channel: c.id, app: blind.id })
    await admin().triggers.settle()
    await Promise.all([quiet, blind].map((x) => events(x.id, true)))

    await colleague().action('post', { channel: c.id, text: 'Hallo zusammen' })
    expect(await events(quiet.id)).toEqual([])
    await colleague().action('post', { channel: c.id, text: `@${quiet.name} hallo` })
    expect((await events(quiet.id)).map((e) => e.type)).toEqual(['app_mention'])
    expect(await events(blind.id, true)).toEqual([])
  })

  it('[S42] an app does not get its own messages; replies carry thread_ts', async () => {
    const a = await addApp()
    const c = await channelWith(a.id)
    await events(a.id)
    const root = await colleague().action<{ id: string }>('post', { channel: c.id, text: 'Frage' })
    await colleague().action('post', { channel: c.id, text: 'Antwort', parent: root.id })
    const got = (await events(a.id)).filter((e) => e.type === 'message')
    const first = got.find((e) => e.text === 'Frage')!
    expect(got.find((e) => e.text === 'Antwort')).toMatchObject({ thread_ts: first.ts })
  })

  it('[S43] a delivery the address does not take is tried again three times, then dropped; the admin sees why', async () => {
    const a = await addApp({ events: ['message.channels'], scopes: ['channels:history'] })
    const c = await channelWith(a.id)
    await colleague().action('post', { channel: c.id, text: 'Hallo' })
    const [waiting] = await deliveries(a.id)
    expect(waiting).toMatchObject({ type: 'message', attempt: 2, problem: expect.stringMatching(/not approved/) })
    expect((await admin().action<{ apps: SlackAppAdmin[] }>('slackAppsAdmin', {})).apps.find((x) => x.id === a.id)).toMatchObject({ problem: expect.stringMatching(/not approved/), pending: 1 })

    await admin().http.decide(`https://${a.host}`, 'approved')
    await admin().http.script([{ match: `POST https://${a.host}/slack/events`, status: 200, body: '' }], { reset: true })
    await admin().triggers.fire('slackDelivered', `slack:${waiting!.id}:2`)
    expect(await deliveries(a.id)).toEqual([])
    expect((await admin().action<{ apps: SlackAppAdmin[] }>('slackAppsAdmin', {})).apps.find((x) => x.id === a.id)).toMatchObject({ problem: null, pending: 0 })

    await admin().http.script(
      [
        { match: `POST https://${a.host}/slack/events`, status: 500, body: 'kaputt' },
        { match: `POST https://${a.host}/slack/events`, status: 500, body: 'kaputt' },
        { match: `POST https://${a.host}/slack/events`, status: 500, body: 'kaputt' },
        { match: `POST https://${a.host}/slack/events`, status: 500, body: 'kaputt' },
      ],
      { reset: true },
    )
    await colleague().action('post', { channel: c.id, text: 'Noch einmal' })
    const [failing] = await deliveries(a.id)
    expect(failing).toMatchObject({ attempt: 2, problem: expect.stringMatching(/answered 500/) })
    await admin().triggers.fire('slackDelivered', `slack:${failing!.id}:2`)
    expect((await deliveries(a.id))[0]).toMatchObject({ attempt: 3, sweep: false })
    await admin().triggers.fire('slackDelivered', `slack:${failing!.id}:3`)
    expect(await deliveries(a.id)).toEqual([])
    expect((await admin().action<{ apps: SlackAppAdmin[] }>('slackAppsAdmin', {})).apps.find((x) => x.id === a.id)).toMatchObject({ problem: expect.stringMatching(/answered 500/) })
  })

  it('[S44] reactions, joins and new public channels reach the apps that subscribed', async () => {
    const a = await addApp()
    const c = await channelWith(a.id, [])
    const joinedSelf = (await events(a.id)).find((e) => e.type === 'member_joined_channel')
    expect(joinedSelf).toMatchObject({ user: a.botUser, channel: c.slackId, channel_type: 'C', inviter: await slackUserOf(TEST_PEOPLE.admin.id) })

    await colleague().action('joinChannel', { id: c.id })
    const sent = await admin().action<{ id: string }>('post', { channel: c.id, text: 'Reagiert mal' })
    await colleague().action('react', { id: sent.id, emoji: '👍' })
    await colleague().action('react', { id: sent.id, emoji: '👍' })
    const fresh = await admin().action<{ id: string; name: string }>('createChannel', { name: unique('neu'), public: true, members: [] })
    const hidden = await admin().action<{ id: string; name: string }>('createChannel', { name: unique('geheim'), public: false, members: [] })
    const got = await events(a.id)
    const [user, author] = await Promise.all([slackUserOf(COLLEAGUE), slackUserOf(TEST_PEOPLE.admin.id)])
    expect(got.find((e) => e.type === 'member_joined_channel')).toMatchObject({ user, channel: c.slackId })
    const reactions = got.filter((e) => e.type.startsWith('reaction_'))
    expect(reactions.map((e) => e.type).sort()).toEqual(['reaction_added', 'reaction_removed'])
    expect(reactions[0]).toMatchObject({ user, reaction: '+1', item_user: author, item: { type: 'message', channel: c.slackId } })
    expect(got.find((e) => e.type === 'channel_created')).toMatchObject({ channel: { name: fresh.name, id: expect.stringMatching(/^C/) } })
    expect(got.some((e) => (e.channel as { name?: string } | undefined)?.name === hidden.name)).toBe(false)
  })
})
