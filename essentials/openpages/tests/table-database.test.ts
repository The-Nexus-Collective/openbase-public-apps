import { describe, expect, it } from 'vitest'
import { as } from './helpers'

type Property = { id: string; name: string; type: string }
type Queried = { properties: Property[]; rows: { title: string; values: Record<string, unknown> }[] }

const employee = as('employee')

describe('a simple table turned into a database', () => {
  it('keeps the first column as row titles and the others as text properties', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const [made] = await Promise.all([
      employee.action<{ id: string; title: string }>('tableToDatabase', { parent: own, title: 'Database', columns: ['Depot', 'City'], rows: [['North', 'Oslo'], ['South', '']] }),
      expect(employee.action('tableToDatabase', { parent: own, title: 'Database', columns: ['A', 'a'], rows: [] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(made.title).toBe('Database')
    const { properties, rows } = await employee.action<Queried>('queryView', { database: made.id })
    const city = properties.find((p) => p.name === 'City')
    expect(city?.type).toBe('text')
    expect(rows.map((r) => [r.title, r.values[city!.id] ?? null]).sort()).toEqual([['North', 'Oslo'], ['South', null]])
  })
})
