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

async function setup<T = null>(viewers: string[] = [], alongside?: (t: Tasks) => Promise<T>): Promise<Tasks & { meanwhile: T | null }> {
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
  const [meanwhile] = await Promise.all([
    alongside ? alongside(tasks) : null,
    add('Alpha', { [note]: 'Fix the login page', [kind.id]: option(kind, 'Bug'), [tags.id]: [option(tags, 'web')], [owner]: [people.employee.id], [due]: '2026-03-16', [size]: 3 }),
    add('Beta', { [note]: 'Login on phones', [kind.id]: option(kind, 'Idea'), [tags.id]: [option(tags, 'app')], [owner]: [people.colleague.id], [due]: '2026-03-18', [size]: 1 }),
    add('Gamma', { [note]: 'Write the guide', [kind.id]: option(kind, 'Bug'), [tags.id]: [option(tags, 'web'), option(tags, 'app')], [due]: '2026-03-19', [size]: 3 }),
    add('Delta', { [due]: '2026-03-25', [size]: 2 }),
    add('Epsilon', { [note]: 'Old guide', [due]: '2026-02-20', [size]: 2 }),
    add('Zeta', { [kind.id]: option(kind, 'Idea'), [due]: '2026-04-10', [size]: 1 }),
  ])
  return { ...tasks, meanwhile }
}

let shared: Tasks
beforeAll(async () => {
  shared = await setup()
})

const viewOf = (db: string, fields: Record<string, unknown>) => employee.action<View>('createView', { database: db, name: 'Check', type: 'table', ...fields })
const filtered = async (filters: unknown[]) => titles(employee, shared.db, (await viewOf(shared.db, { filters })).id)

async function expectEach(cases: [unknown[], string[]][], refused: unknown[][]) {
  await Promise.all([
    ...cases.map(async ([filters, want]) => expect(await filtered(filters)).toEqual(want)),
    ...refused.map((filters) => expect(filtered(filters)).rejects.toMatchObject({ status: 422 })),
  ])
}

describe('filter operators as in Notion', () => {
  it('filters text by does not contain, starts with, ends with and is not, choices and people by does not contain, and people by me', async () => {
    const { note, kind, tags, owner } = shared
    await expectEach(
      [
        [[{ property: note, op: 'notContains', value: 'login' }], ['Delta', 'Epsilon', 'Gamma', 'Zeta']],
        [[{ property: note, op: 'startsWith', value: 'login' }], ['Beta']],
        [[{ property: note, op: 'endsWith', value: 'GUIDE' }], ['Epsilon', 'Gamma']],
        [[{ property: note, op: 'isNot', value: 'Old guide' }], ['Alpha', 'Beta', 'Delta', 'Gamma', 'Zeta']],
        [[{ property: 'title', op: 'startsWith', value: 'e' }], ['Epsilon']],
        [[{ property: kind.id, op: 'isNot', value: [option(kind, 'Bug')] }], ['Beta', 'Delta', 'Epsilon', 'Zeta']],
        [[{ property: tags.id, op: 'hasNot', value: option(tags, 'web') }], ['Beta', 'Delta', 'Epsilon', 'Zeta']],
        [[{ property: owner, op: 'hasNot', value: people.colleague.id }], ['Alpha', 'Delta', 'Epsilon', 'Gamma', 'Zeta']],
        [[{ property: owner, op: 'has', value: '@me' }], ['Alpha']],
        [[{ property: owner, op: 'hasNot', value: '@me' }], ['Beta', 'Delta', 'Epsilon', 'Gamma', 'Zeta']],
      ],
      [[{ property: note, op: 'startsWith', value: '' }], [{ property: kind.id, op: 'startsWith', value: 'B' }]],
    )
  })

  it('filters dates relative to the reader\'s today, between two dates and within a period', async () => {
    const { due } = shared
    await expectEach(
      [
        [[{ property: due, op: 'is', value: '@today' }], ['Beta']],
        [[{ property: due, op: 'is', value: '@tomorrow' }], ['Gamma']],
        [[{ property: due, op: 'before', value: '@weekAgo' }], ['Epsilon']],
        [[{ property: due, op: 'gte', value: '@weekAhead' }], ['Delta', 'Zeta']],
        [[{ property: due, op: 'after', value: '@monthAgo' }, { property: due, op: 'lte', value: '@yesterday' }], ['Alpha', 'Epsilon']],
        [[{ property: due, op: 'between', value: ['2026-02-01', '2026-03-16'] }], ['Alpha', 'Epsilon']],
        [[{ property: due, op: 'within', value: 'this:week' }], ['Alpha', 'Beta', 'Gamma']],
        [[{ property: due, op: 'within', value: 'this:month' }], ['Alpha', 'Beta', 'Delta', 'Gamma']],
        [[{ property: due, op: 'within', value: 'past:7:day' }], ['Alpha', 'Beta']],
        [[{ property: due, op: 'within', value: 'next:1:month' }], ['Beta', 'Delta', 'Gamma', 'Zeta']],
      ],
      [[{ property: due, op: 'within', value: 'past:0:day' }], [{ property: due, op: 'between', value: ['2026-03-16', '2026-02-01'] }]],
    )
  })
})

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
    const tasks = await setup([], (t) => employee.action('updateView', { view: t.view, ...eitherOfGroup(t) }))
    const { db, view, kind, size } = tasks
    await employee.action('deleteProperty', { database: db, property: size })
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

  it('lets a reader filter and sort a view for themselves, and only for them', async () => {
    const tasks = await setup([people.colleague.id], (t) => colleague.action<View>('setMyView', { view: t.view, filters: [{ property: t.owner, op: 'has', value: '@me' }], sorts: [{ property: t.size, direction: 'asc' }] }))
    expect(tasks.meanwhile?.personal).toBe(true)
    const [theirs, ours] = await Promise.all([read(colleague, tasks), read(employee, tasks)])
    expect(sortedTitles(theirs)).toEqual(['Beta'])
    expect(theirs.view.personal).toBe(true)
    expect(ours.rows).toHaveLength(6)
    expect(ours.view.personal).toBe(false)
  })

  it('lets a reader match any rule for themselves and reset it, but not save it for everyone', async () => {
    const tasks = await setup([people.colleague.id], (t) =>
      colleague.action('setMyView', { view: t.view, filters: [{ property: t.owner, op: 'has', value: '@me' }], match: 'or', groups: [{ match: 'and', filters: [{ property: t.size, op: 'is', value: 2 }] }] }),
    )
    const { view } = tasks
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
    const tasks = await setup([people.colleague.id], (t) => employee.action('setMyView', { view: t.view, filters: [{ property: t.size, op: 'gt', value: 2 }] }))
    const { view } = tasks
    expect((await read(colleague, tasks)).rows).toHaveLength(6)
    const saved = await employee.action<View>('saveViewForEveryone', { view })
    expect(saved.personal).toBe(false)
    const [theirs, ours] = await Promise.all([read(colleague, tasks), read(employee, tasks)])
    expect(sortedTitles(theirs)).toEqual(['Alpha', 'Gamma'])
    expect(ours.view.personal).toBe(false)
  })

  it('drops a filter of its own on a property deleted since', async () => {
    const tasks = await setup([], (t) => employee.action('setMyView', { view: t.view, filters: [{ property: t.size, op: 'gt', value: 2 }] }))
    const { db, view, size } = tasks
    expect(await titles(employee, db, view)).toEqual(['Alpha', 'Gamma'])
    await employee.action('deleteProperty', { database: db, property: size })
    expect(await titles(employee, db, view)).toHaveLength(6)
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
