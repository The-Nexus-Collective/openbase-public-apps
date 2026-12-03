import { beforeAll, describe, expect, it } from 'vitest'
import { as, people, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type Post = { comments?: { by: string | null; text: string }[]; commentCount?: number }

const employee = as('employee')
const colleague = as('colleague')

let own: string

const database = async (title: string) => (await employee.action<Made>('createDatabase', { parent: own, title })).id

const reviews = async () => {
  const db = await database('Reviews')
  const who = (await employee.action<Property>('addProperty', { database: db, name: 'Reviewer', type: 'person' })).id
  return { db, who }
}

describe('page access rules, feed comments and option order', () => {
  beforeAll(async () => {
    own = (await employee.action<{ own: string }>('enter', {})).own
  })

  it('shares each row with the people of a person property', async () => {
    const { db, who } = await reviews()
    const early = (await employee.action<Made>('addRow', { database: db, title: 'Early', values: { [who]: [people.colleague.id] } })).id
    await settle()
    await Promise.all([
      expect(colleague.collection('pages').get(early)).resolves.toBeNull(),
      expect(colleague.action('setRowAccess', { database: db, rules: [{ property: who, level: 'edit' }] })).rejects.toBeTruthy(),
      expect(employee.action('setRowAccess', { database: db, rules: [{ property: who, level: 'owner' }] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(await employee.action('setRowAccess', { database: db, rules: [{ property: who, level: 'edit' }] })).toMatchObject({ changed: 1 })
    const [row, database] = await Promise.all([colleague.collection('pages').get(early), colleague.collection('pages').get(db)])
    expect(row?.title).toBe('Early')
    expect(database).toBeNull()
  })

  it('shares a row added later with the people of a person property', async () => {
    const { db, who } = await reviews()
    await employee.action('setRowAccess', { database: db, rules: [{ property: who, level: 'edit' }] })
    const late = (await employee.action<Made>('addRow', { database: db, title: 'Late', values: { [who]: [people.colleague.id] } })).id
    await settle()
    expect((await colleague.collection('pages').get(late))?.contributors).toEqual([people.colleague.id])
  })

  it('takes a row off the people who leave its person property', async () => {
    const { db, who } = await reviews()
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Leaving', values: { [who]: [people.colleague.id] } })).id
    await settle()
    expect(await employee.action('setRowAccess', { database: db, rules: [{ property: who, level: 'edit' }] })).toMatchObject({ changed: 1 })
    await employee.action('setCell', { row, property: who, value: [] })
    await settle()
    expect(await colleague.collection('pages').get(row)).toBeNull()
  })

  it('shows the latest comments on a feed card and takes a comment there', async () => {
    const db = await database('Updates')
    const feed = (await employee.action<Made>('createView', { database: db, name: 'Feed', type: 'feed' })).id
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Shipped' })).id
    await employee.action('addComment', { page: row, text: 'Nice work' })
    const q = await employee.action<{ posts: Record<string, Post> }>('queryView', { database: db, view: feed })
    expect(q.posts[row]).toMatchObject({ commentCount: 1, comments: [{ by: people.employee.id, text: 'Nice work' }] })
  })

  it('keeps select options in the order they are dragged into', async () => {
    const db = await database('Order')
    const p = await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'select', options: [{ label: 'S' }, { label: 'M' }, { label: 'L' }] })
    const [s, m, l] = p.options!
    await employee.action('changeProperty', { database: db, property: p.id, options: [l, s, m] })
    const q = await employee.action<{ properties: Property[] }>('queryView', { database: db })
    expect(q.properties.find((x) => x.id === p.id)?.options?.map((o) => o.label)).toEqual(['L', 'S', 'M'])
  })
})
