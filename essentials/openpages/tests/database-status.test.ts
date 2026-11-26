import { beforeAll, describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Option = { id: string; label: string; color: string | null; group?: string }
type Property = { id: string; type: string; slot: string; options?: Option[] }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { rows: Row[]; properties: Property[]; views: { id: string }[]; groups: { id: string; label: string; rows: Row[] }[] | null }

const employee = as('employee')

let ownSpace: Promise<string> | undefined
const own = () => (ownSpace ??= employee.action<{ own: string }>('enter', {}).then((e) => e.own))
beforeAll(async () => {
  await own()
})

async function database(title: string) {
  return (await employee.action<Made>('createDatabase', { parent: await own(), title })).id
}

async function launch() {
  const made = await employee.action<Made & { view: string }>('createDatabase', { parent: await own(), title: 'Launch' })
  const db = made.id
  const status = await employee.action<Property>('addProperty', { database: db, name: 'Status', type: 'status' })
  const [todo, doing, done] = status.options! as [Option, Option, Option]
  const added = await Promise.all(([['Copy', todo], ['Design', doing], ['Pricing', done], ['Press', null]] as const).map(async ([title, option]) => [title, (await employee.action<Made>('addRow', { database: db, title, values: option ? { [status.id]: option.id } : {} })).id] as const))
  const rows: Record<string, string> = Object.fromEntries(added)
  const titles = async (view: string) => {
    const found = (await employee.action<Queried>('queryView', { database: db, view })).rows.map((r) => r.id)
    return Object.keys(rows).filter((k) => found.includes(rows[k]!))
  }
  const filteredBy = (filters: unknown[]) => employee.action<{ id: string }>('createView', { database: db, name: 'Filtered', type: 'table', filters })
  return { db, view: made.view, status, todo, doing, done, titles, filteredBy }
}

describe('a status property', () => {
  it('starts with one option in each group, keeps a select place, and takes the labels the person reads', async () => {
    const db = await database('Chores')
    const english = await employee.action<Property>('addProperty', { database: db, name: 'Status', type: 'status' })
    expect(english.slot).toMatch(/^select\d+$/)
    expect(english.options!.map((o) => [o.label, o.group])).toEqual([
      ['Not started', 'todo'],
      ['In progress', 'progress'],
      ['Done', 'done'],
    ])
    const german = await employee.action<Property>('addProperty', {
      database: db,
      name: 'Stand',
      type: 'status',
      options: [
        { label: 'Erledigt', color: 'green', group: 'done' },
        { label: 'Nicht begonnen', color: 'gray', group: 'todo' },
        { label: 'In Arbeit', color: 'blue', group: 'progress' },
      ],
    })
    expect(german.options!.map((o) => [o.label, o.group])).toEqual([
      ['Nicht begonnen', 'todo'],
      ['In Arbeit', 'progress'],
      ['Erledigt', 'done'],
    ])
  })

  it('filters by option and by group', async () => {
    const { view, status, doing, done, titles, filteredBy } = await launch()
    const either = async () => titles((await filteredBy([{ property: status.id, op: 'is', value: [doing.id, done.id] }])).id)
    const finished = async () => titles((await filteredBy([{ property: status.id, op: 'group', value: 'done' }])).id)
    const [byOption, byGroup] = await Promise.all([
      either(),
      finished(),
      expect(employee.action('updateView', { view, filters: [{ property: status.id, op: 'group', value: 'later' }] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(byOption).toEqual(['Design', 'Pricing'])
    expect(byGroup).toEqual(['Pricing'])
  })

  it('follows an option moved to another group, and groups a board in group order', async () => {
    const { db, status, todo, doing, done, titles, filteredBy } = await launch()
    const [finished, going] = await Promise.all([filteredBy([{ property: status.id, op: 'group', value: 'done' }]), filteredBy([{ property: status.id, op: 'group', value: 'progress' }])])
    const moved = await employee.action<Property>('changeProperty', { database: db, property: status.id, options: [{ ...todo }, { ...doing, group: 'done' }, { ...done }, { label: 'Blocked', color: 'red', group: 'progress' }] })
    expect(moved.options!.map((o) => [o.label, o.group])).toEqual([
      ['Not started', 'todo'],
      ['Blocked', 'progress'],
      ['In progress', 'done'],
      ['Done', 'done'],
    ])
    const board = async () => employee.action<Queried>('queryView', { database: db, view: (await employee.action<{ id: string }>('createView', { database: db, name: 'Board', type: 'board' })).id })
    const [nowDone, nowGoing, grouped] = await Promise.all([titles(finished.id), titles(going.id), board()])
    expect(nowDone).toEqual(['Design', 'Pricing'])
    expect(nowGoing).toEqual([])
    expect(grouped.groups!.map((g) => [g.label, g.rows.length])).toEqual([
      ['', 1],
      ['Not started', 1],
      ['Blocked', 0],
      ['In progress', 1],
      ['Done', 1],
    ])
  })

  it('is what a new board groups by, before a select made earlier', async () => {
    const db = await database('Hiring')
    await employee.action<Property>('addProperty', { database: db, name: 'Team', type: 'select', options: [{ label: 'Sales' }] })
    const status = await employee.action<Property>('addProperty', { database: db, name: 'Stage', type: 'status' })
    const board = await employee.action<{ groupBy: string | null }>('createView', { database: db, name: 'Board', type: 'board' })
    expect(board.groupBy).toBe(status.id)
  })

  it('reads as its label in formulas and sorts in group order', async () => {
    const made = await employee.action<Made & { view: string }>('createDatabase', { parent: await own(), title: 'Reading' })
    const db = made.id
    const status = await employee.action<Property>('addProperty', { database: db, name: 'Status', type: 'status' })
    const shout = await employee.action<Property>('addProperty', { database: db, name: 'Shout', type: 'formula', formula: 'upper(prop("Status"))' })
    const [todo, doing, done] = status.options!
    const [book] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Dune', values: { [status.id]: done!.id } }).then((r) => r.id),
      employee.action<Made>('addRow', { database: db, title: 'Emma', values: { [status.id]: todo!.id } }),
      employee.action<Made>('addRow', { database: db, title: 'Ulysses', values: { [status.id]: doing!.id } }),
    ])
    const view = made.view
    await Promise.all([
      expect(employee.action('setCell', { row: book, property: status.id, value: 'nope' })).rejects.toMatchObject({ status: 422 }),
      employee.action('updateView', { view, sorts: [{ property: status.id, direction: 'asc' }] }),
    ])
    const read = await employee.action<Queried>('queryView', { database: db, view })
    expect(read.rows.map((r) => r.title)).toEqual(['Emma', 'Ulysses', 'Dune'])
    expect(read.rows.find((r) => r.id === book)!.values[shout.id]).toBe('DONE')
  })

  async function ticket() {
    const db = await database('Tickets')
    const status = await employee.action<Property>('addProperty', { database: db, name: 'Status', type: 'status' })
    const doing = status.options![1]!
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Login fails', values: { [status.id]: doing.id } })).id
    const value = async () => (await employee.action<Queried>('queryView', { database: db })).rows.find((r) => r.id === row)!.values[status.id]
    return { db, status, doing, value }
  }

  it('changes into a select, keeping each row on its option', async () => {
    const { db, status, doing, value } = await ticket()
    const select = await employee.action<Property>('changeProperty', { database: db, property: status.id, type: 'select' })
    expect(select.type).toBe('select')
    expect(select.options!.every((o) => o.group === undefined)).toBe(true)
    expect(await value()).toBe(doing.id)
  })

  it('changes from a select back into a status, keeping each row on its option', async () => {
    const { db, status, doing, value } = await ticket()
    await employee.action<Property>('changeProperty', { database: db, property: status.id, type: 'select' })
    const back = await employee.action<Property>('changeProperty', { database: db, property: status.id, type: 'status' })
    expect(back.options!.map((o) => o.group)).toEqual(['todo', 'todo', 'todo'])
    expect(await value()).toBe(doing.id)
  })

  it('changes into text, keeping what each row says', async () => {
    const { db, status, value } = await ticket()
    const text = await employee.action<Property>('changeProperty', { database: db, property: status.id, type: 'text' })
    expect(text.slot).toMatch(/^text\d+$/)
    expect(await value()).toBe('In progress')
  })

  it('changes from text back into a status, keeping each row on its option', async () => {
    const { db, status, value } = await ticket()
    await employee.action<Property>('changeProperty', { database: db, property: status.id, type: 'text' })
    const again = await employee.action<Property>('changeProperty', { database: db, property: status.id, type: 'status' })
    expect(again.options!.map((o) => [o.label, o.group])).toEqual([['In progress', 'todo']])
    expect(await value()).toBe(again.options![0]!.id)
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
