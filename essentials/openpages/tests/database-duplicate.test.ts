import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; relation?: string | null; options?: { id: string; label: string }[] }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { rows: Row[]; views: { id: string; name: string; filters: unknown[]; openIn: string }[]; view: { openIn: string }; properties: Property[]; subItems: { property: string } | null }

const employee = as('employee')
const colleague = as('colleague')

const option = (p: Property, label: string) => p.options!.find((o) => o.label === label)!.id
const read = (db: string, view?: string) => employee.action<Queried>('queryView', { database: db, ...(view ? { view } : {}) })

async function setup() {
  const { own } = await employee.action<{ own: string }>('enter', {})
  const [{ clients, acme }, { db, stage, hours }] = await Promise.all([
    (async () => {
      const clients = (await employee.action<Made>('createDatabase', { parent: own, title: 'Clients' })).id
      return { clients, acme: (await employee.action<Made>('addRow', { database: clients, title: 'Acme' })).id }
    })(),
    (async () => {
      const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Work' })).id
      const stage = await employee.action<Property>('addProperty', { database: db, name: 'Stage', type: 'select', options: [{ label: 'Open' }, { label: 'Done' }] })
      return { db, stage, hours: (await employee.action<Property>('addProperty', { database: db, name: 'Hours', type: 'number' })).id }
    })(),
  ])
  const client = (await employee.action<Property>('addProperty', { database: db, name: 'Client', type: 'relation', relation: clients })).id
  const parent = (await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true })).subItems.property
  const plan = (await employee.action<Made>('addRow', { database: db, title: 'Plan', values: { [stage.id]: option(stage, 'Open'), [hours]: 4, [client]: [acme] } })).id
  await employee.action('editPage', { id: plan, body: 'Write it down first.' })
  const build = (await employee.action<Made>('addRow', { database: db, title: 'Build', values: { [hours]: 8, [parent]: [plan] } })).id
  const ship = (await employee.action<Made>('addRow', { database: db, title: 'Ship' })).id
  return { own, clients, acme, db, stage, hours, client, parent, plan, build, ship }
}

describe('duplicating rows', () => {
  it('copies a row with its values, relations and what it says', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const [{ clients, acme }, { db, stage, hours }] = await Promise.all([
      (async () => {
        const clients = (await employee.action<Made>('createDatabase', { parent: own, title: 'Clients' })).id
        return { clients, acme: (await employee.action<Made>('addRow', { database: clients, title: 'Acme' })).id }
      })(),
      (async () => {
        const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Work' })).id
        const stage = await employee.action<Property>('addProperty', { database: db, name: 'Stage', type: 'select', options: [{ label: 'Open' }, { label: 'Done' }] })
        return { db, stage, hours: (await employee.action<Property>('addProperty', { database: db, name: 'Hours', type: 'number' })).id }
      })(),
    ])
    const client = (await employee.action<Property>('addProperty', { database: db, name: 'Client', type: 'relation', relation: clients })).id
    const plan = (await employee.action<Made>('addRow', { database: db, title: 'Plan', values: { [stage.id]: option(stage, 'Open'), [hours]: 4, [client]: [acme] } })).id
    await employee.action('editPage', { id: plan, body: 'Write it down first.' })
    const { ids } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [plan] })
    const copy = (await read(db)).rows.find((r) => r.id === ids[0])!
    expect(copy.values[stage.id]).toBe(option(stage, 'Open'))
    expect(copy.values[hours]).toBe(4)
    expect(copy.values[client]).toEqual([acme])
    expect((await employee.collection('pages').get(ids[0]!))?.body).toBe('Write it down first.')
  })

  it('copies each of several rows right after itself, keeping the row it is a sub-item of', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Work' })).id
    const parent = (await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true })).subItems.property
    const plan = (await employee.action<Made>('addRow', { database: db, title: 'Plan' })).id
    const build = (await employee.action<Made>('addRow', { database: db, title: 'Build', values: { [parent]: [plan] } })).id
    await employee.action('addRow', { database: db, title: 'Ship' })
    const { ids } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [plan, build] })
    expect(ids).toHaveLength(2)
    const rows = (await read(db)).rows
    expect(rows.map((r) => r.title)).toEqual(['Plan', 'Plan', 'Build', 'Build', 'Ship'])
    expect(rows.find((r) => r.id === ids[1])!.values[parent]).toEqual([plan])
  })

  it('copies rows only for people who may change the database, only rows, and at least one', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Work' })).id
    const row = await employee.action<Made>('addRow', { database: db, title: 'Plan' })
    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('duplicateRows', { rows: [row.id] })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('duplicateRows', { rows: [db] })).rejects.toMatchObject({ status: 404 })
    await expect(employee.action('duplicateRows', { rows: [] })).rejects.toMatchObject({ status: 422 })
  })

  it('keeps a template row a template', async () => {
    const { db, ship } = await setup()
    await employee.action('setTemplate', { page: ship, on: true })
    const { ids } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [ship] })
    const templates = await employee.action<{ templates: { id: string }[] }>('rowTemplates', { database: db })
    expect(templates.templates.map((t) => t.id).sort()).toEqual([ship, ids[0]].sort())
  })
})

