import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, prepared, settle } from './helpers'
import { runDays } from '../server/automations'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type Automation = { id: string; next: string | null }
type Queried = { rows: { id: string; title: string }[] }

const employee = as('employee')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function database(title: string) {
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

const titles = async (db: string, extra: Record<string, unknown>) => (await employee.action<Queried>('queryView', { database: db, ...extra })).rows.map((r) => r.title).sort()

describe('more filters and templates', () => {
  it('repeats every N days, weeks, months or years, from a start and until an end', () => {
    expect(runDays({ kind: 'daily', at: '09:00', every: 3, from: '2026-01-01' }, '2026-01-05')).toEqual(['2026-01-07', '2026-01-10', '2026-01-13'])
    expect(runDays({ kind: 'weekly', at: '09:00', weekday: 1, every: 2, from: '2026-01-05' }, '2026-01-06')).toEqual(['2026-01-19', '2026-02-02', '2026-02-16'])
    expect(runDays({ kind: 'monthly', at: '09:00', day: 31 }, '2026-02-01')).toEqual(['2026-02-28', '2026-03-31', '2026-04-30'])
    expect(runDays({ kind: 'yearly', at: '09:00', month: 2, day: 29, every: 2, from: '2024-01-01', until: '2029-01-01' }, '2025-01-01')).toEqual(['2026-02-28', '2028-02-29'])
  })

  it('keeps rows that match filter groups nested three deep, and refuses a fourth level', async () => {
    const db = await database('Nested')
    const size = (await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })).id
    const inner = { match: 'or', filters: [{ property: size, op: 'is', value: 1 }], groups: [{ match: 'and', filters: [{ property: size, op: 'gt', value: 8 }] }] }
    const [view] = await Promise.all([
      employee.action<Made>('createView', { database: db, name: 'Ends', type: 'table', groups: [inner] }),
      expect(employee.action('createView', { database: db, name: 'Deep', type: 'table', groups: [{ match: 'and', filters: [], groups: [{ ...inner, groups: [inner] }] }] })).rejects.toMatchObject({ status: 422 }),
      ...([['One', 1], ['Five', 5], ['Nine', 9]] as const).map(([title, n]) => employee.action('addRow', { database: db, title, values: { [size]: n } })),
    ])
    expect(await titles(db, { view: view.id })).toEqual(['Nine', 'One'])
  })

  describe('a rollup of the original values', () => {
    const at = { db: '', roll: '' }
    beforeAll(async () => {
      at.db = await database('Tagged')
      const rel = (await employee.action<Property>('addProperty', { database: at.db, name: 'Tags', type: 'relation', relation: at.db })).id
      at.roll = (await employee.action<Property>('addProperty', { database: at.db, name: 'Names', type: 'rollup', rollup: { relation: rel, property: 'title', aggregate: 'original' } })).id
      const [red, blue] = await Promise.all([employee.action<Made>('addRow', { database: at.db, title: 'red' }), employee.action<Made>('addRow', { database: at.db, title: 'blue' })])
      await Promise.all([
        employee.action('addRow', { database: at.db, title: 'Both', values: { [rel]: [red.id, blue.id] } }),
        employee.action('addRow', { database: at.db, title: 'Red', values: { [rel]: [red.id] } }),
      ])
    })
    const each = (e: string) => employee.action<Made>('createView', { database: at.db, name: e, type: 'table', filters: [{ property: at.roll, op: 'is', value: 'red', each: e }] })

    it('keeps rows where every value matches', async () => {
      expect(await titles(at.db, { view: (await each('every')).id })).toEqual(['Red'])
    })

    it('keeps rows where no value matches', async () => {
      expect(await titles(at.db, { view: (await each('none')).id })).toEqual(['blue', 'red'])
    })

    it('reads a linked title with a comma as one value', async () => {
      const db = await database('Pairs')
      const rel = (await employee.action<Property>('addProperty', { database: db, name: 'Pair', type: 'relation', relation: db })).id
      const [roll, pair] = await Promise.all([
        employee.action<Property>('addProperty', { database: db, name: 'Names', type: 'rollup', rollup: { relation: rel, property: 'title', aggregate: 'original' } }).then((p) => p.id),
        employee.action<Made>('addRow', { database: db, title: 'red, blue' }),
      ])
      const [view] = await Promise.all([
        employee.action<Made>('createView', { database: db, name: 'Any red', type: 'table', filters: [{ property: roll, op: 'is', value: 'red', each: 'any' }] }),
        employee.action('addRow', { database: db, title: 'Linked', values: { [rel]: [pair.id] } }),
      ])
      expect(await titles(db, { view: view.id })).toEqual([])
    })
  })

  const standups = prepared(async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Standups', setup: { properties: [], views: [], template: { title: 'Standup notes' } } })).id
    const [tpl] = await employee.collection('pages').list({ where: { parent: db, template: true }, limit: 1 })
    const saved = await employee.action<Automation>('saveAutomation', { database: db, name: 'Repeat', trigger: { kind: 'monthly', at: '09:00', day: 1 }, steps: [{ kind: 'addRow', title: '', template: tpl!.id, values: [] }], zone: 'UTC' })
    return { db, saved }
  })

  it('makes a page from a template on its schedule', async () => {
    const { db, saved } = standups
    await client.triggers.fire('automationDue', `due:${saved.id}:${saved.next}`)
    await settle()
    expect(await titles(db, {})).toEqual(['Standup notes'])
  })
})
