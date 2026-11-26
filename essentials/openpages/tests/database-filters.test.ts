import { describe, expect, it } from 'vitest'
import { relationChoices } from '../server/database'
import type { Ctx } from '../server/engine'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string }
type Queried = { rows: { id: string; title: string }[]; views: { id: string }[] }

const employee = as('employee')

async function filtered(db: string, filters: unknown[]): Promise<string[]> {
  const view = (await employee.action<Queried>('queryView', { database: db })).views[0]!.id
  await employee.action('updateView', { view, filters })
  return (await employee.action<Queried>('queryView', { database: db, view })).rows.map((r) => r.title).sort()
}

async function filteredEach(db: string, sets: unknown[][]): Promise<string[][]> {
  return Promise.all(sets.map(async (filters, i) => {
    const view = (await employee.action<{ id: string }>('createView', { database: db, name: `Check ${i}`, type: 'table', filters })).id
    return (await employee.action<Queried>('queryView', { database: db, view })).rows.map((r) => r.title).sort()
  }))
}

type Setup = { name: string; type: string }[]

async function shops(properties: Setup, rows: { title: string; values: Record<string, unknown> }[]) {
  const { own } = await employee.action<{ own: string }>('enter', {})
  const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Shops', setup: { properties, views: [] } })).id
  const listed = await employee.action<{ properties: { id: string; name: string }[] }>('queryView', { database: db })
  const props = Object.fromEntries(listed.properties.map((p) => [p.name, p.id]))
  await Promise.all(rows.map((r) => employee.action('addRow', { database: db, title: r.title, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [props[k], v])) })))
  return { db, props }
}

const staffed = () =>
  shops([{ name: 'City', type: 'text' }, { name: 'Staff', type: 'number' }], [
    { title: 'Bakery', values: { City: 'Oslo', Staff: 4 } },
    { title: 'Florist', values: { City: 'Bergen', Staff: 2 } },
    { title: 'Grocer', values: { City: 'Oslo', Staff: 9 } },
    { title: 'Kiosk', values: {} },
  ])

