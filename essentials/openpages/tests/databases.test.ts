import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle, prepared } from './helpers'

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

  const setup = {
    properties: [
      { name: 'Status', type: 'select', options: ['Todo', 'Doing', 'Done'] },
      { name: 'Estimate', type: 'number' },
      { name: 'Due', type: 'date' },
      { name: 'Owner', type: 'person' },
      { name: 'Tags', type: 'multi', options: ['web', 'mobile'] },
      { name: 'Shipped', type: 'checkbox' },
    ],
    views: [],
  }

  async function tasksDatabase({ company, own }: Entered) {
    const made = await employee.action<{ id: string; view: string }>('createDatabase', { parent: company, title: 'Launch Tasks', setup })
    const created = await colleague.action<Queried>('queryView', { database: made.id })
    const named = (name: string) => created.properties.find((p) => p.name === name)!
    const status = named('Status')
    const tags = named('Tags')
    const ids: Ids = { company, own, db: made.id, view: made.view, status: status.id, estimate: named('Estimate').id, due: named('Due').id, owner: named('Owner').id, tags: tags.id, done: named('Shipped').id }
    return { ids, status, tags, created }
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
    const made = await tasksDatabase(await employee.action<Entered>('enter', {}))
    const blank = await addTasks(made.ids, made.status, made.tags)
    await employee.action('setCell', { row: blank.id, property: made.ids.due, value: '2026-12-02', end: '2026-12-04' })
    return made
  }

  let tasks: Awaited<ReturnType<typeof launchTasks>>
  beforeAll(async () => {
    tasks = await launchTasks()
  })

  const ownTasks = () => tasksDatabase(tasks.ids)

  const csv = (name: string, text: string) => employee.files.save(new Blob([text]), { folder: null, name })

  it('[S99] creates a database with a table view, and properties that each take a slot of their type', async () => {
    const db = tasks.ids.db
    const q = tasks.created
    expect(q.properties.map((p) => [p.name, p.slot])).toEqual([['Status', 'select1'], ['Estimate', 'number1'], ['Due', 'date1'], ['Owner', 'person1'], ['Tags', 'multi1'], ['Shipped', 'checkbox1']])
    expect(q.views.map((v) => v.type)).toEqual(['table'])
    await Promise.all([
      expect(employee.action('addProperty', { database: db, name: 'status', type: 'text' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('createPage', { parent: db, title: 'Loose page' })).rejects.toMatchObject({ status: 409 }),
    ])
  })

  it('[S100] refuses a property once its type has no free slot', async () => {
    const people4 = await employee.action<{ id: string }>('createDatabase', { parent: tasks.ids.company, title: 'Rota' })
    await Promise.all([1, 2, 3, 4].map((i) => employee.action('addProperty', { database: people4.id, name: `Shift ${i}`, type: 'person' })))
    await expect(employee.action('addProperty', { database: people4.id, name: 'Shift 5', type: 'person' })).rejects.toMatchObject({ status: 409 })
    await employee.action('addProperty', { database: people4.id, name: 'Note', type: 'text' })
  })

  const checked = prepared(async () => {
    const { ids, status, tags } = await ownTasks()
    return { ids, blank: await addTasks(ids, status, tags) }
  })

  it('[S101] adds rows with values and checks each value against its property', async () => {
    const { ids, blank } = checked
    const [set] = await Promise.all([
      colleague.action<Record<string, unknown>>('setCell', { row: blank.id, property: ids.due, value: '2026-12-02', end: '2026-12-04' }),
      expect(employee.action('setCell', { row: blank.id, property: ids.estimate, value: 'many' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row: blank.id, property: ids.status, value: 'nope' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row: blank.id, property: ids.due, value: '2026-12-05', end: '2026-12-01' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row: blank.id, property: ids.owner, value: ['0e5a7000-0000-4000-8000-0000000000ff'] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(set[ids.due]).toEqual({ start: '2026-12-02', end: '2026-12-04' })
    const row = await colleague.action<{ row: { database: { id: string }; values: Record<string, unknown> } }>('row', { page: blank.id })
    expect(row.row.database.id).toBe(ids.db)
    expect(row.row.values[ids.done]).toBe(false)
  })

  it('[S102] filters, sorts and groups rows through views', async () => {
    const { ids, tags } = tasks
    const viewed = async (body: Record<string, unknown>) => {
      const view = await employee.action<{ id: string; groupBy: string }>('createView', { database: ids.db, ...body })
      return { view, q: await colleague.action<Queried>('queryView', { database: ids.db, view: view.id }) }
    }
    const [byEstimate, web, soon, mine, board] = await Promise.all([
      viewed({ name: 'Biggest first', type: 'table', sorts: [{ property: ids.estimate, direction: 'desc' }] }),
      viewed({ name: 'Web', type: 'list', filters: [{ property: ids.tags, op: 'has', value: option(tags, 'web') }], sorts: [{ property: 'title', direction: 'asc' }] }),
      viewed({ name: 'Before the 5th', type: 'table', filters: [{ property: ids.due, op: 'before', value: '2026-12-05' }, { property: ids.done, op: 'is', value: false }] }),
      viewed({ name: 'Colleague', type: 'table', filters: [{ property: ids.owner, op: 'is', value: people.colleague.id }] }),
      viewed({ name: 'Board', type: 'board' }),
      expect(employee.action('createView', { database: ids.db, name: 'Bad', type: 'table', filters: [{ property: ids.estimate, op: 'gt', value: 'five' }] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(titles(byEstimate.q)).toEqual(['Press kit', 'Landing page', 'App store listing', 'Pricing'])
    expect(titles(web.q)).toEqual(['Landing page', 'Press kit'])
    expect(titles(soon.q).sort()).toEqual(['Landing page', 'Pricing'])
    expect(titles(mine.q)).toEqual(['Landing page'])
    expect(board.view.groupBy).toBe(ids.status)
    expect(board.q.groups!.map((g) => [g.label, g.rows.map((r) => r.title)])).toEqual([['', ['Pricing']], ['Todo', ['App store listing']], ['Doing', ['Landing page']], ['Done', ['Press kit']]])
    expect((await employee.action<{ groupBy: string }>('updateView', { view: board.view.id, groupBy: ids.estimate })).groupBy).toBe(ids.estimate)
  })

  const sorted = prepared(async () => {
    const { ids, status, tags } = await ownTasks()
    const [, view] = await Promise.all([
      addTasks(ids, status, tags),
      employee.action<{ id: string }>('createView', { database: ids.db, name: 'Biggest first', type: 'table', sorts: [{ property: ids.estimate, direction: 'desc' }] }),
    ])
    return { ids, view }
  })

  it('[S103] deletes a property with its values and views, and a new property reuses the slot empty', async () => {
    const { ids, view } = sorted
    await employee.action('deleteProperty', { database: ids.db, property: ids.estimate })
    const [after, reused] = await Promise.all([
      employee.action<Queried>('queryView', { database: ids.db }),
      employee.action<Property>('addProperty', { database: ids.db, name: 'Points', type: 'number' }),
    ])
    expect(after.properties.some((p) => p.id === ids.estimate)).toBe(false)
    expect(reused.slot).toBe('number1')
    const [q, sortedRows] = await Promise.all([
      employee.action<Queried>('queryView', { database: ids.db }),
      employee.action<Queried>('queryView', { database: ids.db, view: view.id }).then((r) => r.rows),
    ])
    expect(q.rows.every((r) => r.values[reused.id] === null)).toBe(true)
    expect(q.views.find((v) => v.name === 'Biggest first')!.id).toBe(view.id)
    expect(sortedRows).toHaveLength(4)
  })

  const tagged = prepared(async () => {
    const { ids, status, tags } = await ownTasks()
    await addTasks(ids, status, tags)
    return { ids, tags }
  })

  it('[S104] takes an option off every row when it is removed', async () => {
    const { ids, tags } = tagged
    await employee.action('changeProperty', { database: ids.db, property: ids.tags, options: tags.options!.filter((o) => o.label !== 'web') })
    const q = await employee.action<Queried>('queryView', { database: ids.db })
    expect(q.rows.find((r) => r.title === 'Press kit')!.values[ids.tags]).toEqual([option(tags, 'mobile')])
    expect(q.rows.find((r) => r.title === 'Landing page')!.values[ids.tags]).toEqual([])
  })

  const linking = prepared(async () => {
    const { company, own } = tasks.ids
    const madeIn = async (by: typeof employee, parent: string, title: string, row: string) => {
      const db = await by.action<Made>('createDatabase', { parent, title })
      return { db: db.id, row: (await by.action<Made>('addRow', { database: db.id, title: row })).id }
    }
    const [linkedTasks, secret, other, plain, gone] = await Promise.all([
      madeIn(employee, company, 'Linked Tasks', 'Landing page'),
      madeIn(employee, own, 'Salary Notes', 'Raise'),
      madeIn(colleague, company, 'Colleague Tasks', 'Their row'),
      colleague.action<Made>('createPage', { parent: company, title: 'Plain page' }),
      (async () => {
        const gone = await colleague.action<{ id: string }>('createDatabase', { parent: company, title: 'Old Tasks' })
        await colleague.action('archivePage', { id: gone.id })
        return gone
      })(),
    ])
    return { linkedTasks, secret, other, plain, gone }
  })

  it('[S105] links only rows of the database a relation names, and only rows the person may read', async () => {
    const { linkedTasks, secret, other, plain, gone } = linking
    const ids = { db: linkedTasks.db }
    const row = { id: linkedTasks.row }
    const [related] = await Promise.all([
      colleague.action<Property>('addProperty', { database: ids.db, name: 'Related', type: 'relation', relation: other.db }),
      expect(colleague.action('addProperty', { database: ids.db, name: 'Loose', type: 'relation' })).rejects.toMatchObject({ status: 422 }),
      expect(colleague.action('addProperty', { database: ids.db, name: 'Secret', type: 'relation', relation: secret.db })).rejects.toMatchObject({ status: 404 }),
      expect(colleague.action('addProperty', { database: ids.db, name: 'Old', type: 'relation', relation: gone.id })).rejects.toMatchObject({ status: 422 }),
    ])
    const [set] = await Promise.all([
      colleague.action<Record<string, unknown>>('setCell', { row: row.id, property: related.id, value: [other.row] }),
      expect(colleague.action('setCell', { row: row.id, property: related.id, value: [secret.row] })).rejects.toMatchObject({ status: 422 }),
      expect(colleague.action('setCell', { row: row.id, property: related.id, value: [plain.id] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(set[related.id]).toEqual([other.row])
    const linked = await colleague.action<{ id: string }>('createView', { database: ids.db, name: 'Linked', type: 'table', filters: [{ property: related.id, op: 'has', value: other.row }] })
    const view = await colleague.action<Queried>('queryView', { database: ids.db, view: linked.id })
    expect(view.rows.map((r) => [r.id, r.values[related.id]])).toEqual([[row.id, [other.row]]])
    await colleague.action('deleteView', { view: linked.id })
  })

  it('[S106] keeps a private database, its rows, values and views from people who may not read it', async () => {
    const hidden = await employee.action<{ id: string; view: string }>('createDatabase', { parent: tasks.ids.own, title: 'Private Goals' })
    const prop = await employee.action<Property>('addProperty', { database: hidden.id, name: 'Score', type: 'number' })
    const row = await employee.action<Made>('addRow', { database: hidden.id, title: 'Run a marathon', values: { [prop.id]: 7 } })
    const [cells, views, read] = await Promise.all([
      member.collection('cells').list({ where: { database: hidden.id } }),
      member.collection('views').list({ where: { database: hidden.id } }),
      member.action<{ row: unknown }>('row', { page: row.id }),
      expect(member.action('queryView', { database: hidden.id })).rejects.toMatchObject({ status: 404 }),
      expect(member.action('setCell', { row: row.id, property: prop.id, value: 1 })).rejects.toMatchObject({ status: 404 }),
      expect(member.action('addRow', { database: hidden.id, title: 'Sneak in' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(cells).toEqual([])
    expect(views).toEqual([])
    expect(read.row).toBeNull()
  })

  it('[S107] changes values and views only through actions, and only for people who may change the database', async () => {
    const { ids } = tasks
    await Promise.all([
      (async () => {
        const [row] = (await employee.action<Queried>('queryView', { database: ids.db })).rows
        const [cell] = await employee.collection('cells').list({ where: { page: row!.id } })
        await Promise.all([
          expect(employee.collection('cells').update(cell!.id, { text1: 'direct' } as never)).rejects.toMatchObject({ status: 403 }),
          expect(employee.collection('cells').insert({ page: row!.id, database: ids.db } as never)).rejects.toMatchObject({ status: 403 }),
          expect(employee.collection('views').insert({ database: ids.db, name: 'Direct', type: 'table' } as never)).rejects.toMatchObject({ status: 403 }),
        ])
      })(),
      (async () => {
        const viewed = await employee.action<{ id: string; view: string }>('createDatabase', { parent: ids.own, title: 'Reading list' })
        await employee.action('sharePage', { id: viewed.id, viewers: [people.colleague.id] })
        const [q] = await Promise.all([
          colleague.action<Queried>('queryView', { database: viewed.id }),
          expect(colleague.action('addProperty', { database: viewed.id, name: 'Rating', type: 'number' })).rejects.toMatchObject({ status: 403 }),
          expect(colleague.action('addRow', { database: viewed.id, title: 'Dune' })).rejects.toMatchObject({ status: 403 }),
          expect(colleague.action('createView', { database: viewed.id, name: 'Mine', type: 'board' })).rejects.toMatchObject({ status: 403 }),
          expect(employee.action('deleteView', { view: viewed.view })).rejects.toMatchObject({ status: 409 }),
        ])
        expect(q.database.writable).toBe(false)
      })(),
    ])
  })

  it('[S108] keeps rows in their database, out of the sidebar tree, and out of copies', async () => {
    const { ids } = tasks
    const [[row], tree] = await Promise.all([
      employee.action<Queried>('queryView', { database: ids.db }).then((q) => q.rows),
      employee.action<{ nodes: { id: string; kind: string }[]; views: { database: string; name: string }[] }>('tree', {}),
      expect(employee.action('duplicatePage', { id: ids.db, title: 'Copy' })).rejects.toMatchObject({ status: 409 }),
    ])
    await expect(employee.action('movePage', { id: row!.id, parent: ids.company })).rejects.toMatchObject({ status: 409 })
    expect(tree.nodes.find((n) => n.id === ids.db)?.kind).toBe('database')
    expect(tree.nodes.some((n) => n.id === row!.id)).toBe(false)
    expect(tree.views.filter((v) => v.database === ids.db).length).toBeGreaterThan(0)
  })

  async function supplies() {
    const saved = await csv('Supplies.csv', 'Name,Count\nPaper,1\nPens,2\nTape,3\nGlue,4\n')
    const db = (await employee.action<Made>('importCsv', { parent: tasks.ids.company, file: saved.id })).id
    const q = await employee.action<Queried>('queryView', { database: db })
    const count = q.properties.find((p) => p.name === 'Count')!
    return { db, count, made: q.rows.map((r) => r.id) }
  }

  const supplied = prepared(supplies)

  it('[S109] shows each row with its own values, follows renames and leaves deleted rows out until they come back', async () => {
    const { db, count, made } = supplied
    const [first] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Stapler', values: { [count.id]: 9 }, before: made[0] }),
      employee.action('archivePage', { id: made[1] }),
      employee.action('renamePage', { id: made[2], title: 'Duct tape' }),
      employee.action('setPageLook', { id: made[3], icon: '🧴' }),
    ])
    const q = await colleague.action<Queried>('queryView', { database: db })
    expect(q.rows.map((r) => [r.title, r.values[count.id]])).toEqual([['Stapler', 9], ['Paper', 1], ['Duct tape', 3], ['Glue', 4]])
    expect(q.rows[0]!.id).toBe(first.id)
    expect(q.rows.find((r) => r.title === 'Glue')?.icon).toBe('🧴')
    await employee.action('restorePage', { id: made[1] })
    expect((await colleague.action<Queried>('queryView', { database: db })).rows.map((r) => r.title)).toEqual(['Stapler', 'Paper', 'Pens', 'Duct tape', 'Glue'])
  })

  async function inventory() {
    const db = await employee.action<{ id: string }>('createDatabase', { parent: tasks.ids.company, title: 'Inventory' })
    await Promise.all(['A', 'B', 'C'].map((t) => employee.action('addRow', { database: db.id, title: t })))
    await employee.action('archivePage', { id: db.id })
    return db
  }

  const stocked = prepared(async () => {
    const db = await employee.action<{ id: string }>('createDatabase', { parent: tasks.ids.company, title: 'Inventory' })
    await Promise.all(['A', 'B', 'C'].map((t) => employee.action('addRow', { database: db.id, title: t })))
    return db
  })

  it('[S110] deletes a database, going on in steps', async () => {
    const db = stocked
    await employee.action('archivePage', { id: db.id })
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows).toEqual([])
    await settle()
    expect(await employee.collection('cells').list({ where: { database: db.id, status: 'active' }, limit: 10 })).toEqual([])
  })

  const deleted = prepared(inventory)

  it('[S110] restores a deleted database with its rows', async () => {
    const db = deleted
    await employee.action('restorePage', { id: db.id })
    await settle()
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows).toHaveLength(3)
  })

  const shelved = prepared(async () => {
    const db = await employee.action<{ id: string }>('createDatabase', { parent: tasks.ids.company, title: 'Stock Count', setup: { properties: [{ name: 'Shelf', type: 'text' }], views: [] } })
    const shelf = (await employee.action<Queried>('queryView', { database: db.id })).properties[0]!
    await Promise.all(['A', 'B', 'C'].map((t) => employee.action('addRow', { database: db.id, title: t, values: { [shelf.id]: `secret ${t}` } })))
    return { db, shelf }
  })

  it('[S139] while a deletion goes on in steps, nothing of what it takes away shows or comes back', async () => {
    const { db, shelf } = shelved
    await employee.action('deleteProperty', { database: db.id, property: shelf.id })
    const again = await employee.action<Property>('addProperty', { database: db.id, name: 'Aisle', type: 'text' })
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows.every((r) => r.values[again.id] === null)).toBe(true)
    await settle()
    expect((await employee.action<Queried>('queryView', { database: db.id })).rows.every((r) => r.values[again.id] === null)).toBe(true)
  })

  it('[S111] gives properties added at the same time slots of their own', async () => {
    const db = await employee.action<{ id: string }>('createDatabase', { parent: tasks.ids.company, title: 'Metrics' })
    const made = await Promise.all(Array.from({ length: 4 }, (_, i) => employee.action<Property>('addProperty', { database: db.id, name: `Metric ${i}`, type: 'number' })))
    expect(new Set(made.map((p) => p.slot)).size).toBe(4)
    const q = await employee.action<Queried>('queryView', { database: db.id })
    expect(q.properties.map((p) => p.slot).sort()).toEqual(['number1', 'number2', 'number3', 'number4'])
  })

  const trip = prepared(async () => {
    const { ids } = tasks
    const [db, [elsewhere]] = await Promise.all([
      employee.action<{ id: string }>('createDatabase', { parent: ids.own, title: 'Trip Plan' }),
      employee.action<Queried>('queryView', { database: ids.db }).then((q) => q.rows),
    ])
    const [who, cost, via] = await Promise.all([
      employee.action<Property>('addProperty', { database: db.id, name: 'Who', type: 'person' }),
      employee.action<Property>('addProperty', { database: db.id, name: 'Cost', type: 'number' }),
      employee.action<Property>('addProperty', { database: db.id, name: 'Via', type: 'relation', relation: ids.db }),
    ])
    await Promise.all([
      employee.action('addRow', { database: db.id, title: 'Train', values: { [who.id]: [people.colleague.id], [cost.id]: 80, [via.id]: [elsewhere!.id] } }),
      (async () => {
        const gone = await employee.action<Made>('addRow', { database: db.id, title: 'Cancelled hotel' })
        await employee.action('archivePage', { id: gone.id })
      })(),
    ])
    return { ids, db, who, cost, elsewhere }
  })

  it('[S112] lets someone holding a share link read the rows of a shared database, without the people, relations or views', async () => {
    const { ids, db, who, cost, elsewhere } = trip
    const shared = await employee.action<{ url: string }>('createShareLink', { page: db.id })
    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const [rows, elsewhereRows] = await Promise.all([
      reader.collection('cells').list({ where: { database: db.id } }),
      reader.collection('cells').list({ where: { database: ids.db } }),
      expect(reader.collection('relationCells').list()).rejects.toBeTruthy(),
      expect(reader.collection('views').list()).rejects.toBeTruthy(),
    ])
    expect(rows.map((r) => r.title)).toEqual(['Train'])
    expect(rows[0]![cost.slot as 'number1']).toBe(80)
    expect(rows[0]).not.toHaveProperty(who.slot)
    expect(JSON.stringify(rows)).not.toContain(elsewhere!.id)
    expect(elsewhereRows).toEqual([])
  })

  it('[S113] refuses a view that cannot be read, and applies every filter on one property', async () => {
    const { ids, tags } = tasks
    const many = Array.from({ length: 51 }, (_, i) => `o${i}`)
    const crowded = Array.from({ length: 19 }, () => ({ property: ids.done, op: 'filled' }))
    const viewed = async (body: Record<string, unknown>, search?: string) => {
      const view = await employee.action<{ id: string }>('createView', { database: ids.db, ...body })
      return employee.action<Queried>('queryView', { database: ids.db, view: view.id, ...(search ? { search } : {}) })
    }
    const [window, both] = await Promise.all([
      viewed({ name: 'Early December', type: 'table', filters: [{ property: ids.due, op: 'gte', value: '2026-12-01' }, { property: ids.due, op: 'lte', value: '2026-12-03' }] }),
      viewed({ name: 'Both platforms', type: 'table', filters: [{ property: ids.tags, op: 'has', value: option(tags, 'mobile') }, { property: 'title', op: 'contains', value: 'press' }, { property: 'title', op: 'contains', value: 'kit' }] }, 'pr'),
      expect(employee.action('createView', { database: ids.db, name: 'Blank', type: 'table', filters: [{ property: 'title', op: 'contains', value: '' }] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('createView', { database: ids.db, name: 'Many', type: 'table', filters: [{ property: ids.status, op: 'is', value: many }] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('createView', { database: ids.db, name: 'Crowded', type: 'table', filters: crowded })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(titles(window).sort()).toEqual(['Landing page', 'Pricing'])
    expect(titles(both)).toEqual(['Press kit'])
  })

  it('[S114] sorts selects by the order of their options and checkboxes unchecked first', async () => {
    const { ids } = tasks
    const viewed = async (body: Record<string, unknown>) => {
      const view = await employee.action<{ id: string }>('createView', { database: ids.db, ...body })
      return titles(await employee.action<Queried>('queryView', { database: ids.db, view: view.id }))
    }
    const [bySelect, byDone] = await Promise.all([
      viewed({ name: 'By status', type: 'table', sorts: [{ property: ids.status, direction: 'asc' }] }),
      viewed({ name: 'By shipped', type: 'table', sorts: [{ property: ids.done, direction: 'desc' }, { property: 'title', direction: 'asc' }] }),
    ])
    expect(bySelect).toEqual(['App store listing', 'Landing page', 'Press kit', 'Pricing'])
    expect(byDone[0]).toBe('Press kit')
  })

  it('[S115] keeps a locked database as it is', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: tasks.ids.company, title: 'Locked Tasks' })).id
    const [done, row] = await Promise.all([
      employee.action<Property>('addProperty', { database: db, name: 'Shipped', type: 'checkbox' }),
      employee.action<Made>('addRow', { database: db, title: 'Landing page' }),
    ])
    const ids = { db, done: done.id }
    await employee.action('setPageOptions', { id: ids.db, locked: true })
    const [locked] = await Promise.all([
      employee.action<Queried>('queryView', { database: ids.db }),
      expect(employee.action('addRow', { database: ids.db, title: 'Late' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('setCell', { row: row.id, property: ids.done, value: true })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('addProperty', { database: ids.db, name: 'Late', type: 'text' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('createView', { database: ids.db, name: 'Late', type: 'table' })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(locked.database.writable).toBe(false)
  })

  it('[S115] takes a number format away', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: tasks.ids.company, title: 'Priced Tasks' })).id
    const price = await employee.action<Property & { format?: string }>('addProperty', { database: db, name: 'Price', type: 'number', format: 'euro' })
    expect(price.format).toBe('euro')
    expect(await employee.action<{ format?: string }>('changeProperty', { database: db, property: price.id, format: null })).not.toHaveProperty('format')
  })

  it('[S116] keeps pages out of rows', async () => {
    const { ids } = tasks
    const [[row], loose] = await Promise.all([
      employee.action<Queried>('queryView', { database: ids.db }).then((q) => q.rows),
      employee.action<Made>('createPage', { parent: ids.company, title: 'Loose notes' }),
    ])
    await Promise.all([
      expect(employee.action('createPage', { parent: row!.id, title: 'Notes' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('createDatabase', { parent: row!.id, title: 'Sub tasks' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('movePage', { id: loose.id, parent: row!.id })).rejects.toMatchObject({ status: 409 }),
    ])
  })
  it('[S117] keeps the order and widths of a table view\'s columns for everyone, set by someone who may change the database', async () => {
    const { ids } = tasks
    await Promise.all([
      (async () => {
        const view = await employee.action<{ id: string }>('createView', { database: ids.db, name: 'Columns', type: 'table' })
        const saved = await employee.action<{ layout: { order: string[]; sizes: Record<string, number> } }>('updateView', { view: view.id, layout: { order: [ids.due, 'title', 'nope', ids.due], sizes: { title: 9_999, [ids.due]: 10, nope: 200 } } })
        expect(saved.layout).toEqual({ order: [ids.due, 'title'], sizes: { title: 1_200, [ids.due]: 40 } })
        expect((await colleague.action<Queried & { view: { layout: unknown } }>('queryView', { database: ids.db, view: view.id })).view.layout).toEqual(saved.layout)
      })(),
      (async () => {
        const mine = await employee.action<{ id: string; view: string }>('createDatabase', { parent: ids.own, title: 'Private Board' })
        await expect(member.action('updateView', { view: mine.view, layout: { order: [], sizes: {} } })).rejects.toMatchObject({ status: 404 })
      })(),
    ])
  })
})
