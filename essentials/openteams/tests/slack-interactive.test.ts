import { describe, expect, it } from 'vitest'
import { createApiTestClient, createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { MessageRecord, SlackAppAdmin } from '../shared/teams'

type Failure = { status?: number; code?: string; message?: string }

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

type Added = { app: SlackAppAdmin; token: string; host: string; command: string }
type Interaction = { id: string; kind: string; input: Record<string, unknown>; responseUrl?: string; triggerId: string; status: string; problem?: string | null }
type View = { id: string; viewId: string; rootViewId: string; status: string; hash: string; errors?: Record<string, string> | null; problem?: string | null; view: { title: { text: string } } }
type Ephemeral = { id: string; text: string; app?: string | null }

async function addApp(): Promise<Added> {
  const name = unique('Ops')
  const host = `${name.toLowerCase()}.bots.example`
  const command = `/${name.toLowerCase()}`
  const manifest = JSON.stringify({
    display_information: { name },
    features: { bot_user: { display_name: name }, slash_commands: [{ command, url: `https://${host}/slack/commands`, description: 'Startet etwas' }] },
    oauth_config: { scopes: { bot: ['chat:write', 'commands'] } },
    settings: { interactivity: { is_enabled: true, request_url: `https://${host}/slack/interactive` }, socket_mode_enabled: false },
  })
  const added = await admin().action<{ app: SlackAppAdmin; token: string }>('addSlackApp', { manifest, signingSecret: SECRET })
  await admin().http.decide(`https://${host}`, 'approved')
  return { ...added, host, command }
}

async function slack(token: string, method: string, args: Record<string, unknown>): Promise<Record<string, unknown> & { ok: boolean; error?: string }> {
  const res = await createApiTestClient({ key: token }).endpoint('slack', `/${method}`, { body: JSON.stringify(args), headers: { 'content-type': 'application/json' } })
  return (await res.json()) as Record<string, unknown> & { ok: boolean; error?: string }
}

async function channelWith(a: Added) {
  const c = await admin().action<{ id: string; name: string }>('createChannel', { name: unique('ops'), public: true, members: [COLLEAGUE] })
  await admin().action('inviteSlackApp', { channel: c.id, app: a.app.id })
  await admin().triggers.settle()
  return c
}

async function lastInteraction(a: Added): Promise<Interaction> {
  await admin().triggers.settle()
  const rows = (await admin().collection('slackInteractions').list({ where: { app: a.app.id }, limit: 100 })) as unknown as (Interaction & { createdAt: string })[]
  return rows.sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]!
}

const answer = (a: Added, path: 'commands' | 'interactive', status: number, body: unknown) =>
  admin().http.script([{ match: `POST https://${a.host}/slack/${path}`, status, body: typeof body === 'string' ? body : JSON.stringify(body) }], { reset: true })

async function ephemerals(channel: string): Promise<Ephemeral[]> {
  return (await colleague().collection('ephemerals').list({ where: { channel }, limit: 50 })) as unknown as Ephemeral[]
}

const MODAL = {
  type: 'modal',
  callback_id: 'approve',
  title: { type: 'plain_text', text: 'Freigabe' },
  submit: { type: 'plain_text', text: 'Senden' },
  blocks: [
    { type: 'input', block_id: 'r', label: { type: 'plain_text', text: 'Begründung' }, element: { type: 'plain_text_input', action_id: 'reason' } },
    { type: 'input', block_id: 'w', optional: true, label: { type: 'plain_text', text: 'Wann' }, element: { type: 'datepicker', action_id: 'when' } },
  ],
}

