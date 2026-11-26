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

describe('conditional colour, display options and linked views', () => {
  it('colours the rows a colour rule matches, first rule first, only for rows the view reads', async () => {
    const db = await database('Colours')
    const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
    const big = await employee.action<Made>('addRow', { database: db, title: 'Big', values: { [size]: 9 } })
    const small = await employee.action<Made>('addRow', { database: db, title: 'Small', values: { [size]: 1 } })
    await employee.action('addRow', { database: db, title: 'Middle', values: { [size]: 5 } })
    const view = (await employee.action<Queried>('queryView', { database: db })).views[0]!.id
    const colors = [{ color: 'red', filters: [{ property: size, op: 'gt', value: 7 }] }, { color: 'green', match: 'or', filters: [{ property: size, op: 'lt', value: 2 }, { property: 'title', op: 'is', value: 'Big' }] }]
    await employee.action('updateView', { view, display: { colors, showTitle: false, showIcons: false, verticalLines: true } })
    const read = await employee.action<{ colors: Record<string, string>; view: { display: Record<string, unknown> } }>('queryView', { database: db, view })
    expect(read.colors).toEqual({ [big.id]: 'red', [small.id]: 'green' })
    expect(read.view.display).toMatchObject({ showTitle: false, showIcons: false, verticalLines: true, colors: [{ color: 'red', match: 'and', groups: [] }, { color: 'green', match: 'or' }] })
    await employee.action('updateView', { view, filters: [{ property: size, op: 'lt', value: 5 }] })
    expect((await employee.action<{ colors: Record<string, string> }>('queryView', { database: db, view })).colors).toEqual({ [small.id]: 'green' })
    await expect(employee.action('updateView', { view, display: { colors: [{ color: 'teal', filters: [] }] } })).rejects.toMatchObject({ status: 422 })
  })

  it('lays out the page of every row: properties at the top, hidden ones and empty ones left out', async () => {
    const db = await database('Layout')
    const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
    const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
    const row = await employee.action<Made>('addRow', { database: db, title: 'One' })
    const set = await employee.action<{ layout: { top: string[]; hidden: string[]; hideEmpty: boolean; collapsed: boolean } }>('setPageLayout', { database: db, top: [size], hidden: [note], hideEmpty: true })
    expect(set.layout).toEqual({ top: [size], hidden: [note], hideEmpty: true, collapsed: false, whenEmpty: [], icons: true })
    expect((await employee.action<{ row: { layout: unknown } }>('row', { page: row.id })).row.layout).toEqual(set.layout)
    expect((await employee.action<{ pageLayout: unknown }>('queryView', { database: db })).pageLayout).toEqual(set.layout)
    await expect(employee.action('setPageLayout', { database: db, top: [size], hidden: [size] })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setPageLayout', { database: db, top: ['nope'] })).rejects.toMatchObject({ status: 422 })
    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('setPageLayout', { database: db, collapsed: true })).rejects.toMatchObject({ status: 403 })
  })

  it('hides a property while it is empty, turns the property icons off, and goes back to the original layout', async () => {
    const db = await database('Layout per property')
    const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
    const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
    const set = await employee.action<{ layout: unknown }>('setPageLayout', { database: db, top: [size], whenEmpty: [note, size], icons: false })
    expect(set.layout).toMatchObject({ top: [size], whenEmpty: [note], icons: false, hideEmpty: false })
    expect(await employee.action('setPageLayout', { database: db, reset: true })).toEqual({ layout: null })
    expect((await employee.action<{ pageLayout: unknown }>('queryView', { database: db })).pageLayout).toBeNull()
  })

  it('groups properties into named sections and a details panel, each property in one place', async () => {
    const db = await database('Sections')
    const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
    const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
    type Laid = { layout: { sections?: { id: string; name: string; properties: string[] }[]; details?: string[] } }
    const set = await employee.action<Laid>('setPageLayout', { database: db, sections: [{ name: '  Money ', properties: [size] }], details: [note] })
    expect(set.layout.sections).toEqual([{ id: expect.stringMatching(/^s/), name: 'Money', properties: [size] }])
    expect(set.layout.details).toEqual([note])
    const kept = await employee.action<Laid>('setPageLayout', { database: db, top: [size] })
    expect(kept.layout).toMatchObject({ top: [size], sections: [{ id: set.layout.sections![0]!.id, properties: [] }], details: [note] })
    await expect(employee.action('setPageLayout', { database: db, details: [note], sections: [{ name: 'Twice', properties: [note] }] })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setPageLayout', { database: db, sections: [{ name: ' ', properties: [] }] })).rejects.toMatchObject({ status: 422 })
  })

  it('shows a row page in tabs of its relation properties only', async () => {
    const db = await database('Tabbed')
    const other = await database('Linked')
    const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
    const link = (await employee.action<Property>('addProperty', { database: db, name: 'Tasks', type: 'relation', relation: other })).id
    const set = await employee.action<{ layout: unknown }>('setPageLayout', { database: db, structure: 'tabbed', tabs: [link] })
    expect(set.layout).toMatchObject({ structure: 'tabbed', tabs: [link] })
    await expect(employee.action('setPageLayout', { database: db, tabs: [note] })).rejects.toMatchObject({ status: 422 })
    expect((await employee.action<{ layout: unknown }>('setPageLayout', { database: db, structure: 'simple' })).layout).not.toHaveProperty('structure')
  })

  it('gives a linked view block views of its own, apart from the views of the database, and opens a view by its link', async () => {
    const db = await database('Source')
    const { own } = await employee.action<{ own: string }>('enter', {})
    const host = (await employee.action<Made>('createPage', { parent: own, title: 'Host' })).id
    const holder = `${host}:block1`
    expect((await employee.action<Queried>('queryView', { database: db, holder })).views.map((v) => v.name)).toEqual(['Table'])
    const linked = await employee.action<View>('createView', { database: db, name: 'Mine', type: 'board', holder })
    expect((await employee.action<Queried>('queryView', { database: db, holder })).views.map((v) => v.id)).toEqual([linked.id])
    expect((await employee.action<Queried>('queryView', { database: db })).views.map((v) => v.name)).toEqual(['Table'])
    expect((await employee.action<Queried>('queryView', { database: db, view: linked.id })).view.id).toBe(linked.id)
    await employee.action('deleteView', { view: linked.id })
    await expect(employee.action('createView', { database: db, name: 'Bad', type: 'table', holder: 'no holder' })).rejects.toMatchObject({ status: 422 })
  })

  it('keeps a shortcut to a row template among the favourites, naming the database a new row goes in', async () => {
    const db = await database('Meetings')
    const tpl = await employee.action<Made>('addRow', { database: db, title: 'Weekly' })
    await employee.action('setTemplate', { page: tpl.id, on: true })
    await employee.action('favorite', { page: tpl.id, on: true })
    const { pages } = await employee.action<{ pages: { id: string; template?: string }[] }>('favorites', {})
    expect(pages.find((p) => p.id === tpl.id)).toMatchObject({ template: db })
    const made = await employee.action<Made>('addRow', { database: db, template: tpl.id })
    expect((await employee.action<Queried>('queryView', { database: db })).rows.map((r) => r.id)).toContain(made.id)
    await employee.action('favorite', { page: tpl.id, on: false })
  })

  it('draws a number chart of every row the view keeps', async () => {
    const db = await database('Figures')
    const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
    for (const n of [2, 3, 5]) await employee.action('addRow', { database: db, title: `Row ${n}`, values: { [size]: n } })
    const chart = await employee.action<View>('createView', { database: db, name: 'Total', type: 'chart', chart: { kind: 'number', measure: 'sum', of: size } })
    const read = await employee.action<{ chart: { total: number; groups: unknown[] } }>('queryView', { database: db, view: chart.id })
    expect(read.chart.total).toBe(10)
    expect(read.chart.groups).toHaveLength(1)
  })
})
