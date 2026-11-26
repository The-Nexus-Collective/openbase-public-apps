import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle } from './helpers'

type Option = { id: string; label: string; group?: string }
type Property = { id: string; name?: string; options?: Option[]; settings?: Record<string, unknown> }
type Values = Record<string, unknown>

const employee = as('employee')
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const database = async (title: string) => (await employee.action<{ id: string }>('createDatabase', { parent: own, title })).id

async function sharedDatabase<N extends string>(title: string, properties: { name: N; type: string }[]) {
  const db = (await employee.action<{ id: string }>('createDatabase', { parent: own, title, setup: { properties } })).id
  const [read] = await Promise.all([
    employee.action<{ properties: Property[] }>('queryView', { database: db }),
    employee.action('sharePage', { id: db, editors: [people.colleague.id] }),
  ])
  return { db, ids: Object.fromEntries(properties.map((p) => [p.name, read.properties.find((q) => q.name === p.name)!.id])) as Record<N, string> }
}

const settle_ = (db: string, property: string, settings: Record<string, unknown>) => employee.action<Property>('setPropertySettings', { database: db, property, settings })

describe('property settings', () => {
  it('keeps number settings for the type and refuses settings of another type', async () => {
    const db = await database('Budget')
    const cost = (await employee.action<Property>('addProperty', { database: db, name: 'Cost', type: 'number' })).id
    expect((await settle_(db, cost, { currency: 'PLN', decimals: 2, show: 'bar', divideBy: 500 })).settings).toEqual({ currency: 'PLN', decimals: 2, show: 'bar', divideBy: 500 })
    expect((await settle_(db, cost, { show: null })).settings).toEqual({ currency: 'PLN', decimals: 2, divideBy: 500 })
    await Promise.all([
      expect(settle_(db, cost, { includeTime: true })).rejects.toMatchObject({ status: 422 }),
      expect(settle_(db, cost, { decimals: 12 })).rejects.toMatchObject({ status: 422 }),
    ])
  })

  it('keeps the options of a select in alphabetical order, also when one is added', async () => {
    const db = await database('Fruit')
    const kind = await employee.action<Property>('addProperty', { database: db, name: 'Kind', type: 'select', options: [{ label: 'Pear' }, { label: 'apple' }] })
    expect((await settle_(db, kind.id, { optionSort: 'alphabetical' })).options!.map((o) => o.label)).toEqual(['apple', 'Pear'])
    const changed = await employee.action<Property>('changeProperty', { database: db, property: kind.id, options: [...kind.options!, { label: 'Banana' }] })
    expect(changed.options!.map((o) => o.label)).toEqual(['apple', 'Banana', 'Pear'])
  })

  it('gives each new row the default status', async () => {
    const db = await database('Tasks')
    const status = await employee.action<Property>('addProperty', { database: db, name: 'Status', type: 'status' })
    const doing = status.options!.find((o) => o.group === 'progress')!.id
    await settle_(db, status.id, { defaultOption: doing, checkbox: true })
    const row = await employee.action<{ id: string }>('addRow', { database: db, title: 'Write' })
    expect((await employee.action<{ row: { values: Values } }>('row', { page: row.id })).row.values[status.id]).toBe(doing)
  })

  it('stores the time of a date that includes it, and drops it when the date does not', async () => {
    const db = await database('Meetings')
    const when = (await employee.action<Property>('addProperty', { database: db, name: 'When', type: 'date' })).id
    const row = await employee.action<{ id: string }>('addRow', { database: db, title: 'Standup', values: { [when]: '2026-12-01T09:30' } })
    expect((await employee.action<Values>('setCell', { row: row.id, property: when, value: '2026-12-01T09:30' }))[when]).toEqual({ start: '2026-12-01', end: null })
    await settle_(db, when, { includeTime: true, hour12: true, timeZone: 'Europe/Warsaw' })
    const [timed] = await Promise.all([
      employee.action<Values>('setCell', { row: row.id, property: when, value: '2026-12-01T09:30', end: '2026-12-01T10:15' }),
      expect(employee.action('setCell', { row: row.id, property: when, value: '2026-12-01T10:00', end: '2026-12-01T09:00' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(timed[when]).toEqual({ start: '2026-12-01', end: '2026-12-01', time: '09:30', endTime: '10:15' })
  })

  it('takes one person when limited to one', async () => {
    const db = await database('Owners')
    const owner = (await employee.action<Property>('addProperty', { database: db, name: 'Owner', type: 'person' })).id
    await settle_(db, owner, { limitOne: true })
    const row = await employee.action<{ id: string }>('addRow', { database: db, title: 'Plan' })
    await expect(employee.action('setCell', { row: row.id, property: owner, value: [people.employee.id, people.colleague.id] })).rejects.toMatchObject({ status: 422 })
  })

  it('tells someone added to a person property that notifies', async () => {
    const { db, ids: { Owner: owner } } = await sharedDatabase('Assignments', [{ name: 'Owner', type: 'person' }])
    await settle_(db, owner, { notify: true })
    const row = await employee.action<{ id: string }>('addRow', { database: db, title: 'Review' })
    await employee.action('setCell', { row: row.id, property: owner, value: [people.colleague.id] })
    await settle()
    const { items } = await createTestClient(app, { as: 'colleague' }).notifications.list({ limit: 50 })
    expect(items.filter((n) => n.path === `/pages/${row.id}`).map((n) => n.title)).toEqual(['Owner: du ble lagt til i Review'])
  })

  it('reminds the people of a row when a date property with a reminder is due', async () => {
    const { db, ids: { Due: due, Owner: owner } } = await sharedDatabase('Renewals', [{ name: 'Due', type: 'date' }, { name: 'Owner', type: 'person' }])
    await settle_(db, due, { remind: 'before', remindAt: '08:00' })
    const row = await employee.action<{ id: string }>('addRow', { database: db, title: 'Licence', values: { [owner]: [people.colleague.id], [due]: day(5) } })
    await settle()
    await client.triggers.fire('remind', `cellRemind:${row.id}:${due}:${day(5)}:`)
    await settle()
    const { items } = await createTestClient(app, { as: 'colleague' }).notifications.list({ limit: 50 })
    expect(items.filter((n) => n.path === `/pages/${row.id}`).map((n) => n.title)).toEqual(['Påminnelse: Due for Licence'])
  })

  it('reminds about rows dated before the reminder was turned on', async () => {
    const { db, ids: { Ends: due, Owner: owner } } = await sharedDatabase('Contracts', [{ name: 'Ends', type: 'date' }, { name: 'Owner', type: 'person' }])
    const row = await employee.action<{ id: string }>('addRow', { database: db, title: 'Lease', values: { [owner]: [people.colleague.id], [due]: day(6) } })
    await settle_(db, due, { remind: 'on' })
    await settle()
    await client.triggers.fire('remind', `cellRemind:${row.id}:${due}:${day(6)}:`)
    await settle()
    const { items } = await createTestClient(app, { as: 'colleague' }).notifications.list({ limit: 50 })
    expect(items.filter((n) => n.path === `/pages/${row.id}`).map((n) => n.title)).toEqual(['Påminnelse: Ends for Lease'])
  })
})
