import { beforeAll, describe, expect, it } from 'vitest'
import { formulaProblemIn, formulaProblemText, formulaWords } from '../shared/formula-words'
import { as, people, prepared } from './helpers'

const employee = as('employee')
const colleague = as('colleague')
type Property = { id: string; name: string }
type Queried = { properties: Property[]; rows: { title: string; values: Record<string, unknown> }[] }

let made: { db: string; tasks: string; points: Property; owners: Property; link: Property }

beforeAll(async () => {
  const { company } = await employee.action<{ company: string }>('enter', {})
  const [tasks, db] = await Promise.all([
    employee.action<{ id: string }>('createDatabase', { parent: company, title: 'B11 Tasks', setup: { properties: [{ name: 'Points', type: 'number' }], views: [] } }),
    employee.action<{ id: string }>('createDatabase', { parent: company, title: 'B11 Projects', setup: { properties: [{ name: 'Owners', type: 'person' }], views: [] } }),
  ])
  const [points, owners, link] = await Promise.all([
    employee.action<Queried>('queryView', { database: tasks.id }).then((q) => q.properties.find((p) => p.name === 'Points')!),
    employee.action<Queried>('queryView', { database: db.id }).then((q) => q.properties.find((p) => p.name === 'Owners')!),
    employee.action<Property>('addProperty', { database: db.id, name: 'Tasks', type: 'relation', relation: tasks.id }),
  ])
  made = { db: db.id, tasks: tasks.id, points, owners, link }
})

describe('formulas over relations and people when rows are read', () => {
  const linked = prepared(async () => {
    const [a, b] = await Promise.all([
      employee.action<{ id: string }>('addRow', { database: made.tasks, title: 'Draft', values: { [made.points.id]: 2 } }),
      employee.action<{ id: string }>('addRow', { database: made.tasks, title: 'Ship', values: { [made.points.id]: 8 } }),
    ])
    return { a, b }
  })

  it('[S601] works out a formula over related pages and people for the reader', async () => {
    const { a, b } = linked
    const [, total, who] = await Promise.all([
      employee.action('addRow', { database: made.db, title: 'Launch', values: { [made.link.id]: [a.id, b.id], [made.owners.id]: [people.employee.id, people.colleague.id] } }),
      employee.action<Property>('addProperty', { database: made.db, name: 'Points', type: 'formula', formula: 'prop("Tasks").map(current.prop("Points")).sum()' }),
      employee.action<Property>('addProperty', { database: made.db, name: 'Who', type: 'formula', formula: 'prop("Owners").sort().join(", ")' }),
    ])
    const row = (await colleague.action<Queried>('queryView', { database: made.db })).rows.find((r) => r.title === 'Launch')!
    expect(row.values[total.id]).toBe(10)
    expect(row.values[who.id]).toBe(`${people.colleague.name}, ${people.employee.name}`)
  })

  it('[S603] refuses a broken formula with a mistake the person reads in their language', async () => {
    const err = await employee.action('addProperty', { database: made.db, name: 'Broken', type: 'formula', formula: 'prop("Nope") + 1' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 422, message: 'No property named "Nope"' })
    expect(formulaProblemText(formulaWords.pl, formulaProblemIn(err)!)).toBe('Brak właściwości o nazwie „Nope”')
  })
})
