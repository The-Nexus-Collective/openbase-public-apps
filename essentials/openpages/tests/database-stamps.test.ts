import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string }
type Row = { id: string; values: Record<string, unknown> }

const employee = as('employee')

describe('properties that fill themselves in', () => {
  it('show when a row was made and by whom, and when it was last changed, and cannot be written', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Errands' })).id
    const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
    const created = (await employee.action<Property>('addProperty', { database: db, name: 'Made', type: 'created' })).id
    const by = (await employee.action<Property>('addProperty', { database: db, name: 'Made by', type: 'createdBy' })).id
    const edited = (await employee.action<Property>('addProperty', { database: db, name: 'Changed', type: 'edited' })).id
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Post office' })).id

    const values = async () => (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows.find((r) => r.id === row)!.values
    const first = await values()
    expect(first[by]).toBe(people.employee.id)
    expect(Number.isNaN(Date.parse(first[created] as string))).toBe(false)
    expect(first[edited]! >= first[created]!).toBe(true)

    await employee.action('setCell', { row, property: note, value: 'Stamps' })
    const after = await values()
    expect(after[created]).toBe(first[created])
    expect(after[edited]! > (first[edited] as string)).toBe(true)

    await expect(employee.action('setCell', { row, property: created, value: '2026-01-01' })).rejects.toMatchObject({ status: 422 })
    expect((await employee.action<{ row: { values: Record<string, unknown> } }>('row', { page: row })).row.values[by]).toBe(people.employee.id)
  })
})

describe('last edited by', () => {
  it('names who last changed a value or the title, and the maker until then', async () => {
    const colleague = as('colleague')
    const { company } = await employee.action<{ company: string }>('enter', {})
    await colleague.action('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: company, title: 'Shared errands' })).id
    const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
    const by = (await employee.action<Property>('addProperty', { database: db, name: 'Changed by', type: 'editedBy' })).id
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Bank' })).id
    const value = async () => (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows.find((r) => r.id === row)!.values[by]

    expect(await value()).toBe(people.employee.id)
    await colleague.action('setCell', { row, property: note, value: 'Open at nine' })
    expect(await value()).toBe(people.colleague.id)
    await employee.action('renamePage', { id: row, title: 'Bank visit' })
    expect(await value()).toBe(people.employee.id)
  })
})
