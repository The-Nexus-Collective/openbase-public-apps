import { describe, expect, it } from 'vitest'
import { as } from './helpers'

type Entered = { own: string; company: string }
type Property = { id: string; name: string; type: string; formula?: string }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { properties: Property[]; rows: Row[] }

const employee = as('employee')
const colleague = as('colleague')

describe('formulas and rollups', () => {
  it('[S146] works out a formula for each row, filters and sorts by it, and keeps it right when a property is renamed', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const db = await employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Price List' })
    const price = await employee.action<Property>('addProperty', { database: db.id, name: 'Price', type: 'number' })
    const double = await employee.action<Property>('addProperty', { database: db.id, name: 'Double', type: 'formula', formula: 'prop("Price") * 2' })
    const label = await employee.action<Property>('addProperty', { database: db.id, name: 'Label', type: 'formula', formula: 'concat(prop("Title"), ": ", 10 / prop("Price"))' })
    await Promise.all(([['Apples', 3], ['Pears', 0], ['Plums', 5]] as const).map(([title, n]) => employee.action('addRow', { database: db.id, title, values: { [price.id]: n } })))
    const all = await colleague.action<Queried>('queryView', { database: db.id })
    const of = (q: Queried, title: string) => q.rows.find((r) => r.title === title)!.values
    expect(of(all, 'Plums')[double.id]).toBe(10)
    expect(of(all, 'Apples')[label.id]).toBe('Apples: 3.3333333333')
    expect(of(all, 'Pears')[label.id]).toEqual({ error: 'Division by zero' })
    const view = await employee.action<{ id: string }>('createView', { database: db.id, name: 'Dear', type: 'table', filters: [{ property: double.id, op: 'gt', value: 4 }], sorts: [{ property: double.id, direction: 'desc' }] })
    expect((await colleague.action<Queried>('queryView', { database: db.id, view: view.id })).rows.map((r) => r.title)).toEqual(['Plums', 'Apples'])
    await expect(employee.action('addProperty', { database: db.id, name: 'Bad', type: 'formula', formula: 'prop("Weight") + 1' })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('changeProperty', { database: db.id, property: double.id, formula: 'prop("Double") + 1' })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row: all.rows[0]!.id, property: double.id, value: 3 })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('addProperty', { database: db.id, name: 'title', type: 'text' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('changeProperty', { database: db.id, property: price.id, formula: '1' })).rejects.toMatchObject({ status: 422 })
    await employee.action('changeProperty', { database: db.id, property: price.id, name: 'Cost' })
    const renamed = await colleague.action<Queried>('queryView', { database: db.id })
    expect(renamed.properties.find((p) => p.id === double.id)?.formula).toBe('prop("Cost") * 2')
    expect(of(renamed, 'Plums')[double.id]).toBe(10)
  })

  it('[S147] rolls up linked rows the reader may read, and nothing from a database they may not read', async () => {
    const { own, company } = await employee.action<Entered>('enter', {})
    const costs = await employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Private Costs' })
    const amount = await employee.action<Property>('addProperty', { database: costs.id, name: 'Amount', type: 'number' })
    const hotel = await employee.action<{ id: string }>('addRow', { database: costs.id, title: 'Hotel', values: { [amount.id]: 120 } })
    const train = await employee.action<{ id: string }>('addRow', { database: costs.id, title: 'Train', values: { [amount.id]: 35 } })
    const trips = await employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Trips' })
    const link = await employee.action<Property>('addProperty', { database: trips.id, name: 'Costs', type: 'relation', relation: costs.id })
    expect((await employee.action<{ properties: Property[] }>('databaseProperties', { database: costs.id })).properties.map((p) => p.name)).toEqual(['Amount'])
    await expect(colleague.action('databaseProperties', { database: costs.id })).rejects.toMatchObject({ status: 404 })
    const total = await employee.action<Property>('addProperty', { database: trips.id, name: 'Total', type: 'rollup', rollup: { relation: link.id, property: amount.id, aggregate: 'sum' } })
    const items = await employee.action<Property>('addProperty', { database: trips.id, name: 'Items', type: 'rollup', rollup: { relation: link.id, property: 'title', aggregate: 'original' } })
    await expect(employee.action('addProperty', { database: trips.id, name: 'Wrong', type: 'rollup', rollup: { relation: link.id, property: 'title', aggregate: 'sum' } })).rejects.toMatchObject({ status: 422 })
    await employee.action('addRow', { database: trips.id, title: 'Berlin', values: { [link.id]: [hotel.id, train.id] } })
    const mine = (await employee.action<Queried>('queryView', { database: trips.id })).rows[0]!.values
    expect(mine[total.id]).toBe(155)
    expect(mine[items.id]).toBe('Hotel, Train')
    const theirs = await colleague.action<Queried>('queryView', { database: trips.id })
    expect(theirs.rows[0]!.values[total.id]).toMatchObject({ error: expect.any(String) })
    expect(JSON.stringify(theirs)).not.toContain('Hotel')
    await employee.action('archivePage', { id: train.id })
    expect((await employee.action<Queried>('queryView', { database: trips.id })).rows[0]!.values[total.id]).toBe(120)
  })
})
