import { beforeAll, describe, expect, it } from 'vitest'
import { offWeekend } from '../server/database'
import { as, settle } from './helpers'

type Made = { id: string }
type Queried = { rows: { id: string; title: string; values: Record<string, unknown> }[] }

const employee = as('employee')

const database = async (title: string) => {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}
const titles = async (database: string, view: string) => (await employee.action<Queried>('queryView', { database, view })).rows.map((r) => r.title).sort()

describe('sub-items and dependencies, more', () => {
  describe('a parent row with a sub-item', () => {
    const at = {} as { db: string }
    beforeAll(async () => {
      const db = await database('Epics')
      const [{ subItems }, epic] = await Promise.all([
        employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' }),
        employee.action<Made>('addRow', { database: db, title: 'Epic' }).then((r) => r.id),
      ])
      await employee.action('addRow', { database: db, title: 'Task', values: { [subItems.property]: [epic] } })
      at.db = db
      await settle()
    })

    it('shows parents only, parents and sub-items, or sub-items only in a view', async () => {
      const { db } = at
      const view = (name: string) => employee.action<Made>('createView', { database: db, name, type: 'table', display: { subItemFilter: 'parents' } }).then((r) => r.id)
      const changed = (name: string, subItemFilter: string) => view(name).then((id) => employee.action('updateView', { view: id, display: { subItemFilter } }).then(() => titles(db, id)))
      const [onlyParents, onlySubs, all] = await Promise.all([
        view('Parents').then((id) => titles(db, id)),
        changed('Sub-items', 'subs'),
        changed('Both', 'both'),
        view('Wrong').then((id) => expect(employee.action('updateView', { view: id, display: { subItemFilter: 'some' } })).rejects.toMatchObject({ status: 422 })),
      ])
      expect(onlyParents).toEqual(['Epic'])
      expect(onlySubs).toEqual(['Task'])
      expect(all).toEqual(['Epic', 'Task'])
    })
  })

  const release = async (title: string) => {
    const db = await database(title)
    const when = (await employee.action<{ id: string }>('addProperty', { database: db, name: 'When', type: 'date' })).id
    const timeline = (await employee.action<Made>('createView', { database: db, name: 'Timeline', type: 'timeline' })).id
    const { dependencies } = await employee.action<{ dependencies: { property: string; shift: string; weekends?: boolean } }>('setDependencies', { database: db, on: true, shift: 'keep', weekends: true })
    const design = (await employee.action<Made>('addRow', { database: db, title: 'Design', values: { [when]: '2026-11-30' } })).id
    const build = (await employee.action<Made>('addRow', { database: db, title: 'Build', values: { [when]: '2026-12-07', [`${when}:end`]: '2026-12-09', [dependencies.property]: [design] } })).id
    const ship = (await employee.action<Made>('addRow', { database: db, title: 'Ship', values: { [when]: '2026-12-14', [dependencies.property]: [build] } })).id
    await settle()
    return { db, when, timeline, dependencies, design, build, ship }
  }
  const datesAfter = async (r: Awaited<ReturnType<typeof release>>, day: string) => {
    await employee.action('setCells', { row: r.design, values: { [r.when]: day }, view: r.timeline })
    return Object.fromEntries((await employee.action<Queried>('queryView', { database: r.db, view: r.timeline })).rows.map((row) => [row.id, row.values[r.when]]))
  }

  describe('a blocked row moved by the row it waits for', () => {
    const at = {} as Awaited<ReturnType<typeof release>>
    beforeAll(async () => {
      Object.assign(at, await release('Release'))
    })

    it('moves blocked rows by as many days as the row they wait for', async () => {
      expect(at.dependencies).toMatchObject({ shift: 'keep', weekends: true })
      const after = await datesAfter(at, '2026-12-02')
      expect(after[at.build]).toEqual({ start: '2026-12-09', end: '2026-12-11' })
      expect(after[at.ship]).toEqual({ start: '2026-12-16', end: null })
    })
  })

  describe('a blocked row moved onto a weekend', () => {
    const at = {} as Awaited<ReturnType<typeof release>>
    beforeAll(async () => {
      Object.assign(at, await release('Release on weekends'))
    })

    it('moves blocked rows off weekends', async () => {
      expect((await datesAfter(at, '2026-12-05'))[at.build]).toEqual({ start: '2026-12-14', end: '2026-12-16' })
    })
  })

  it('keeps a shifted day off Saturdays and Sundays, in the direction it moves', () => {
    expect(offWeekend('2026-12-04', 1)).toBe(3)
    expect(offWeekend('2026-12-07', -1)).toBe(-3)
    expect(offWeekend('2026-12-07', 2)).toBe(2)
  })
})
