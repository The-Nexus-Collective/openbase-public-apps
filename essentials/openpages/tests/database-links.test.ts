import { describe, expect, it } from 'vitest'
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

describe('sub-items and dependencies', () => {
  it('nests rows under a parent row, one parent each and never in a circle, and keeps the relation when sub-items are off', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Roadmap' })).id
    await employee.action('addProperty', { database: db, name: 'Parent item', type: 'text' })
    const { subItems } = await employee.action<{ subItems: { on: boolean; property: string; display: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' })
    expect(subItems).toMatchObject({ on: true, display: 'nested' })
    const parent = subItems.property
    const q = await query(db)
    expect(q.subItems).toEqual(subItems)
    expect(q.properties.find((p) => p.id === parent)).toMatchObject({ name: 'Parent item 2', type: 'relation', relation: db })

    const [epic, task, other] = await Promise.all(['Epic', 'Task', 'Other'].map(async (title) => (await employee.action<Made>('addRow', { database: db, title })).id))
    await employee.action('setCell', { row: task!, property: parent, value: [epic] })
    const sub = (await employee.action<Made>('addRow', { database: db, title: 'Subtask', values: { [parent]: [task] } })).id
    await expect(employee.action('setCell', { row: epic!, property: parent, value: [epic] })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row: epic!, property: parent, value: [sub] })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCells', { row: other!, values: { [parent]: [epic, task] } })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('addRow', { database: db, title: 'Twice', values: { [parent]: [epic, task] } })).rejects.toMatchObject({ status: 422 })

    const read = await employee.action<RowRead>('row', { page: epic })
    expect(read.row.subItems).toEqual({ property: parent, rows: [{ id: task, title: 'Task', icon: null }] })
    expect(read.row.blocking).toBeNull()
    expect((await employee.action<RowRead>('row', { page: task })).row.subItems?.rows.map((r) => r.title)).toEqual(['Subtask'])

    expect((await employee.action<{ subItems: { display: string } }>('setSubItems', { database: db, on: true, display: 'flat' })).subItems.display).toBe('flat')
    await expect(member.action('setSubItems', { database: db, on: false })).rejects.toMatchObject({ status: expect.any(Number) })
    await employee.action('setSubItems', { database: db, on: false })
    const off = await query(db)
    expect(off.subItems).toBeNull()
    expect(off.properties.some((p) => p.id === parent)).toBe(true)
    expect(off.rows.find((r) => r.id === task)?.values[parent]).toEqual([epic])
    await employee.action('setCell', { row: other!, property: parent, value: [epic, task] })
    expect((await employee.action<RowRead>('row', { page: epic })).row.subItems).toBeNull()

    const again = await employee.action<{ subItems: { property: string; display: string } }>('setSubItems', { database: db, on: true })
    expect(again.subItems).toMatchObject({ property: parent, display: 'flat' })
    await employee.action('deleteProperty', { database: db, property: parent })
    expect((await query(db)).subItems).toBeNull()
    const fresh = await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' })
    expect(fresh.subItems.property).not.toBe(parent)
  })

  it('links rows that block others, refuses circles, and shifts blocked rows on a timeline only while shifting is on', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Launch' })).id
    const when = (await employee.action<Property>('addProperty', { database: db, name: 'When', type: 'date' })).id
    const timeline = (await employee.action<Made>('createView', { database: db, name: 'Timeline', type: 'timeline' })).id
    const { dependencies } = await employee.action<{ dependencies: { on: boolean; property: string; shift: string } }>('setDependencies', { database: db, on: true, name: 'Blocked by' })
    expect(dependencies).toMatchObject({ on: true, shift: 'overlap' })
    const blockedBy = dependencies.property

    const design = (await employee.action<Made>('addRow', { database: db, title: 'Design', values: { [when]: '2026-12-01', [`${when}:end`]: '2026-12-03' } })).id
    const [build, docs] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Build', values: { [when]: '2026-12-02', [`${when}:end`]: '2026-12-04', [blockedBy]: [design] } }),
      employee.action<Made>('addRow', { database: db, title: 'Docs', values: { [when]: '2026-12-02', [blockedBy]: [design] } }),
    ])
    const ship = (await employee.action<Made>('addRow', { database: db, title: 'Ship', values: { [when]: '2026-12-06', [blockedBy]: [build.id] } })).id
    await expect(employee.action('setCell', { row: design, property: blockedBy, value: [ship] })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row: design, property: blockedBy, value: [design] })).rejects.toMatchObject({ status: 422 })
    expect((await employee.action<RowRead>('row', { page: design })).row.blocking?.rows.map((r) => r.title).sort()).toEqual(['Build', 'Docs'])
    expect((await query(db, timeline)).dependencies).toEqual(dependencies)
    await employee.action('setPageOptions', { id: docs.id, locked: true })

    await employee.action('setCells', { row: design, values: { [when]: '2026-12-03', [`${when}:end`]: '2026-12-05' }, view: timeline })
    expect(await dates(db, timeline, when)).toEqual({
      Design: { start: '2026-12-03', end: '2026-12-05' },
      Build: { start: '2026-12-06', end: '2026-12-08' },
      Docs: { start: '2026-12-02', end: null },
      Ship: { start: '2026-12-09', end: null },
    })

    await employee.action('setCells', { row: build.id, values: { [when]: '2026-12-08', [`${when}:end`]: '2026-12-10' } })
    expect((await dates(db, timeline, when)).Ship).toEqual({ start: '2026-12-09', end: null })

    expect((await employee.action<{ dependencies: { shift: string } }>('setDependencies', { database: db, on: true, shift: 'none' })).dependencies.shift).toBe('none')
    await employee.action('setCells', { row: design, values: { [when]: '2026-12-20' }, view: timeline })
    expect((await dates(db, timeline, when)).Build).toEqual({ start: '2026-12-08', end: '2026-12-10' })

    await employee.action('setDependencies', { database: db, on: false })
    const off = await query(db, timeline)
    expect(off.dependencies).toBeNull()
    expect(off.rows.find((r) => r.id === ship)?.values[blockedBy]).toEqual([build.id])
  })
})
