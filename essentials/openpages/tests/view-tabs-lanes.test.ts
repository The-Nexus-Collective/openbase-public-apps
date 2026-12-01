import { beforeAll, describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Option = { id: string; label: string }
type Property = { id: string; name: string; type: string; options?: Option[] }
type View = { id: string; name: string; position: number; display: Record<string, unknown> }
type Lane = { id: string; label: string; rows: string[] }
type Queried = { views: View[]; view: View; properties: Property[]; lanes: Lane[] | null; groups: { id: string; rows: { id: string }[] }[] | null; covers: Record<string, { id: string }>; coverYs: Record<string, number> }

const employee = as('employee')
const colleague = as('colleague')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function tracker(title: string) {
  const setup = { properties: [{ name: 'Stage', type: 'status', options: [{ label: 'Not started' }, { label: 'In progress' }, { label: 'Done' }] }, { name: 'Team', type: 'select', options: ['Web', 'Mobile'] }], views: [] }
  const db = (await employee.action<Made>('createDatabase', { parent: own, title, setup })).id
  const { properties, views } = await employee.action<Queried>('queryView', { database: db })
  const named = (name: string) => properties.find((p) => p.name === name)!
  const [stage, team] = [named('Stage'), named('Team')]
  return { db, first: views[0]!.id, stage: stage.id, team: team.id, todo: stage.options![0]!.id, doing: stage.options![1]!.id, web: team.options![0]!.id, mobile: team.options![1]!.id }
}

describe('view tabs', () => {
  it('[S900] moves a view between two others by its position, for whoever may change the database', async () => {
    const { db, first } = await tracker('Ordered')
    const second = await employee.action<View>('createView', { database: db, name: 'Board', type: 'board' })
    const third = await employee.action<View>('createView', { database: db, name: 'List', type: 'list' })
    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    const listed = (await employee.action<Queried>('queryView', { database: db })).views
    const position = (listed[0]!.position + listed[1]!.position) / 2
    const [moved] = await Promise.all([
      employee.action<View>('updateView', { view: third.id, position }),
      expect(colleague.action('updateView', { view: second.id, position: -5 })).rejects.toBeTruthy(),
    ])
    expect(moved.position).toBe(position)
    const [mine, theirs] = await Promise.all([employee.action<Queried>('queryView', { database: db }), colleague.action<Queried>('queryView', { database: db })])
    expect(mine.views.map((v) => v.id)).toEqual([first, third.id, second.id])
    expect(theirs.views.map((v) => v.id)).toEqual([first, third.id, second.id])
  })

  it('[S901] keeps whether the view tabs show icons, text or both, and refuses anything else', async () => {
    const { db, first } = await tracker('Tabs')
    const [icons] = await Promise.all([
      employee.action<View>('updateView', { view: first, display: { tabs: 'icon' } }),
      expect(employee.action('updateView', { view: first, display: { tabs: 'emoji' } })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(icons.display.tabs).toBe('icon')
    await employee.action('updateView', { view: first, display: { showTitle: false } })
    expect((await employee.action<Queried>('queryView', { database: db, view: first })).view.display).toMatchObject({ tabs: 'icon', showTitle: false })
  })
})

describe('board lanes and covers', () => {
  it('[S902] gives a board grouped twice a lane per value of its sub-group, and a card moved to another lane and column changes both values', async () => {
    const ids = await tracker('Lanes')
    const [board, a, b] = await Promise.all([
      employee.action<View>('createView', { database: ids.db, name: 'Board', type: 'board', groupBy: ids.stage, subGroupBy: ids.team }),
      employee.action<Made>('addRow', { database: ids.db, title: 'Login', values: { [ids.stage]: ids.todo, [ids.team]: ids.web } }),
      employee.action<Made>('addRow', { database: ids.db, title: 'Push', values: { [ids.stage]: ids.todo } }),
    ])
    const before = await employee.action<Queried>('queryView', { database: ids.db, view: board.id })
    const lane = (id: string) => before.lanes?.find((l) => l.id === id)?.rows
    expect(lane(ids.web)).toEqual([a.id])
    expect(lane('__none')).toEqual([b.id])
    await employee.action('setCells', { row: b.id, values: { [ids.stage]: ids.doing, [ids.team]: ids.mobile } })
    const after = await employee.action<Queried>('queryView', { database: ids.db, view: board.id })
    expect(after.lanes?.find((l) => l.id === ids.mobile)?.rows).toEqual([b.id])
    expect(after.groups?.find((g) => g.id === ids.doing)?.rows.map((r) => r.id)).toEqual([b.id])
    await employee.action('updateView', { view: board.id, display: { collapsed: [`lane:${ids.web}`] } })
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: board.id })).view.display.collapsed).toEqual([`lane:${ids.web}`])
    await employee.action('updateView', { view: board.id, clearSubGroup: true })
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: board.id })).lanes).toBeNull()
  })

  it('[S903] shows the part of a row cover its page shows on the board card', async () => {
    const ids = await tracker('Covers')
    const [board, row, file] = await Promise.all([
      employee.action<View>('createView', { database: ids.db, name: 'Board', type: 'board', groupBy: ids.stage, display: { cardPreview: 'cover' } }),
      employee.action<Made>('addRow', { database: ids.db, title: 'Launch', values: { [ids.stage]: ids.todo } }),
      employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'launch.png' }),
    ])
    const asset = await employee.action<Made>('attachAsset', { page: row.id, file })
    await employee.action('setPageLook', { id: row.id, cover: asset.id, coverY: 20 })
    const seen = await employee.action<Queried>('queryView', { database: ids.db, view: board.id })
    expect(seen.covers[row.id]?.id).toBe(file.id)
    expect(seen.coverYs).toEqual({ [row.id]: 20 })
  })
})
