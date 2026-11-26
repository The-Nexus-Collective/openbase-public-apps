import { beforeAll, describe, expect, it } from 'vitest'
import { as, people, prepared } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; relation?: string | null; options?: { id: string; label: string }[] }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { rows: Row[]; views: { id: string; name: string; filters: unknown[]; openIn: string }[]; view: { openIn: string }; properties: Property[]; subItems: { property: string } | null }

const employee = as('employee')
const colleague = as('colleague')

const option = (p: Property, label: string) => p.options!.find((o) => o.label === label)!.id
const read = (db: string, view?: string) => employee.action<Queried>('queryView', { database: db, ...(view ? { view } : {}) })

let own = ''

beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const database = (title: string) => employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title })

describe('duplicating rows', () => {
  describe('a row with values, a relation and text', () => {
    const at = prepared(async () => {
      const setup = { properties: [{ name: 'Stage', type: 'select', options: ['Open', 'Done'] }, { name: 'Hours', type: 'number' }] }
      const [clients, db] = await Promise.all([database('Clients').then((d) => d.id), employee.action<Made>('createDatabase', { parent: own, title: 'Work', setup }).then((d) => d.id)])
      const [acme, { properties }, client] = await Promise.all([
        employee.action<Made>('addRow', { database: clients, title: 'Acme' }).then((r) => r.id),
        read(db),
        employee.action<Property>('addProperty', { database: db, name: 'Client', type: 'relation', relation: clients }).then((p) => p.id),
      ])
      const stage = properties.find((p) => p.type === 'select')!
      const hours = properties.find((p) => p.type === 'number')!.id
      const plan = (await employee.action<Made>('addRow', { database: db, title: 'Plan', values: { [stage.id]: option(stage, 'Open'), [hours]: 4, [client]: [acme] } })).id
      await employee.action('editPage', { id: plan, body: 'Write it down first.' })
      return { db, acme, stage, hours, client, plan }
    })

    it('copies a row with its values, relations and what it says', async () => {
      const { db, acme, stage, hours, client, plan } = at
      const { ids } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [plan] })
      const [queried, page] = await Promise.all([read(db), employee.collection('pages').get(ids[0]!)])
      const copy = queried.rows.find((r) => r.id === ids[0])!
      expect(copy.values[stage.id]).toBe(option(stage, 'Open'))
      expect(copy.values[hours]).toBe(4)
      expect(copy.values[client]).toEqual([acme])
      expect(page?.body).toBe('Write it down first.')
    })
  })

  describe('several rows, one a sub-item', () => {
    const at = prepared(async () => {
      const db = (await database('Work')).id
      const [{ subItems }, plan] = await Promise.all([
        employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true }),
        employee.action<Made>('addRow', { database: db, title: 'Plan' }).then((r) => r.id),
      ])
      const parent = subItems.property
      const build = (await employee.action<Made>('addRow', { database: db, title: 'Build', values: { [parent]: [plan] } })).id
      await employee.action('addRow', { database: db, title: 'Ship' })
      return { db, parent, plan, build }
    })

    it('copies each of several rows right after itself, keeping the row it is a sub-item of', async () => {
      const { db, parent, plan, build } = at
      const { ids } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [plan, build] })
      expect(ids).toHaveLength(2)
      const rows = (await read(db)).rows
      expect(rows.map((r) => r.title)).toEqual(['Plan', 'Plan', 'Build', 'Build', 'Ship'])
      expect(rows.find((r) => r.id === ids[1])!.values[parent]).toEqual([plan])
    })
  })

  it('copies rows only for people who may change the database, only rows, and at least one', async () => {
    const db = (await database('Work')).id
    const [row] = await Promise.all([employee.action<Made>('addRow', { database: db, title: 'Plan' }), employee.action('sharePage', { id: db, viewers: [people.colleague.id] })])
    await Promise.all([
      expect(colleague.action('duplicateRows', { rows: [row.id] })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('duplicateRows', { rows: [db] })).rejects.toMatchObject({ status: 404 }),
      expect(employee.action('duplicateRows', { rows: [] })).rejects.toMatchObject({ status: 422 }),
    ])
  })

  it('keeps a template row a template', async () => {
    const db = (await database('Work')).id
    const ship = (await employee.action<Made>('addRow', { database: db, title: 'Ship' })).id
    await employee.action('setTemplate', { page: ship, on: true })
    const { ids } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [ship] })
    const templates = await employee.action<{ templates: { id: string }[] }>('rowTemplates', { database: db })
    expect(templates.templates.map((t) => t.id).sort()).toEqual([ship, ids[0]].sort())
  })
})

