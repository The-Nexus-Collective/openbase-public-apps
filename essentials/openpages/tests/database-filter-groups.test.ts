import { beforeAll, describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; name: string; options?: { id: string; label: string }[] }
type View = { id: string; filters: unknown[]; sorts: { property: string }[]; match: string; groups: unknown[]; personal: boolean }
type Queried = { rows: { id: string; title: string }[]; views: { id: string }[]; view: View; properties: Property[] }
type Tasks = { db: string; view: string; note: string; kind: Property; tags: Property; owner: string; due: string; size: string }

const employee = as('employee')
const colleague = as('colleague')
const TODAY = '2026-03-18'

const option = (p: Property, label: string) => p.options!.find((o) => o.label === label)!.id

let ownSpace: Promise<string> | undefined
const own = () => (ownSpace ??= employee.action<{ own: string }>('enter', {}).then((e) => e.own))

async function titles(by: ReturnType<typeof as>, db: string, view: string): Promise<string[]> {
  return (await by.action<Queried>('queryView', { database: db, view, today: TODAY })).rows.map((r) => r.title).sort()
}

async function setup(viewers: string[]): Promise<Tasks> {
  const made = await employee.action<{ id: string; view: string }>('createDatabase', {
    parent: await own(),
    title: 'Tasks',
    setup: {
      properties: [
        { name: 'Note', type: 'text' },
        { name: 'Kind', type: 'select', options: ['Bug', 'Idea'] },
        { name: 'Tags', type: 'multi', options: ['web', 'app'] },
        { name: 'Owner', type: 'person' },
        { name: 'Due', type: 'date' },
        { name: 'Size', type: 'number' },
      ],
      views: [],
    },
  })
  const db = made.id
  const [{ properties }] = await Promise.all([
    employee.action<Queried>('queryView', { database: db }),
    viewers.length ? employee.action('sharePage', { id: db, viewers }) : null,
  ])
  const named = (name: string) => properties.find((p) => p.name === name)!
  const [note, kind, tags, owner, due, size] = [named('Note').id, named('Kind'), named('Tags'), named('Owner').id, named('Due').id, named('Size').id]
  const tasks = { db, view: made.view, note, kind, tags, owner, due, size }
  const add = (title: string, values: Record<string, unknown>) => employee.action<Made>('addRow', { database: db, title, values })
  await Promise.all([
    add('Alpha', { [note]: 'Fix the login page', [kind.id]: option(kind, 'Bug'), [tags.id]: [option(tags, 'web')], [owner]: [people.employee.id], [due]: '2026-03-16', [size]: 3 }),
    add('Beta', { [note]: 'Login on phones', [kind.id]: option(kind, 'Idea'), [tags.id]: [option(tags, 'app')], [owner]: [people.colleague.id], [due]: '2026-03-18', [size]: 1 }),
    add('Gamma', { [note]: 'Write the guide', [kind.id]: option(kind, 'Bug'), [tags.id]: [option(tags, 'web'), option(tags, 'app')], [due]: '2026-03-19', [size]: 3 }),
    add('Delta', { [due]: '2026-03-25', [size]: 2 }),
    add('Epsilon', { [note]: 'Old guide', [due]: '2026-02-20', [size]: 2 }),
    add('Zeta', { [kind.id]: option(kind, 'Idea'), [due]: '2026-04-10', [size]: 1 }),
  ])
  return tasks
}

let shared: Tasks
beforeAll(async () => {
  shared = await setup([people.colleague.id])
})

const viewOf = (db: string, fields: Record<string, unknown>) => employee.action<View>('createView', { database: db, name: 'Check', type: 'table', ...fields })

describe('advanced filters: and, or, and groups', () => {
  const eitherOfGroup = (t: Tasks) => ({
    match: 'or',
    filters: [{ property: t.size, op: 'is', value: 1 }],
    groups: [{ match: 'and', filters: [{ property: t.kind.id, op: 'is', value: [option(t.kind, 'Bug')] }, { property: t.size, op: 'gt', value: 2 }] }],
  })

  it('keeps rows that match any rule, or all rules with a group of either', async () => {
    const { db, kind, size, due, owner } = shared
    const anyRule = async () => titles(employee, db, (await viewOf(db, { match: 'or', filters: [{ property: kind.id, op: 'is', value: [option(kind, 'Idea')] }, { property: size, op: 'gte', value: 3 }] })).id)
    const allWithGroup = async () =>
      titles(employee, db, (await viewOf(db, { match: 'and', filters: [{ property: due, op: 'within', value: 'this:month' }], groups: [{ match: 'or', filters: [{ property: size, op: 'is', value: 2 }, { property: owner, op: 'has', value: '@me' }] }] })).id)
    const either = async () => employee.action<Queried>('queryView', { database: db, view: (await viewOf(db, eitherOfGroup(shared))).id, today: TODAY })
    const [any, all, read] = await Promise.all([anyRule(), allWithGroup(), either()])
    expect(any).toEqual(['Alpha', 'Beta', 'Gamma', 'Zeta'])
    expect(all).toEqual(['Alpha', 'Delta'])
    expect(read.rows.map((r) => r.title).sort()).toEqual(['Alpha', 'Beta', 'Gamma', 'Zeta'])
    expect(read.view.match).toBe('or')
    expect(read.view.groups).toHaveLength(1)
  })

  it('drops the rules on a deleted property, and refuses too many groups or an unknown match', async () => {
    const { db, kind } = shared
    const points = await employee.action<Property>('addProperty', { database: db, name: 'Points', type: 'number' })
    const { id: view } = await viewOf(db, eitherOfGroup({ ...shared, size: points.id }))
    await employee.action('deleteProperty', { database: db, property: points.id })
    const [{ view: after }] = await Promise.all([
      employee.action<Queried>('queryView', { database: db, view }),
      expect(employee.action('updateView', { view, groups: Array.from({ length: 6 }, () => ({ match: 'and', filters: [] })) })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('updateView', { view, match: 'xor' })).rejects.toBeTruthy(),
    ])
    expect(after.filters).toEqual([])
    expect(after.groups).toEqual([{ match: 'and', filters: [{ property: kind.id, op: 'is', value: [option(kind, 'Bug')] }] }])
  })
})

