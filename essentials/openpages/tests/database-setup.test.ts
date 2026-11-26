import { describe, expect, it } from 'vitest'
import { as, client, people, settle } from './helpers'

type Made = { id: string; view: string }
type Option = { id: string; label: string; group?: string }
type Property = { id: string; name: string; type: string; options?: Option[]; button?: Record<string, unknown>; formula?: string }
type View = { id: string; name: string; type: string; groupBy: string | null; dateBy: string | null; description: string | null }
type Queried = { properties: Property[]; views: View[]; view: View; rows: { id: string; title: string; values: Record<string, unknown> }[] }
type Templates = { templates: { id: string; title: string }[]; defaultTemplate: string | null }
type RowRead = { row: { values: Record<string, unknown>; empty: boolean; template: boolean; favorite: boolean } }

const employee = as('employee')
const colleague = as('colleague')

const TASKS = {
  properties: [
    { name: 'Status', type: 'status', options: [{ label: 'Not started' }, { label: 'In progress' }, { label: 'Done' }] },
    { name: 'Assignee', type: 'person' },
    { name: 'Due', type: 'date' },
    { name: 'Priority', type: 'select', options: ['Low', 'Medium', 'High'] },
  ],
  views: [
    { name: 'All tasks', type: 'table' },
    { name: 'Board', type: 'board', by: 'Status' },
    { name: 'Calendar', type: 'calendar', by: 'Due' },
  ],
  template: { title: 'New task', body: '## What\n\n## Done when\n' },
}

describe('the New database dialog', () => {
  it('makes a database from a suggested template with its properties, views and page template', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const made = await employee.action<Made>('createDatabase', { parent: own, title: 'Tasks', setup: TASKS })
    const q = await employee.action<Queried>('queryView', { database: made.id })
    expect(q.properties.map((p) => [p.name, p.type])).toEqual([['Status', 'status'], ['Assignee', 'person'], ['Due', 'date'], ['Priority', 'select']])
    expect(q.properties[0]!.options!.map((o) => o.group)).toEqual(['todo', 'progress', 'done'])
    expect(q.views.map((v) => [v.name, v.type])).toEqual([['All tasks', 'table'], ['Board', 'board'], ['Calendar', 'calendar']])
    expect(q.views[1]!.groupBy).toBe(q.properties[0]!.id)
    expect(q.views[2]!.dateBy).toBe(q.properties[2]!.id)
    const tpl = await employee.action<Templates>('rowTemplates', { database: made.id })
    expect(tpl.templates.map((t) => t.title)).toEqual(['New task'])
    expect(tpl.defaultTemplate).toBe(tpl.templates[0]!.id)
    const row = await employee.action<{ id: string }>('addRow', { database: made.id, title: 'Plan the offsite' })
    expect((await employee.collection('pages').get(row.id))?.body).toContain('Done when')
  })

  it('proposes a database from a description with the model, and makes nothing until it is created', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    await employee.ai.script([{ match: 'reading list', text: '```json\n{"title":"Reading list","properties":[{"name":"Author","type":"text"},{"name":"Genre","type":"multi","options":["Novel","Essay"]},{"name":"Finished","type":"checkbox"},{"name":"Planet","type":"place"}],"views":[{"name":"Shelf","type":"gallery"}]}\n```' }])
    const before = (await employee.collection('pages').list({ where: { kind: 'database' }, limit: 500 })).length
    const proposed = await employee.action<{ title: string; setup: typeof TASKS }>('proposeDatabase', { description: 'A reading list for the team book club' })
    expect(proposed.title).toBe('Reading list')
    expect(proposed.setup.properties.map((p) => p.name)).toEqual(['Author', 'Genre', 'Finished'])
    expect(proposed.setup.views.map((v) => v.type)).toEqual(['table', 'gallery'])
    expect((await employee.collection('pages').list({ where: { kind: 'database' }, limit: 500 })).length).toBe(before)
    const made = await employee.action<Made>('createDatabase', { parent: own, title: proposed.title, setup: proposed.setup })
    expect((await employee.action<Queried>('queryView', { database: made.id })).properties.find((p) => p.name === 'Genre')?.options?.map((o) => o.label)).toEqual(['Novel', 'Essay'])
    await expect(employee.action('proposeDatabase', { description: '   ' })).rejects.toMatchObject({ status: 422 })
  })

  it('makes a database from a CSV file in Files', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const saved = await employee.files.save(new Blob(['Name,Seats,Opened,Kind\nOslo,12,2024-03-01,Office\nGdańsk,30,2025-06-15,Office\nRemote,0,,Hub\n']), { folder: null, name: 'Offices.csv' })
    const made = await employee.action<{ id: string; rows: number }>('importCsv', { parent: own, file: saved.id })
    expect(made.rows).toBe(3)
    const q = await employee.action<Queried>('queryView', { database: made.id })
    expect((await employee.collection('pages').get(made.id))?.title).toBe('Offices')
    expect(q.properties.map((p) => [p.name, p.type])).toEqual([['Seats', 'number'], ['Opened', 'date'], ['Kind', 'select']])
    expect(q.rows.map((r) => r.title).sort()).toEqual(['Gdańsk', 'Oslo', 'Remote'])
    await expect(colleague.action('importCsv', { parent: own, file: saved.id })).rejects.toMatchObject({ status: expect.any(Number) })
  })
})

