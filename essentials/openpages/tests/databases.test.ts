import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string }
type Property = { id: string; name: string; type: string; slot: string; options?: { id: string; label: string; color: string | null }[] }
type Row = { id: string; title: string; icon: string | null; values: Record<string, unknown> }
type Queried = {
  database: { id: string; writable: boolean }
  properties: Property[]
  views: { id: string; name: string; type: string }[]
  view: { id: string; groupBy: string | null }
  rows: Row[]
  groups: { id: string; label: string; rows: Row[] }[] | null
}

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const titles = (q: Queried) => q.rows.map((r) => r.title)


describe('databases', () => {

  type Ids = { company: string; own: string; db: string; view: string; status: string; estimate: string; due: string; owner: string; tags: string; done: string }
  const option = (prop: Property, label: string) => prop.options!.find((o) => o.label === label)!.id

  async function tasksDatabase() {
    const entered = await employee.action<Entered>('enter', {})
    const made = await employee.action<{ id: string; view: string }>('createDatabase', { parent: entered.company, title: 'Launch Tasks' })
    const add = (body: Record<string, unknown>) => employee.action<Property>('addProperty', { database: made.id, ...body })
    const status = await add({ name: 'Status', type: 'select', options: [{ label: 'Todo', color: 'gray' }, { label: 'Doing', color: 'blue' }, { label: 'Done', color: 'green' }] })
    const estimate = await add({ name: 'Estimate', type: 'number' })
    const due = await add({ name: 'Due', type: 'date' })
    const owner = await add({ name: 'Owner', type: 'person' })
    const tags = await add({ name: 'Tags', type: 'multi', options: [{ label: 'web' }, { label: 'mobile' }] })
    const done = await add({ name: 'Shipped', type: 'checkbox' })
    const ids: Ids = { company: entered.company, own: entered.own, db: made.id, view: made.view, status: status.id, estimate: estimate.id, due: due.id, owner: owner.id, tags: tags.id, done: done.id }
    return { ids, status, tags }
  }

  async function addTasks(ids: Ids, status: Property, tags: Property) {
    const add = (title: string, values: Record<string, unknown>) => employee.action<Made>('addRow', { database: ids.db, title, values })
    const [, , , blank] = await Promise.all([
      add('Landing page', { [ids.status]: option(status, 'Doing'), [ids.estimate]: 5, [ids.due]: '2026-12-01', [ids.tags]: [option(tags, 'web')], [ids.owner]: [people.colleague.id] }),
      add('App store listing', { [ids.status]: option(status, 'Todo'), [ids.estimate]: 3, [ids.due]: '2026-12-10', [ids.tags]: [option(tags, 'mobile')] }),
      add('Press kit', { [ids.status]: option(status, 'Done'), [ids.estimate]: 8, [ids.done]: true, [ids.tags]: [option(tags, 'web'), option(tags, 'mobile')] }),
      add('Pricing', {}),
    ])
    return blank!
  }

  async function launchTasks() {
    const made = await tasksDatabase()
    const created = await colleague.action<Queried>('queryView', { database: made.ids.db })
    const blank = await addTasks(made.ids, made.status, made.tags)
    await employee.action('setCell', { row: blank.id, property: made.ids.due, value: '2026-12-02', end: '2026-12-04' })
    return { ...made, created }
  }

  let tasks: Awaited<ReturnType<typeof launchTasks>>
  beforeAll(async () => {
    tasks = await launchTasks()
  })

  it('[S99] creates a database with a table view, and properties that each take a slot of their type', async () => {
    const db = tasks.ids.db
    const q = tasks.created
    expect(q.properties.map((p) => [p.name, p.slot])).toEqual([['Status', 'select1'], ['Estimate', 'number1'], ['Due', 'date1'], ['Owner', 'person1'], ['Tags', 'multi1'], ['Shipped', 'checkbox1']])
    expect(q.views.map((v) => v.type)).toEqual(['table'])
    await expect(employee.action('addProperty', { database: db, name: 'status', type: 'text' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('createPage', { parent: db, title: 'Loose page' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S100] refuses a property once its type has no free slot', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const people4 = await employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Rota' })
    await Promise.all([1, 2, 3, 4].map((i) => employee.action('addProperty', { database: people4.id, name: `Shift ${i}`, type: 'person' })))
    await expect(employee.action('addProperty', { database: people4.id, name: 'Shift 5', type: 'person' })).rejects.toMatchObject({ status: 409 })
    await employee.action('addProperty', { database: people4.id, name: 'Note', type: 'text' })
  })

  it('[S101] adds rows with values and checks each value against its property', async () => {
    const { ids, status, tags } = await tasksDatabase()
    const blank = await addTasks(ids, status, tags)
    await expect(employee.action('setCell', { row: blank.id, property: ids.estimate, value: 'many' })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row: blank.id, property: ids.status, value: 'nope' })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row: blank.id, property: ids.due, value: '2026-12-05', end: '2026-12-01' })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row: blank.id, property: ids.owner, value: ['0e5a7000-0000-4000-8000-0000000000ff'] })).rejects.toMatchObject({ status: 422 })
    const set = await colleague.action<Record<string, unknown>>('setCell', { row: blank.id, property: ids.due, value: '2026-12-02', end: '2026-12-04' })
    expect(set[ids.due]).toEqual({ start: '2026-12-02', end: '2026-12-04' })
    const row = await colleague.action<{ row: { database: { id: string }; values: Record<string, unknown> } }>('row', { page: blank.id })
    expect(row.row.database.id).toBe(ids.db)
    expect(row.row.values[ids.done]).toBe(false)
  })

  it('[S102] filters, sorts and groups rows through views', async () => {
    const { ids, tags } = tasks
    const byEstimate = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Biggest first', type: 'table', sorts: [{ property: ids.estimate, direction: 'desc' }] })
    expect(titles(await colleague.action<Queried>('queryView', { database: ids.db, view: byEstimate.id }))).toEqual(['Press kit', 'Landing page', 'App store listing', 'Pricing'])

    const web = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Web', type: 'list', filters: [{ property: ids.tags, op: 'has', value: option(tags, 'web') }], sorts: [{ property: 'title', direction: 'asc' }] })
    expect(titles(await colleague.action<Queried>('queryView', { database: ids.db, view: web.id }))).toEqual(['Landing page', 'Press kit'])

    const soon = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Before the 5th', type: 'table', filters: [{ property: ids.due, op: 'before', value: '2026-12-05' }, { property: ids.done, op: 'is', value: false }] })
    expect(titles(await colleague.action<Queried>('queryView', { database: ids.db, view: soon.id })).sort()).toEqual(['Landing page', 'Pricing'])

    const mine = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Colleague', type: 'table', filters: [{ property: ids.owner, op: 'is', value: people.colleague.id }] })
    expect(titles(await colleague.action<Queried>('queryView', { database: ids.db, view: mine.id }))).toEqual(['Landing page'])

    const board = await employee.action<{ id: string; groupBy: string }>('createView', { database: ids.db, name: 'Board', type: 'board' })
    expect(board.groupBy).toBe(ids.status)
    const grouped = await colleague.action<Queried>('queryView', { database: ids.db, view: board.id })
    expect(grouped.groups!.map((g) => [g.label, g.rows.map((r) => r.title)])).toEqual([['', ['Pricing']], ['Todo', ['App store listing']], ['Doing', ['Landing page']], ['Done', ['Press kit']]])
    expect((await employee.action<{ groupBy: string }>('updateView', { view: board.id, groupBy: ids.estimate })).groupBy).toBe(ids.estimate)
    await expect(employee.action('createView', { database: ids.db, name: 'Bad', type: 'table', filters: [{ property: ids.estimate, op: 'gt', value: 'five' }] })).rejects.toMatchObject({ status: 422 })
  })

  it('[S103] deletes a property with its values and views, and a new property reuses the slot empty', async () => {
    const { ids, status, tags } = await tasksDatabase()
    await addTasks(ids, status, tags)
    await employee.action('createView', { database: ids.db, name: 'Biggest first', type: 'table', sorts: [{ property: ids.estimate, direction: 'desc' }] })
    await employee.action('deleteProperty', { database: ids.db, property: ids.estimate })
    const after = await employee.action<Queried>('queryView', { database: ids.db })
    expect(after.properties.some((p) => p.id === ids.estimate)).toBe(false)
    const reused = await employee.action<Property>('addProperty', { database: ids.db, name: 'Points', type: 'number' })
    expect(reused.slot).toBe('number1')
    const q = await employee.action<Queried>('queryView', { database: ids.db })
    expect(q.rows.every((r) => r.values[reused.id] === null)).toBe(true)
    const sorted = q.views.find((v) => v.name === 'Biggest first')!
    expect((await employee.action<Queried>('queryView', { database: ids.db, view: sorted.id })).rows).toHaveLength(4)
  })

  it('[S104] takes an option off every row when it is removed', async () => {
    const { ids, status, tags } = await tasksDatabase()
    await addTasks(ids, status, tags)
    await employee.action('changeProperty', { database: ids.db, property: ids.tags, options: tags.options!.filter((o) => o.label !== 'web') })
    const q = await employee.action<Queried>('queryView', { database: ids.db })
    expect(q.rows.find((r) => r.title === 'Press kit')!.values[ids.tags]).toEqual([option(tags, 'mobile')])
    expect(q.rows.find((r) => r.title === 'Landing page')!.values[ids.tags]).toEqual([])
  })

  it('[S105] links only rows of the database a relation names, and only rows the person may read', async () => {
    const { company, own } = tasks.ids
    const ids = { company, own, db: (await employee.action<Made>('createDatabase', { parent: company, title: 'Linked Tasks' })).id }
    await employee.action('addRow', { database: ids.db, title: 'Landing page' })
    const secret = await employee.action<{ id: string }>('createDatabase', { parent: ids.own, title: 'Salary Notes' })
    const hidden = await employee.action<Made>('addRow', { database: secret.id, title: 'Raise' })
    const other = await colleague.action<{ id: string }>('createDatabase', { parent: ids.company, title: 'Colleague Tasks' })
    const theirs = await colleague.action<Made>('addRow', { database: other.id, title: 'Their row' })
    await expect(colleague.action('addProperty', { database: ids.db, name: 'Loose', type: 'relation' })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('addProperty', { database: ids.db, name: 'Secret', type: 'relation', relation: secret.id })).rejects.toMatchObject({ status: 404 })
    const related = await colleague.action<Property>('addProperty', { database: ids.db, name: 'Related', type: 'relation', relation: other.id })
    const [row] = (await colleague.action<Queried>('queryView', { database: ids.db })).rows
    await expect(colleague.action('setCell', { row: row!.id, property: related.id, value: [hidden.id] })).rejects.toMatchObject({ status: 422 })
    const plain = await colleague.action<Made>('createPage', { parent: ids.company, title: 'Plain page' })
    await expect(colleague.action('setCell', { row: row!.id, property: related.id, value: [plain.id] })).rejects.toMatchObject({ status: 422 })
    const set = await colleague.action<Record<string, unknown>>('setCell', { row: row!.id, property: related.id, value: [theirs.id] })
    expect(set[related.id]).toEqual([theirs.id])
    const linked = await colleague.action<{ id: string }>('createView', { database: ids.db, name: 'Linked', type: 'table', filters: [{ property: related.id, op: 'has', value: theirs.id }] })
    const view = await colleague.action<Queried>('queryView', { database: ids.db, view: linked.id })
    expect(view.rows.map((r) => [r.id, r.values[related.id]])).toEqual([[row!.id, [theirs.id]]])
    const gone = await colleague.action<{ id: string }>('createDatabase', { parent: ids.company, title: 'Old Tasks' })
    await colleague.action('archivePage', { id: gone.id })
    await expect(colleague.action('addProperty', { database: ids.db, name: 'Old', type: 'relation', relation: gone.id })).rejects.toMatchObject({ status: 422 })
    await colleague.action('deleteView', { view: linked.id })
  })

  it('[S106] keeps a private database, its rows, values and views from people who may not read it', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const hidden = await employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title: 'Private Goals' })
    const prop = await employee.action<Property>('addProperty', { database: hidden.id, name: 'Score', type: 'number' })
    const row = await employee.action<Made>('addRow', { database: hidden.id, title: 'Run a marathon', values: { [prop.id]: 7 } })
    await expect(member.action('queryView', { database: hidden.id })).rejects.toMatchObject({ status: 404 })
    expect(await member.collection('cells').list({ where: { database: hidden.id } })).toEqual([])
    expect(await member.collection('views').list({ where: { database: hidden.id } })).toEqual([])
    await expect(member.action('setCell', { row: row.id, property: prop.id, value: 1 })).rejects.toMatchObject({ status: 404 })
    await expect(member.action('addRow', { database: hidden.id, title: 'Sneak in' })).rejects.toMatchObject({ status: 404 })
    expect((await member.action<{ row: unknown }>('row', { page: row.id })).row).toBeNull()
  })

  it('[S107] changes values and views only through actions, and only for people who may change the database', async () => {
    const { ids } = tasks
    const [row] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    const [cell] = await employee.collection('cells').list({ where: { page: row!.id } })
    await expect(employee.collection('cells').update(cell!.id, { text1: 'direct' } as never)).rejects.toMatchObject({ status: 403 })
    await expect(employee.collection('cells').insert({ page: row!.id, database: ids.db } as never)).rejects.toMatchObject({ status: 403 })
    await expect(employee.collection('views').insert({ database: ids.db, name: 'Direct', type: 'table' } as never)).rejects.toMatchObject({ status: 403 })
    const viewed = await employee.action<{ id: string; view: string }>('createDatabase', { parent: ids.own, title: 'Reading list' })
    await employee.action('sharePage', { id: viewed.id, viewers: [people.colleague.id] })
    const q = await colleague.action<Queried>('queryView', { database: viewed.id })
    expect(q.database.writable).toBe(false)
    await expect(colleague.action('addProperty', { database: viewed.id, name: 'Rating', type: 'number' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('addRow', { database: viewed.id, title: 'Dune' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('createView', { database: viewed.id, name: 'Mine', type: 'board' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('deleteView', { view: viewed.view })).rejects.toMatchObject({ status: 409 })
  })

  it('[S108] keeps rows in their database, out of the sidebar tree, and out of copies', async () => {
    const { ids } = tasks
    const [row] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    await expect(employee.action('movePage', { id: row!.id, parent: ids.company })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('duplicatePage', { id: ids.db, title: 'Copy' })).rejects.toMatchObject({ status: 409 })
    const tree = await employee.action<{ nodes: { id: string; kind: string }[]; views: { database: string; name: string }[] }>('tree', {})
    expect(tree.nodes.find((n) => n.id === ids.db)?.kind).toBe('database')
    expect(tree.nodes.some((n) => n.id === row!.id)).toBe(false)
    expect(tree.views.filter((v) => v.database === ids.db).length).toBeGreaterThan(0)
  })
  it('[S109] shows each row with its own values, follows renames and leaves deleted rows out until they come back', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const db = await employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Supplies' })
    const count = await employee.action<Property>('addProperty', { database: db.id, name: 'Count', type: 'number' })
    const made: string[] = []
    for (const [i, title] of ['Paper', 'Pens', 'Tape', 'Glue'].entries()) made.push((await employee.action<Made>('addRow', { database: db.id, title, values: { [count.id]: i + 1 } })).id)
    const first = await employee.action<Made>('addRow', { database: db.id, title: 'Stapler', values: { [count.id]: 9 }, before: made[0] })
    await employee.action('archivePage', { id: made[1] })
    await employee.action('renamePage', { id: made[2], title: 'Duct tape' })
    await employee.action('setPageLook', { id: made[3], icon: '🧴' })
    const q = await colleague.action<Queried>('queryView', { database: db.id })
    expect(q.rows.map((r) => [r.title, r.values[count.id]])).toEqual([['Stapler', 9], ['Paper', 1], ['Duct tape', 3], ['Glue', 4]])
    expect(q.rows[0]!.id).toBe(first.id)
    expect(q.rows.find((r) => r.title === 'Glue')?.icon).toBe('🧴')
    await employee.action('restorePage', { id: made[1] })
    expect((await colleague.action<Queried>('queryView', { database: db.id })).rows.map((r) => r.title)).toEqual(['Stapler', 'Paper', 'Pens', 'Duct tape', 'Glue'])
  })

  it('[S110] deletes and restores a database, going on in steps', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const db = await employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Inventory' })
    await Promise.all(['A', 'B', 'C'].map((t) => employee.action('addRow', { database: db.id, title: t })))
    await employee.action('archivePage', { id: db.id })
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows).toEqual([])
    await settle()
    expect(await employee.collection('cells').list({ where: { database: db.id, status: 'active' }, limit: 10 })).toEqual([])
    await employee.action('restorePage', { id: db.id })
    await settle()
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows).toHaveLength(3)
  })

  it('[S139] while a deletion goes on in steps, nothing of what it takes away shows or comes back', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const db = await employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Stock Count' })
    const shelf = await employee.action<Property>('addProperty', { database: db.id, name: 'Shelf', type: 'text' })
    await Promise.all(['A', 'B', 'C'].map((t) => employee.action('addRow', { database: db.id, title: t, values: { [shelf.id]: `secret ${t}` } })))
    await employee.action('deleteProperty', { database: db.id, property: shelf.id })
    const again = await employee.action<Property>('addProperty', { database: db.id, name: 'Aisle', type: 'text' })
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows.every((r) => r.values[again.id] === null)).toBe(true)
    await settle()
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows.every((r) => r.values[again.id] === null)).toBe(true)
  })

  it('[S111] gives properties added at the same time slots of their own', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const db = await employee.action<{ id: string }>('createDatabase', { parent: company, title: 'Metrics' })
    const made = await Promise.all(Array.from({ length: 4 }, (_, i) => employee.action<Property>('addProperty', { database: db.id, name: `Metric ${i}`, type: 'number' })))
    expect(new Set(made.map((p) => p.slot)).size).toBe(4)
    const q = await employee.action<Queried>('queryView', { database: db.id })
    expect(q.properties.map((p) => p.slot).sort()).toEqual(['number1', 'number2', 'number3', 'number4'])
  })

  it('[S112] lets someone holding a share link read the rows of a shared database, without the people, relations or views', async () => {
    const { ids } = tasks
    const db = await employee.action<{ id: string }>('createDatabase', { parent: ids.own, title: 'Trip Plan' })
    const who = await employee.action<Property>('addProperty', { database: db.id, name: 'Who', type: 'person' })
    const cost = await employee.action<Property>('addProperty', { database: db.id, name: 'Cost', type: 'number' })
    const via = await employee.action<Property>('addProperty', { database: db.id, name: 'Via', type: 'relation', relation: ids.db })
    const [elsewhere] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    await employee.action('addRow', { database: db.id, title: 'Train', values: { [who.id]: [people.colleague.id], [cost.id]: 80, [via.id]: [elsewhere!.id] } })
    const gone = await employee.action<Made>('addRow', { database: db.id, title: 'Cancelled hotel' })
    await employee.action('archivePage', { id: gone.id })
    const shared = await employee.action<{ url: string }>('createShareLink', { page: db.id })
    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const rows = await reader.collection('cells').list({ where: { database: db.id } })
    expect(rows.map((r) => r.title)).toEqual(['Train'])
    expect(rows[0]![cost.slot as 'number1']).toBe(80)
    expect(rows[0]).not.toHaveProperty(who.slot)
    expect(JSON.stringify(rows)).not.toContain(elsewhere!.id)
    await expect(reader.collection('relationCells').list()).rejects.toBeTruthy()
    await expect(reader.collection('views').list()).rejects.toBeTruthy()
    expect(await reader.collection('cells').list({ where: { database: ids.db } })).toEqual([])
  })

  it('[S113] refuses a view that cannot be read, and applies every filter on one property', async () => {
    const { ids, tags } = tasks
    await expect(employee.action('createView', { database: ids.db, name: 'Blank', type: 'table', filters: [{ property: 'title', op: 'contains', value: '' }] })).rejects.toMatchObject({ status: 422 })
    const many = Array.from({ length: 51 }, (_, i) => `o${i}`)
    await expect(employee.action('createView', { database: ids.db, name: 'Many', type: 'table', filters: [{ property: ids.status, op: 'is', value: many }] })).rejects.toMatchObject({ status: 422 })
    const crowded = Array.from({ length: 19 }, () => ({ property: ids.done, op: 'filled' }))
    await expect(employee.action('createView', { database: ids.db, name: 'Crowded', type: 'table', filters: crowded })).rejects.toMatchObject({ status: 422 })
    const window = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Early December', type: 'table', filters: [{ property: ids.due, op: 'gte', value: '2026-12-01' }, { property: ids.due, op: 'lte', value: '2026-12-03' }] })
    expect(titles(await employee.action<Queried>('queryView', { database: ids.db, view: window.id })).sort()).toEqual(['Landing page', 'Pricing'])
    const both = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Both platforms', type: 'table', filters: [{ property: ids.tags, op: 'has', value: option(tags, 'mobile') }, { property: 'title', op: 'contains', value: 'press' }, { property: 'title', op: 'contains', value: 'kit' }] })
    expect(titles(await employee.action<Queried>('queryView', { database: ids.db, view: both.id, search: 'pr' }))).toEqual(['Press kit'])
  })

  it('[S114] sorts selects by the order of their options and checkboxes unchecked first', async () => {
    const { ids } = tasks
    const bySelect = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'By status', type: 'table', sorts: [{ property: ids.status, direction: 'asc' }] })
    expect(titles(await employee.action<Queried>('queryView', { database: ids.db, view: bySelect.id }))).toEqual(['App store listing', 'Landing page', 'Press kit', 'Pricing'])
    const byDone = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'By shipped', type: 'table', sorts: [{ property: ids.done, direction: 'desc' }, { property: 'title', direction: 'asc' }] })
    expect(titles(await employee.action<Queried>('queryView', { database: ids.db, view: byDone.id }))[0]).toBe('Press kit')
  })

  it('[S115] keeps a locked database as it is, and number formats can be taken away', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: tasks.ids.company, title: 'Locked Tasks' })).id
    const ids = { db, done: (await employee.action<Property>('addProperty', { database: db, name: 'Shipped', type: 'checkbox' })).id }
    await employee.action('addRow', { database: ids.db, title: 'Landing page' })
    const [row] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    await employee.action('setPageOptions', { id: ids.db, locked: true })
    await expect(employee.action('addRow', { database: ids.db, title: 'Late' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('setCell', { row: row!.id, property: ids.done, value: true })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('addProperty', { database: ids.db, name: 'Late', type: 'text' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('createView', { database: ids.db, name: 'Late', type: 'table' })).rejects.toMatchObject({ status: 409 })
    expect((await employee.action<Queried>('queryView', { database: ids.db })).database.writable).toBe(false)
    await employee.action('setPageOptions', { id: ids.db, locked: false })
    const price = await employee.action<Property & { format?: string }>('addProperty', { database: ids.db, name: 'Price', type: 'number', format: 'euro' })
    expect(price.format).toBe('euro')
    expect(await employee.action<{ format?: string }>('changeProperty', { database: ids.db, property: price.id, format: null })).not.toHaveProperty('format')
  })

  it('[S116] keeps pages out of rows', async () => {
    const { ids } = tasks
    const [row] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    await expect(employee.action('createPage', { parent: row!.id, title: 'Notes' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('createDatabase', { parent: row!.id, title: 'Sub tasks' })).rejects.toMatchObject({ status: 409 })
    const loose = await employee.action<Made>('createPage', { parent: ids.company, title: 'Loose notes' })
    await expect(employee.action('movePage', { id: loose.id, parent: row!.id })).rejects.toMatchObject({ status: 409 })
  })
  it('[S117] keeps the order and widths of a table view\'s columns for everyone, set by someone who may change the database', async () => {
    const { ids } = tasks
    const view = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Columns', type: 'table' })
    const saved = await employee.action<{ layout: { order: string[]; sizes: Record<string, number> } }>('updateView', { view: view.id, layout: { order: [ids.due, 'title', 'nope', ids.due], sizes: { title: 9_999, [ids.due]: 10, nope: 200 } } })
    expect(saved.layout).toEqual({ order: [ids.due, 'title'], sizes: { title: 1_200, [ids.due]: 40 } })
    expect((await colleague.action<Queried & { view: { layout: unknown } }>('queryView', { database: ids.db, view: view.id })).view.layout).toEqual(saved.layout)
    const mine = await employee.action<{ id: string; view: string }>('createDatabase', { parent: ids.own, title: 'Private Board' })
    await expect(member.action('updateView', { view: mine.view, layout: { order: [], sizes: {} } })).rejects.toMatchObject({ status: 404 })
  })
})
