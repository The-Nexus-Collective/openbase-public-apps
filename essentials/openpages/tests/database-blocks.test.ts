import { describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Property = { id: string }

const employee = as('employee')

describe('inline database blocks', () => {
  it('databaseToTable answers the rows as text and moves the database to the trash', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Packing' })).id
    const note = await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })
    await employee.action('addRow', { database: db, title: 'Tent', values: { [note.id]: 'two people' } })
    const table = await employee.action<{ columns: string[]; rows: string[][] }>('databaseToTable', { database: db, name: 'Name' })
    expect(table.columns[0]).toBe('Name')
    expect(table.rows.map((r) => [r[0], r[table.columns.indexOf('Note')]])).toEqual([['Tent', 'two people']])
    expect((await employee.collection('pages').get(db))?.status).toBe('archived')
  })
})