describe('the row peek and the column menu', () => {
  it('describes a view under its tabs', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = await employee.action<Made>('createDatabase', { parent: own, title: 'Hiring' })
    const changed = await employee.action<View>('updateView', { view: db.view, description: 'Everyone we talk to this quarter' })
    expect(changed.description).toBe('Everyone we talk to this quarter')
    expect((await employee.action<Queried>('queryView', { database: db.id })).view.description).toBe('Everyone we talk to this quarter')
    expect((await employee.action<View>('updateView', { view: db.view, description: '' })).description).toBeNull()
  })

  it('says whether a row is empty, a template or a favourite', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = await employee.action<Made>('createDatabase', { parent: own, title: 'Notes' })
    await employee.action('addProperty', { database: db.id, name: 'Kind', type: 'text' })
    const row = await employee.action<{ id: string }>('addRow', { database: db.id, title: 'Monday' })
    expect((await employee.action<RowRead>('row', { page: row.id })).row).toMatchObject({ empty: true, template: false, favorite: false })
    await employee.action('editPage', { id: row.id, body: 'We met.' })
    await employee.action('favorite', { page: row.id, on: true })
    expect((await employee.action<RowRead>('row', { page: row.id })).row).toMatchObject({ empty: false, favorite: true })
  })

  it('duplicates a property with its settings and its values', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = await employee.action<Made>('createDatabase', { parent: own, title: 'Deals' })
    const stage = await employee.action<Property>('addProperty', { database: db.id, name: 'Stage', type: 'status' })
    const tags = await employee.action<Property>('addProperty', { database: db.id, name: 'Tags', type: 'multi', options: [{ label: 'EU', color: 'blue' }, { label: 'US' }] })
    const close = await employee.action<Property>('addProperty', { database: db.id, name: 'Close', type: 'date' })
    const owner = await employee.action<Property>('addProperty', { database: db.id, name: 'Owner', type: 'person' })
    const amount = await employee.action<Property>('addProperty', { database: db.id, name: 'Amount', type: 'number', format: 'euro' })
    const doubled = await employee.action<Property>('addProperty', { database: db.id, name: 'Doubled', type: 'formula', formula: 'prop("Amount") * 2' })
    const done = stage.options!.find((o) => o.group === 'done')!.id
    const eu = tags.options!.find((o) => o.label === 'EU')!.id
    const row = await employee.action<{ id: string }>('addRow', { database: db.id, title: 'Acme', values: { [stage.id]: done, [tags.id]: [eu], [close.id]: '2026-12-01', [`${close.id}:end`]: '2026-12-05', [owner.id]: [people.colleague.id], [amount.id]: 400 } })

    const copies: Record<string, Property> = {}
    for (const p of [stage, tags, close, owner, amount, doubled]) {
      const made = await employee.action<{ property: Property; copying: boolean }>('duplicateProperty', { database: db.id, property: p.id })
      expect(made.copying).toBe(false)
      copies[p.id] = made.property
    }
    await settle()
    expect(copies[stage.id]!.name).toBe('Stage (1)')
    expect(copies[tags.id]!.options!.map((o) => o.label)).toEqual(['EU', 'US'])
    expect(copies[doubled.id]!.formula).toBe('prop("Amount") * 2')
    const values = (await employee.action<RowRead>('row', { page: row.id })).row.values
    expect(values[copies[stage.id]!.id]).toBe(copies[stage.id]!.options!.find((o) => o.group === 'done')!.id)
    expect(values[copies[tags.id]!.id]).toEqual([copies[tags.id]!.options!.find((o) => o.label === 'EU')!.id])
    expect(values[copies[close.id]!.id]).toEqual({ start: '2026-12-01', end: '2026-12-05' })
    expect(values[copies[owner.id]!.id]).toEqual([people.colleague.id])
    expect(values[copies[amount.id]!.id]).toBe(400)
    expect(values[copies[doubled.id]!.id]).toBe(800)
    expect((await employee.action<{ property: Property }>('duplicateProperty', { database: db.id, property: stage.id })).property.name).toBe('Stage (2)')

    const id = await employee.action<Property>('addProperty', { database: db.id, name: 'ID', type: 'uniqueId' })
    await expect(employee.action('duplicateProperty', { database: db.id, property: id.id })).rejects.toMatchObject({ status: 409 })
    await employee.action('sharePage', { id: db.id, viewers: [people.colleague.id] })
    await expect(colleague.action('duplicateProperty', { database: db.id, property: amount.id })).rejects.toMatchObject({ status: 403 })
  })
})
