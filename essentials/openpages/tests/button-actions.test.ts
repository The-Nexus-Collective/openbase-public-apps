import { describe, expect, it } from 'vitest'
import { as, client, people, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; options?: { id: string; label: string }[]; button?: Record<string, unknown> }
type Pressed = { values: Record<string, unknown>; url: string | null; page: string | null; added: string[]; edited: number; notified: number }
type Read = { row: { values: Record<string, unknown> } }

const employee = as('employee')
const colleague = as('colleague')

const told = async (persona: 'colleague' | 'member', row: string) => (await as(persona).notifications.list({ limit: 100 })).items.filter((n) => n.path === `/pages/${row}`)
const valuesOf = async (row: string) => (await employee.action<Read>('row', { page: row })).row.values

describe('button actions as in Notion', () => {
  it('adds a page to a database, edits the pages a filter keeps, changes the icon and notifies, with variables', async () => {
    const { company } = await employee.action<{ company: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: company, title: 'Launches' })).id
    const owner = await employee.action<Property>('addProperty', { database: db, name: 'Owner', type: 'person' })
    const log = (await employee.action<Made>('createDatabase', { parent: company, title: 'Launch log' })).id
    const note = await employee.action<Property>('addProperty', { database: log, name: 'Note', type: 'text' })
    const when = await employee.action<Property>('addProperty', { database: log, name: 'When', type: 'date' })
    const tasks = (await employee.action<Made>('createDatabase', { parent: company, title: 'Launch tasks' })).id
    const state = await employee.action<Property>('addProperty', { database: tasks, name: 'State', type: 'select', options: [{ label: 'Open' }, { label: 'Done' }] })
    const open = state.options!.find((o) => o.label === 'Open')!.id
    const closed = state.options!.find((o) => o.label === 'Done')!.id
    const first = (await employee.action<Made>('addRow', { database: tasks, title: 'Write notes', values: { [state.id]: open } })).id
    const second = (await employee.action<Made>('addRow', { database: tasks, title: 'Tell sales', values: { [state.id]: open } })).id

    const ship = await employee.action<Property>('addProperty', {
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
    })
    expect(ship.button).toMatchObject({ variables: [{ name: 'why', kind: 'ask' }, { name: 'what', kind: 'title' }] })
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Atlas', values: { [owner.id]: [people.colleague.id] } })).id

    await expect(employee.action('pressButton', { row, property: ship.id })).rejects.toMatchObject({ status: 422 })
    const pressed = await employee.action<Pressed>('pressButton', { row, property: ship.id, today: '2026-11-25', answers: { why: 'it is ready' }, press: 'press-atlas-1' })
    expect(pressed).toMatchObject({ edited: 2, notified: 2 })
    expect(pressed.added).toHaveLength(1)
    const added = await valuesOf(pressed.added[0]!)
    expect(added[note.id]).toBe('Because it is ready')
    expect(added[when.id]).toEqual({ start: '2026-11-25', end: null })
    expect((await client.collection('pages').get(pressed.added[0]!))?.title).toBe('Shipped Atlas')
    for (const id of [first, second]) expect((await valuesOf(id))[state.id]).toBe(closed)
    expect((await client.collection('pages').get(row))?.icon).toBe('🚀')
    for (const persona of ['colleague', 'member'] as const) expect((await told(persona, row)).map((n) => [n.title, n.body])).toEqual([['Ship: Atlas', 'Atlas is out']])
    await settle()
  })

  it('edits only the pages the person may change', async () => {
    const { own } = await colleague.action<{ own: string }>('enter', {})
    const mine = (await colleague.action<Made>('createDatabase', { parent: own, title: 'Reviews' })).id
    const done = await colleague.action<Property>('addProperty', { database: mine, name: 'Done', type: 'checkbox' })
    const row = (await colleague.action<Made>('addRow', { database: mine, title: 'Q4' })).id
    const close = await colleague.action<Property>('addProperty', { database: mine, name: 'Close', type: 'button', button: { steps: [{ kind: 'editRows', database: mine, values: [{ property: done.id, mode: 'set', value: true }] }] } })
    await colleague.action('sharePage', { id: mine, viewers: [people.employee.id] })
    await expect(employee.action('pressButton', { row, property: close.id })).resolves.toMatchObject({ edited: 0 })
    expect((await colleague.action<Read>('row', { page: row })).row.values[done.id]).toBe(false)
    expect(await colleague.action<Pressed>('pressButton', { row, property: close.id })).toMatchObject({ edited: 1 })
  })

  it('asks for confirmation first and refuses steps the person may not set up', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Payments' })).id
    const paid = await employee.action<Property>('addProperty', { database: db, name: 'Paid', type: 'checkbox' })
    const theirs = (await colleague.action<Made>('createDatabase', { parent: (await colleague.action<{ own: string }>('enter', {})).own, title: 'Their list' })).id
    await expect(employee.action('addProperty', { database: db, name: 'Copy', type: 'button', button: { steps: [{ kind: 'addRow', database: theirs, title: 'x' }] } })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(employee.action('addProperty', { database: db, name: 'Bad', type: 'button', button: { steps: [{ kind: 'teleport' }] } })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('addProperty', { database: db, name: 'Bad', type: 'button', button: { variables: [{ name: '1x', kind: 'ask' }], set: { [paid.id]: true } } })).rejects.toMatchObject({ status: 422 })

    const pay = await employee.action<Property>('addProperty', { database: db, name: 'Pay', type: 'button', button: { confirm: 'Pay this invoice?', set: { [paid.id]: true } } })
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Invoice 12' })).id
    await expect(employee.action('pressButton', { row, property: pay.id })).rejects.toMatchObject({ status: 409, message: 'Pay this invoice?' })
    expect((await valuesOf(row))[paid.id]).toBe(false)
    expect((await employee.action<Pressed>('pressButton', { row, property: pay.id, confirmed: true })).values[paid.id]).toBe(true)
  })
})
