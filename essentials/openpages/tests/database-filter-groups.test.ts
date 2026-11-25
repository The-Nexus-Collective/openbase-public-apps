import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type View = { id: string; filters: unknown[]; sorts: { property: string }[]; match: string; groups: unknown[]; personal: boolean }
type Queried = { rows: { id: string; title: string }[]; views: { id: string }[]; view: View }

const employee = as('employee')
const colleague = as('colleague')
const TODAY = '2026-03-18'

const option = (p: Property, label: string) => p.options!.find((o) => o.label === label)!.id

async function titles(by: ReturnType<typeof as>, db: string, view: string): Promise<string[]> {
  return (await by.action<Queried>('queryView', { database: db, view, today: TODAY })).rows.map((r) => r.title).sort()
}

async function setup() {
  const { own } = await employee.action<{ own: string }>('enter', {})
  const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Tasks' })).id
  const note = (await employee.action<Property>('addProperty', { database: db, name: 'Note', type: 'text' })).id
  const kind = await employee.action<Property>('addProperty', { database: db, name: 'Kind', type: 'select', options: [{ label: 'Bug' }, { label: 'Idea' }] })
  const tags = await employee.action<Property>('addProperty', { database: db, name: 'Tags', type: 'multi', options: [{ label: 'web' }, { label: 'app' }] })
  const owner = (await employee.action<Property>('addProperty', { database: db, name: 'Owner', type: 'person' })).id
  const due = (await employee.action<Property>('addProperty', { database: db, name: 'Due', type: 'date' })).id
  const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
  const add = (title: string, values: Record<string, unknown>) => employee.action<Made>('addRow', { database: db, title, values })
  await add('Alpha', { [note]: 'Fix the login page', [kind.id]: option(kind, 'Bug'), [tags.id]: [option(tags, 'web')], [owner]: [people.employee.id], [due]: '2026-03-16', [size]: 3 })
  await add('Beta', { [note]: 'Login on phones', [kind.id]: option(kind, 'Idea'), [tags.id]: [option(tags, 'app')], [owner]: [people.colleague.id], [due]: '2026-03-18', [size]: 1 })
  await add('Gamma', { [note]: 'Write the guide', [kind.id]: option(kind, 'Bug'), [tags.id]: [option(tags, 'web'), option(tags, 'app')], [due]: '2026-03-19', [size]: 3 })
  await add('Delta', { [due]: '2026-03-25', [size]: 2 })
  await add('Epsilon', { [note]: 'Old guide', [due]: '2026-02-20', [size]: 2 })
  await add('Zeta', { [kind.id]: option(kind, 'Idea'), [due]: '2026-04-10', [size]: 1 })
  const view = (await employee.action<Queried>('queryView', { database: db })).views[0]!.id
  return { db, view, note, kind, tags, owner, due, size }
}

