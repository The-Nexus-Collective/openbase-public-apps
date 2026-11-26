import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client } from './helpers'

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

async function settle(): Promise<void> {
  for (let i = 0; i < 60 && !(await client.triggers.settle()).settled; i++);
}

async function database(title: string) {
  const { own } = await employee.action<Entered>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

const listed = async (database: string, by = employee) => (await by.action<Listed>('automations', { database })).automations

describe('automations that send webhooks and Slack notifications', () => {

  it('[S191] refuses addresses that are not https or not a Slack webhook', async () => {
    const db = await database('Refused')
    const save = (step: Step) => employee.action('saveAutomation', { database: db, name: 'Bad', trigger: { kind: 'added' }, steps: [step] })
    await expect(save({ kind: 'webhook', url: 'http://hooks.example.com/in' })).rejects.toThrow()
    await expect(save({ kind: 'webhook', url: 'https://user:secret@example.com' })).rejects.toThrow()
    await expect(save({ kind: 'slack', url: 'https://example.com/services/x' })).rejects.toThrow()
    await expect(save({ kind: 'webhook', url: `${HOOK}/…` })).rejects.toThrow()
  })

  it('[S192] tries a webhook again after a server error and gives up after the third try', async () => {
    const db = await database('Retries')
    const saved = await employee.action<Automation>('saveAutomation', { database: db, name: 'Flaky', trigger: { kind: 'added' }, steps: [{ kind: 'webhook', url: `${HOOK}/flaky` }] })
    await admin().http.decide(HOOK, 'approved')
    await admin().http.script([{ match: `POST ${HOOK}/flaky`, status: 503, body: '' }], { reset: true })
    const row = await employee.action<Made>('addRow', { database: db, title: 'Order 1' })
    await settle()
    const failed = (await listed(db)).find((a) => a.id === saved.id)
    expect(failed).toMatchObject({ lastStatus: 'failed' })
    expect(failed!.lastError).toContain('trying again')

    const second = `hook:automate:${row.id}:added:0:2`
    await admin().http.script([{ match: `POST ${HOOK}/flaky`, status: 502, body: '' }], { reset: true })
    await client.triggers.fire('automationDue', second)
    await settle()
    const third = `hook:automate:${row.id}:added:0:3`
    await admin().http.script([{ match: `POST ${HOOK}/flaky`, status: 500, body: '' }], { reset: true })
    await client.triggers.fire('automationDue', third)
    await settle()
    const given = (await listed(db)).find((a) => a.id === saved.id)
    expect(given).toMatchObject({ lastStatus: 'failed', lastError: `${HOOK} answered 500` })
  })

  it('[S187] runs an automation from a button pressed on a row, and only on its own database', async () => {
    const db = await database('Deals')
    const pressed = await employee.action<Automation>('saveAutomation', { database: db, name: 'Ping', trigger: { kind: 'pressed' }, steps: [{ kind: 'slack', url: SLACK_URL, message: 'Look' }] })
    await admin().http.decide(SLACK, 'approved')
    const button = await employee.action<Property & { button: { automation?: string } }>('addProperty', { database: db, name: 'Ping', type: 'button', button: { automation: pressed.id } })
    expect(button.button).toEqual({ automation: pressed.id })
    const other = await database('Other')
    await expect(employee.action('addProperty', { database: other, name: 'Ping', type: 'button', button: { automation: pressed.id } })).rejects.toThrow()

    const row = await employee.action<Made>('addRow', { database: db, title: 'Big deal' })
    await settle()
    expect((await listed(db))[0]).toMatchObject({ lastStatus: null })
    await admin().http.script([{ match: `POST ${SLACK_URL}`, status: 200, body: 'ok' }], { reset: true })
    await employee.action('pressButton', { row: row.id, property: button.id })
    await settle()
    expect((await listed(db))[0]).toMatchObject({ lastStatus: 'done' })
  })
})
