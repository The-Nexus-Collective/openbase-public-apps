import { beforeAll, describe, expect, it } from 'vitest'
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

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

describe('the New database dialog', () => {
  it('makes a database from a suggested template with its properties, views and page template', async () => {
    const made = await employee.action<Made>('createDatabase', { parent: own, title: 'Tasks', setup: TASKS })
    const [q, tpl] = await Promise.all([employee.action<Queried>('queryView', { database: made.id }), employee.action<Templates>('rowTemplates', { database: made.id })])
    expect(q.properties.map((p) => [p.name, p.type])).toEqual([['Status', 'status'], ['Assignee', 'person'], ['Due', 'date'], ['Priority', 'select']])
    expect(q.properties[0]!.options!.map((o) => o.group)).toEqual(['todo', 'progress', 'done'])
    expect(q.views.map((v) => [v.name, v.type])).toEqual([['All tasks', 'table'], ['Board', 'board'], ['Calendar', 'calendar']])
    expect(q.views[1]!.groupBy).toBe(q.properties[0]!.id)
    expect(q.views[2]!.dateBy).toBe(q.properties[2]!.id)
    expect(tpl.templates.map((t) => t.title)).toEqual(['New task'])
    expect(tpl.defaultTemplate).toBe(tpl.templates[0]!.id)
  })

  it('starts a new row of a database from a suggested template with its page template', async () => {
    const made = await employee.action<Made>('createDatabase', { parent: own, title: 'Tasks', setup: TASKS })
    const row = await employee.action<{ id: string }>('addRow', { database: made.id, title: 'Plan the offsite' })
    expect((await employee.collection('pages').get(row.id))?.body).toContain('Done when')
  })

  it('proposes a database from a description with the model, and makes nothing until it is created', async () => {
    const readingLists = async () => (await employee.collection('pages').list({ where: { kind: 'database', title: 'Reading list' } })).length
    const [, before] = await Promise.all([employee.ai.script([{ match: 'reading list', text: '```json\n{"title":"Reading list","properties":[{"name":"Author","type":"text"},{"name":"Genre","type":"multi","options":["Novel","Essay"]},{"name":"Finished","type":"checkbox"},{"name":"Planet","type":"place"}],"views":[{"name":"Shelf","type":"gallery"}]}\n```' }]), readingLists()])
    const proposed = await employee.action<{ title: string; setup: typeof TASKS }>('proposeDatabase', { description: 'A reading list for the team book club' })
    expect(proposed.title).toBe('Reading list')
    expect(proposed.setup.properties.map((p) => p.name)).toEqual(['Author', 'Genre', 'Finished'])
    expect(proposed.setup.views.map((v) => v.type)).toEqual(['table', 'gallery'])
    await Promise.all([expect(readingLists()).resolves.toBe(before), expect(employee.action('proposeDatabase', { description: '   ' })).rejects.toMatchObject({ status: 422 })])
    const made = await employee.action<Made>('createDatabase', { parent: own, title: proposed.title, setup: proposed.setup })
    expect((await employee.action<Queried>('queryView', { database: made.id })).properties.find((p) => p.name === 'Genre')?.options?.map((o) => o.label)).toEqual(['Novel', 'Essay'])
  })

  it('makes a database from a CSV file in Files', async () => {
    const saved = await employee.files.save(new Blob(['Name,Seats,Opened,Kind\nOslo,12,2024-03-01,Office\nGdańsk,30,2025-06-15,Office\nRemote,0,,Hub\n']), { folder: null, name: 'Offices.csv' })
    const made = await employee.action<{ id: string; rows: number }>('importCsv', { parent: own, file: saved.id })
    expect(made.rows).toBe(3)
    const [q, page] = await Promise.all([
      employee.action<Queried>('queryView', { database: made.id }),
      employee.collection('pages').get(made.id),
      expect(colleague.action('importCsv', { parent: own, file: saved.id })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    expect(page?.title).toBe('Offices')
    expect(q.properties.map((p) => [p.name, p.type])).toEqual([['Seats', 'number'], ['Opened', 'date'], ['Kind', 'select']])
    expect(q.rows.map((r) => r.title).sort()).toEqual(['Gdańsk', 'Oslo', 'Remote'])
  })

  it('merges a CSV file into a database, filling the properties its columns are named after', async () => {
    const [made, saved] = await Promise.all([
      employee.action<Made>('createDatabase', { parent: own, title: 'Rooms' }),
      employee.files.save(new Blob(['Room,seats,Floor\nAtrium,40,1\nLoft,8,3\n']), { folder: null, name: 'Rooms.csv' }),
    ])
    const db = made.id
    const seats = (await employee.action<{ id: string }>('addProperty', { database: db, name: 'Seats', type: 'number' })).id
    expect(await employee.action('mergeCsv', { database: db, file: saved.id })).toEqual({ rows: 2, matched: ['seats'], skipped: ['Floor'] })
    const q = await employee.action<{ rows: { title: string; values: Record<string, unknown> }[] }>('queryView', { database: db })
    expect(q.rows.map((r) => [r.title, r.values[seats]]).sort()).toEqual([['Atrium', 40], ['Loft', 8]])
  })
})

describe('the row peek and the column menu', () => {
  it('describes a view under its tabs', async () => {
    const db = await employee.action<Made>('createDatabase', { parent: own, title: 'Hiring' })
    const changed = await employee.action<View>('updateView', { view: db.view, description: 'Everyone we talk to this quarter' })
    expect(changed.description).toBe('Everyone we talk to this quarter')
    expect((await employee.action<Queried>('queryView', { database: db.id })).view.description).toBe('Everyone we talk to this quarter')
    expect((await employee.action<View>('updateView', { view: db.view, description: '' })).description).toBeNull()
  })

  it('says whether a row is empty, a template or a favourite', async () => {
    const db = await employee.action<Made>('createDatabase', { parent: own, title: 'Notes' })
    await employee.action('addProperty', { database: db.id, name: 'Kind', type: 'text' })
    const row = await employee.action<{ id: string }>('addRow', { database: db.id, title: 'Monday' })
    expect((await employee.action<RowRead>('row', { page: row.id })).row).toMatchObject({ empty: true, template: false, favorite: false })
    await Promise.all([employee.action('editPage', { id: row.id, body: 'We met.' }), employee.action('favorite', { page: row.id, on: true })])
    expect((await employee.action<RowRead>('row', { page: row.id })).row).toMatchObject({ empty: false, favorite: true })
  })

  describe('a property duplicated', () => {
    const deals = async () => {
      const db = await employee.action<Made>('createDatabase', { parent: own, title: 'Deals' })
      const amount = await employee.action<Property>('addProperty', { database: db.id, name: 'Amount', type: 'number', format: 'euro' })
      return { db, amount }
    }
    const made = {} as Record<'copied' | 'refused', Awaited<ReturnType<typeof deals>>>

    beforeAll(async () => {
      const [copied, refused] = await Promise.all([deals(), deals()])
      Object.assign(made, { copied, refused })
    })

    it('duplicates a property with its values', async () => {
      const { db, amount } = made.copied
      const row = await employee.action<{ id: string }>('addRow', { database: db.id, title: 'Acme', values: { [amount.id]: 400 } })

      const copy = await employee.action<{ property: Property; copying: boolean }>('duplicateProperty', { database: db.id, property: amount.id })
      await settle()
      expect(copy.property.name).toBe('Amount (1)')
      expect((await employee.action<RowRead>('row', { page: row.id })).row.values[copy.property.id]).toBe(400)
    })

    it('refuses to duplicate a unique ID, or for a reader', async () => {
      const { db, amount } = made.refused
      const id = await employee.action<Property>('addProperty', { database: db.id, name: 'ID', type: 'uniqueId' })
      await Promise.all([
        expect(employee.action('duplicateProperty', { database: db.id, property: id.id })).rejects.toMatchObject({ status: 409 }),
        employee.action('sharePage', { id: db.id, viewers: [people.colleague.id] }),
      ])
      await expect(colleague.action('duplicateProperty', { database: db.id, property: amount.id })).rejects.toMatchObject({ status: 403 })
    })
  })
})
