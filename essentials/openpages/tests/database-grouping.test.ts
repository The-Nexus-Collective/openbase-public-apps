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
    const ids = { db: '', status: '', priority: '', amount: '', due: '', done: '', note: '', table: '', rows: [] as string[], todo: '', doing: '', high: '', low: '' }
    const own = (await employee.action<{ own: string }>('enter', {})).own
    ids.db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Deals Pipeline' })).id
    const status = await employee.action<Property>('addProperty', { database: ids.db, name: 'Stage', type: 'status' })
    const priority = await employee.action<Property>('addProperty', { database: ids.db, name: 'Priority', type: 'select', options: [{ label: 'High', color: 'red' }, { label: 'Low', color: 'gray' }] })
    ids.status = status.id
    ids.priority = priority.id
    ids.todo = status.options![0]!.id
    ids.doing = status.options![1]!.id
    ids.high = priority.options![0]!.id
    ids.low = priority.options![1]!.id
    ids.amount = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Amount', type: 'number' })).id
    ids.due = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Due', type: 'date' })).id
    ids.done = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Signed', type: 'checkbox' })).id
    ids.note = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Note', type: 'text' })).id
    const rows = [
      { title: 'Acme', values: { [ids.status]: ids.todo, [ids.priority]: ids.high, [ids.amount]: 10, [ids.due]: '2026-12-01', [ids.done]: true, [ids.note]: 'a' } },
      { title: 'Globex', values: { [ids.status]: ids.todo, [ids.priority]: ids.low, [ids.amount]: 20, [ids.due]: '2026-12-11', [ids.note]: 'a' } },
      { title: 'Initech', values: { [ids.status]: ids.doing, [ids.priority]: ids.high, [ids.amount]: 60, [ids.done]: true, [ids.note]: 'b' } },
      { title: 'Umbrella', values: { [ids.status]: ids.doing, [ids.amount]: 5 } },
    ]
    ids.rows = (await Promise.all(rows.map((r) => employee.action<Made>('addRow', { database: ids.db, ...r })))).map((r) => r.id)
    ids.table = (await employee.action<View>('createView', { database: ids.db, name: 'By stage', type: 'table', groupBy: ids.status, subGroupBy: ids.priority })).id
    await employee.action('sharePage', { id: ids.db, viewers: [people.member.id] })
    await employee.action('editPage', { id: ids.rows[0], body: '# Kickoff\n\nWe **agreed** on the [scope](https://example.com) today.' })
    return ids
  }

  let ids: Awaited<ReturnType<typeof pipeline>>
  beforeAll(async () => {
    ids = await pipeline()
  })

  const byStage = async () => (await employee.action<View>('createView', { database: ids.db, name: 'By stage', type: 'table', groupBy: ids.status, subGroupBy: ids.priority })).id

  it('[S175] sub-groups a table only by another property that groups, and only a view with groups', async () => {
    await expect(employee.action('updateView', { view: ids.table, subGroupBy: ids.status })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('updateView', { view: ids.table, subGroupBy: ids.amount })).rejects.toMatchObject({ status: 422 })
    const plain = await employee.action<View>('createView', { database: ids.db, name: 'Plain', type: 'list' })
    await expect(employee.action('updateView', { view: plain.id, subGroupBy: ids.priority })).rejects.toMatchObject({ status: 422 })
  })

  it('[S175] groups a table by status and sub-groups it by priority, and keeps collapsed and hidden groups', async () => {
    const table = await byStage()
    const kept = await employee.action<View>('updateView', { view: table, display: { collapsed: [ids.todo], hidden: [`${ids.doing}/${ids.low}`] } })
    expect(kept).toMatchObject({ groupBy: ids.status, subGroupBy: ids.priority, display: { collapsed: [ids.todo], hidden: [`${ids.doing}/${ids.low}`] } })
    const q = await member.action<Queried>('queryView', { database: ids.db, view: table })
    const todo = q.sections!.find((s) => s.value === ids.todo)!
    expect(todo.count).toBe(2)
    expect(todo.sections!.find((s) => s.value === ids.high)).toMatchObject({ id: `${ids.todo}/${ids.high}`, rows: [ids.rows[0]] })
    expect(q.sections!.find((s) => s.value === ids.doing)!.sections!.find((s) => s.value === '__none')!.rows).toEqual([ids.rows[3]])
    expect(q.view.display).toMatchObject({ collapsed: [ids.todo] })
    await expect(member.action('updateView', { view: table, display: { collapsed: [] } })).rejects.toMatchObject({ status: expect.any(Number) })
  })

  it('[S175] takes the sub-groups away, and then the groups', async () => {
    const table = await byStage()
    expect(await employee.action<View>('updateView', { view: table, clearSubGroup: true })).toMatchObject({ groupBy: ids.status, subGroupBy: null })
    await employee.action('updateView', { view: table, subGroupBy: ids.priority })
    expect(await employee.action<View>('updateView', { view: table, clearGroup: true })).toMatchObject({ groupBy: null, subGroupBy: null })
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: table })).sections).toBeNull()
  })

  it('[S176] calculates over every row the view keeps, in total and per group', async () => {
    const table = await byStage()
    const calculations = { [ids.amount]: 'sum', [ids.due]: 'dateRange', [ids.done]: 'percentChecked', [ids.note]: 'countUnique', title: 'countAll' }
    await employee.action('updateView', { view: table, display: { calculations } })
    await employee.action('updateView', { view: table, display: { calculations: { [ids.amount]: 'median' } } })
    const q = await employee.action<Queried>('queryView', { database: ids.db, view: table })
    expect(q.view.display.calculations).toEqual({ ...calculations, [ids.amount]: 'median' })
    expect(q.calculations[ids.amount]).toEqual({ kind: 'number', value: 15 })
    expect(q.calculations[ids.due]).toMatchObject({ kind: 'dateRange', from: '2026-12-01', to: '2026-12-11', value: 10 })
    expect(q.calculations[ids.done]).toEqual({ kind: 'percent', value: 0.5 })
    expect(q.calculations[ids.note]).toEqual({ kind: 'count', value: 2 })
    expect(q.calculations.title).toEqual({ kind: 'count', value: 4 })
    expect(q.sections!.find((s) => s.value === ids.doing)!.calculations[ids.amount]).toEqual({ kind: 'number', value: 32.5 })

    await employee.action('updateView', { view: table, filters: [{ property: ids.amount, op: 'gte', value: 10 }] })
    const filtered = await employee.action<Queried>('queryView', { database: ids.db, view: table })
    expect(filtered.calculations.title).toEqual({ kind: 'count', value: 3 })
    expect(filtered.calculations[ids.amount]).toEqual({ kind: 'number', value: 20 })
    await employee.action('updateView', { view: table, filters: [] })

    await expect(employee.action('updateView', { view: table, display: { calculations: { [ids.note]: 'sum' } } })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('updateView', { view: table, display: { calculations: { nope: 'countAll' } } })).rejects.toMatchObject({ status: 422 })
    expect((await employee.action<View>('updateView', { view: table, display: { calculations: { title: 'none' } } })).display.calculations).not.toHaveProperty('title')
    const scratch = await employee.action<Property>('addProperty', { database: ids.db, name: 'Scratch', type: 'text' })
    await employee.action('updateView', { view: table, display: { calculations: { [scratch.id]: 'countUnique' } } })
    await employee.action('deleteProperty', { database: ids.db, property: scratch.id })
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: table })).view.display.calculations).not.toHaveProperty(scratch.id)
  })

  it('[S177] keeps wrapping, frozen columns, cards, timeline zoom and table, and calendar weekends', async () => {
    const table = await byStage()
    expect((await employee.action<View>('updateView', { view: table, display: { wrap: true, frozen: 2 } })).display).toMatchObject({ wrap: true, frozen: 2 })
    await expect(employee.action('updateView', { view: table, display: { frozen: 9 } })).rejects.toMatchObject({ status: 422 })

    const gallery = await employee.action<View>('createView', { database: ids.db, name: 'Cards', type: 'gallery', display: { cardSize: 'large', cardPreview: 'content', fitImage: true }, groupBy: ids.status })
    expect(gallery.display).toMatchObject({ cardSize: 'large', cardPreview: 'content', fitImage: true })
    const cards = await employee.action<Queried>('queryView', { database: ids.db, view: gallery.id })
    expect(cards.excerpts[ids.rows[0]!]).toContain('Kickoff We agreed on the scope today.')
    expect(cards.sections).not.toBeNull()
    await expect(employee.action('updateView', { view: gallery.id, display: { cardSize: 'huge' } })).rejects.toMatchObject({ status: 422 })

    const timeline = await employee.action<View>('createView', { database: ids.db, name: 'Plan', type: 'timeline', display: { zoom: 'biweek', showTable: false } })
    expect(timeline.display).toMatchObject({ zoom: 'biweek', showTable: false })
    await expect(employee.action('updateView', { view: timeline.id, display: { zoom: 'decade' } })).rejects.toMatchObject({ status: 422 })

    const calendar = await employee.action<View>('createView', { database: ids.db, name: 'Due', type: 'calendar', display: { weekends: false, calendarView: 'week' } })
    expect(calendar.display).toMatchObject({ weekends: false, calendarView: 'week' })
    expect((await employee.action<View>('updateView', { view: calendar.id, display: { weekends: true } })).display).toMatchObject({ weekends: true, calendarView: 'week' })
    await expect(member.action('updateView', { view: calendar.id, display: { weekends: false } })).rejects.toMatchObject({ status: expect.any(Number) })
    expect((await member.action<Queried>('queryView', { database: ids.db, view: calendar.id })).view.display).toMatchObject({ weekends: true })
  })
})
