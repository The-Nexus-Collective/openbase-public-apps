import { beforeAll, describe, expect, it } from 'vitest'
import { as, settle } from './helpers'
import { resolved } from '../server/automations'
import { carriedValues } from '../server/move-rows'
import type { DatabaseSchema } from '../openbase.app'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type Values = Record<string, unknown>

const employee = as('employee')
const ctx = { user: { id: 'u1' } } as Parameters<typeof resolved>[0]

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})
async function database(title: string) {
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

  describe('with a backlog of tagged tasks', () => {
    const at = { db: '', tags: '', old: '', next: '', task: '' }
    beforeAll(async () => {
      const [db, tasks] = await Promise.all([database('Sprints'), database('Backlog')])
      const tags = await employee.action<Property>('addProperty', { database: tasks, name: 'Tags', type: 'multi', options: [{ label: 'old' }, { label: 'next' }] })
      const [old, next] = tags.options!.map((o) => o.id) as [string, string]
      const [task] = await Promise.all([
        employee.action<Made>('addRow', { database: tasks, title: 'Fix', values: { [tags.id]: [old] } }),
        employee.action('saveAutomation', { database: db, name: 'Plan', trigger: { kind: 'added' }, steps: [{ kind: 'editRows', database: tasks, filters: [], values: [{ property: tags.id, mode: 'add', value: [next] }] }] }),
      ])
      Object.assign(at, { db, tags: tags.id, old, next, task: task.id })
      await settle()
    })

    it('edits the pages of another database a filter keeps, adding a tag to each', async () => {
      await employee.action('addRow', { database: at.db, title: 'Sprint 1' })
      await settle()
      expect(await valuesOf(at.task)).toMatchObject({ [at.tags]: [at.old, at.next] })
    })
  })

  describe('with two databases that both have a Size', () => {
    const at = { from: '', to: '', size: '', kept: '' }
    beforeAll(async () => {
      const [from, to] = await Promise.all([database('Inbox'), database('Archive')])
      const [{ id: size }, { id: kept }] = await Promise.all([
        employee.action<Made>('addProperty', { database: from, name: 'Size', type: 'number' }),
        employee.action<Made>('addProperty', { database: to, name: 'Size', type: 'number' }),
      ])
      Object.assign(at, { from, to, size, kept })
    })

    it('moves a row into another database, keeping a value of the same property', async () => {
      const row = await employee.action<Made>('addRow', { database: at.from, title: 'Old', values: { [at.size]: 7 } })
      expect((await employee.action<{ moved: string[] }>('moveRows', { rows: [row.id], to: at.to })).moved).toEqual([row.id])
      expect(await valuesOf(row.id)).toMatchObject({ [at.kept]: 7 })
    })
  })
})
