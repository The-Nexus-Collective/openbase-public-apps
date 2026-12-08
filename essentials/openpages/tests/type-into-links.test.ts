import { beforeAll, describe, expect, it } from 'vitest'
import { TEST_EMAILS } from '@openbase/app-sdk/testing'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; relation?: string; unmatched?: { count: number; values: string[] } }
type Values = Record<string, unknown>

const employee = as('employee')
const admin = as('admin')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const database = async (title: string, by = employee, parent = own) => (await by.action<Made>('createDatabase', { parent, title })).id
const textColumn = async (db: string, values: string[], by = employee) => {
  const prop = await by.action<Property>('addProperty', { database: db, name: 'Who', type: 'text' })
  const rows = await Promise.all(values.map(async (v, i) => (await by.action<Made>('addRow', { database: db, title: `Row ${i}`, values: { [prop.id]: v } })).id))
  return { prop, rows }
}
const valueOf = async (row: string, prop: string, by = employee) => (await by.action<{ row: { values: Values } }>('row', { page: row })).row.values[prop]

describe('changing a property into people', () => {
  it('[S650] [S651] matches names among the people of the workspace, lists what matched no one, leaves e-mail addresses unmatched for members, and puts the unmatched values away when asked', async () => {
    const db = await database('Owners')
    const { prop, rows } = await textColumn(db, ['test colleague, Nobody Here', TEST_EMAILS.colleague])
    const changed = await employee.action<Property>('changeProperty', { database: db, property: prop.id, type: 'person' })
    expect(changed.unmatched?.count).toBe(2)
    expect([...(changed.unmatched?.values ?? [])].sort()).toEqual(['Nobody Here', TEST_EMAILS.colleague].sort())
    expect(await valueOf(rows[0]!, prop.id)).toEqual([people.colleague.id])
    expect(await employee.action<Property>('changeProperty', { database: db, property: prop.id, clearUnmatched: true })).not.toHaveProperty('unmatched')
  })

  it('[S650] matches e-mail addresses when an admin changes it', async () => {
    const { company } = await admin.action<{ company: string | null; own: string }>('enter', {})
    const db = await database('Reviewers', admin, company ?? own)
    const { prop, rows } = await textColumn(db, [TEST_EMAILS.colleague], admin)
    expect(await admin.action<Property>('changeProperty', { database: db, property: prop.id, type: 'person' })).not.toHaveProperty('unmatched')
    expect(await valueOf(rows[0]!, prop.id, admin)).toEqual([people.colleague.id])
  })
})

describe('changing a property into a relation', () => {
  it('[S651] needs the database to link to, links the rows of the chosen database by title and lists what matched no row', async () => {
    const [clients, deals] = await Promise.all([database('Clients'), database('Deals')])
    const [acme, { prop, rows }] = await Promise.all([employee.action<Made>('addRow', { database: clients, title: 'Acme' }).then((m) => m.id), textColumn(deals, ['Acme, Globex'])])
    await expect(employee.action('changeProperty', { database: deals, property: prop.id, type: 'relation' })).rejects.toMatchObject({ status: 422 })
    const changed = await employee.action<Property>('changeProperty', { database: deals, property: prop.id, type: 'relation', relation: clients })
    expect(changed).toMatchObject({ type: 'relation', relation: clients, unmatched: { count: 1, values: ['Globex'] } })
    expect(await valueOf(rows[0]!, prop.id)).toEqual([acme])
  })
})