describe('filters on every property type', () => {
  it('filters text and url by their operators', async () => {
    const { db, props } = await shops([{ name: 'City', type: 'text' }, { name: 'Site', type: 'url' }], [
      { title: 'Bakery', values: { City: 'Oslo', Site: 'https://bakery.example' } },
      { title: 'Florist', values: { City: 'Bergen' } },
      { title: 'Grocer', values: { City: 'Oslo' } },
      { title: 'Kiosk', values: {} },
    ])
    expect(await filteredEach(db, [
      [{ property: props.City, op: 'is', value: 'Oslo' }],
      [{ property: props.City, op: 'contains', value: 'erg' }],
      [{ property: props.City, op: 'empty' }],
      [{ property: props.Site, op: 'filled' }],
    ])).toEqual([['Bakery', 'Grocer'], ['Florist'], ['Kiosk'], ['Bakery']])
  })

  it('compares numbers by is, is not, greater and less', async () => {
    const { db, props } = await staffed()
    expect(await filteredEach(db, [
      [{ property: props.Staff, op: 'is', value: 4 }],
      [{ property: props.Staff, op: 'isNot', value: 4 }],
      [{ property: props.Staff, op: 'gt', value: 4 }],
      [{ property: props.Staff, op: 'gte', value: 4 }],
      [{ property: props.Staff, op: 'lt', value: 4 }],
    ])).toEqual([['Bakery'], ['Florist', 'Grocer', 'Kiosk'], ['Grocer'], ['Bakery', 'Grocer'], ['Florist']])
  })

  it('combines a number filter with another, finds empty numbers, and refuses a number that is not one', async () => {
    const { db, props } = await staffed()
    expect(await filteredEach(db, [
      [{ property: props.Staff, op: 'lte', value: 4 }, { property: props.City, op: 'is', value: 'Oslo' }],
      [{ property: props.Staff, op: 'empty' }],
    ])).toEqual([['Bakery'], ['Kiosk']])
    await expect(filteredEach(db, [[{ property: props.Staff, op: 'isNot', value: 'four' }]])).rejects.toMatchObject({ status: 422 })
  })

  it('filters relations by a linked row or by being empty', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const clients = (await employee.action<Made>('createDatabase', { parent: own, title: 'Clients' })).id
    const acme = (await employee.action<Made>('addRow', { database: clients, title: 'Acme' })).id
    const globex = (await employee.action<Made>('addRow', { database: clients, title: 'Globex' })).id
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Invoices' })).id
    const client = (await employee.action<Property>('addProperty', { database: db, name: 'Client', type: 'relation', relation: clients })).id
    await employee.action('addRow', { database: db, title: 'March', values: { [client]: [acme] } })
    await employee.action('addRow', { database: db, title: 'April', values: { [client]: [acme, globex] } })
    await employee.action('addRow', { database: db, title: 'Draft' })

    expect(await filtered(db, [{ property: client, op: 'has', value: globex }])).toEqual(['April'])
    expect(await filtered(db, [{ property: client, op: 'has', value: acme }])).toEqual(['April', 'March'])
    expect(await filtered(db, [{ property: client, op: 'empty' }])).toEqual(['Draft'])
    expect(await filtered(db, [{ property: client, op: 'filled' }])).toEqual(['April', 'March'])
  })

  it('filters when and by whom a row was made or changed, and formulas by their result', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Orders' })).id
    const count = (await employee.action<Property>('addProperty', { database: db, name: 'Count', type: 'number' })).id
    const made = (await employee.action<Property>('addProperty', { database: db, name: 'Made', type: 'created' })).id
    const edited = (await employee.action<Property>('addProperty', { database: db, name: 'Changed', type: 'edited' })).id
    const by = (await employee.action<Property>('addProperty', { database: db, name: 'Made by', type: 'createdBy' })).id
    const changer = (await employee.action<Property>('addProperty', { database: db, name: 'Changed by', type: 'editedBy' })).id
    const double = (await employee.action<Property>('addProperty', { database: db, name: 'Double', type: 'formula', formula: 'prop("Count") * 2' })).id
    const label = (await employee.action<Property>('addProperty', { database: db, name: 'Label', type: 'formula', formula: 'if(prop("Count") > 2, "big", "small")' })).id
    const big = (await employee.action<Property>('addProperty', { database: db, name: 'Big', type: 'formula', formula: 'prop("Count") > 2' })).id
    await employee.action('addRow', { database: db, title: 'Pens', values: { [count]: 1 } })
    await employee.action('addRow', { database: db, title: 'Paper', values: { [count]: 5 } })

    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    expect(await filtered(db, [{ property: made, op: 'gte', value: today }, { property: made, op: 'lte', value: today }])).toEqual(['Paper', 'Pens'])
    expect(await filtered(db, [{ property: made, op: 'lte', value: yesterday }])).toEqual([])
    expect(await filtered(db, [{ property: edited, op: 'before', value: tomorrow }])).toEqual(['Paper', 'Pens'])
    expect(await filtered(db, [{ property: edited, op: 'after', value: today }])).toEqual([])
    expect(await filtered(db, [{ property: by, op: 'is', value: people.employee.id }])).toEqual(['Paper', 'Pens'])
    expect(await filtered(db, [{ property: changer, op: 'is', value: people.colleague.id }])).toEqual([])

    expect(await filtered(db, [{ property: double, op: 'gt', value: 4 }])).toEqual(['Paper'])
    expect(await filtered(db, [{ property: double, op: 'is', value: '2' }])).toEqual(['Pens'])
    expect(await filtered(db, [{ property: label, op: 'contains', value: 'sma' }])).toEqual(['Pens'])
    expect(await filtered(db, [{ property: big, op: 'is', value: true }])).toEqual(['Paper'])
    expect(await filtered(db, [{ property: big, op: 'is', value: false }])).toEqual(['Pens'])
  })
})