describe('filter operators as in Notion', () => {
  it('filters text by does not contain, starts with, ends with and is not, choices and people by does not contain, and people by me', async () => {
    const { db, view, note, kind, tags, owner } = await setup()
    const filtered = async (filters: unknown[], by = employee) => {
      await employee.action('updateView', { view, filters })
      return titles(by, db, view)
    }
    expect(await filtered([{ property: note, op: 'notContains', value: 'login' }])).toEqual(['Delta', 'Epsilon', 'Gamma', 'Zeta'])
    expect(await filtered([{ property: note, op: 'startsWith', value: 'login' }])).toEqual(['Beta'])
    expect(await filtered([{ property: note, op: 'endsWith', value: 'GUIDE' }])).toEqual(['Epsilon', 'Gamma'])
    expect(await filtered([{ property: note, op: 'isNot', value: 'Old guide' }])).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma', 'Zeta'])
    expect(await filtered([{ property: 'title', op: 'startsWith', value: 'e' }])).toEqual(['Epsilon'])
    expect(await filtered([{ property: kind.id, op: 'isNot', value: [option(kind, 'Bug')] }])).toEqual(['Beta', 'Delta', 'Epsilon', 'Zeta'])
    expect(await filtered([{ property: tags.id, op: 'hasNot', value: option(tags, 'web') }])).toEqual(['Beta', 'Delta', 'Epsilon', 'Zeta'])
    expect(await filtered([{ property: owner, op: 'hasNot', value: people.colleague.id }])).toEqual(['Alpha', 'Delta', 'Epsilon', 'Gamma', 'Zeta'])
    expect(await filtered([{ property: owner, op: 'has', value: '@me' }])).toEqual(['Alpha'])
    expect(await filtered([{ property: owner, op: 'hasNot', value: '@me' }])).toEqual(['Beta', 'Delta', 'Epsilon', 'Gamma', 'Zeta'])
    await expect(filtered([{ property: note, op: 'startsWith', value: '' }])).rejects.toMatchObject({ status: 422 })
    await expect(filtered([{ property: kind.id, op: 'startsWith', value: 'B' }])).rejects.toMatchObject({ status: 422 })
  })

  it('filters dates relative to the reader\'s today, between two dates and within a period', async () => {
    const { db, view, due } = await setup()
    const filtered = async (filters: unknown[]) => {
      await employee.action('updateView', { view, filters })
      return titles(employee, db, view)
    }
    expect(await filtered([{ property: due, op: 'is', value: '@today' }])).toEqual(['Beta'])
    expect(await filtered([{ property: due, op: 'is', value: '@tomorrow' }])).toEqual(['Gamma'])
    expect(await filtered([{ property: due, op: 'before', value: '@weekAgo' }])).toEqual(['Epsilon'])
    expect(await filtered([{ property: due, op: 'gte', value: '@weekAhead' }])).toEqual(['Delta', 'Zeta'])
    expect(await filtered([{ property: due, op: 'after', value: '@monthAgo' }, { property: due, op: 'lte', value: '@yesterday' }])).toEqual(['Alpha', 'Epsilon'])
    expect(await filtered([{ property: due, op: 'between', value: ['2026-02-01', '2026-03-16'] }])).toEqual(['Alpha', 'Epsilon'])
    expect(await filtered([{ property: due, op: 'within', value: 'this:week' }])).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(await filtered([{ property: due, op: 'within', value: 'this:month' }])).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma'])
    expect(await filtered([{ property: due, op: 'within', value: 'past:7:day' }])).toEqual(['Alpha', 'Beta'])
    expect(await filtered([{ property: due, op: 'within', value: 'next:1:month' }])).toEqual(['Beta', 'Delta', 'Gamma', 'Zeta'])
    await expect(filtered([{ property: due, op: 'within', value: 'past:0:day' }])).rejects.toMatchObject({ status: 422 })
    await expect(filtered([{ property: due, op: 'between', value: ['2026-03-16', '2026-02-01'] }])).rejects.toMatchObject({ status: 422 })
  })
})

describe('advanced filters: and, or, and groups', () => {
  it('keeps rows that match any rule, or all rules with a group of either', async () => {
    const { db, view, kind, size, due, owner } = await setup()
    await employee.action('updateView', { view, match: 'or', filters: [{ property: kind.id, op: 'is', value: [option(kind, 'Idea')] }, { property: size, op: 'gte', value: 3 }] })
    expect(await titles(employee, db, view)).toEqual(['Alpha', 'Beta', 'Gamma', 'Zeta'])

    await employee.action('updateView', {
      view,
      match: 'and',
      filters: [{ property: due, op: 'within', value: 'this:month' }],
      groups: [{ match: 'or', filters: [{ property: size, op: 'is', value: 2 }, { property: owner, op: 'has', value: '@me' }] }],
    })
    expect(await titles(employee, db, view)).toEqual(['Alpha', 'Delta'])

    await employee.action('updateView', {
      view,
      match: 'or',
      filters: [{ property: size, op: 'is', value: 1 }],
      groups: [{ match: 'and', filters: [{ property: kind.id, op: 'is', value: [option(kind, 'Bug')] }, { property: size, op: 'gt', value: 2 }] }],
    })
    expect(await titles(employee, db, view)).toEqual(['Alpha', 'Beta', 'Gamma', 'Zeta'])
    const read = (await employee.action<Queried>('queryView', { database: db, view })).view
    expect(read.match).toBe('or')
    expect(read.groups).toHaveLength(1)

    await employee.action('deleteProperty', { database: db, property: size })
    const after = (await employee.action<Queried>('queryView', { database: db, view })).view
    expect(after.filters).toEqual([])
    expect(after.groups).toEqual([{ match: 'and', filters: [{ property: kind.id, op: 'is', value: [option(kind, 'Bug')] }] }])
    await expect(employee.action('updateView', { view, groups: Array.from({ length: 6 }, () => ({ match: 'and', filters: [] })) })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('updateView', { view, match: 'xor' })).rejects.toBeTruthy()
  })
})