describe('several sorts', () => {
  it('sorts by up to five properties in order, beyond what the database sorts by itself', async () => {
    const { db, size, kind, due } = shared
    const sorted = async () => {
      const view = await viewOf(db, { sorts: [{ property: size, direction: 'desc' }, { property: kind.id, direction: 'asc' }, { property: due, direction: 'desc' }] })
      return (await employee.action<Queried>('queryView', { database: db, view: view.id })).rows.map((r) => r.title)
    }
    const [rows] = await Promise.all([
      sorted(),
      expect(viewOf(db, { sorts: Array.from({ length: 6 }, () => ({ property: 'title', direction: 'asc' })) })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(rows).toEqual(['Gamma', 'Alpha', 'Delta', 'Epsilon', 'Zeta', 'Beta'])
  })
})

describe('filters and sorts for only me', () => {
  const read = (by: ReturnType<typeof as>, t: Tasks) => by.action<Queried>('queryView', { database: t.db, view: t.view, today: TODAY })
  const sortedTitles = (q: Queried) => q.rows.map((r) => r.title).sort()
  const ownView = async () => ({ ...shared, view: (await viewOf(shared.db, {})).id })

  it('lets a reader filter and sort a view for themselves, and only for them', async () => {
    const tasks = await ownView()
    const mine = await colleague.action<View>('setMyView', { view: tasks.view, filters: [{ property: tasks.owner, op: 'has', value: '@me' }], sorts: [{ property: tasks.size, direction: 'asc' }] })
    expect(mine.personal).toBe(true)
    const [theirs, ours] = await Promise.all([read(colleague, tasks), read(employee, tasks)])
    expect(sortedTitles(theirs)).toEqual(['Beta'])
    expect(theirs.view.personal).toBe(true)
    expect(ours.rows).toHaveLength(6)
    expect(ours.view.personal).toBe(false)
  })

  it('lets a reader match any rule for themselves and reset it, but not save it for everyone', async () => {
    const tasks = await ownView()
    const { view } = tasks
    await colleague.action('setMyView', { view, filters: [{ property: tasks.owner, op: 'has', value: '@me' }], match: 'or', groups: [{ match: 'and', filters: [{ property: tasks.size, op: 'is', value: 2 }] }] })
    await Promise.all([
      (async () => expect(sortedTitles(await read(colleague, tasks))).toEqual(['Beta', 'Delta', 'Epsilon']))(),
      expect(colleague.action('saveViewForEveryone', { view })).rejects.toMatchObject({ status: 403 }),
    ])
    await colleague.action('resetMyView', { view })
    const reset = await read(colleague, tasks)
    expect(reset.rows).toHaveLength(6)
    expect(reset.view.personal).toBe(false)
  })

  it('saves a view of their own for everyone only for people who may change it', async () => {
    const tasks = await ownView()
    const { view } = tasks
    await employee.action('setMyView', { view, filters: [{ property: tasks.size, op: 'gt', value: 2 }] })
    expect((await read(colleague, tasks)).rows).toHaveLength(6)
    const saved = await employee.action<View>('saveViewForEveryone', { view })
    expect(saved.personal).toBe(false)
    const [theirs, ours] = await Promise.all([read(colleague, tasks), read(employee, tasks)])
    expect(sortedTitles(theirs)).toEqual(['Alpha', 'Gamma'])
    expect(ours.view.personal).toBe(false)
  })

  it('drops a filter of its own on a property deleted since', async () => {
    const [{ db, view }, points] = await Promise.all([ownView(), employee.action<Property>('addProperty', { database: shared.db, name: 'Points', type: 'number' })])
    await employee.action('setMyView', { view, filters: [{ property: points.id, op: 'gt', value: 2 }] })
    expect(await titles(employee, db, view)).toEqual([])
    await employee.action('deleteProperty', { database: db, property: points.id })
    expect(await titles(employee, db, view)).toHaveLength(6)
  })
})
