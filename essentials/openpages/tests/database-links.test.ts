import { beforeAll, describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Property = { id: string; name: string; type: string; relation?: string | null }
type Linking = { property: string; rows: { id: string; title: string }[] }
type RowRead = { row: { values: Record<string, unknown>; subItems: Linking | null; blocking: Linking | null } }
type Queried = {
  properties: Property[]
  views: { id: string }[]
  rows: { id: string; title: string; values: Record<string, unknown> }[]
  subItems: { on: boolean; property: string; display: string } | null
  dependencies: { on: boolean; property: string; shift: string } | null
}

const employee = as('employee')
const member = as('member')

const query = (database: string, view?: string) => employee.action<Queried>('queryView', { database, ...(view ? { view } : {}) })
const dates = async (database: string, view: string, when: string) => Object.fromEntries((await query(database, view)).rows.map((r) => [r.title, r.values[when]]))

let own = ''

beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const database = async (title: string) => (await employee.action<Made>('createDatabase', { parent: own, title })).id
const added = async (database: string, title: string, values: Record<string, unknown> = {}) => (await employee.action<Made>('addRow', { database, title, values })).id

describe('sub-items', () => {
  it('nests rows under a parent row, one parent each and never in a circle', async () => {
    const db = await database('Roadmap')
    await employee.action('addProperty', { database: db, name: 'Parent item', type: 'text' })
    const { subItems } = await employee.action<{ subItems: { on: boolean; property: string; display: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' })
    expect(subItems).toMatchObject({ on: true, display: 'nested' })
    const parent = subItems.property
    const [q, epic, task, other] = await Promise.all([query(db), added(db, 'Epic'), added(db, 'Task'), added(db, 'Other')])
    expect(q.subItems).toEqual(subItems)
    expect(q.properties.find((p) => p.id === parent)).toMatchObject({ name: 'Parent item 2', type: 'relation', relation: db })

    const [sub] = await Promise.all([added(db, 'Subtask', { [parent]: [task] }), employee.action('setCell', { row: task, property: parent, value: [epic] })])
    const [read, below] = await Promise.all([
      employee.action<RowRead>('row', { page: epic }),
      employee.action<RowRead>('row', { page: task }),
      expect(employee.action('setCell', { row: epic, property: parent, value: [epic] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row: epic, property: parent, value: [sub] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCells', { row: other, values: { [parent]: [epic, task] } })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('addRow', { database: db, title: 'Twice', values: { [parent]: [epic, task] } })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(read.row.subItems).toEqual({ property: parent, rows: [{ id: task, title: 'Task', icon: null }] })
    expect(read.row.blocking).toBeNull()
    expect(below.row.subItems?.rows.map((r) => r.title)).toEqual(['Subtask'])
  })

  it('shows sub-items flat, and keeps the relation when sub-items are off', async () => {
    const db = await database('Roadmap')
    const parent = (await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true })).subItems.property
    const epic = await added(db, 'Epic')
    const [task, other, flat] = await Promise.all([
      added(db, 'Task', { [parent]: [epic] }),
      added(db, 'Other'),
      employee.action<{ subItems: { display: string } }>('setSubItems', { database: db, on: true, display: 'flat' }),
      expect(member.action('setSubItems', { database: db, on: false })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    expect(flat.subItems.display).toBe('flat')
    await employee.action('setSubItems', { database: db, on: false })
    const off = await query(db)
    expect(off.subItems).toBeNull()
    expect(off.properties.some((p) => p.id === parent)).toBe(true)
    expect(off.rows.find((r) => r.id === task)?.values[parent]).toEqual([epic])
    await employee.action('setCell', { row: other, property: parent, value: [epic, task] })
    expect((await employee.action<RowRead>('row', { page: epic })).row.subItems).toBeNull()
  })

  it('turns sub-items on again with the relation it had, and with a new one once that is deleted', async () => {
    const db = await database('Roadmap')
    const parent = (await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true, display: 'flat' })).subItems.property
    await employee.action('setSubItems', { database: db, on: false })
    const again = await employee.action<{ subItems: { property: string; display: string } }>('setSubItems', { database: db, on: true })
    expect(again.subItems).toMatchObject({ property: parent, display: 'flat' })
    await employee.action('deleteProperty', { database: db, property: parent })
    expect((await query(db)).subItems).toBeNull()
    const fresh = await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' })
    expect(fresh.subItems.property).not.toBe(parent)
  })
})

describe('dependencies', () => {
  async function launch(title: string) {
    const db = await database(title)
    const when = (await employee.action<Property>('addProperty', { database: db, name: 'When', type: 'date' })).id
    const timeline = (await employee.action<Made>('createView', { database: db, name: 'Timeline', type: 'timeline' })).id
    const { dependencies } = await employee.action<{ dependencies: { on: boolean; property: string; shift: string } }>('setDependencies', { database: db, on: true, name: 'Blocked by' })
    const blockedBy = dependencies.property
    const design = await added(db, 'Design', { [when]: '2026-12-01', [`${when}:end`]: '2026-12-03' })
    const [build, docs] = await Promise.all([
      added(db, 'Build', { [when]: '2026-12-02', [`${when}:end`]: '2026-12-04', [blockedBy]: [design] }),
      added(db, 'Docs', { [when]: '2026-12-02', [blockedBy]: [design] }),
    ])
    const [ship] = await Promise.all([added(db, 'Ship', { [when]: '2026-12-06', [blockedBy]: [build] }), employee.action('setPageOptions', { id: docs, locked: true })])
    return { db, when, timeline, dependencies, blockedBy, design, build, docs, ship }
  }

  it('links rows that block others and refuses circles', async () => {
    const { db, timeline, dependencies, blockedBy, design, ship } = await launch('Launch')
    expect(dependencies).toMatchObject({ on: true, shift: 'overlap' })
    const [read, q] = await Promise.all([
      employee.action<RowRead>('row', { page: design }),
      query(db, timeline),
      expect(employee.action('setCell', { row: design, property: blockedBy, value: [ship] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row: design, property: blockedBy, value: [design] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(read.row.blocking?.rows.map((r) => r.title).sort()).toEqual(['Build', 'Docs'])
    expect(q.dependencies).toEqual(dependencies)
  })

  it('shifts the rows a row blocks when it moves on a timeline, but not locked rows', async () => {
    const { db, when, timeline, design } = await launch('Launch')
    await employee.action('setCells', { row: design, values: { [when]: '2026-12-03', [`${when}:end`]: '2026-12-05' }, view: timeline })
    expect(await dates(db, timeline, when)).toEqual({
      Design: { start: '2026-12-03', end: '2026-12-05' },
      Build: { start: '2026-12-06', end: '2026-12-08' },
      Docs: { start: '2026-12-02', end: null },
      Ship: { start: '2026-12-09', end: null },
    })
  })

  it('shifts nothing when a row changes outside a timeline', async () => {
    const { db, when, timeline, build } = await launch('Launch')
    await employee.action('setCells', { row: build, values: { [when]: '2026-12-08', [`${when}:end`]: '2026-12-10' } })
    expect((await dates(db, timeline, when)).Ship).toEqual({ start: '2026-12-06', end: null })
  })

  it('shifts nothing while shifting is off', async () => {
    const { db, when, timeline, design } = await launch('Launch')
    expect((await employee.action<{ dependencies: { shift: string } }>('setDependencies', { database: db, on: true, shift: 'none' })).dependencies.shift).toBe('none')
    await employee.action('setCells', { row: design, values: { [when]: '2026-12-20' }, view: timeline })
    expect((await dates(db, timeline, when)).Build).toEqual({ start: '2026-12-02', end: '2026-12-04' })
  })

  it('keeps the links when dependencies are off', async () => {
    const { db, timeline, blockedBy, build, ship } = await launch('Launch')
    await employee.action('setDependencies', { database: db, on: false })
    const off = await query(db, timeline)
    expect(off.dependencies).toBeNull()
    expect(off.rows.find((r) => r.id === ship)?.values[blockedBy]).toEqual([build])
  })
})