describe('editing and deleting selected rows', () => {
  it('sets one property on every selected row and deletes them together', async () => {
    const { db, stage, hours, plan, build, ship } = await setup()
    expect(await employee.action('editRows', { rows: [plan, build, ship], values: { [stage.id]: option(stage, 'Done'), [hours]: null } })).toEqual({ edited: 3 })
    const rows = (await read(db)).rows
    expect(rows.every((r) => r.values[stage.id] === option(stage, 'Done') && r.values[hours] === null)).toBe(true)

    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('editRows', { rows: [plan], values: { [hours]: 1 } })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('editRows', { rows: [plan], values: { [stage.id]: 'nope' } })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('archiveRows', { rows: [plan, build] })).rejects.toMatchObject({ status: 403 })

    expect(await employee.action('archiveRows', { rows: [plan, ship] })).toEqual({ deleted: 2 })
    expect((await read(db)).rows.map((r) => r.title)).toEqual(['Build'])
    await expect(employee.action('archiveRows', { rows: [db] })).rejects.toMatchObject({ status: 404 })
  })
})

describe('duplicating a database', () => {
  it('copies the databases inside a page copied with the pages inside it, with their rows', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const page = (await employee.action<Made>('createPage', { parent: own, title: 'Depot' })).id
    const db = (await employee.action<Made>('createDatabase', { parent: page, title: 'Shifts' })).id
    await employee.action('addRow', { database: db, title: 'Night' })
    const copy = await employee.action<Made>('duplicatePage', { id: page, title: 'Depot 2', children: true })
    const [inside] = await employee.collection('pages').list({ where: { parent: copy.id, status: 'active' } })
    expect(inside).toMatchObject({ title: 'Shifts', kind: 'database' })
    expect((await read(inside!.id)).rows.map((r) => r.title)).toEqual(['Night'])
    expect((await read(db)).rows.map((r) => r.title)).toEqual(['Night'])
  })

  it('copies only its properties and one table when asked to leave the rest, and nothing for someone who may not add pages there', async () => {
    const { db, own } = await setup()
    const made = await employee.action<{ id: string; copying: boolean }>('duplicateDatabase', { id: db, title: 'Empty work', rows: false, views: false, automations: false, templates: false })
    expect(made.copying).toBe(false)
    const copy = await read(made.id)
    expect(copy.rows).toHaveLength(0)
    expect(copy.views.map((v) => v.name)).toEqual(['Table'])
    expect((await employee.collection('pages').get(made.id))?.parent).toBe(own)

    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('duplicateDatabase', { id: db, title: 'Mine' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('how a view opens its rows', () => {
  it('keeps side, center or full page per view', async () => {
    const { db } = await setup()
    const view = (await read(db)).views[0]!.id
    expect((await read(db, view)).view.openIn).toBe('side')
    await employee.action('updateView', { view, openIn: 'page' })
    expect((await read(db, view)).view.openIn).toBe('page')
    await expect(employee.action('updateView', { view, openIn: 'window' })).rejects.toBeTruthy()
  })
})
