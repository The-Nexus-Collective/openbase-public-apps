import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, people, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; name: string; options?: { id: string; label: string }[] }
type Chart = { kind: string; groupBy: string | null; step: string; measure: string; of: string | null; order: string; labels: boolean; legend: boolean; hideEmpty: boolean }
type View = { id: string; type: string; chart: Chart | null }
type Group = { id: string; label: string; color: string | null; value: number; rows: number }
type Question = { property: string; name: string; type: string; required: boolean; description: string; options?: { id: string; label: string }[] }
type FormState = { id: string; title: string; description: string; questions: Question[]; audience: string; open: boolean }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { view: View; rows: Row[]; chart: { by: string | null; groups: Group[]; total: number; more: boolean } | null; posts: Record<string, { preview: string; by: string | null; at: string; more: boolean }>; form: FormState | null }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const visitor = createTestClient(app, { as: 'visitor' })

describe('chart, feed and form views', () => {
  async function sprintBoard() {
    const ids = { own: '', db: '', stage: '', points: '', due: '', tags: '', done: '' }
    const option = { todo: '', doing: '', done: '', red: '', blue: '' }
    const entered = await employee.action<{ own: string; company: string }>('enter', {})
    ids.own = entered.own
    ids.db = (await employee.action<Made>('createDatabase', { parent: entered.own, title: 'Sprint Board' })).id
    const stage = await employee.action<Property>('addProperty', { database: ids.db, name: 'Stage', type: 'select', options: [{ label: 'Todo', color: 'gray' }, { label: 'Doing', color: 'blue' }, { label: 'Done', color: 'green' }] })
    ids.stage = stage.id
    ;[option.todo, option.doing, option.done] = stage.options!.map((o) => o.id) as [string, string, string]
    const [points, due, tags, done] = await Promise.all([
      employee.action<Property>('addProperty', { database: ids.db, name: 'Points', type: 'number' }),
      employee.action<Property>('addProperty', { database: ids.db, name: 'Due', type: 'date' }),
      employee.action<Property>('addProperty', { database: ids.db, name: 'Tags', type: 'multi', options: [{ label: 'Red', color: 'red' }, { label: 'Blue', color: 'blue' }] }),
      employee.action<Property>('addProperty', { database: ids.db, name: 'Shipped', type: 'checkbox' }),
    ])
    ids.points = points.id
    ids.due = due.id
    ids.tags = tags.id
    ;[option.red, option.blue] = tags.options!.map((o) => o.id) as [string, string]
    ids.done = done.id
    await Promise.all([
      employee.action('addRow', { database: ids.db, title: 'Login', values: { [ids.stage]: option.todo, [ids.points]: 3, [ids.due]: '2026-01-10', [ids.tags]: [option.red, option.blue] } }),
      employee.action('addRow', { database: ids.db, title: 'Signup', values: { [ids.stage]: option.todo, [ids.points]: 5, [ids.due]: '2026-03-02', [ids.tags]: [option.red] } }),
      employee.action('addRow', { database: ids.db, title: 'Billing', values: { [ids.stage]: option.done, [ids.points]: 8, [ids.done]: true } }),
      employee.action('addRow', { database: ids.db, title: 'Loose end' }),
    ])
    const [first] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    await employee.action('editPage', { id: first!.id, body: `Opening words of the row.\n\n${'More words here. '.repeat(80)}` })
    return { ids, option }
  }

  let board: Awaited<ReturnType<typeof sprintBoard>>
  beforeAll(async () => {
    board = await sprintBoard()
  })

  const chartOf = async (db: string, chart?: Record<string, unknown>, filters?: unknown[]) => {
    const view = await employee.action<View>('createView', { database: db, name: 'Chart', type: 'chart', ...(chart ? { chart } : {}), ...(filters ? { filters } : {}) })
    return { view, q: await employee.action<Queried>('queryView', { database: db, view: view.id }) }
  }

  it('[S171] groups a chart by the first select, counting rows, in the colours of its options and with rows without one last', async () => {
    const { ids, option } = board
    const { view, q } = await chartOf(ids.db)
    expect(view.chart).toMatchObject({ kind: 'column', groupBy: ids.stage, measure: 'count' })
    expect(q.chart!.groups.map((g) => [g.id, g.value, g.color])).toEqual([[option.todo, 2, 'gray'], [option.doing, 0, 'blue'], [option.done, 1, 'green'], ['__none', 1, null]])
    expect(q.chart!.total).toBe(4)
  })

  it('[S171] sums a number per group, sorted, with empty groups hidden', async () => {
    const { ids, option } = board
    const { view } = await chartOf(ids.db)
    await employee.action('updateView', { view: view.id, chart: { measure: 'sum', of: ids.points, order: 'desc', hideEmpty: true, kind: 'bar', labels: true } })
    const q = await employee.action<Queried>('queryView', { database: ids.db, view: view.id })
    expect(q.view.chart).toMatchObject({ kind: 'bar', measure: 'sum', of: ids.points, order: 'desc', hideEmpty: true, labels: true })
    expect(q.chart!.groups.map((g) => [g.id, g.value])).toEqual([[option.todo, 8], [option.done, 8], ['__none', 0]])
    expect(q.chart!.total).toBe(16)
  })

  it('[S171] groups a date by month, averaging a number', async () => {
    const { ids } = board
    const { q } = await chartOf(ids.db, { groupBy: ids.due, step: 'month', measure: 'average', of: ids.points, order: 'property', kind: 'line' })
    expect(q.chart!.groups.map((g) => [g.id, g.value])).toEqual([['2026-01', 3], ['2026-02', 0], ['2026-03', 5], ['__none', 8]])
  })

  it('[S171] counts a row in each option of a multi-select', async () => {
    const { ids, option } = board
    const { q } = await chartOf(ids.db, { groupBy: ids.tags, measure: 'count', kind: 'donut' })
    expect(q.chart!.groups.map((g) => [g.id, g.rows])).toEqual([[option.red, 2], [option.blue, 1], ['__none', 2]])
  })

  it('[S171] groups a checkbox, counting only the rows the filters keep', async () => {
    const { ids, option } = board
    const { q } = await chartOf(ids.db, { groupBy: ids.done }, [{ property: ids.stage, op: 'is', value: [option.done, option.todo] }])
    expect(q.chart!.groups.map((g) => [g.id, g.rows])).toEqual([['false', 2], ['true', 1]])
  })

  it('[S171] refuses a sum of a select, an unknown chart, and changes by people who may not make them', async () => {
    const { ids } = board
    const { view } = await chartOf(ids.db)
    await expect(employee.action('updateView', { view: view.id, chart: { measure: 'sum', of: ids.stage } })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('updateView', { view: view.id, chart: { kind: 'pie' } })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('updateView', { view: view.id, chart: { kind: 'line' } })).rejects.toMatchObject({ status: 404 })
  })

  it('[S171] stops grouping by a property once it is deleted', async () => {
    const { ids } = board
    const blocked = await employee.action<Property>('addProperty', { database: ids.db, name: 'Blocked', type: 'checkbox' })
    const { view } = await chartOf(ids.db, { groupBy: blocked.id })
    await employee.action('deleteProperty', { database: ids.db, property: blocked.id })
    const q = await employee.action<Queried>('queryView', { database: ids.db, view: view.id })
    expect(q.chart!.by).toBeNull()
  })

  it('[S172] shows a feed of rows with the start of what each says, who made it and when', async () => {
    const { ids } = board
    const [first] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    const feed = await employee.action<View>('createView', { database: ids.db, name: 'Feed', type: 'feed' })
    const q = await employee.action<Queried>('queryView', { database: ids.db, view: feed.id, posts: 2 })
    expect(Object.keys(q.posts)).toHaveLength(2)
    const post = q.posts[first!.id]!
    expect(post.preview.startsWith('Opening words of the row.')).toBe(true)
    expect(post.preview.length).toBeLessThan(700)
    expect(post.more).toBe(true)
    expect(post.by).toBe(people.employee.id)
    expect(Number.isNaN(Date.parse(post.at))).toBe(false)
    expect(q.chart).toBeNull()
  })

  it('[S173] a form view asks for chosen properties, and its answers become rows made by whoever may add rows', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: board.ids.own, title: 'Sprint Board' })).id
    const stage = await employee.action<Property>('addProperty', { database: db, name: 'Stage', type: 'select', options: [{ label: 'Todo', color: 'gray' }, { label: 'Doing', color: 'blue' }] })
    const ids = { db, stage: stage.id, points: (await employee.action<Property>('addProperty', { database: db, name: 'Points', type: 'number' })).id, due: (await employee.action<Property>('addProperty', { database: db, name: 'Due', type: 'date' })).id }
    const option = { todo: stage.options![0]!.id, doing: stage.options![1]!.id }
    const view = await employee.action<View>('createView', { database: ids.db, name: 'Requests', type: 'form' })
    const { form } = await employee.action<Queried>('queryView', { database: ids.db, view: view.id })
    expect(form).toMatchObject({ title: 'Sprint Board', audience: 'database', open: true, questions: [{ property: 'title', required: true }] })
    const saved = await employee.action<FormState>('setForm', {
      form: form!.id,
      title: 'New request',
      description: 'Tell us what you need.',
      questions: [{ property: 'title', required: true }, { property: ids.stage, required: true, description: 'Where it stands' }, { property: ids.points }],
    })
    expect(saved.questions.map((q) => [q.property, q.name, q.required])).toEqual([['title', '', true], [ids.stage, 'Stage', true], [ids.points, 'Points', false]])
    await expect(employee.action('setForm', { form: form!.id, questions: [{ property: 'nope' }] })).rejects.toMatchObject({ status: 404 })
    const filled = await employee.action<FormState & { writable: boolean }>('form', { form: form!.id })
    expect(filled).toMatchObject({ title: 'New request', writable: true })
    await expect(employee.action('submitForm', { form: form!.id, answers: { title: 'Dark mode' } })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('submitForm', { form: form!.id, answers: { title: 'Dark mode', [ids.stage]: option.todo, [ids.due]: '2026-01-01' } })).rejects.toMatchObject({ status: 422 })
    const made = await employee.action<{ id: string | null }>('submitForm', { form: form!.id, answers: { title: 'Dark mode', [ids.stage]: option.doing, [ids.points]: 2 } })
    const row = await employee.action<{ row: { values: Record<string, unknown> } }>('row', { page: made.id })
    expect(row.row.values).toMatchObject({ [ids.stage]: option.doing, [ids.points]: 2 })
    await expect(colleague.action('form', { form: form!.id })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('form', { form: form!.id })).rejects.toMatchObject({ status: 404 })
  })

  it('[S174] a form open to the workspace takes answers from members who may not add rows, and one for anyone takes answers from people outside', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: board.ids.own, title: 'Ideas Board' })).id
    const tags = await employee.action<Property>('addProperty', { database: db, name: 'Tags', type: 'multi', options: [{ label: 'Red', color: 'red' }, { label: 'Blue', color: 'blue' }] })
    const ids = { db, tags: tags.id }
    const option = { blue: tags.options![1]!.id }
    const view = await employee.action<View>('createView', { database: ids.db, name: 'Open form', type: 'form' })
    const id = (await employee.action<Queried>('queryView', { database: ids.db, view: view.id })).form!.id
    await employee.action('setForm', { form: id, title: 'Ideas', questions: [{ property: 'title', required: true }, { property: ids.tags }], audience: 'workspace' })
    expect(await colleague.action<FormState & { writable: boolean }>('form', { form: id })).toMatchObject({ title: 'Ideas', writable: false, questions: [{ property: 'title' }, { property: ids.tags, name: 'Tags' }] })
    await expect(visitor.action('submitForm', { form: id, answers: { title: 'From outside' } })).rejects.toMatchObject({ status: 404 })
    expect(await colleague.action('submitForm', { form: id, answers: { title: 'Colleague idea', [ids.tags]: [option.blue] } })).toEqual({ id: null, sent: true })
    await settle()
    let rows = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    const idea = rows.find((r) => r.title === 'Colleague idea')
    expect(idea?.values[ids.tags]).toEqual([option.blue])
    const [cell] = await employee.collection('cells').list({ where: { page: idea!.id }, limit: 1 })
    expect(cell?.editedBy).toBe(people.colleague.id)
    expect(await colleague.collection('responses').list({ limit: 10 })).toEqual([])

    await employee.action('setForm', { form: id, audience: 'anyone' })
    expect(await visitor.action('submitForm', { form: id, answers: { title: 'From outside' } })).toEqual({ id: null, sent: true })
    rows = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    expect(rows.some((r) => r.title === 'From outside')).toBe(true)
    expect(await visitor.action<FormState>('form', { form: id })).toMatchObject({ title: 'Ideas' })

    await employee.action('setForm', { form: id, open: false })
    await expect(member.action('submitForm', { form: id, answers: { title: 'Too late' } })).rejects.toMatchObject({ status: 409 })
    await expect(colleague.action('setForm', { form: id, open: true })).rejects.toMatchObject({ status: 404 })
    await employee.action('updateView', { view: view.id, type: 'table' })
    await expect(employee.action('form', { form: id })).rejects.toMatchObject({ status: 404 })
    await employee.action('updateView', { view: view.id, type: 'form' })
    const again = (await employee.action<Queried>('queryView', { database: ids.db, view: view.id })).form!.id
    await employee.action('deleteView', { view: view.id })
    await expect(employee.action('form', { form: again })).rejects.toMatchObject({ status: 404 })
  })
})
