import { beforeAll, describe, expect, it } from 'vitest'
import { as } from './helpers'

type Entered = { own: string; company: string }
type Property = { id: string; name: string; type: string; formula?: string }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { properties: Property[]; rows: Row[] }

const employee = as('employee')
const colleague = as('colleague')

let places: Promise<Entered> | undefined
const entered = () => (places ??= employee.action<Entered>('enter', {}))
beforeAll(async () => {
  await entered()
})

async function priceList() {
  const db = await employee.action<{ id: string }>('createDatabase', { parent: (await entered()).company, title: 'Price List', setup: { properties: [{ name: 'Price', type: 'number' }], views: [] } })
  const addRows = async () => {
    const price = (await employee.action<Queried>('queryView', { database: db.id })).properties.find((p) => p.name === 'Price')!
    const rows = await Promise.all(([['Apples', 3], ['Pears', 0], ['Plums', 5]] as const).map(([title, n]) => employee.action<{ id: string }>('addRow', { database: db.id, title, values: { [price.id]: n } })))
    return { price, row: rows[0]!.id }
  }
  const addFormulas = async () => {
    const double = await employee.action<Property>('addProperty', { database: db.id, name: 'Double', type: 'formula', formula: 'prop("Price") * 2' })
    const label = await employee.action<Property>('addProperty', { database: db.id, name: 'Label', type: 'formula', formula: 'concat(prop("Title"), ": ", 10 / prop("Price"))' })
    return { double, label }
  }
  const [{ price, row }, { double, label }] = await Promise.all([addRows(), addFormulas()])
  return { db: db.id, price, row, double, label }
}

const of = (q: Queried, title: string) => q.rows.find((r) => r.title === title)!.values

async function costsAndTrips() {
  const { own, company } = await entered()
  const [costs, trips] = await Promise.all([
    employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Private Costs', setup: { properties: [{ name: 'Amount', type: 'number' }], views: [] } }),
    employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Trips' }),
  ])
  const addCosts = async () => {
    const amount = (await employee.action<Queried>('queryView', { database: costs.id })).properties.find((p) => p.name === 'Amount')!
    const [hotel, train] = await Promise.all([
      employee.action<{ id: string }>('addRow', { database: costs.id, title: 'Hotel', values: { [amount.id]: 120 } }),
      employee.action<{ id: string }>('addRow', { database: costs.id, title: 'Train', values: { [amount.id]: 35 } }),
    ])
    return { amount, hotel, train }
  }
  const [{ amount, hotel, train }, link] = await Promise.all([addCosts(), employee.action<Property>('addProperty', { database: trips.id, name: 'Costs', type: 'relation', relation: costs.id })])
  return { costs, trips, amount, hotel, train, link }
}

describe('formulas and rollups', () => {
  it('[S146] works out a formula for each row, filters and sorts by it', async () => {
    const { db, price, row, double, label } = await priceList()
    const dear = async () => {
      const view = await employee.action<{ id: string }>('createView', { database: db, name: 'Dear', type: 'table', filters: [{ property: double.id, op: 'gt', value: 4 }], sorts: [{ property: double.id, direction: 'desc' }] })
      return (await colleague.action<Queried>('queryView', { database: db, view: view.id })).rows.map((r) => r.title)
    }
    const [all, sorted] = await Promise.all([
      colleague.action<Queried>('queryView', { database: db }),
      dear(),
      expect(employee.action('addProperty', { database: db, name: 'Bad', type: 'formula', formula: 'prop("Weight") + 1' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('changeProperty', { database: db, property: double.id, formula: 'prop("Double") + 1' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row, property: double.id, value: 3 })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('addProperty', { database: db, name: 'title', type: 'text' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('changeProperty', { database: db, property: price.id, formula: '1' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(of(all, 'Plums')[double.id]).toBe(10)
    expect(of(all, 'Apples')[label.id]).toBe('Apples: 3.3333333333')
    expect(of(all, 'Pears')[label.id]).toEqual({ error: 'Division by zero' })
    expect(sorted).toEqual(['Plums', 'Apples'])
  })

  it('[S146] keeps a formula right when a property it reads is renamed', async () => {
    const { db, price, double } = await priceList()
    await employee.action('changeProperty', { database: db, property: price.id, name: 'Cost' })
    const renamed = await colleague.action<Queried>('queryView', { database: db })
    expect(renamed.properties.find((p) => p.id === double.id)?.formula).toBe('prop("Cost") * 2')
    expect(of(renamed, 'Plums')[double.id]).toBe(10)
  })

  it('[S147] rolls up linked rows the reader may read, and nothing from a database they may not read', async () => {
    const { costs, trips, amount, hotel, train, link } = await costsAndTrips()
    const [total, , listed] = await Promise.all([
      employee.action<Property>('addProperty', { database: trips.id, name: 'Total', type: 'rollup', rollup: { relation: link.id, property: amount.id, aggregate: 'sum' } }),
      employee.action('addRow', { database: trips.id, title: 'Berlin', values: { [link.id]: [hotel.id, train.id] } }),
      employee.action<{ properties: Property[] }>('databaseProperties', { database: costs.id }),
      expect(colleague.action('databaseProperties', { database: costs.id })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(listed.properties.map((p) => p.name)).toEqual(['Amount'])
    const items = await employee.action<Property>('addProperty', { database: trips.id, name: 'Items', type: 'rollup', rollup: { relation: link.id, property: 'title', aggregate: 'original' } })
    await expect(employee.action('addProperty', { database: trips.id, name: 'Wrong', type: 'rollup', rollup: { relation: link.id, property: 'title', aggregate: 'sum' } })).rejects.toMatchObject({ status: 422 })
    const [mine, theirs] = await Promise.all([employee.action<Queried>('queryView', { database: trips.id }), colleague.action<Queried>('queryView', { database: trips.id })])
    expect(mine.rows[0]!.values[total.id]).toBe(155)
    expect(mine.rows[0]!.values[items.id]).toBe('Hotel, Train')
    expect(theirs.rows[0]!.values[total.id]).toMatchObject({ error: expect.any(String) })
    expect(JSON.stringify(theirs)).not.toContain('Hotel')
  })

  it('[S147] leaves a deleted linked row out of the rollup', async () => {
    const { trips, amount, hotel, train, link } = await costsAndTrips()
    const [total] = await Promise.all([
      employee.action<Property>('addProperty', { database: trips.id, name: 'Total', type: 'rollup', rollup: { relation: link.id, property: amount.id, aggregate: 'sum' } }),
      employee.action('addRow', { database: trips.id, title: 'Berlin', values: { [link.id]: [hotel.id, train.id] } }),
    ])
    await employee.action('archivePage', { id: train.id })
    expect((await employee.action<Queried>('queryView', { database: trips.id })).rows[0]!.values[total.id]).toBe(120)
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
