import { describe, expect, it } from 'vitest'
import { as, prepared } from './helpers'

type Made = { id: string }
type Property = { id: string; options?: { id: string }[] }
type TileData = { id: string; database?: string; rows: number; data: { total: number } | null; properties?: { id: string }[] }
type Queried = { tiles: TileData[] | null; views: { id: string }[] }

const employee = as('employee')
const colleague = as('colleague')

const select = (name: string) => ({ name, type: 'select', options: [{ label: 'Red', color: 'red' }, { label: 'Blue', color: 'blue' }] })

const at = prepared(async () => {
  const { own } = await employee.action<{ own: string }>('enter', {})
  const [sales, support] = await Promise.all([employee.action<Made>('createDatabase', { parent: own, title: 'Sales' }), employee.action<Made>('createDatabase', { parent: own, title: 'Support' })])
  const [team, theirTeam, points] = await Promise.all([
    employee.action<Property>('addProperty', { database: sales.id, ...select('Team') }),
    employee.action<Property>('addProperty', { database: support.id, ...select('team') }),
    employee.action<Property>('addProperty', { database: support.id, name: 'Points', type: 'number' }),
  ])
  const [red, blue] = theirTeam.options!.map((o) => o.id) as [string, string]
  const [, , , salesViews, supportViews] = await Promise.all([
    employee.action('addRow', { database: support.id, title: 'Ticket 1', values: { [theirTeam.id]: red, [points.id]: 3 } }),
    employee.action('addRow', { database: support.id, title: 'Ticket 2', values: { [theirTeam.id]: blue, [points.id]: 5 } }),
    employee.action('addRow', { database: support.id, title: 'Ticket 3', values: { [theirTeam.id]: red, [points.id]: 8 } }),
    employee.action<Queried>('queryView', { database: sales.id }),
    employee.action<Queried>('queryView', { database: support.id }),
  ])
  return { sales: sales.id, support: support.id, team, points: points.id, salesTable: salesViews.views[0]!.id, supportTable: supportViews.views[0]!.id }
})

const tile = (over: Record<string, unknown> = {}) => ({ view: at.supportTable, database: at.support, chart: { kind: 'number', measure: 'sum', of: at.points }, width: 1, height: 1, ...over })

describe('dashboard tiles from other databases', () => {
  it('draws a tile from a view of another database', async () => {
    const view = await employee.action<Made>('createView', { database: at.sales, name: 'Everything', type: 'dashboard' })
    await employee.action('setDashboard', { view: view.id, tiles: [tile()] })
    const [drawn] = (await employee.action<Queried>('queryView', { database: at.sales, view: view.id })).tiles!
    expect(drawn).toMatchObject({ database: at.support, rows: 3, data: { total: 16 } })
  })

  it('filters another database by a property of the same name and type', async () => {
    const red = at.team.options![0]!.id
    const view = await employee.action<Made>('createView', { database: at.sales, name: 'Red', type: 'dashboard', filters: [{ property: at.team.id, op: 'is', value: red }] })
    await employee.action('setDashboard', { view: view.id, tiles: [tile()] })
    const [drawn] = (await employee.action<Queried>('queryView', { database: at.sales, view: view.id })).tiles!
    expect(drawn).toMatchObject({ rows: 2, data: { total: 11 } })
  })

  it('refuses a tile from a database the person may not read', async () => {
    const { own } = await colleague.action<{ own: string }>('enter', {})
    const theirs = await colleague.action<Made>('createDatabase', { parent: own, title: 'Private' })
    const [view, their] = await Promise.all([employee.action<Made>('createView', { database: at.sales, name: 'Theirs', type: 'dashboard' }), colleague.action<Queried>('queryView', { database: theirs.id })])
    await expect(employee.action('setDashboard', { view: view.id, tiles: [tile({ database: theirs.id, view: their.views[0]!.id, chart: { kind: 'number' } })] })).rejects.toMatchObject({ status: 422 })
  })
})
