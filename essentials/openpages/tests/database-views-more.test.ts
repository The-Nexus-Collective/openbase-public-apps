import { beforeAll, describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; name?: string; options?: { id: string; label: string }[] }
type View = { id: string; name: string; type: string; filters: unknown[]; sorts: unknown[]; limit: number | null; position: number }
type Queried = { rows: { id: string; title: string }[]; views: View[]; view: View; total: number }

const employee = as('employee')
const colleague = as('colleague')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function database(title: string) {
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

const addProperty = async (database: string, name: string, type: string) => (await employee.action<Property>('addProperty', { database, name, type })).id

describe('load limit', () => {
  it('shows as many rows as the view loads, more when asked, and says how many there are', async () => {
    const db = await database('Many')
    const [queried] = await Promise.all([
      employee.action<Queried>('queryView', { database: db }),
      ...Array.from({ length: 12 }, (_, i) => employee.action('addRow', { database: db, title: `Row ${String(i).padStart(2, '0')}` })),
    ])
    const view = queried.views[0]!.id
    await employee.action('updateView', { view, limit: 10 })
    const [first, more, calendar] = await Promise.all([
      employee.action<Queried>('queryView', { database: db, view }),
      employee.action<Queried>('queryView', { database: db, view, shown: 20 }),
      employee.action<View>('createView', { database: db, name: 'Dates', type: 'calendar', limit: 10 }),
      expect(employee.action('updateView', { view, limit: 7 })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(first.view.limit).toBe(10)
    expect(first.rows).toHaveLength(10)
    expect(first.total).toBe(12)
    expect(more.rows).toHaveLength(12)
    await employee.action('updateView', { view, limit: 0 })
    const [all, dates] = await Promise.all([employee.action<Queried>('queryView', { database: db, view }), employee.action<Queried>('queryView', { database: db, view: calendar.id })])
    expect(all.view.limit).toBeNull()
    expect(all.rows).toHaveLength(12)
    expect(dates.rows).toHaveLength(12)
  })
})

describe('duplicating a view', () => {
  it('copies a view right after it with its type, filters and sorts', async () => {
    const db = await database('Views')
    const size = await addProperty(db, 'Size', 'number')
    const big = await employee.action<View>('createView', { database: db, name: 'Big', type: 'list', filters: [{ property: size, op: 'gt', value: 2 }], sorts: [{ property: size, direction: 'desc' }], limit: 25 })
    await employee.action('createView', { database: db, name: 'Last', type: 'table' })
    const copy = await employee.action<View>('duplicateView', { view: big.id, name: 'Big (copy)' })
    expect(copy).toMatchObject({ name: 'Big (copy)', type: 'list', filters: big.filters, sorts: big.sorts, limit: 25 })
    const [queried] = await Promise.all([
      employee.action<Queried>('queryView', { database: db }),
      employee.action('sharePage', { id: db, viewers: [people.colleague.id] }),
      expect(employee.action('duplicateView', { view: big.id, name: ' ' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(queried.views.map((v) => v.name)).toEqual(['Table', 'Big', 'Big (copy)', 'Last'])
    await expect(colleague.action('duplicateView', { view: big.id, name: 'Mine' })).rejects.toMatchObject({ status: 403 })
  })
})

describe('searching rows', () => {
  it('finds rows by their title, text, options, numbers and unique ID', async () => {
    const made = await employee.action<Made>('createDatabase', {
      parent: own,
      title: 'Search',
      setup: { properties: [{ name: 'Note', type: 'text' }, { name: 'Kind', type: 'select', options: ['Hardware', 'Software'] }, { name: 'Cost', type: 'number' }], views: [] },
    })
    const db = made.id
    const [queried] = await Promise.all([
      employee.action<{ properties: Property[] }>('queryView', { database: db }),
      employee.action('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'ASSET' }),
    ])
    const named = (name: string) => queried.properties.find((p) => p.name === name)!
    const [note, kind, cost] = [named('Note').id, named('Kind'), named('Cost').id]
    await Promise.all([
      employee.action('addRow', { database: db, title: 'Laptop', values: { [note]: 'For the new designer', [kind.id]: kind.options![0]!.id, [cost]: 1450 } }),
      employee.action('addRow', { database: db, title: 'Editor licence', values: { [kind.id]: kind.options![1]!.id, [cost]: 90 } }),
    ])
    await employee.action('addRow', { database: db, title: 'Desk' })
    const found = async (search: string) => (await employee.action<Queried>('queryView', { database: db, search })).rows.map((r) => r.title).sort()
    await Promise.all([
      expect(found('designer')).resolves.toEqual(['Laptop']),
      expect(found('software')).resolves.toEqual(['Editor licence']),
      expect(found('145')).resolves.toEqual(['Laptop']),
      expect(found('desk')).resolves.toEqual(['Desk']),
      expect(found('ASSET-3')).resolves.toEqual(['Desk']),
      expect(found('nothing here')).resolves.toEqual([]),
    ])
  })
})

describe('conditional colour, display options and linked views', () => {
  async function sized(title: string) {
    const db = await database(title)
    const size = await addProperty(db, 'Size', 'number')
    const [big, small, , queried] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Big', values: { [size]: 9 } }),
      employee.action<Made>('addRow', { database: db, title: 'Small', values: { [size]: 1 } }),
      employee.action('addRow', { database: db, title: 'Middle', values: { [size]: 5 } }),
      employee.action<Queried>('queryView', { database: db }),
    ])
    const view = queried.views[0]!.id
    const colors = [{ color: 'red', filters: [{ property: size, op: 'gt', value: 7 }] }, { color: 'green', match: 'or', filters: [{ property: size, op: 'lt', value: 2 }, { property: 'title', op: 'is', value: 'Big' }] }]
    await employee.action('updateView', { view, display: { colors, showTitle: false, showIcons: false, verticalLines: true } })
    return { db, size, big, small, view }
  }

  it('colours the rows a colour rule matches, first rule first', async () => {
    const { db, big, small, view } = await sized('Colours')
    const [read] = await Promise.all([
      employee.action<{ colors: Record<string, string>; view: { display: Record<string, unknown> } }>('queryView', { database: db, view }),
      expect(employee.action('updateView', { view, display: { colors: [{ color: 'teal', filters: [] }] } })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(read.colors).toEqual({ [big.id]: 'red', [small.id]: 'green' })
    expect(read.view.display).toMatchObject({ showTitle: false, showIcons: false, verticalLines: true, colors: [{ color: 'red', match: 'and', groups: [] }, { color: 'green', match: 'or' }] })
  })

  it('colours only the rows the view reads', async () => {
    const { db, size, small, view } = await sized('Colours')
    await employee.action('updateView', { view, filters: [{ property: size, op: 'lt', value: 5 }] })
    expect((await employee.action<{ colors: Record<string, string> }>('queryView', { database: db, view })).colors).toEqual({ [small.id]: 'green' })
  })

  it('lays out the page of every row: properties at the top, hidden ones and empty ones left out', async () => {
    const db = await database('Layout')
    const size = await addProperty(db, 'Size', 'number')
    const note = await addProperty(db, 'Note', 'text')
    const [row] = await Promise.all([employee.action<Made>('addRow', { database: db, title: 'One' }), employee.action('sharePage', { id: db, viewers: [people.colleague.id] })])
    const set = await employee.action<{ layout: { top: string[]; hidden: string[]; hideEmpty: boolean; collapsed: boolean } }>('setPageLayout', { database: db, top: [size], hidden: [note], hideEmpty: true })
    expect(set.layout).toEqual({ top: [size], hidden: [note], hideEmpty: true, collapsed: false, whenEmpty: [], icons: true })
    const [read, queried] = await Promise.all([
      employee.action<{ row: { layout: unknown } }>('row', { page: row.id }),
      employee.action<{ pageLayout: unknown }>('queryView', { database: db }),
      expect(employee.action('setPageLayout', { database: db, top: [size], hidden: [size] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setPageLayout', { database: db, top: ['nope'] })).rejects.toMatchObject({ status: 422 }),
      expect(colleague.action('setPageLayout', { database: db, collapsed: true })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(read.row.layout).toEqual(set.layout)
    expect(queried.pageLayout).toEqual(set.layout)
  })

  it('hides a property while it is empty, turns the property icons off, and goes back to the original layout', async () => {
    const db = await database('Layout per property')
    const size = await addProperty(db, 'Size', 'number')
    const note = await addProperty(db, 'Note', 'text')
    const set = await employee.action<{ layout: unknown }>('setPageLayout', { database: db, top: [size], whenEmpty: [note, size], icons: false })
    expect(set.layout).toMatchObject({ top: [size], whenEmpty: [note], icons: false, hideEmpty: false })
    expect(await employee.action('setPageLayout', { database: db, reset: true })).toEqual({ layout: null })
    expect((await employee.action<{ pageLayout: unknown }>('queryView', { database: db })).pageLayout).toBeNull()
  })

  it('groups properties into named sections and a details panel, each property in one place', async () => {
    const db = await database('Sections')
    const size = await addProperty(db, 'Size', 'number')
    const note = await addProperty(db, 'Note', 'text')
    type Laid = { layout: { sections?: { id: string; name: string; properties: string[] }[]; details?: string[] } }
    const set = await employee.action<Laid>('setPageLayout', { database: db, sections: [{ name: '  Money ', properties: [size] }], details: [note] })
    expect(set.layout.sections).toEqual([{ id: expect.stringMatching(/^s/), name: 'Money', properties: [size] }])
    expect(set.layout.details).toEqual([note])
    const [kept] = await Promise.all([
      employee.action<Laid>('setPageLayout', { database: db, top: [size] }),
      expect(employee.action('setPageLayout', { database: db, details: [note], sections: [{ name: 'Twice', properties: [note] }] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setPageLayout', { database: db, sections: [{ name: ' ', properties: [] }] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(kept.layout).toMatchObject({ top: [size], sections: [{ id: set.layout.sections![0]!.id, properties: [] }], details: [note] })
  })

  it('shows a row page in tabs of its relation properties only', async () => {
    const [db, other] = await Promise.all([database('Tabbed'), database('Linked')])
    const note = await addProperty(db, 'Note', 'text')
    const link = (await employee.action<Property>('addProperty', { database: db, name: 'Tasks', type: 'relation', relation: other })).id
    const set = await employee.action<{ layout: unknown }>('setPageLayout', { database: db, structure: 'tabbed', tabs: [link] })
    expect(set.layout).toMatchObject({ structure: 'tabbed', tabs: [link] })
    await expect(employee.action('setPageLayout', { database: db, tabs: [note] })).rejects.toMatchObject({ status: 422 })
    expect((await employee.action<{ layout: unknown }>('setPageLayout', { database: db, structure: 'simple' })).layout).not.toHaveProperty('structure')
  })

  it('gives a linked view block views of its own, apart from the views of the database, and opens a view by its link', async () => {
    const [db, host] = await Promise.all([database('Source'), employee.action<Made>('createPage', { parent: own, title: 'Host' }).then((p) => p.id)])
    const holder = `${host}:block1`
    expect((await employee.action<Queried>('queryView', { database: db, holder })).views.map((v) => v.name)).toEqual(['Table'])
    const linked = await employee.action<View>('createView', { database: db, name: 'Mine', type: 'board', holder })
    const [held, plain, opened] = await Promise.all([
      employee.action<Queried>('queryView', { database: db, holder }),
      employee.action<Queried>('queryView', { database: db }),
      employee.action<Queried>('queryView', { database: db, view: linked.id }),
    ])
    expect(held.views.map((v) => v.id)).toEqual([linked.id])
    expect(plain.views.map((v) => v.name)).toEqual(['Table'])
    expect(opened.view.id).toBe(linked.id)
    await Promise.all([
      employee.action('deleteView', { view: linked.id }),
      expect(employee.action('createView', { database: db, name: 'Bad', type: 'table', holder: 'no holder' })).rejects.toMatchObject({ status: 422 }),
    ])
  })

  it('keeps a shortcut to a row template among the favourites, naming the database a new row goes in', async () => {
    const db = await database('Meetings')
    const tpl = await employee.action<Made>('addRow', { database: db, title: 'Weekly' })
    await employee.action('setTemplate', { page: tpl.id, on: true })
    await employee.action('favorite', { page: tpl.id, on: true })
    const [{ pages }, made] = await Promise.all([
      employee.action<{ pages: { id: string; template?: string }[] }>('favorites', {}),
      employee.action<Made>('addRow', { database: db, template: tpl.id }),
    ])
    expect(pages.find((p) => p.id === tpl.id)).toMatchObject({ template: db })
    const [queried] = await Promise.all([employee.action<Queried>('queryView', { database: db }), employee.action('favorite', { page: tpl.id, on: false })])
    expect(queried.rows.map((r) => r.id)).toContain(made.id)
  })

  it('draws a number chart of every row the view keeps', async () => {
    const db = await database('Figures')
    const size = await addProperty(db, 'Size', 'number')
    await Promise.all([2, 3, 5].map((n) => employee.action('addRow', { database: db, title: `Row ${n}`, values: { [size]: n } })))
    const chart = await employee.action<View>('createView', { database: db, name: 'Total', type: 'chart', chart: { kind: 'number', measure: 'sum', of: size } })
    const read = await employee.action<{ chart: { total: number; groups: unknown[] } }>('queryView', { database: db, view: chart.id })
    expect(read.chart.total).toBe(10)
    expect(read.chart.groups).toHaveLength(1)
  })
})
