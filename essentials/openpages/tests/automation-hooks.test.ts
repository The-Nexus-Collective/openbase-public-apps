import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, settle } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string }
type Property = { id: string; name: string; type: string }
type Step = { kind: string; url?: string; message?: string }
type Automation = { id: string; name: string; lastStatus: 'done' | 'failed' | null; lastError: string | null; steps: Step[]; approvals: Record<string, string>; secret: string | null }
type Listed = { automations: Automation[]; writable: boolean }

const HOOK = 'https://hooks.example.com'
const SLACK = 'https://hooks.slack.com'
const SLACK_URL = `${SLACK}/services/T000/B000/secretpart`

const employee = as('employee')
const colleague = as('colleague')
const admin = () => createTestClient(app, { as: 'admin' })


let own = ''
beforeAll(async () => {
  own = (await employee.action<Entered>('enter', {})).own
  const asked = (await employee.action<Made>('createDatabase', { parent: own, title: 'Approved addresses' })).id
  await Promise.all([
    employee.action('saveAutomation', { database: asked, name: 'Hook', trigger: { kind: 'pressed' }, steps: [{ kind: 'webhook', url: `${HOOK}/flaky` }] }),
    employee.action('saveAutomation', { database: asked, name: 'Slack', trigger: { kind: 'pressed' }, steps: [{ kind: 'slack', url: SLACK_URL, message: 'Look' }] }),
  ])
  await Promise.all([admin().http.decide(HOOK, 'approved'), admin().http.decide(SLACK, 'approved')])
})

async function database(title: string) {
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

const listed = async (database: string, by = employee) => (await by.action<Listed>('automations', { database })).automations

describe('automations that send webhooks and Slack notifications', () => {

  it('[S191] refuses addresses that are not https or not a Slack webhook', async () => {
    const db = await database('Refused')
    const save = (step: Step) => employee.action('saveAutomation', { database: db, name: 'Bad', trigger: { kind: 'added' }, steps: [step] })
    await Promise.all([
      expect(save({ kind: 'webhook', url: 'http://hooks.example.com/in' })).rejects.toThrow(),
      expect(save({ kind: 'webhook', url: 'https://user:secret@example.com' })).rejects.toThrow(),
      expect(save({ kind: 'slack', url: 'https://example.com/services/x' })).rejects.toThrow(),
      expect(save({ kind: 'webhook', url: `${HOOK}/…` })).rejects.toThrow(),
    ])
  })

  async function flaky() {
    const [db] = await Promise.all([
      database('Retries'),
      admin().http.script([503, 502, 500].map((status) => ({ match: `POST ${HOOK}/flaky`, status, body: '' })), { reset: true }),
    ])
    const saved = await employee.action<Automation>('saveAutomation', { database: db, name: 'Flaky', trigger: { kind: 'added' }, steps: [{ kind: 'webhook', url: `${HOOK}/flaky` }] })
    const row = await employee.action<Made>('addRow', { database: db, title: 'Order 1' })
    await settle()
    return { db, saved, row }
  }

  it('[S192] tries a webhook again after a server error', async () => {
    const { db, saved } = await flaky()
    const failed = (await listed(db)).find((a) => a.id === saved.id)
    expect(failed).toMatchObject({ lastStatus: 'failed' })
    expect(failed!.lastError).toContain('trying again')
  })

  describe('after a second try failed', () => {
    const at = {} as Awaited<ReturnType<typeof flaky>>
    beforeAll(async () => {
      Object.assign(at, await flaky())
      await client.triggers.fire('automationDue', `hook:automate:${at.row.id}:added:0:2`)
      await settle()
    })

    it('[S192] gives up on a webhook after the third try', async () => {
      await client.triggers.fire('automationDue', `hook:automate:${at.row.id}:added:0:3`)
      await settle()
      const given = (await listed(at.db)).find((a) => a.id === at.saved.id)
      expect(given).toMatchObject({ lastStatus: 'failed', lastError: `${HOOK} answered 500` })
    })
  })

  async function deals() {
    const [db] = await Promise.all([
      database('Deals'),
      admin().http.script([{ match: `POST ${SLACK_URL}`, status: 200, body: 'ok' }], { reset: true }),
    ])
    const pressed = await employee.action<Automation>('saveAutomation', { database: db, name: 'Ping', trigger: { kind: 'pressed' }, steps: [{ kind: 'slack', url: SLACK_URL, message: 'Look' }] })
    return { db, pressed }
  }

  it('[S187] runs an automation from a button pressed on a row', async () => {
    const { db, pressed } = await deals()
    const [button, row] = await Promise.all([
      employee.action<Property & { button: { automation?: string } }>('addProperty', { database: db, name: 'Ping', type: 'button', button: { automation: pressed.id } }),
      employee.action<Made>('addRow', { database: db, title: 'Big deal' }),
    ])
    expect(button.button).toEqual({ automation: pressed.id })
    await employee.action('pressButton', { row: row.id, property: button.id })
    await settle()
    expect((await listed(db))[0]).toMatchObject({ lastStatus: 'done' })
  })

  it('[S187] runs a pressed automation only when pressed, and only on its own database', async () => {
    const [{ db, pressed }, other] = await Promise.all([deals(), database('Other')])
    await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Big deal' }),
      expect(employee.action('addProperty', { database: other, name: 'Ping', type: 'button', button: { automation: pressed.id } })).rejects.toThrow(),
    ])
    await settle()
    expect((await listed(db))[0]).toMatchObject({ lastStatus: null })
  })
})