describe('choices for a relation filter', () => {
  it('lists the linked rows unfiltered by any view, searches them and keeps the picked one', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const projects = (await employee.action<Made>('createDatabase', { parent: own, title: 'Projects' })).id
    const archived = (await employee.action<Property>('addProperty', { database: projects, name: 'Archived', type: 'checkbox' })).id
    const ids = [(await employee.action<Made>('addRow', { database: projects, title: 'Project 00', values: { [archived]: true } })).id]
    ids.push(...(await Promise.all(['Project 01', 'Project 02', 'Project 03'].map(async (title) => (await employee.action<Made>('addRow', { database: projects, title })).id))))
    await filtered(projects, [{ property: archived, op: 'is', value: false }])

    type Choices = { rows: { id: string; title: string }[]; more: boolean }
    const first = await employee.action<Choices>('relationChoices', { database: projects, browse: true })
    expect(first.rows.map((r) => r.id).sort()).toEqual([...ids].sort())
    expect(first.rows[0]!.id).toBe(ids[0])
    expect(first.more).toBe(false)

    const found = await employee.action<Choices>('relationChoices', { database: projects, browse: true, search: '03', ids: [ids[0]] })
    expect(found.rows.map((r) => r.title)).toEqual(['Project 03', 'Project 00'])
    expect(found.more).toBe(false)

    const only = await employee.action<Choices>('relationChoices', { database: projects, ids: [ids[2]] })
    expect(only.rows.map((r) => r.title)).toEqual(['Project 02'])

    const linked = ids.slice(1)
    const many = await employee.action<Choices>('relationChoices', { database: projects, ids: linked })
    expect(many.rows.map((r) => r.id).sort()).toEqual([...linked].sort())
  })
})

describe('choices for a relation filter, a page at a time', () => {
  it('shows one page of rows and says when there are more', async () => {
    const cells = ['Project 00', 'Project 01', 'Project 02', 'Project 03'].map((title, i) => ({ page: `p${i}`, title, icon: null }))
    const collections: Record<string, unknown> = {
      pages: { get: async () => ({ id: 'projects', kind: 'database', status: 'active', title: 'Projects' }) },
      cells: { list: async ({ limit }: { limit: number }) => cells.slice(0, limit) },
    }
    const ctx = { db: { collection: (name: string) => collections[name] } } as unknown as Ctx
    const paged = await relationChoices(ctx, { database: 'projects', browse: true }, 3)
    expect(paged.rows.map((r) => r.title)).toEqual(['Project 00', 'Project 01', 'Project 02'])
    expect(paged.more).toBe(true)
    expect((await relationChoices(ctx, { database: 'projects', browse: true }, 4)).more).toBe(false)
  })
})

describe("when a row was made, in the reader's time zone", () => {
  it('compares the day the reader sees, not the UTC day', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Diary' })).id
    const made = (await employee.action<Property>('addProperty', { database: db, name: 'Made', type: 'created' })).id
    await employee.action('addRow', { database: db, title: 'Entry' })
    const east = 'Pacific/Kiritimati'
    const west = 'Etc/GMT+12'
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: east, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const view = (await employee.action<Queried>('queryView', { database: db })).views[0]!.id
    await employee.action('updateView', { view, filters: [{ property: made, op: 'gte', value: day }, { property: made, op: 'lte', value: day }] })
    const titles = async (timeZone?: string) => (await employee.action<Queried>('queryView', { database: db, view, ...(timeZone ? { timeZone } : {}) })).rows.map((r) => r.title)
    expect(await titles(east)).toEqual(['Entry'])
    expect(await titles(west)).toEqual([])
    expect(await titles('Not/AZone')).toEqual(await titles())
  })
})
