import { describe, expect, it } from 'vitest'
import { as, people, settle } from './helpers'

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
  const clients = (await employee.action<Made>('createDatabase', { parent: own, title: 'Clients' })).id
  const acme = (await employee.action<Made>('addRow', { database: clients, title: 'Acme' })).id
  const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Work' })).id
  const stage = await employee.action<Property>('addProperty', { database: db, name: 'Stage', type: 'select', options: [{ label: 'Open' }, { label: 'Done' }] })
  const hours = (await employee.action<Property>('addProperty', { database: db, name: 'Hours', type: 'number' })).id
  const client = (await employee.action<Property>('addProperty', { database: db, name: 'Client', type: 'relation', relation: clients })).id
  const parent = (await employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true })).subItems.property
  const plan = (await employee.action<Made>('addRow', { database: db, title: 'Plan', values: { [stage.id]: option(stage, 'Open'), [hours]: 4, [client]: [acme] } })).id
  await employee.action('editPage', { id: plan, body: 'Write it down first.' })
  const build = (await employee.action<Made>('addRow', { database: db, title: 'Build', values: { [hours]: 8, [parent]: [plan] } })).id
  const ship = (await employee.action<Made>('addRow', { database: db, title: 'Ship' })).id
  return { own, clients, acme, db, stage, hours, client, parent, plan, build, ship }
}

describe('duplicating rows', () => {
  it('copies a row right after itself with its values, relations and what it says', async () => {
    const { db, stage, hours, client, acme, parent, plan, build } = await setup()
    const { ids } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [plan, build] })
    expect(ids).toHaveLength(2)
    const rows = (await read(db)).rows
    expect(rows.map((r) => r.title)).toEqual(['Plan', 'Plan', 'Build', 'Build', 'Ship'])
    const copy = rows.find((r) => r.id === ids[0])!
    expect(copy.values[stage.id]).toBe(option(stage, 'Open'))
    expect(copy.values[hours]).toBe(4)
    expect(copy.values[client]).toEqual([acme])
    expect(rows.find((r) => r.id === ids[1])!.values[parent]).toEqual([plan])
    expect((await employee.collection('pages').get(ids[0]!))?.body).toBe('Write it down first.')

    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('duplicateRows', { rows: [plan] })).rejects.toMatchObject({ status: 403 })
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
  it('copies its properties, views, automations, templates and rows, linking its own rows to their copies', { timeout: 180_000 }, async () => {
    const { db, stage, hours, client, acme, parent, plan, build, ship } = await setup()
    await employee.action('setTemplate', { page: ship, on: true })
    await employee.action('setDefaultTemplate', { database: db, template: ship })
    const board = await employee.action<{ id: string }>('createView', { database: db, name: 'Open work', type: 'table', filters: [{ property: stage.id, op: 'is', value: [option(stage, 'Open')] }], openIn: 'center' })
    await employee.action('createView', { database: db, name: 'Ask', type: 'form' })
    await employee.action('saveAutomation', { database: db, name: 'Close', trigger: { kind: 'added' }, steps: [{ kind: 'edit', values: [{ property: hours, mode: 'set', value: 1 }] }], on: false })
    for (let i = 0; i < 12; i++) await employee.action('addRow', { database: db, title: `Extra ${i}`, blank: true })

    const made = await employee.action<{ id: string; copying: boolean }>('duplicateDatabase', { id: db, title: 'Work (copy)' })
    expect(made.copying).toBe(true)
    await settle()

    const copy = await read(made.id)
    expect(copy.properties.map((p) => p.id)).toEqual((await read(db)).properties.map((p) => p.id))
    expect(copy.properties.find((p) => p.id === parent)!.relation).toBe(made.id)
    expect(copy.properties.find((p) => p.id === client)!.relation).not.toBe(made.id)
    expect(copy.subItems?.property).toBe(parent)
    expect(copy.views.map((v) => v.name)).toEqual(['Table', 'Open work', 'Ask'])
    expect((await employee.action<{ form: { title: string } | null }>('queryView', { database: made.id, view: copy.views[2]!.id })).form?.title).toBe('Work')
    const open = await read(made.id, copy.views[1]!.id)
    expect(open.view.openIn).toBe('center')
    expect(open.rows.map((r) => r.title)).toEqual(['Plan'])

    expect(copy.rows).toHaveLength(14)
    const planCopy = copy.rows.find((r) => r.title === 'Plan')!
    const buildCopy = copy.rows.find((r) => r.title === 'Build')!
    expect(planCopy.id).not.toBe(plan)
    expect(planCopy.values[client]).toEqual([acme])
    expect(buildCopy.id).not.toBe(build)
    expect(buildCopy.values[parent]).toEqual([planCopy.id])
    expect((await employee.collection('pages').get(planCopy.id))?.body).toBe('Write it down first.')

    const templates = await employee.action<{ templates: { id: string; title: string }[]; defaultTemplate: string | null }>('rowTemplates', { database: made.id })
    expect(templates.templates.map((t) => t.title)).toEqual(['Ship'])
    expect(templates.defaultTemplate).toBe(templates.templates[0]!.id)
    const automations = await employee.action<{ automations: { name: string }[] }>('automations', { database: made.id })
    expect(automations.automations.map((a) => a.name)).toEqual(['Close'])
    expect(await employee.collection('rowCopies').list({ where: { database: made.id } })).toHaveLength(0)
    expect((await read(db)).rows).toHaveLength(14)
    expect(board.id).toBeTruthy()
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
