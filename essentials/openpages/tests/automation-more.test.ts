import { describe, expect, it } from 'vitest'
import { as, settle } from './helpers'
import { resolved } from '../server/automations'
import { carriedValues } from '../server/move-rows'
import type { DatabaseSchema } from '../openbase.app'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type Values = Record<string, unknown>

const employee = as('employee')
const ctx = { user: { id: 'u1' } } as Parameters<typeof resolved>[0]

async function database(title: string) {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}
const valuesOf = async (row: string) => (await employee.action<{ row: { values: Values } }>('row', { page: row })).row.values

describe('more of what automations and rows do', () => {
  it('adds one value to a list or takes one away, keeping the others', () => {
    const current = { tags: ['a', 'b'] }
    expect(resolved(ctx, [{ property: 'tags', mode: 'add', value: ['c', 'a'] }], 'UTC', current)).toEqual({ tags: ['a', 'b', 'c'] })
    expect(resolved(ctx, [{ property: 'tags', mode: 'remove', value: ['a'] }], 'UTC', current)).toEqual({ tags: ['b'] })
  })

  it('keeps the values of properties with the same name and type when a row moves to another database', () => {
    const from: DatabaseSchema = { properties: [{ id: 'f1', name: 'Kind', type: 'select', slot: 'select1', options: [{ id: 'x', label: 'Bug', color: null }] }, { id: 'f2', name: 'Size', type: 'number', slot: 'number1' }, { id: 'f3', name: 'Note', type: 'text', slot: 'text1' }] }
    const into: DatabaseSchema = { properties: [{ id: 't1', name: 'kind', type: 'select', slot: 'select1', options: [{ id: 'y', label: 'bug', color: null }] }, { id: 't2', name: 'Size', type: 'text', slot: 'text1' }] }
    expect(carriedValues(from, into, { f1: 'x', f2: 3, f3: 'hi' })).toEqual({ t1: 'y' })
  })

  it('edits the pages of another database a filter keeps, adding a tag to each', async () => {
    const db = await database('Sprints')
    const tasks = await database('Backlog')
    const tags = await employee.action<Property>('addProperty', { database: tasks, name: 'Tags', type: 'multi', options: [{ label: 'old' }, { label: 'next' }] })
    const [old, next] = tags.options!.map((o) => o.id)
    const task = await employee.action<Made>('addRow', { database: tasks, title: 'Fix', values: { [tags.id]: [old] } })
    await employee.action('saveAutomation', { database: db, name: 'Plan', trigger: { kind: 'added' }, steps: [{ kind: 'editRows', database: tasks, filters: [], values: [{ property: tags.id, mode: 'add', value: [next] }] }] })
    await employee.action('addRow', { database: db, title: 'Sprint 1' })
    await settle()
    expect(await valuesOf(task.id)).toMatchObject({ [tags.id]: [old, next] })
  })

  it('moves a row into another database, keeping a value of the same property', async () => {
    const from = await database('Inbox')
    const to = await database('Archive')
    const size = (await employee.action<Made>('addProperty', { database: from, name: 'Size', type: 'number' })).id
    const kept = (await employee.action<Made>('addProperty', { database: to, name: 'Size', type: 'number' })).id
    const row = await employee.action<Made>('addRow', { database: from, title: 'Old', values: { [size]: 7 } })
    expect((await employee.action<{ moved: string[] }>('moveRows', { rows: [row.id], to })).moved).toEqual([row.id])
    expect(await valuesOf(row.id)).toMatchObject({ [kept]: 7 })
  })
})