describe('editing and deleting selected rows', () => {
  const at = prepared(async () => {
    const setup = { properties: [{ name: 'Stage', type: 'select', options: ['Open', 'Done'] }, { name: 'Hours', type: 'number' }] }
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Work', setup })).id
    const { properties } = await read(db)
    const stage = properties.find((p) => p.type === 'select')!
    const hours = properties.find((p) => p.type === 'number')!.id
    const [plan, build, ship] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Plan', values: { [stage.id]: option(stage, 'Open'), [hours]: 4 } }).then((r) => r.id),
      employee.action<Made>('addRow', { database: db, title: 'Build', values: { [hours]: 8 } }).then((r) => r.id),
      employee.action<Made>('addRow', { database: db, title: 'Ship' }).then((r) => r.id),
      employee.action('sharePage', { id: db, viewers: [people.colleague.id] }),
    ])
    return { db, stage, hours, plan, build, ship }
  })

  it('sets one property on every selected row and deletes them together', async () => {
    const { db, stage, hours, plan, build, ship } = at
    const [edited] = await Promise.all([
      employee.action('editRows', { rows: [plan, build, ship], values: { [stage.id]: option(stage, 'Done'), [hours]: null } }),
      expect(colleague.action('editRows', { rows: [plan], values: { [hours]: 1 } })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('editRows', { rows: [plan], values: { [stage.id]: 'nope' } })).rejects.toMatchObject({ status: 422 }),
      expect(colleague.action('archiveRows', { rows: [plan, build] })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('archiveRows', { rows: [db] })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(edited).toEqual({ edited: 3 })
    const queried = await read(db)
    expect(queried.rows.every((r) => r.values[stage.id] === option(stage, 'Done') && r.values[hours] === null)).toBe(true)

    expect(await employee.action('archiveRows', { rows: [plan, ship] })).toEqual({ deleted: 2 })
    expect((await read(db)).rows.map((r) => r.title)).toEqual(['Build'])
  })
})

describe('duplicating a database', () => {
  describe('a page with a database inside', () => {
    const at = prepared(async () => {
      const page = (await employee.action<Made>('createPage', { parent: own, title: 'Depot' })).id
      const db = (await employee.action<Made>('createDatabase', { parent: page, title: 'Shifts' })).id
      await employee.action('addRow', { database: db, title: 'Night' })
      return { page, db }
    })

    it('copies the databases inside a page copied with the pages inside it, with their rows', async () => {
      const { page, db } = at
      const copy = await employee.action<Made>('duplicatePage', { id: page, title: 'Depot 2', children: true })
      const [[inside], original] = await Promise.all([employee.collection('pages').list({ where: { parent: copy.id, status: 'active' } }), read(db)])
      expect(inside).toMatchObject({ title: 'Shifts', kind: 'database' })
      expect((await read(inside!.id)).rows.map((r) => r.title)).toEqual(['Night'])
      expect(original.rows.map((r) => r.title)).toEqual(['Night'])
    })
  })

  it('copies only its properties and one table when asked to leave the rest, and nothing for someone who may not add pages there', async () => {
    const db = (await database('Work')).id
    await Promise.all([
      employee.action('addProperty', { database: db, name: 'Hours', type: 'number' }),
      employee.action('addRow', { database: db, title: 'Plan' }),
    ])
    const made = await employee.action<{ id: string; copying: boolean }>('duplicateDatabase', { id: db, title: 'Empty work', rows: false, views: false, automations: false, templates: false })
    expect(made.copying).toBe(false)
    const [copy, page] = await Promise.all([read(made.id), employee.collection('pages').get(made.id), employee.action('sharePage', { id: db, viewers: [people.colleague.id] })])
    expect(copy.rows).toHaveLength(0)
    expect(copy.views.map((v) => v.name)).toEqual(['Table'])
    expect(page?.parent).toBe(own)
    await expect(colleague.action('duplicateDatabase', { id: db, title: 'Mine' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('how a view opens its rows', () => {
  it('keeps side, center or full page per view', async () => {
    const { id: db, view } = await database('Work')
    expect((await read(db, view)).view.openIn).toBe('side')
    await employee.action('updateView', { view, openIn: 'page' })
    const [opened] = await Promise.all([read(db, view), expect(employee.action('updateView', { view, openIn: 'window' })).rejects.toBeTruthy()])
    expect(opened.view.openIn).toBe('page')
  })
})