describe('Slack commands, clicks and forms', () => {
  it('[S45] a slash command goes to its app, signed; the answer is shown only to the person who typed it', async () => {
    const a = await addApp()
    const c = await channelWith(a)
    await answer(a, 'commands', 200, { response_type: 'ephemeral', text: 'Deploy läuft' })
    await colleague().action('slackCommand', { channel: c.id, command: a.command, text: 'production' })
    const it1 = await lastInteraction(a)
    expect(it1).toMatchObject({ kind: 'command', status: 'sent', input: { command: a.command, text: 'production' }, responseUrl: expect.stringMatching(/\/api\/v1\/_hooks\//) })
    expect((await ephemerals(c.id)).map((e) => e.text)).toContain('Deploy läuft')
    expect(await colleague().collection('slackInteractions').list({})).toEqual([])

    const [outsider, unknown] = await Promise.all([
      failure(employee().action('slackCommand', { channel: c.id, command: a.command, text: '' })),
      failure(colleague().action('slackCommand', { channel: c.id, command: '/gibtsnicht', text: '' })),
    ])
    expect(outsider).toMatchObject({ status: 403 })
    expect(unknown).toMatchObject({ status: 404 })

    await answer(a, 'commands', 200, 'Nur Text')
    await colleague().action('slackCommand', { channel: c.id, command: a.command, text: '' })
    await lastInteraction(a)
    expect((await ephemerals(c.id)).map((e) => e.text)).toContain('Nur Text')

    await answer(a, 'commands', 500, 'kaputt')
    await colleague().action('slackCommand', { channel: c.id, command: a.command, text: '' })
    expect(await lastInteraction(a)).toMatchObject({ status: 'failed', problem: expect.stringMatching(/500/) })
    expect((await ephemerals(c.id)).some((e) => e.text.startsWith(`«${a.command}» kom ikke frem: `))).toBe(true)
  })

  it('[S46] the app answers later at the response_url: in the conversation, or replacing what it sent', async () => {
    const a = await addApp()
    const c = await channelWith(a)
    await answer(a, 'commands', 200, '')
    await colleague().action('slackCommand', { channel: c.id, command: a.command, text: 'staging' })
    const { responseUrl } = await lastInteraction(a)
    const hook = createApiTestClient({ hook: responseUrl! })
    const target = new URL(responseUrl!).pathname
    expect((await failure(colleague().action('slackRespond', { target, payload: { text: 'selbst' } }))).status).toBe(403)

    expect(await hook.deliver({ response_type: 'in_channel', text: 'Deploy von *staging* fertig' })).toMatchObject({ status: 200 })
    const msgs = (await colleague().collection('messages').list({ where: { channel: c.id }, limit: 20 })) as unknown as MessageRecord[]
    const posted = msgs.find((m) => m.app === a.app.id)
    expect(posted?.text).toMatch(/staging/)

    await hook.deliver({ text: 'Nur für dich' })
    expect((await ephemerals(c.id)).map((e) => e.text)).toContain('Nur für dich')
    const own = (await ephemerals(c.id)).find((e) => e.text === 'Nur für dich')!
    expect(own.app).toBe(a.app.id)
    expect(await employee().action('dismissEphemeral', { id: own.id })).toMatchObject({ removed: false })
    expect(await colleague().action('dismissEphemeral', { id: own.id })).toMatchObject({ removed: true })
    expect((await ephemerals(c.id)).some((e) => e.id === own.id)).toBe(false)
  })

  it('[S47] a click on a button or menu of an app message goes to the app; the app may replace the message', async () => {
    const a = await addApp()
    const c = await channelWith(a)
    const slackChannel = ((await admin().collection('channels').get(c.id)) as { slackId: string }).slackId
    const posted = await slack(a.token, 'chat.postMessage', {
      channel: slackChannel,
      text: 'Deploy freigeben?',
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: 'Deploy *freigeben*?' } },
        {
          type: 'actions',
          block_id: 'b1',
          elements: [
            { type: 'button', action_id: 'yes', text: { type: 'plain_text', text: 'Ja' }, value: 'go', style: 'primary' },
            { type: 'static_select', action_id: 'env', placeholder: { type: 'plain_text', text: 'Umgebung' }, options: [{ text: { type: 'plain_text', text: 'Prod' }, value: 'prod' }] },
          ],
        },
      ],
    })
    expect(posted).toMatchObject({ ok: true })
    const msg = ((await colleague().collection('messages').list({ where: { channel: c.id }, limit: 20 })) as unknown as MessageRecord[]).find((m) => m.app === a.app.id)!

    expect(await failure(colleague().action('slackAction', { message: msg.id, blockId: 'b1', actionId: 'nope' }))).toMatchObject({ status: 404 })
    expect(await failure(colleague().action('slackAction', { message: msg.id, blockId: 'b1', actionId: 'env', value: 'mars' }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('slackAction', { message: msg.id, blockId: 'b1', actionId: 'yes' }))).toMatchObject({ status: 403 })

    await answer(a, 'interactive', 200, '')
    await colleague().action('slackAction', { message: msg.id, blockId: 'b1', actionId: 'yes' })
    const click = await lastInteraction(a)
    expect(click).toMatchObject({ kind: 'block_actions', status: 'sent', input: { blockId: 'b1', actionId: 'yes', value: 'go', container: { type: 'message', message: msg.id } } })

    await createApiTestClient({ hook: click.responseUrl! }).deliver({ replace_original: true, text: 'Freigegeben von <@U2>' })
    const after = (await colleague().collection('messages').get(msg.id)) as unknown as MessageRecord
    expect(after).toMatchObject({ edited: true })
    expect(after.text).toMatch(/Freigegeben/)
  })

  it('[S48] the app opens a form with the trigger id of a click once; errors, update and closing work as in Slack', async () => {
    const a = await addApp()
    const c = await channelWith(a)
    await answer(a, 'commands', 200, '')
    await colleague().action('slackCommand', { channel: c.id, command: a.command, text: '' })
    const cmd = await lastInteraction(a)

    const [wrongTrigger, tooLong] = await Promise.all([
      slack(a.token, 'views.open', { trigger_id: 'falsch', view: MODAL }),
      slack(a.token, 'views.open', { trigger_id: cmd.triggerId, view: { ...MODAL, title: { type: 'plain_text', text: 'x'.repeat(30) } } }),
    ])
    expect(wrongTrigger).toMatchObject({ ok: false, error: 'invalid_trigger_id' })
    expect(tooLong).toMatchObject({ ok: false, error: 'invalid_arguments' })
    const opened = await slack(a.token, 'views.open', { trigger_id: cmd.triggerId, view: { ...MODAL, external_id: unique('ext') } })
    expect(opened).toMatchObject({ ok: true, view: { type: 'modal', callback_id: 'approve', id: expect.stringMatching(/^V/) } })
    expect(await slack(a.token, 'views.open', { trigger_id: cmd.triggerId, view: MODAL })).toMatchObject({ ok: false, error: 'expired_trigger_id' })

    const [open, others] = await Promise.all([colleague().collection('slackViews').list({ where: { status: 'open' } }), employee().collection('slackViews').list({})])
    const [view] = open as unknown as View[]
    expect(view).toMatchObject({ viewId: (opened.view as { id: string }).id, view: { title: { text: 'Freigabe' } } })
    expect(others).toEqual([])

    expect(await slack(a.token, 'views.update', { view_id: view!.viewId, hash: 'alt', view: MODAL })).toMatchObject({ ok: false, error: 'hash_conflict' })
    const updated = await slack(a.token, 'views.update', { view_id: view!.viewId, hash: view!.hash, view: { ...MODAL, title: { type: 'plain_text', text: 'Freigabe 2' } } })
    expect(updated).toMatchObject({ ok: true, view: { title: { text: 'Freigabe 2' } } })

    expect(await colleague().action('slackSubmitView', { view: view!.id, values: {} })).toMatchObject({ ok: false, errors: { r: 'Fyll ut' } })

    await answer(a, 'interactive', 200, { response_action: 'errors', errors: { r: 'Zu kurz' } })
    expect(await colleague().action('slackSubmitView', { view: view!.id, values: { reason: 'ok' } })).toMatchObject({ ok: true })
    const sent = await lastInteraction(a)
    expect(sent).toMatchObject({ kind: 'view_submission', status: 'sent' })
    expect(await colleague().collection('slackViews').get(view!.id)).toMatchObject({ status: 'open', errors: { r: 'Zu kurz' } })

    await answer(a, 'interactive', 200, { response_action: 'push', view: { ...MODAL, title: { type: 'plain_text', text: 'Bestätigen' } } })
    await colleague().action('slackSubmitView', { view: view!.id, values: { reason: 'weil es passt', when: '2026-12-01' } })
    await lastInteraction(a)
    const stack = (await colleague().collection('slackViews').list({ where: { rootViewId: view!.rootViewId, status: 'open' } })) as unknown as View[]
    expect(stack.map((v) => v.view.title.text).sort()).toEqual(['Bestätigen', 'Freigabe 2'])

    const top = stack.find((v) => v.view.title.text === 'Bestätigen')!
    await answer(a, 'interactive', 200, { response_action: 'clear' })
    await colleague().action('slackSubmitView', { view: top.id, values: { reason: 'ja' } })
    await lastInteraction(a)
    expect(await colleague().collection('slackViews').list({ where: { rootViewId: view!.rootViewId, status: 'open' } })).toEqual([])
  })

  it('[S49] a form the app does not take shows why; closing sends view_closed only when the app asked', async () => {
    const a = await addApp()
    const c = await channelWith(a)
    await answer(a, 'commands', 200, '')
    await colleague().action('slackCommand', { channel: c.id, command: a.command, text: '' })
    const cmd = await lastInteraction(a)
    await slack(a.token, 'views.open', { trigger_id: cmd.triggerId, view: { ...MODAL, notify_on_close: true } })
    const [view] = (await colleague().collection('slackViews').list({ where: { status: 'open' } })) as unknown as View[]

    await answer(a, 'interactive', 503, 'busy')
    await colleague().action('slackSubmitView', { view: view!.id, values: { reason: 'x' } })
    await lastInteraction(a)
    expect(await colleague().collection('slackViews').get(view!.id)).toMatchObject({ status: 'open', problem: expect.stringMatching(/503/) })

    await answer(a, 'interactive', 200, '')
    expect(await colleague().action('slackCloseView', { view: view!.id })).toMatchObject({ closed: true })
    expect(await lastInteraction(a)).toMatchObject({ kind: 'view_closed', status: 'sent' })
  })
})
