import { beforeAll, describe, expect, it } from 'vitest'
import { as, prepared } from './helpers'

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
  describe('rows nested under a parent row', () => {
    const at = prepared(async () => {
      const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Roadmap', setup: { properties: [{ name: 'Parent item', type: 'text' }], views: [] } })).id
      const [epic, task, other] = await Promise.all([added(db, 'Epic'), added(db, 'Task'), added(db, 'Other')])
      return { db, epic, task, other }
    })

    it('nests rows under a parent row, one parent each and never in a circle', async () => {
      const { db, epic, task, other } = at
      const { subItems } = await employee.action<{ subItems: { on: boolean; property: string; display: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' })
      expect(subItems).toMatchObject({ on: true, display: 'nested' })
      const parent = subItems.property
      const [q, sub] = await Promise.all([query(db), added(db, 'Subtask', { [parent]: [task] }), employee.action('setCell', { row: task, property: parent, value: [epic] })])
      expect(q.subItems).toEqual(subItems)
      expect(q.properties.find((p) => p.id === parent)).toMatchObject({ name: 'Parent item 2', type: 'relation', relation: db })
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
  })

  describe('sub-items shown flat and turned off', () => {
    const roadmap = async () => {
      const db = await database('Roadmap')
      const [{ subItems }, epic] = await Promise.all([employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true }), added(db, 'Epic')])
      const parent = subItems.property
      const [task, other] = await Promise.all([added(db, 'Task', { [parent]: [epic] }), added(db, 'Other')])
      return { db, parent, epic, task, other }
    }
    const at = prepared(async () => {
      const [shown, off] = await Promise.all([
        roadmap(),
        roadmap().then(async (r) => {
          await employee.action('setSubItems', { database: r.db, on: true, display: 'flat' })
          await employee.action('setSubItems', { database: r.db, on: false })
          return r
        }),
      ])
      return { shown, off }
    })

    it('shows sub-items flat, and keeps the relation when sub-items are off', async () => {
      const { db, parent, epic, task, other } = at.shown
      const [flat] = await Promise.all([
        employee.action<{ subItems: { display: string } }>('setSubItems', { database: db, on: true, display: 'flat' }),
        expect(member.action('setSubItems', { database: db, on: false })).rejects.toMatchObject({ status: expect.any(Number) }),
      ])
      expect(flat.subItems.display).toBe('flat')
      await employee.action('setSubItems', { database: db, on: false })
      const [off, , read] = await Promise.all([
        query(db),
        employee.action('setCell', { row: other, property: parent, value: [epic, task] }),
        employee.action<RowRead>('row', { page: epic }),
      ])
      expect(off.subItems).toBeNull()
      expect(off.properties.some((p) => p.id === parent)).toBe(true)
      expect(off.rows.find((r) => r.id === task)?.values[parent]).toEqual([epic])
      expect(read.row.subItems).toBeNull()
    })

    it('turns sub-items on again with the relation they kept, or a new one once it is deleted', async () => {
      const { db, parent } = at.off
      const again = await employee.action<{ subItems: { property: string; display: string } }>('setSubItems', { database: db, on: true })
      expect(again.subItems).toMatchObject({ property: parent, display: 'flat' })
      await employee.action('deleteProperty', { database: db, property: parent })
      expect((await query(db)).subItems).toBeNull()
      const fresh = await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' })
      expect(fresh.subItems.property).not.toBe(parent)
    })
  })
})

