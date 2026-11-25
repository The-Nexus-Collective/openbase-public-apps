import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type View = { id: string; name: string; type: string; filters: unknown[]; sorts: unknown[]; limit: number | null; position: number }
type Queried = { rows: { id: string; title: string }[]; views: View[]; view: View; total: number }

const employee = as('employee')
const colleague = as('colleague')

async function database(title: string) {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

describe('load limit', () => {
  it('shows as many rows as the view loads, more when asked, and says how many there are', async () => {
    const db = await database('Many')
    for (let i = 0; i < 12; i++) await employee.action('addRow', { database: db, title: `Row ${String(i).padStart(2, '0')}` })
    const view = (await employee.action<Queried>('queryView', { database: db })).views[0]!.id
    await employee.action('updateView', { view, limit: 10 })
    const first = await employee.action<Queried>('queryView', { database: db, view })
    expect(first.view.limit).toBe(10)
    expect(first.rows).toHaveLength(10)
    expect(first.total).toBe(12)
    expect((await employee.action<Queried>('queryView', { database: db, view, shown: 20 })).rows).toHaveLength(12)
    await expect(employee.action('updateView', { view, limit: 7 })).rejects.toMatchObject({ status: 422 })
    await employee.action('updateView', { view, limit: 0 })
    const all = await employee.action<Queried>('queryView', { database: db, view })
    expect(all.view.limit).toBeNull()
    expect(all.rows).toHaveLength(12)
    const calendar = await employee.action<View>('createView', { database: db, name: 'Dates', type: 'calendar', limit: 10 })
    expect((await employee.action<Queried>('queryView', { database: db, view: calendar.id })).rows).toHaveLength(12)
  })
})

describe('duplicating a view', () => {
  it('copies a view right after it with its type, filters and sorts', async () => {
    const db = await database('Views')
    const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
    const big = await employee.action<View>('createView', { database: db, name: 'Big', type: 'list', filters: [{ property: size, op: 'gt', value: 2 }], sorts: [{ property: size, direction: 'desc' }], limit: 25 })
    await employee.action('createView', { database: db, name: 'Last', type: 'table' })
    const copy = await employee.action<View>('duplicateView', { view: big.id, name: 'Big (copy)' })
    expect(copy).toMatchObject({ name: 'Big (copy)', type: 'list', filters: big.filters, sorts: big.sorts, limit: 25 })
    const views = (await employee.action<Queried>('queryView', { database: db })).views
    expect(views.map((v) => v.name)).toEqual(['Table', 'Big', 'Big (copy)', 'Last'])

    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('duplicateView', { view: big.id, name: 'Mine' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('duplicateView', { view: big.id, name: ' ' })).rejects.toMatchObject({ status: 422 })
  })
})

describe('searching rows', () => {
  it('finds rows by their title, text, options, numbers and unique ID', async () => {
    const db = await database('Search')
    const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
    const kind = await employee.action<Property>('addProperty', { database: db, name: 'Kind', type: 'select', options: [{ label: 'Hardware' }, { label: 'Software' }] })
    const cost = (await employee.action<Property>('addProperty', { database: db, name: 'Cost', type: 'number' })).id
    await employee.action('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'ASSET' })
    await employee.action('addRow', { database: db, title: 'Laptop', values: { [note]: 'For the new designer', [kind.id]: kind.options![0]!.id, [cost]: 1450 } })
    await employee.action('addRow', { database: db, title: 'Editor licence', values: { [kind.id]: kind.options![1]!.id, [cost]: 90 } })
    await employee.action('addRow', { database: db, title: 'Desk' })
    const found = async (search: string) => (await employee.action<Queried>('queryView', { database: db, search })).rows.map((r) => r.title).sort()
    expect(await found('designer')).toEqual(['Laptop'])
    expect(await found('software')).toEqual(['Editor licence'])
    expect(await found('145')).toEqual(['Laptop'])
    expect(await found('desk')).toEqual(['Desk'])
    expect(await found('ASSET-3')).toEqual(['Desk'])
    expect(await found('nothing here')).toEqual([])
  })
})
