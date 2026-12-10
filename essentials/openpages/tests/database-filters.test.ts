import { beforeAll, describe, expect, it } from 'vitest'
import { relationChoices } from '../server/database'
import type { Ctx } from '../server/engine'
import { as, prepared } from './helpers'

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

describe('filters on every property type', () => {
  const shopped = prepared(() =>
    shops([{ name: 'City', type: 'text' }, { name: 'Staff', type: 'number' }], [
      { title: 'Bakery', values: { City: 'Oslo', Staff: 4 } },
      { title: 'Florist', values: { City: 'Bergen', Staff: 2 } },
      { title: 'Grocer', values: { City: 'Oslo', Staff: 9 } },
      { title: 'Kiosk', values: {} },
    ]),
  )

  it('filters text and numbers in the database, combines them, finds empty ones and refuses a number that is not one', async () => {
    const { db, props } = shopped
    const [found] = await Promise.all([
      filteredEach(db, [
        [{ property: props.City, op: 'is', value: 'Oslo' }],
        [{ property: props.City, op: 'contains', value: 'erg' }],
        [{ property: props.Staff, op: 'gt', value: 4 }],
        [{ property: props.Staff, op: 'lte', value: 4 }, { property: props.City, op: 'is', value: 'Oslo' }],
        [{ property: props.Staff, op: 'empty' }],
      ]),
      expect(filteredEach(db, [[{ property: props.Staff, op: 'isNot', value: 'four' }]])).rejects.toMatchObject({ status: 422 }),
    ])
    expect(found).toEqual([['Bakery', 'Grocer'], ['Florist'], ['Grocer'], ['Bakery'], ['Kiosk']])
  })
})

describe('choices for a relation filter', () => {
  const projectRows = prepared(async () => {
    const made = await employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title: 'Projects' })
    const projects = made.id
    const archived = (await employee.action<Property>('addProperty', { database: projects, name: 'Archived', type: 'checkbox' })).id
    const ids = [(await employee.action<Made>('addRow', { database: projects, title: 'Project 00', values: { [archived]: true } })).id]
    const [rest] = await Promise.all([
      Promise.all(['Project 01', 'Project 02', 'Project 03'].map(async (title) => (await employee.action<Made>('addRow', { database: projects, title })).id)),
      employee.action('updateView', { view: made.view, filters: [{ property: archived, op: 'is', value: false }] }),
    ])
    ids.push(...rest)
    return { projects, ids }
  })

  it('lists the linked rows unfiltered by any view, searches them and keeps the picked one', async () => {
    const { projects, ids } = projectRows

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
    const titles = async (timeZone: string) => (await employee.action<Queried>('queryView', { database: db, view, timeZone })).rows.map((r) => r.title)
    const [inEast, inWest] = await Promise.all([titles(east), titles(west)])
    expect(inEast).toEqual(['Entry'])
    expect(inWest).toEqual([])
  })
})