describe('several sorts', () => {
  it('sorts by up to five properties in order, beyond what the database sorts by itself', async () => {
    const { db, view, size, kind, due } = await setup()
    await employee.action('updateView', { view, sorts: [{ property: size, direction: 'desc' }, { property: kind.id, direction: 'asc' }, { property: due, direction: 'desc' }] })
    const rows = (await employee.action<Queried>('queryView', { database: db, view })).rows.map((r) => r.title)
    expect(rows).toEqual(['Gamma', 'Alpha', 'Delta', 'Epsilon', 'Zeta', 'Beta'])
    await expect(employee.action('updateView', { view, sorts: Array.from({ length: 6 }, () => ({ property: 'title', direction: 'asc' })) })).rejects.toMatchObject({ status: 422 })
  })
})

describe('filters and sorts for only me', () => {
  it('lets a reader filter and sort a view for themselves, reset it, and only people who may change it save it for everyone', async () => {
    const { db, view, owner, size } = await setup()
    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })

    const mine = await colleague.action<View>('setMyView', { view, filters: [{ property: owner, op: 'has', value: '@me' }], sorts: [{ property: size, direction: 'asc' }] })
    expect(mine.personal).toBe(true)
    expect(await titles(colleague, db, view)).toEqual(['Beta'])
    expect((await colleague.action<Queried>('queryView', { database: db, view })).view.personal).toBe(true)
    expect(await titles(employee, db, view)).toHaveLength(6)
    expect((await employee.action<Queried>('queryView', { database: db, view })).view.personal).toBe(false)

    await colleague.action('setMyView', { view, match: 'or', groups: [{ match: 'and', filters: [{ property: size, op: 'is', value: 2 }] }] })
    expect(await titles(colleague, db, view)).toEqual(['Beta', 'Delta', 'Epsilon'])

    await expect(colleague.action('saveViewForEveryone', { view })).rejects.toMatchObject({ status: 403 })
    await colleague.action('resetMyView', { view })
    expect(await titles(colleague, db, view)).toHaveLength(6)
    expect((await colleague.action<Queried>('queryView', { database: db, view })).view.personal).toBe(false)

    await employee.action('setMyView', { view, filters: [{ property: size, op: 'gt', value: 2 }] })
    expect(await titles(colleague, db, view)).toHaveLength(6)
    const saved = await employee.action<View>('saveViewForEveryone', { view })
    expect(saved.personal).toBe(false)
    expect(await titles(colleague, db, view)).toEqual(['Alpha', 'Gamma'])
    expect((await employee.action<Queried>('queryView', { database: db, view })).view.personal).toBe(false)
  })

  it('drops a filter of its own on a property deleted since', async () => {
    const { db, view, size } = await setup()
    await employee.action('setMyView', { view, filters: [{ property: size, op: 'gt', value: 2 }] })
    expect(await titles(employee, db, view)).toEqual(['Alpha', 'Gamma'])
    await employee.action('deleteProperty', { database: db, property: size })
    expect(await titles(employee, db, view)).toHaveLength(6)
  })
})
