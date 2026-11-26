import { beforeAll, describe, expect, it } from 'vitest'
import { relationChoices } from '../server/database'
import type { Ctx } from '../server/engine'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string }
type Queried = { rows: { id: string; title: string }[]; views: { id: string }[] }

const employee = as('employee')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function filteredEach(db: string, sets: unknown[][]): Promise<string[][]> {
  return Promise.all(sets.map(async (filters, i) => {
    const view = (await employee.action<{ id: string }>('createView', { database: db, name: `Check ${i}`, type: 'table', filters })).id
    return (await employee.action<Queried>('queryView', { database: db, view })).rows.map((r) => r.title).sort()
  }))
}

type Setup = { name: string; type: string }[]

async function shops(properties: Setup, rows: { title: string; values: Record<string, unknown> }[]) {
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
    const [[clients, acme, globex], db] = await Promise.all([
      (async () => {
        const clients = (await employee.action<Made>('createDatabase', { parent: own, title: 'Clients' })).id
        const [acme, globex] = await Promise.all(['Acme', 'Globex'].map(async (title) => (await employee.action<Made>('addRow', { database: clients, title })).id))
        return [clients, acme!, globex!] as const
      })(),
      employee.action<Made>('createDatabase', { parent: own, title: 'Invoices' }).then((m) => m.id),
    ])
    const client = (await employee.action<Property>('addProperty', { database: db, name: 'Client', type: 'relation', relation: clients })).id
    await Promise.all([
      employee.action('addRow', { database: db, title: 'March', values: { [client]: [acme] } }),
      employee.action('addRow', { database: db, title: 'April', values: { [client]: [acme, globex] } }),
      employee.action('addRow', { database: db, title: 'Draft' }),
    ])

    expect(await filteredEach(db, [
      [{ property: client, op: 'has', value: globex }],
      [{ property: client, op: 'has', value: acme }],
      [{ property: client, op: 'empty' }],
      [{ property: client, op: 'filled' }],
    ])).toEqual([['April'], ['April', 'March'], ['Draft'], ['April', 'March']])
  })

  it('filters when and by whom a row was made or changed, and formulas by their result', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Orders' })).id
    const add = async (name: string, type: string, formula?: string) => (await employee.action<Property>('addProperty', { database: db, name, type, ...(formula ? { formula } : {}) })).id
    const count = await add('Count', 'number')
    const [made, edited, by, changer] = await Promise.all([add('Made', 'created'), add('Changed', 'edited'), add('Made by', 'createdBy'), add('Changed by', 'editedBy')])
    const [double, label, big] = await Promise.all([add('Double', 'formula', 'prop("Count") * 2'), add('Label', 'formula', 'if(prop("Count") > 2, "big", "small")'), add('Big', 'formula', 'prop("Count") > 2')])
    await Promise.all([employee.action('addRow', { database: db, title: 'Pens', values: { [count]: 1 } }), employee.action('addRow', { database: db, title: 'Paper', values: { [count]: 5 } })])

    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    expect(await filteredEach(db, [
      [{ property: made, op: 'gte', value: today }, { property: made, op: 'lte', value: today }],
      [{ property: made, op: 'lte', value: yesterday }],
      [{ property: edited, op: 'before', value: tomorrow }],
      [{ property: edited, op: 'after', value: today }],
      [{ property: by, op: 'is', value: people.employee.id }],
      [{ property: changer, op: 'is', value: people.colleague.id }],
      [{ property: double, op: 'gt', value: 4 }],
      [{ property: double, op: 'is', value: '2' }],
      [{ property: label, op: 'contains', value: 'sma' }],
      [{ property: big, op: 'is', value: true }],
      [{ property: big, op: 'is', value: false }],
    ])).toEqual([['Paper', 'Pens'], [], ['Paper', 'Pens'], [], ['Paper', 'Pens'], [], ['Paper'], ['Pens'], ['Pens'], ['Paper'], ['Pens']])
  })
})

describe('choices for a relation filter', () => {
  it('lists the linked rows unfiltered by any view, searches them and keeps the picked one', async () => {
    const made = await employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title: 'Projects' })
    const projects = made.id
    const archived = (await employee.action<Property>('addProperty', { database: projects, name: 'Archived', type: 'checkbox' })).id
    const ids = [(await employee.action<Made>('addRow', { database: projects, title: 'Project 00', values: { [archived]: true } })).id]
    const [rest] = await Promise.all([
      Promise.all(['Project 01', 'Project 02', 'Project 03'].map(async (title) => (await employee.action<Made>('addRow', { database: projects, title })).id)),
      employee.action('updateView', { view: made.view, filters: [{ property: archived, op: 'is', value: false }] }),
    ])
    ids.push(...rest)

    type Choices = { rows: { id: string; title: string }[]; more: boolean }
    const linked = ids.slice(1)
    const [first, found, only, many] = await Promise.all([
      employee.action<Choices>('relationChoices', { database: projects, browse: true }),
      employee.action<Choices>('relationChoices', { database: projects, browse: true, search: '03', ids: [ids[0]] }),
      employee.action<Choices>('relationChoices', { database: projects, ids: [ids[2]] }),
      employee.action<Choices>('relationChoices', { database: projects, ids: linked }),
    ])
    expect(first.rows.map((r) => r.id).sort()).toEqual([...ids].sort())
    expect(first.rows[0]!.id).toBe(ids[0])
    expect(first.more).toBe(false)

    expect(found.rows.map((r) => r.title)).toEqual(['Project 03', 'Project 00'])
    expect(found.more).toBe(false)

    expect(only.rows.map((r) => r.title)).toEqual(['Project 02'])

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
    const made = await employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title: 'Diary' })
    const db = made.id
    const created = (await employee.action<Property>('addProperty', { database: db, name: 'Made', type: 'created' })).id
    const east = 'Pacific/Kiritimati'
    const west = 'Etc/GMT+12'
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: east, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const view = made.view
    await Promise.all([
      employee.action('addRow', { database: db, title: 'Entry' }),
      employee.action('updateView', { view, filters: [{ property: created, op: 'gte', value: day }, { property: created, op: 'lte', value: day }] }),
    ])
    const titles = async (timeZone?: string) => (await employee.action<Queried>('queryView', { database: db, view, ...(timeZone ? { timeZone } : {}) })).rows.map((r) => r.title)
    const [inEast, inWest, unknown, plain] = await Promise.all([titles(east), titles(west), titles('Not/AZone'), titles()])
    expect(inEast).toEqual(['Entry'])
    expect(inWest).toEqual([])
    expect(unknown).toEqual(plain)
  })
})
