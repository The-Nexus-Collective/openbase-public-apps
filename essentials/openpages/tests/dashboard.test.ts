import { beforeAll, describe, expect, it } from 'vitest'
import { as, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; options?: { id: string }[] }
type Tile = { id: string; view: string; name?: string; width: number; height: number; chart: { kind: string; groupBy: string | null; stackBy?: string | null } }
type View = { id: string; tiles: Tile[] }
type TileData = { id: string; name: string; viewName: string | null; width: number; height: number; rows: number; data: { total: number; groups: { id: string; value: number; parts?: number[] }[]; stacks?: { id: string }[] } | null; titles: Record<string, { title: string }> }
type Queried = { tiles: TileData[] | null }

const employee = as('employee')
const colleague = as('colleague')

describe('dashboard views', () => {
  const ids = { db: '', table: '', open: '', stage: '', points: '', team: '' }
  const option = { todo: '', done: '', red: '', blue: '' }

  beforeAll(async () => {
    const entered = await employee.action<{ own: string }>('enter', {})
    ids.db = (await employee.action<Made>('createDatabase', { parent: entered.own, title: 'Sales' })).id
    const stage = await employee.action<Property>('addProperty', { database: ids.db, name: 'Stage', type: 'select', options: [{ label: 'Todo', color: 'gray' }, { label: 'Done', color: 'green' }] })
    ids.stage = stage.id
    ;[option.todo, option.done] = stage.options!.map((o) => o.id) as [string, string]
    const team = await employee.action<Property>('addProperty', { database: ids.db, name: 'Team', type: 'select', options: [{ label: 'Red', color: 'red' }, { label: 'Blue', color: 'blue' }] })
    ids.team = team.id
    ;[option.red, option.blue] = team.options!.map((o) => o.id) as [string, string]
    ids.points = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Points', type: 'number' })).id
    const [, , , views, open] = await Promise.all([
      employee.action('addRow', { database: ids.db, title: 'A', values: { [ids.stage]: option.todo, [ids.team]: option.red, [ids.points]: 3 } }),
      employee.action('addRow', { database: ids.db, title: 'B', values: { [ids.stage]: option.todo, [ids.team]: option.blue, [ids.points]: 5 } }),
      employee.action('addRow', { database: ids.db, title: 'C', values: { [ids.stage]: option.done, [ids.team]: option.red, [ids.points]: 8 } }),
      employee.action<{ views: { id: string }[] }>('queryView', { database: ids.db }),
      employee.action<Made>('createView', { database: ids.db, name: 'Open', type: 'table', filters: [{ property: ids.stage, op: 'is', value: option.todo }] }),
    ])
    ids.table = views.views[0]!.id
    ids.open = open.id
    await settle()
  })

  it('starts with a number and a chart of the first view, and draws each tile from its own view', async () => {
    const view = await employee.action<View>('createView', { database: ids.db, name: 'Overview', type: 'dashboard' })
    expect(view.tiles.map((t) => [t.view, t.chart.kind, t.width])).toEqual([[ids.table, 'number', 1], [ids.table, 'column', 3]])
    await employee.action('setDashboard', {
      view: view.id,
      tiles: [
        { view: ids.open, name: 'Open points', chart: { kind: 'number', measure: 'sum', of: ids.points }, width: 1, height: 1 },
        { view: ids.table, chart: { kind: 'column', groupBy: ids.stage, stackBy: ids.team, palette: 'colorful' }, width: 4, height: 3 },
      ],
    })
    const q = await employee.action<Queried>('queryView', { database: ids.db, view: view.id })
    const [open, stacked] = q.tiles!
    expect([open!.name, open!.rows, open!.data!.total]).toEqual(['Open points', 2, 8])
    expect([stacked!.viewName, stacked!.width, stacked!.height]).toEqual(['Table', 4, 3])
    expect(stacked!.data!.stacks!.map((s) => s.id)).toEqual([option.red, option.blue])
    expect(stacked!.data!.groups.filter((g) => g.id !== '__none').map((g) => [g.id, g.value, g.parts])).toEqual([[option.todo, 2, [1, 1]], [option.done, 1, [1, 0]]])
    expect(Object.values(stacked!.titles).map((r) => r.title).sort()).toEqual(['A', 'B', 'C'])
  })

  it('applies its own filters to every tile, and refuses a tile from a form, another dashboard or a stranger', async () => {
    const view = await employee.action<View>('createView', { database: ids.db, name: 'Red team', type: 'dashboard', filters: [{ property: ids.team, op: 'is', value: option.red }] })
    const q = await employee.action<Queried>('queryView', { database: ids.db, view: view.id })
    expect(q.tiles!.map((t) => t.data!.total)).toEqual([2, 2])
    const form = await employee.action<Made>('createView', { database: ids.db, name: 'Ask', type: 'form' })
    await Promise.all([
      expect(employee.action('setDashboard', { view: view.id, tiles: [{ view: form.id, chart: { kind: 'number' } }] })).rejects.toThrow(/table, board/),
      expect(employee.action('setDashboard', { view: view.id, tiles: [{ view: view.id, chart: { kind: 'number' } }] })).rejects.toThrow(/table, board/),
      expect(employee.action('setDashboard', { view: view.id, tiles: [{ view: ids.table, width: 5 }] })).rejects.toThrow(/1 to 4 columns/),
      expect(colleague.action('setDashboard', { view: view.id, tiles: [] })).rejects.toThrow(),
    ])
    await employee.action('setDashboard', { view: view.id, tiles: [] })
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: view.id })).tiles).toEqual([])
  })
})