describe('dependencies', () => {
  async function launch(title: string) {
    const setup = { properties: [{ name: 'When', type: 'date' }], views: [{ name: 'Timeline', type: 'timeline', by: 'When' }] }
    const { id: db, view: timeline } = await employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title, setup })
    const [{ dependencies }, { properties }] = await Promise.all([
      employee.action<{ dependencies: { on: boolean; property: string; shift: string } }>('setDependencies', { database: db, on: true, name: 'Blocked by' }),
      query(db),
    ])
    const when = properties.find((p) => p.name === 'When')!.id
    const blockedBy = dependencies.property
    const design = await added(db, 'Design', { [when]: '2026-12-01', [`${when}:end`]: '2026-12-03' })
    const [build, docs] = await Promise.all([
      added(db, 'Build', { [when]: '2026-12-02', [`${when}:end`]: '2026-12-04', [blockedBy]: [design] }),
      added(db, 'Docs', { [when]: '2026-12-02', [blockedBy]: [design] }),
    ])
    const [ship] = await Promise.all([added(db, 'Ship', { [when]: '2026-12-06', [blockedBy]: [build] }), employee.action('setPageOptions', { id: docs, locked: true })])
    return { db, when, timeline, dependencies, blockedBy, design, build, docs, ship }
  }

  describe('a row blocking others', () => {
    const at = prepared(() => launch('Launch'))

    it('links rows that block others and refuses circles', async () => {
      const { db, timeline, dependencies, blockedBy, design, ship } = at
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

    it('shifts the rows a row blocks when it moves on a timeline but not locked rows, and nothing when it moves outside a timeline', async () => {
      const { db, when, timeline, design, build } = at
      await employee.action('setCells', { row: design, values: { [when]: '2026-12-03', [`${when}:end`]: '2026-12-05' }, view: timeline })
      expect(await dates(db, timeline, when)).toEqual({
        Design: { start: '2026-12-03', end: '2026-12-05' },
        Build: { start: '2026-12-06', end: '2026-12-08' },
        Docs: { start: '2026-12-02', end: null },
        Ship: { start: '2026-12-09', end: null },
      })

      await employee.action('setCells', { row: build, values: { [when]: '2026-12-10', [`${when}:end`]: '2026-12-12' } })
      expect((await dates(db, timeline, when)).Ship).toEqual({ start: '2026-12-09', end: null })
    })

    const shifted = prepared(async () => {
      const [kept, still] = await Promise.all([
        launch('Kept').then(async (l) => {
          await employee.action('setCells', { row: l.design, values: { [l.when]: '2026-12-03', [`${l.when}:end`]: '2026-12-05' }, view: l.timeline })
          await employee.action('setCells', { row: l.build, values: { [l.when]: '2026-12-10', [`${l.when}:end`]: '2026-12-12' } })
          return l
        }),
        launch('Still'),
      ])
      return { kept, still }
    })

    it('shifts the rows a row blocks by as many days and off weekends when asked', async () => {
      const { db, when, timeline, design } = shifted.kept
      const keep = await employee.action<{ dependencies: { shift: string; weekends?: boolean } }>('setDependencies', { database: db, on: true, shift: 'keep', weekends: true })
      expect(keep.dependencies).toMatchObject({ shift: 'keep', weekends: true })
      await employee.action('setCells', { row: design, values: { [when]: '2026-12-05', [`${when}:end`]: '2026-12-07' }, view: timeline })
      expect(await dates(db, timeline, when)).toEqual({
        Design: { start: '2026-12-05', end: '2026-12-07' },
        Build: { start: '2026-12-14', end: '2026-12-16' },
        Docs: { start: '2026-12-02', end: null },
        Ship: { start: '2026-12-11', end: null },
      })
    })

    it('shifts nothing while shifting is off, and keeps the links when dependencies are off', async () => {
      const { db, when, timeline, blockedBy, design, build, ship } = shifted.still
      const none = await employee.action<{ dependencies: { shift: string } }>('setDependencies', { database: db, on: true, shift: 'none' })
      expect(none.dependencies.shift).toBe('none')
      await employee.action('setCells', { row: design, values: { [when]: '2026-12-20' }, view: timeline })
      expect((await dates(db, timeline, when)).Build).toEqual({ start: '2026-12-02', end: '2026-12-04' })

      await employee.action('setDependencies', { database: db, on: false })
      const off = await query(db, timeline)
      expect(off.dependencies).toBeNull()
      expect(off.rows.find((r) => r.id === ship)?.values[blockedBy]).toEqual([build])
    })
  })
})
