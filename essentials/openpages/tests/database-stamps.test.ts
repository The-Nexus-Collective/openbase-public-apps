import { beforeAll, describe, expect, it } from 'vitest'
import { as, people, prepared } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string }
type Row = { id: string; values: Record<string, unknown> }

const employee = as('employee')
const colleague = as('colleague')

let own = ''
let company = ''
beforeAll(async () => {
  const [entered] = await Promise.all([employee.action<{ own: string; company: string }>('enter', {}), colleague.action('enter', {})])
  own = entered.own
  company = entered.company
})

const addProperty = async (database: string, name: string, type: string) => (await employee.action<Property>('addProperty', { database, name, type })).id

describe('properties that fill themselves in', () => {
  const errands = prepared(async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Errands' })).id
    const [note, created, by, edited] = await Promise.all([addProperty(db, 'Note', 'text'), addProperty(db, 'Made', 'created'), addProperty(db, 'Made by', 'createdBy'), addProperty(db, 'Changed', 'edited')])
    return { db, note, created, by, edited, row: (await employee.action<Made>('addRow', { database: db, title: 'Post office' })).id }
  })

  it('show when a row was made and by whom, and when it was last changed, and cannot be written', async () => {
    const { db, note, created, by, edited, row } = errands

    const values = async () => (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows.find((r) => r.id === row)!.values
    const first = await values()
    expect(first[by]).toBe(people.employee.id)
    expect(Number.isNaN(Date.parse(first[created] as string))).toBe(false)
    expect(first[edited]! >= first[created]!).toBe(true)

    await employee.action('setCell', { row, property: note, value: 'Stamps' })
    const [after, read] = await Promise.all([
      values(),
      employee.action<{ row: { values: Record<string, unknown> } }>('row', { page: row }),
      expect(employee.action('setCell', { row, property: created, value: '2026-01-01' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(after[created]).toBe(first[created])
    expect(after[edited]! > (first[edited] as string)).toBe(true)
    expect(read.row.values[by]).toBe(people.employee.id)
  })
})

describe('last edited by', () => {
  const shared = prepared(async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: company, title: 'Shared errands' })).id
    const [note, by] = await Promise.all([addProperty(db, 'Note', 'text'), addProperty(db, 'Changed by', 'editedBy')])
    return { db, note, by, row: (await employee.action<Made>('addRow', { database: db, title: 'Bank' })).id }
  })

  it('names the maker until someone changes a value, then who changed it, and who last changed the title', async () => {
    const { db, note, by, row } = shared
    const value = async () => (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows.find((r) => r.id === row)!.values[by]
    expect(await value()).toBe(people.employee.id)
    await colleague.action('setCell', { row, property: note, value: 'Open at nine' })
    expect(await value()).toBe(people.colleague.id)
    await employee.action('renamePage', { id: row, title: 'Bank visit' })
    expect(await value()).toBe(people.employee.id)
  })
})
