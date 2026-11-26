import { beforeAll, describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Option = { id: string; label: string }
type Property = { id: string; name: string; type: string; options?: Option[] }
type Display = Record<string, unknown> & { calculations?: Record<string, string> }
type View = { id: string; type: string; groupBy: string | null; subGroupBy: string | null; display: Display }
type CalcValue = { kind: string; value?: number; from?: string; to?: string }
type Section = { id: string; value: string; count: number; rows: string[]; calculations: Record<string, CalcValue>; sections?: Section[] }
type Queried = { view: View; rows: { id: string }[]; sections: Section[] | null; calculations: Record<string, CalcValue>; excerpts: Record<string, string> }

const employee = as('employee')
const member = as('member')

describe('grouped views, calculations and display settings', () => {
  async function pipeline() {
    const own = (await employee.action<{ own: string }>('enter', {})).own
    const setup = {
      properties: [
        { name: 'Stage', type: 'status', options: [{ label: 'Not started' }, { label: 'In progress' }, { label: 'Done' }] },
        { name: 'Priority', type: 'select', options: ['High', 'Low'] },
        { name: 'Amount', type: 'number' },
        { name: 'Due', type: 'date' },
        { name: 'Signed', type: 'checkbox' },
        { name: 'Note', type: 'text' },
      ],
      views: [],
    }
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Deals Pipeline', setup })).id
    const { properties } = await employee.action<{ properties: Property[] }>('queryView', { database: db })
    const named = (name: string) => properties.find((p) => p.name === name)!
    const [status, priority] = [named('Stage'), named('Priority')]
    const ids = {
      db,
      status: status.id,
      priority: priority.id,
      amount: named('Amount').id,
      due: named('Due').id,
      done: named('Signed').id,
      note: named('Note').id,
      table: '',
      rows: [] as string[],
      todo: status.options![0]!.id,
      doing: status.options![1]!.id,
      high: priority.options![0]!.id,
      low: priority.options![1]!.id,
    }
    const rows = [
      { title: 'Acme', values: { [ids.status]: ids.todo, [ids.priority]: ids.high, [ids.amount]: 10, [ids.due]: '2026-12-01', [ids.done]: true, [ids.note]: 'a' } },
      { title: 'Globex', values: { [ids.status]: ids.todo, [ids.priority]: ids.low, [ids.amount]: 20, [ids.due]: '2026-12-11', [ids.note]: 'a' } },
      { title: 'Initech', values: { [ids.status]: ids.doing, [ids.priority]: ids.high, [ids.amount]: 60, [ids.done]: true, [ids.note]: 'b' } },
      { title: 'Umbrella', values: { [ids.status]: ids.doing, [ids.amount]: 5 } },
    ]
    const [table, ...made] = await Promise.all([
      employee.action<View>('createView', { database: ids.db, name: 'By stage', type: 'table', groupBy: ids.status, subGroupBy: ids.priority }),
      ...rows.map((r) => employee.action<Made>('addRow', { database: ids.db, ...r })),
    ])
    ids.table = table.id
    ids.rows = made.map((r) => r.id)
    await Promise.all([
      employee.action('sharePage', { id: ids.db, viewers: [people.member.id] }),
      employee.action('editPage', { id: ids.rows[0], body: '# Kickoff\n\nWe **agreed** on the [scope](https://example.com) today.' }),
    ])
    return ids
  }

  let ids: Awaited<ReturnType<typeof pipeline>>
  beforeAll(async () => {
    ids = await pipeline()
  })

  const byStage = async () => (await employee.action<View>('createView', { database: ids.db, name: 'By stage', type: 'table', groupBy: ids.status, subGroupBy: ids.priority })).id

  it('[S175] sub-groups a table only by another property that groups, and only a view with groups', async () => {
    const [, plain] = await Promise.all([
      expect(employee.action('updateView', { view: ids.table, subGroupBy: ids.status })).rejects.toMatchObject({ status: 422 }),
      employee.action<View>('createView', { database: ids.db, name: 'Plain', type: 'list' }),
    ])
    await expect(employee.action('updateView', { view: plain.id, subGroupBy: ids.priority })).rejects.toMatchObject({ status: 422 })
  })

  it('[S175] groups a table by status and sub-groups it by priority, and keeps collapsed and hidden groups', async () => {
    const table = await byStage()
    const kept = await employee.action<View>('updateView', { view: table, display: { collapsed: [ids.todo], hidden: [`${ids.doing}/${ids.low}`] } })
    expect(kept).toMatchObject({ groupBy: ids.status, subGroupBy: ids.priority, display: { collapsed: [ids.todo], hidden: [`${ids.doing}/${ids.low}`] } })
    const [q] = await Promise.all([
      member.action<Queried>('queryView', { database: ids.db, view: table }),
      expect(member.action('updateView', { view: table, display: { collapsed: [] } })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    const todo = q.sections!.find((s) => s.value === ids.todo)!
    expect(todo.count).toBe(2)
    expect(todo.sections!.find((s) => s.value === ids.high)).toMatchObject({ id: `${ids.todo}/${ids.high}`, rows: [ids.rows[0]] })
    expect(q.sections!.find((s) => s.value === ids.doing)!.sections!.find((s) => s.value === '__none')!.rows).toEqual([ids.rows[3]])
    expect(q.view.display).toMatchObject({ collapsed: [ids.todo] })
  })

  it('[S175] takes the sub-groups away, and then the groups', async () => {
    const table = await byStage()
    expect(await employee.action<View>('updateView', { view: table, clearSubGroup: true })).toMatchObject({ groupBy: ids.status, subGroupBy: null })
    await employee.action('updateView', { view: table, subGroupBy: ids.priority })
    expect(await employee.action<View>('updateView', { view: table, clearGroup: true })).toMatchObject({ groupBy: null, subGroupBy: null })
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: table })).sections).toBeNull()
  })

  const calculations = () => ({ [ids.amount]: 'sum', [ids.due]: 'dateRange', [ids.done]: 'percentChecked', [ids.note]: 'countUnique', title: 'countAll' })

  it('[S176] calculates over every row the view keeps, in total and per group', async () => {
    const table = await byStage()
    await employee.action('updateView', { view: table, display: { calculations: calculations() } })
    await employee.action('updateView', { view: table, display: { calculations: { [ids.amount]: 'median' } } })
    const q = await employee.action<Queried>('queryView', { database: ids.db, view: table })
    expect(q.view.display.calculations).toEqual({ ...calculations(), [ids.amount]: 'median' })
    expect(q.calculations[ids.amount]).toEqual({ kind: 'number', value: 15 })
    expect(q.calculations[ids.due]).toMatchObject({ kind: 'dateRange', from: '2026-12-01', to: '2026-12-11', value: 10 })
    expect(q.calculations[ids.done]).toEqual({ kind: 'percent', value: 0.5 })
    expect(q.calculations[ids.note]).toEqual({ kind: 'count', value: 2 })
    expect(q.calculations.title).toEqual({ kind: 'count', value: 4 })
    expect(q.sections!.find((s) => s.value === ids.doing)!.calculations[ids.amount]).toEqual({ kind: 'number', value: 32.5 })
  })

  it('[S176] calculates over only the rows a filter keeps', async () => {
    const table = await byStage()
    await employee.action('updateView', { view: table, display: { calculations: { ...calculations(), [ids.amount]: 'median' } } })
    await employee.action('updateView', { view: table, filters: [{ property: ids.amount, op: 'gte', value: 10 }] })
    const filtered = await employee.action<Queried>('queryView', { database: ids.db, view: table })
    expect(filtered.calculations.title).toEqual({ kind: 'count', value: 3 })
    expect(filtered.calculations[ids.amount]).toEqual({ kind: 'number', value: 20 })
  })

  it('[S176] refuses a calculation a property cannot have, and takes one away', async () => {
    const table = await byStage()
    await employee.action('updateView', { view: table, display: { calculations: calculations() } })
    const [none] = await Promise.all([
      employee.action<View>('updateView', { view: table, display: { calculations: { title: 'none' } } }),
      expect(employee.action('updateView', { view: table, display: { calculations: { [ids.note]: 'sum' } } })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('updateView', { view: table, display: { calculations: { nope: 'countAll' } } })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(none.display.calculations).not.toHaveProperty('title')
  })

  it('[S176] drops the calculation of a property deleted', async () => {
    const [table, scratch] = await Promise.all([byStage(), employee.action<Property>('addProperty', { database: ids.db, name: 'Scratch', type: 'text' })])
    await employee.action('updateView', { view: table, display: { calculations: { [scratch.id]: 'countUnique' } } })
    await employee.action('deleteProperty', { database: ids.db, property: scratch.id })
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: table })).view.display.calculations).not.toHaveProperty(scratch.id)
  })

  it('[S177] keeps wrapping and frozen columns', async () => {
    const table = await byStage()
    expect((await employee.action<View>('updateView', { view: table, display: { wrap: true, frozen: 2 } })).display).toMatchObject({ wrap: true, frozen: 2 })
    await expect(employee.action('updateView', { view: table, display: { frozen: 9 } })).rejects.toMatchObject({ status: 422 })
  })

  it('[S177] keeps cards', async () => {
    const gallery = await employee.action<View>('createView', { database: ids.db, name: 'Cards', type: 'gallery', display: { cardSize: 'large', cardPreview: 'content', fitImage: true }, groupBy: ids.status })
    expect(gallery.display).toMatchObject({ cardSize: 'large', cardPreview: 'content', fitImage: true })
    const [cards] = await Promise.all([
      employee.action<Queried>('queryView', { database: ids.db, view: gallery.id }),
      expect(employee.action('updateView', { view: gallery.id, display: { cardSize: 'huge' } })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(cards.excerpts[ids.rows[0]!]).toContain('Kickoff We agreed on the scope today.')
    expect(cards.sections).not.toBeNull()
  })

  it('[S177] keeps timeline zoom and table', async () => {
    const timeline = await employee.action<View>('createView', { database: ids.db, name: 'Plan', type: 'timeline', display: { zoom: 'biweek', showTable: false } })
    expect(timeline.display).toMatchObject({ zoom: 'biweek', showTable: false })
    await expect(employee.action('updateView', { view: timeline.id, display: { zoom: 'decade' } })).rejects.toMatchObject({ status: 422 })
  })

  it('[S177] keeps calendar weekends', async () => {
    const calendar = await employee.action<View>('createView', { database: ids.db, name: 'Due', type: 'calendar', display: { weekends: false, calendarView: 'week' } })
    expect(calendar.display).toMatchObject({ weekends: false, calendarView: 'week' })
    expect((await employee.action<View>('updateView', { view: calendar.id, display: { weekends: true } })).display).toMatchObject({ weekends: true, calendarView: 'week' })
    const [read] = await Promise.all([
      member.action<Queried>('queryView', { database: ids.db, view: calendar.id }),
      expect(member.action('updateView', { view: calendar.id, display: { weekends: false } })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    expect(read.view.display).toMatchObject({ weekends: true })
  })
})
