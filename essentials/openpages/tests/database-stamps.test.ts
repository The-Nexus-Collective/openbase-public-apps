import { beforeAll, describe, expect, it } from 'vitest'
import { as, people } from './helpers'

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
  it('show when a row was made and by whom, and when it was last changed, and cannot be written', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Errands' })).id
    const [note, created, by, edited] = await Promise.all([addProperty(db, 'Note', 'text'), addProperty(db, 'Made', 'created'), addProperty(db, 'Made by', 'createdBy'), addProperty(db, 'Changed', 'edited')])
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Post office' })).id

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
  async function errand() {
    const db = (await employee.action<Made>('createDatabase', { parent: company, title: 'Shared errands' })).id
    const [note, by] = await Promise.all([addProperty(db, 'Note', 'text'), addProperty(db, 'Changed by', 'editedBy')])
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Bank' })).id
    const value = async () => (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows.find((r) => r.id === row)!.values[by]
    return { note, row, value }
  }

  it('names the maker until someone changes a value, and then who changed it', async () => {
    const { note, row, value } = await errand()
    expect(await value()).toBe(people.employee.id)
    await colleague.action('setCell', { row, property: note, value: 'Open at nine' })
    expect(await value()).toBe(people.colleague.id)
  })

  it('names who last changed the title', async () => {
    const { note, row, value } = await errand()
    await colleague.action('setCell', { row, property: note, value: 'Open at nine' })
    await employee.action('renamePage', { id: row, title: 'Bank visit' })
    expect(await value()).toBe(people.employee.id)
  })
})
