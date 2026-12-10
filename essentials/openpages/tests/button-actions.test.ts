import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people, prepared } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; options?: { id: string; label: string }[]; button?: Record<string, unknown> }
type Pressed = { values: Record<string, unknown>; url: string | null; page: string | null; added: string[]; edited: number; notified: number }
type Read = { row: { values: Record<string, unknown> } }

const employee = as('employee')
const colleague = as('colleague')

const told = async (persona: 'colleague' | 'member', row: string) => (await as(persona).notifications.list({ limit: 100 })).items.filter((n) => n.path === `/pages/${row}`)
const valuesOf = async (row: string) => (await employee.action<Read>('row', { page: row })).row.values

let entered: Promise<{ own: string; company: string }> | undefined
const places = () => (entered ??= employee.action<{ own: string; company: string }>('enter', {}))
beforeAll(async () => {
  await places()
})

async function databaseWith(parent: string, title: string, properties: { name: string; type: string; options?: string[] }[]) {
  const db = (await employee.action<Made>('createDatabase', { parent, title, setup: { properties, views: [] } })).id
  const listed = (await employee.action<{ properties: (Property & { name: string })[] }>('queryView', { database: db })).properties
  return { db, prop: (name: string) => listed.find((p) => p.name === name)! }
}

async function payments() {
  const db = (await employee.action<Made>('createDatabase', { parent: (await places()).own, title: 'Payments' })).id
  const paid = await employee.action<Property>('addProperty', { database: db, name: 'Paid', type: 'checkbox' })
  return { db, paid }
}

