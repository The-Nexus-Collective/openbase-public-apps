import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string }
type Automation = { id: string; lastStatus: 'done' | 'failed' | null; lastError: string | null; steps: { kind: string; to?: string[]; property?: string | null; subject?: string }[] }
type Pressed = { mailed: number; mailFailed: string | null }

const employee = as('employee')

let own = ''

beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const database = async (title: string) => (await employee.action<Made>('createDatabase', { parent: own, title })).id

const property = (db: string, name: string, type: string, extra: Record<string, unknown> = {}) => employee.action<Property>('addProperty', { database: db, name, type, ...extra })
const automation = async (db: string, id: string) => (await employee.action<{ automations: Automation[] }>('automations', { database: db })).automations.find((a) => a.id === id)!

describe('mail from buttons and automations', () => {
  it('[S240] keeps a mail step only with valid addresses, a subject and an email property of the database', async () => {
    const db = await database('Leads')
    const email = await property(db, 'Email', 'email')
    const phone = await property(db, 'Phone', 'phone')
    const save = (step: Record<string, unknown>) => employee.action<Automation>('saveAutomation', { database: db, name: 'Mail', trigger: { kind: 'added' }, steps: [{ kind: 'mail', subject: 'Hello', message: 'Welcome', ...step }] })
    await Promise.all([
      expect(save({ to: ['not an address'] })).rejects.toMatchObject({ status: 422 }),
      expect(save({ to: [] })).rejects.toMatchObject({ status: 422 }),
      expect(save({ property: phone.id })).rejects.toMatchObject({ status: 422 }),
      expect(save({ to: ['sales@example.com'], subject: '  ' })).rejects.toMatchObject({ status: 422 }),
      expect(save({ to: Array.from({ length: 21 }, (_, i) => `p${i}@example.com`) })).rejects.toMatchObject({ status: 422 }),
    ])
    const saved = await save({ to: [' Sales@Example.com ', 'sales@example.com'], property: email.id })
    expect(saved.steps).toEqual([{ kind: 'mail', to: ['sales@example.com'], property: email.id, subject: 'Hello', message: 'Welcome' }])
  })

  it('[S241] sends mail from the person when a row is added', async () => {
    const db = await database('Signups')
    const email = await property(db, 'Email', 'email')
    const added = await employee.action<Automation>('saveAutomation', { database: db, name: 'Welcome', trigger: { kind: 'added' }, steps: [{ kind: 'mail', to: ['team@example.com'], property: email.id, subject: 'New signup', message: 'Say hello' }] })
    await employee.action<Made>('addRow', { database: db, title: 'Ada', values: { [email.id]: 'ada@example.com' } })
    await settle()
    expect(await automation(db, added.id)).toMatchObject({ lastStatus: 'done', lastError: null })
  })

  it('[S241] sends mail from the app every day', async () => {
    const db = await database('Signups')
    const email = await property(db, 'Email', 'email')
    const daily = await employee.action<Automation>('saveAutomation', { database: db, name: 'Digest', trigger: { kind: 'daily', at: '07:00' }, steps: [{ kind: 'mail', to: ['team@example.com'], property: email.id, subject: 'Signups', message: '' }] })
    await client.triggers.fire('automationDue', (await employee.collection('automations').get(daily.id))!.timer!)
    await settle()
    expect(await automation(db, daily.id)).toMatchObject({ lastStatus: 'done', lastError: null })
  })

  it('[S242] sends mail from a button with its variables filled in, to the addresses typed and the row\'s email', async () => {
    const db = await database('Offers')
    const email = await property(db, 'Email', 'email')
    const button = await property(db, 'Send offer', 'button', {
      button: { variables: [{ name: 'amount', kind: 'ask' }], steps: [{ kind: 'mail', to: ['boss@example.com'], property: email.id, subject: 'Offer {{amount}}', message: 'Our offer is {{amount}}' }] },
    })
    const [row, empty] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Acme', values: { [email.id]: 'buyer@acme.example' } }),
      employee.action<Made>('addRow', { database: db, title: 'Nobody' }),
      expect(property(db, 'Broken', 'button', { button: { steps: [{ kind: 'mail', to: ['x'], subject: 'S' }] } })).rejects.toMatchObject({ status: 422 }),
    ])
    const [pressed, none] = await Promise.all([
      employee.action<Pressed>('pressButton', { row: row.id, property: button.id, answers: { amount: '100 €' } }),
      employee.action<Pressed>('pressButton', { row: empty.id, property: button.id, answers: { amount: '1' } }),
    ])
    expect(pressed).toMatchObject({ mailed: 2, mailFailed: null })
    expect(none).toMatchObject({ mailed: 1, mailFailed: null })
  })
})
