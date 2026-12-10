import { describe, expect, it } from 'vitest'
import { App, LogLevel, verifySlackRequest, type Receiver } from '@slack/bolt'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { MessageRecord, SlackAppAdmin } from '../shared/teams'
import { slackSignature } from '../server/slack-apps'

const admin = () => createTestClient(app, { as: 'admin' })
const colleague = () => createTestClient(app, { as: 'colleague' })
const COLLEAGUE = TEST_PEOPLE.colleague.id

const tag = () => Math.random().toString(36).slice(2, 8)
const SIGNING = 'b0lt5ecretf0rtheend2endtest00001'

/**
 * Hands Bolt the requests Teams sends, the way Bolt's HTTP receiver would after checking the
 * signature. The outbound calls of the app are scripted in tests, so this is where the bodies
 * Teams made meet Bolt; everything Bolt sends back goes over HTTP to Teams.
 */
class Direct implements Receiver {
  private bolt: App | null = null
  init(bolt: App): void {
    this.bolt = bolt
  }
  async start(): Promise<void> {}
  async stop(): Promise<void> {}
  async deliver(rawBody: string, body: Record<string, unknown>): Promise<unknown> {
    const timestamp = Math.floor(Date.now() / 1000)
    verifySlackRequest({ signingSecret: SIGNING, body: rawBody, headers: { 'x-slack-signature': await slackSignature(SIGNING, timestamp, rawBody), 'x-slack-request-timestamp': timestamp } })
    let acked: unknown
    await this.bolt!.processEvent({ body, ack: async (r?: unknown) => void (acked = r) })
    return acked
  }
}

type Delivery = { id: string; type: string; body: string }

/** The tests reach the platform at OPENBASE_TEST_URL, not at the public address it names. */
function served(address: string): string {
  const { pathname } = new URL(address)
  const at = pathname.indexOf('/api/')
  return new URL(pathname.slice(at + 1), (globalThis as unknown as { process: { env: Record<string, string> } }).process.env.OPENBASE_TEST_URL!.replace(/\/?$/, '/')).toString()
}

describe('a Bolt app in HTTP mode', () => {
  it('gets events, answers with say, respond and a form through the Teams Slack API; removing it closes the form', async () => {
    const t = tag()
    const name = `Bolt ${t}`
    const command = `/bolt-${t}`
    const events = `events-${t}.bots.example`
    const actions = `actions-${t}.bots.example`
    const added = await admin().action<{ app: SlackAppAdmin; token: string; apiBase: string }>('addSlackApp', {
      manifest: JSON.stringify({
        display_information: { name },
        features: { bot_user: { display_name: name }, slash_commands: [{ command, url: `https://${actions}/slack/events`, description: 'Fragt nach' }] },
        oauth_config: { scopes: { bot: ['chat:write', 'commands', 'app_mentions:read', 'channels:history', 'channels:read'] } },
        settings: {
          event_subscriptions: { request_url: `https://${events}/slack/events`, bot_events: ['app_mention'] },
          interactivity: { is_enabled: true, request_url: `https://${actions}/slack/events` },
          socket_mode_enabled: false,
        },
      }),
      signingSecret: SIGNING,
    })
    await admin().http.decide(`https://${actions}`, 'approved')

    const receiver = new Direct()
    const bolt = new App({ token: added.token, receiver, logLevel: LogLevel.ERROR, clientOptions: { slackApiUrl: served(added.apiBase), retryConfig: { retries: 0 } } })
    const heard: string[] = []
    bolt.event('app_mention', async ({ event, say }) => {
      heard.push(event.text)
      await say({ text: `Bin da, <@${event.user}>`, thread_ts: event.ts })
    })
    bolt.command(command, async ({ ack, command: cmd, respond, client }) => {
      await ack()
      await respond({ response_type: 'in_channel', text: `Gefragt: ${cmd.text}` })
      await client.views.open({
        trigger_id: cmd.trigger_id,
        view: { type: 'modal', callback_id: 'ask', title: { type: 'plain_text', text: 'Nachfrage' }, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Alles klar?' } }] },
      })
    })

    const c = await admin().action<{ id: string; name: string }>('createChannel', { name: `bolt-${t}`, public: true, members: [COLLEAGUE] })
    await colleague().action('inviteSlackApp', { channel: c.id, app: added.app.id })
    await colleague().action('post', { channel: c.id, text: `Hallo @${name}` })
    await admin().triggers.settle()
    const queued = (await admin().collection('slackDeliveries').list({ where: { app: added.app.id }, limit: 10 })) as unknown as Delivery[]
    const mention = queued.find((d) => d.type === 'app_mention')!
    expect(mention).toBeTruthy()
    await receiver.deliver(mention.body, JSON.parse(mention.body) as Record<string, unknown>)
    expect(heard).toHaveLength(1)

    const messages = (await colleague().collection('messages').list({ where: { channel: c.id }, limit: 20 })) as unknown as MessageRecord[]
    const asked = messages.find((m) => m.text === `Hallo @${name}`)!
    const answered = messages.find((m) => m.app === added.app.id)!
    expect(answered).toMatchObject({ bot: name, parent: asked.id, mentions: [COLLEAGUE] })

    await admin().http.script([{ match: `POST https://${actions}/slack/events`, status: 200, body: '' }], { reset: true })
    await colleague().action('slackCommand', { channel: c.id, command, text: 'Wie weit?' })
    await admin().triggers.settle()
    const [interactions, users, channel] = await Promise.all([
      admin().collection('slackInteractions').list({ where: { app: added.app.id }, limit: 1 }),
      admin().collection('slackUsers').list({ where: { person: COLLEAGUE } }),
      admin().collection('channels').get(c.id),
    ])
    const [it] = interactions as unknown as { responseUrl: string; triggerId: string }[]
    const user = (users as unknown as { slackId: string }[])[0]!.slackId
    const channelId = (channel as { slackId: string }).slackId
    const form = { command, text: 'Wie weit?', user_id: user, channel_id: channelId, team_id: 'T0', api_app_id: added.app.appId, response_url: served(it!.responseUrl), trigger_id: it!.triggerId, token: 'deprecated' }
    await receiver.deliver(new URLSearchParams(form).toString(), form)

    const after = (await colleague().collection('messages').list({ where: { channel: c.id }, limit: 20 })) as unknown as MessageRecord[]
    expect(after.some((m) => m.app === added.app.id && m.text === 'Gefragt: Wie weit?')).toBe(true)
    const views = (await colleague().collection('slackViews').list({ where: { person: COLLEAGUE, status: 'open' }, limit: 20 })) as unknown as { app: string; view: { title?: { text?: string } } }[]
    expect(views.find((v) => v.app === added.app.id)?.view.title?.text).toBe('Nachfrage')

    await admin().action('removeSlackApp', { id: added.app.id })
    await admin().triggers.settle()
    const left = (await colleague().collection('slackViews').list({ where: { person: COLLEAGUE, status: 'open' }, limit: 20 })) as unknown as { view: { title?: { text?: string } } }[]
    expect(left.some((v) => v.view.title?.text === 'Nachfrage')).toBe(false)
  })
})
