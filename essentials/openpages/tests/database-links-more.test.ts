import { describe, expect, it } from 'vitest'
import { offWeekend } from '../server/database'
import { as } from './helpers'

type Made = { id: string }
type Queried = { rows: { id: string; title: string; values: Record<string, unknown> }[] }

const employee = as('employee')

const database = async (title: string) => {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}
const titles = async (database: string, view: string) => (await employee.action<Queried>('queryView', { database, view })).rows.map((r) => r.title).sort()

describe('sub-items and dependencies, more', () => {
  it('shows parents only, parents and sub-items, or sub-items only in a view', async () => {
    const db = await database('Epics')
    const { subItems } = await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true, name: 'Parent item' })
    const epic = (await employee.action<Made>('addRow', { database: db, title: 'Epic' })).id
    await employee.action('addRow', { database: db, title: 'Task', values: { [subItems.property]: [epic] } })
    const view = (await employee.action<Made>('createView', { database: db, name: 'Parents', type: 'table', display: { subItemFilter: 'parents' } })).id
    expect(await titles(db, view)).toEqual(['Epic'])
    await employee.action('updateView', { view, display: { subItemFilter: 'subs' } })
    expect(await titles(db, view)).toEqual(['Task'])
    await employee.action('updateView', { view, display: { subItemFilter: 'both' } })
    expect(await titles(db, view)).toEqual(['Epic', 'Task'])
    await expect(employee.action('updateView', { view, display: { subItemFilter: 'some' } })).rejects.toMatchObject({ status: 422 })
  })

  it('moves blocked rows by as many days as the row they wait for, and off weekends', async () => {
    const db = await database('Release')
    const when = (await employee.action<{ id: string }>('addProperty', { database: db, name: 'When', type: 'date' })).id
    const timeline = (await employee.action<Made>('createView', { database: db, name: 'Timeline', type: 'timeline' })).id
    const { dependencies } = await employee.action<{ dependencies: { property: string; shift: string; weekends?: boolean } }>('setDependencies', { database: db, on: true, shift: 'keep', weekends: true })
    expect(dependencies).toMatchObject({ shift: 'keep', weekends: true })
    const design = (await employee.action<Made>('addRow', { database: db, title: 'Design', values: { [when]: '2026-11-30' } })).id
    const build = (await employee.action<Made>('addRow', { database: db, title: 'Build', values: { [when]: '2026-12-07', [`${when}:end`]: '2026-12-09', [dependencies.property]: [design] } })).id
    const ship = (await employee.action<Made>('addRow', { database: db, title: 'Ship', values: { [when]: '2026-12-14', [dependencies.property]: [build] } })).id
    await employee.action('setCells', { row: design, values: { [when]: '2026-12-02' }, view: timeline })
    const after = Object.fromEntries((await employee.action<Queried>('queryView', { database: db, view: timeline })).rows.map((r) => [r.id, r.values[when]]))
    expect(after[build]).toEqual({ start: '2026-12-09', end: '2026-12-11' })
    expect(after[ship]).toEqual({ start: '2026-12-16', end: null })
    await employee.action('setCells', { row: design, values: { [when]: '2026-12-05' }, view: timeline })
    const moved = Object.fromEntries((await employee.action<Queried>('queryView', { database: db, view: timeline })).rows.map((r) => [r.id, r.values[when]]))
    expect(moved[build]).toEqual({ start: '2026-12-14', end: '2026-12-16' })
  })

  it('keeps a shifted day off Saturdays and Sundays, in the direction it moves', () => {
    expect(offWeekend('2026-12-04', 1)).toBe(3)
    expect(offWeekend('2026-12-07', -1)).toBe(-3)
    expect(offWeekend('2026-12-07', 2)).toBe(2)
  })
})
