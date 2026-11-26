import { describe, expect, it } from 'vitest'
import { as, newPage } from './helpers'

type Property = { id: string; name: string; type: string }
type Queried = { rows: { title: string; values: Record<string, unknown> }[] }

const employee = as('employee')

describe('a simple table turned into a database', () => {
  it('keeps the first column as row titles and the others as text properties', async () => {
    const page = await newPage('Depots', undefined, { by: employee })
    const made = await employee.action<{ id: string; title: string }>('tableToDatabase', { parent: page.id, title: 'Database', columns: ['Depot', 'City'], rows: [['North', 'Oslo'], ['South', '']] })
    expect(made.title).toBe('Database')
    const { properties } = await employee.action<{ properties: Property[] }>('databaseProperties', { database: made.id })
    const city = properties.find((p) => p.name === 'City')
    expect(city?.type).toBe('text')
    const { rows } = await employee.action<Queried>('queryView', { database: made.id })
    expect(rows.map((r) => [r.title, r.values[city!.id] ?? null]).sort()).toEqual([['North', 'Oslo'], ['South', null]])
    await expect(employee.action('tableToDatabase', { parent: page.id, title: 'Database', columns: ['A', 'a'], rows: [] })).rejects.toMatchObject({ status: 422 })
  })
})