describe('button actions as in Notion', () => {
  const launch = {} as Record<'launches' | 'logged' | 'tracked', Awaited<ReturnType<typeof databaseWith>>>
  beforeAll(async () => {
    const parent = (await places()).company
    const [launches, logged, tracked] = await Promise.all([
      databaseWith(parent, 'Launches', [{ name: 'Owner', type: 'person' }]),
      databaseWith(parent, 'Launch log', [{ name: 'Note', type: 'text' }, { name: 'When', type: 'date' }]),
      databaseWith(parent, 'Launch tasks', [{ name: 'State', type: 'select', options: ['Open', 'Done'] }]),
    ])
    Object.assign(launch, { launches, logged, tracked })
  })

  const shipping = prepared(async () => {
    const { launches, logged, tracked } = launch
    const [db, log, tasks] = [launches.db, logged.db, tracked.db]
    const [owner, note, when, state] = [launches.prop('Owner'), logged.prop('Note'), logged.prop('When'), tracked.prop('State')]
    const open = state.options!.find((o) => o.label === 'Open')!.id
    const closed = state.options!.find((o) => o.label === 'Done')!.id

    const [first, second, ship, row] = await Promise.all([
      employee.action<Made>('addRow', { database: tasks, title: 'Write notes', values: { [state.id]: open } }).then((r) => r.id),
      employee.action<Made>('addRow', { database: tasks, title: 'Tell sales', values: { [state.id]: open } }).then((r) => r.id),
      employee.action<Property>('addProperty', {
        database: db,
        name: 'Ship',
        type: 'button',
        button: {
          variables: [{ name: 'why', kind: 'ask' }, { name: 'what', kind: 'title' }],
          steps: [
            { kind: 'addRow', database: log, title: 'Shipped {{what}}', values: [{ property: note.id, mode: 'set', value: 'Because {{why}}' }, { property: when.id, mode: 'now' }] },
            { kind: 'editRows', database: tasks, filters: [{ property: state.id, op: 'is', value: open }], values: [{ property: state.id, mode: 'set', value: closed }] },
            { kind: 'icon', icon: '🚀' },
            { kind: 'notify', people: [people.member.id], property: owner.id, message: '{{what}} is out' },
          ],
        },
      }),
      employee.action<Made>('addRow', { database: db, title: 'Atlas', values: { [owner.id]: [people.colleague.id] } }).then((r) => r.id),
    ])
    return { note, when, state, closed, first, second, ship, row }
  })

  it('adds a page to a database, edits the pages a filter keeps, changes the icon and notifies, with variables', async () => {
    const { note, when, state, closed, first, second, ship, row } = shipping
    expect(ship.button).toMatchObject({ variables: [{ name: 'why', kind: 'ask' }, { name: 'what', kind: 'title' }] })

    const [, pressed] = await Promise.all([
      expect(employee.action('pressButton', { row, property: ship.id })).rejects.toMatchObject({ status: 422 }),
      employee.action<Pressed>('pressButton', { row, property: ship.id, today: '2026-11-25', answers: { why: 'it is ready' }, press: 'press-atlas-1' }),
    ])
    expect(pressed).toMatchObject({ edited: 2, notified: 2 })
    expect(pressed.added).toHaveLength(1)
    const [added, addedPage, firstValues, secondValues, pressedRow, colleagueTold, memberTold] = await Promise.all([
      valuesOf(pressed.added[0]!),
      client.collection('pages').get(pressed.added[0]!),
      valuesOf(first),
      valuesOf(second),
      client.collection('pages').get(row),
      told('colleague', row),
      told('member', row),
    ])
    expect(added[note.id]).toBe('Because it is ready')
    expect(added[when.id]).toEqual({ start: '2026-11-25', end: null })
    expect(addedPage?.title).toBe('Shipped Atlas')
    for (const values of [firstValues, secondValues]) expect(values[state.id]).toBe(closed)
    expect(pressedRow?.icon).toBe('🚀')
    for (const notes of [colleagueTold, memberTold]) expect(notes.map((n) => [n.title, n.body])).toEqual([['Ship: Atlas', 'Atlas is out']])
  })

  const reviews = prepared(async () => {
    const { own } = await colleague.action<{ own: string }>('enter', {})
    const mine = (await colleague.action<Made>('createDatabase', { parent: own, title: 'Reviews' })).id
    const done = await colleague.action<Property>('addProperty', { database: mine, name: 'Done', type: 'checkbox' })
    const [close, row] = await Promise.all([
      colleague.action<Property>('addProperty', { database: mine, name: 'Close', type: 'button', button: { steps: [{ kind: 'editRows', database: mine, values: [{ property: done.id, mode: 'set', value: true }] }] } }),
      colleague.action<Made>('addRow', { database: mine, title: 'Q4' }).then((r) => r.id),
      colleague.action('sharePage', { id: mine, viewers: [people.employee.id] }),
    ])
    return { done, close, row }
  })

  it('edits only the pages the person may change', async () => {
    const { done, close, row } = reviews
    await expect(employee.action('pressButton', { row, property: close.id })).resolves.toMatchObject({ edited: 0 })
    expect((await colleague.action<Read>('row', { page: row })).row.values[done.id]).toBe(false)
    expect(await colleague.action<Pressed>('pressButton', { row, property: close.id })).toMatchObject({ edited: 1 })
  })

  const invoices = prepared(async () => {
    const theirs = async () => (await colleague.action<Made>('createDatabase', { parent: (await colleague.action<{ own: string }>('enter', {})).own, title: 'Their list' })).id
    const [{ db, paid }, list] = await Promise.all([payments(), theirs()])
    const [pay, row] = await Promise.all([
      employee.action<Property>('addProperty', { database: db, name: 'Pay', type: 'button', button: { confirm: 'Pay this invoice?', set: { [paid.id]: true } } }),
      employee.action<Made>('addRow', { database: db, title: 'Invoice 12' }).then((r) => r.id),
    ])
    return { db, paid, list, pay, row }
  })

  it('refuses steps the person may not set up, and asks for confirmation first', async () => {
    const { db, paid, list, pay, row } = invoices
    await Promise.all([
      expect(employee.action('addProperty', { database: db, name: 'Copy', type: 'button', button: { steps: [{ kind: 'addRow', database: list, title: 'x' }] } })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(employee.action('addProperty', { database: db, name: 'Bad', type: 'button', button: { steps: [{ kind: 'teleport' }] } })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('addProperty', { database: db, name: 'Bad', type: 'button', button: { variables: [{ name: '1x', kind: 'ask' }], set: { [paid.id]: true } } })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('pressButton', { row, property: pay.id })).rejects.toMatchObject({ status: 409, message: 'Pay this invoice?' }),
    ])
    expect((await valuesOf(row))[paid.id]).toBe(false)
    expect((await employee.action<Pressed>('pressButton', { row, property: pay.id, confirmed: true })).values[paid.id]).toBe(true)
  })
})

