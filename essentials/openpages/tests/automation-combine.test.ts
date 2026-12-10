import { beforeAll, describe, expect, it } from 'vitest'
import { automate, noticeEdit, type RowEvent } from '../server/automations'
import type { Ctx } from '../server/engine'
import { as, client, people, prepared, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type Automation = { id: string; lastRun: string | null; lastStatus: string | null; lastError: string | null; also: unknown[]; match: string }

const employee = as('employee')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})
const database = async (title: string) => {
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}
const property = (db: string, name: string, type: string, extra: Record<string, unknown> = {}) => employee.action<Property>('addProperty', { database: db, name, type, ...extra })
const valuesOf = async (row: string) => (await employee.action<{ row: { values: Record<string, unknown> } }>('row', { page: row })).row.values

describe('automations: combined triggers, variables, formulas and locked databases', () => {
  const combined = async (title: string, match: 'any' | 'all') => {
    const db = await database(title)
    const [stage, points, flag] = await Promise.all([property(db, 'Stage', 'text'), property(db, 'Points', 'number'), property(db, 'Flag', 'checkbox')])
    const saved = await employee.action<Automation>('saveAutomation', { database: db, name: match, trigger: { kind: 'edited', property: stage.id }, also: [{ kind: 'edited', property: points.id }], match, steps: [{ kind: 'edit', values: [{ property: flag.id, mode: 'set', value: true }] }] })
    const row = (await employee.action<Made>('addRow', { database: db, title: 'One' })).id
    await employee.action('setCell', { row, property: points.id, value: 3 })
    await settle()
    return { db, stage, points, flag, row, saved }
  }

  describe('with any of its triggers', () => {
    const at = {} as Awaited<ReturnType<typeof combined>>
    beforeAll(async () => {
      Object.assign(at, await combined('Any', 'any'))
    })

    it('runs on any of its triggers', async () => {
      expect(at.saved).toMatchObject({ match: 'any', also: [{ kind: 'edited', property: at.points.id }] })
      expect((await valuesOf(at.row))[at.flag.id]).toBe(true)
    })

    it('combines only row triggers', async () => {
      await expect(employee.action('saveAutomation', { database: at.db, name: 'Bad', trigger: { kind: 'daily', at: '08:00' }, also: [{ kind: 'added' }], steps: [{ kind: 'edit', values: [{ property: at.flag.id, mode: 'clear' }] }] })).rejects.toThrow(/combine/)
    })
  })

  describe('with all of its triggers', () => {
    const at = {} as Awaited<ReturnType<typeof combined>>
    beforeAll(async () => {
      Object.assign(at, await combined('All', 'all'))
    })

    it('runs on all of its triggers only when they happen in one change', async () => {
      expect((await valuesOf(at.row))[at.flag.id]).toBe(false)
      await employee.action('setCells', { row: at.row, values: { [at.stage.id]: 'go', [at.points.id]: 4 } })
      await settle()
      expect((await valuesOf(at.row))[at.flag.id]).toBe(true)
    })
  })

  const scores = prepared(async () => {
    const [db, log] = await Promise.all([database('Scores'), database('Log')])
    const [points, score] = await Promise.all([property(db, 'Points', 'number'), property(db, 'Score', 'number')])
    const saved = await employee.action<Automation>('saveAutomation', {
      database: db,
      name: 'Score',
      trigger: { kind: 'added' },
      steps: [
        { kind: 'variables', variables: [{ name: 'Double', formula: 'prop("Points") * 2' }] },
        { kind: 'edit', values: [{ property: score.id, mode: 'formula', value: 'prop("Double") + 1' }] },
        { kind: 'addRow', database: log, title: '{{title}} scored {{Double}}', values: [] },
      ],
    })
    return { db, log, points, score, saved }
  })

  it('fills values with formulas and variables, adds a row named with {{names}} of the page that set it off, and says the run went well', async () => {
    const { db, log, points, score, saved } = scores
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Ada', values: { [points.id]: 7 } })).id
    await settle()
    const [values, [logged], { automations }] = await Promise.all([valuesOf(row), employee.collection('cells').list({ where: { database: log } }), employee.action<{ automations: Automation[] }>('automations', { database: db })])
    expect(values).toMatchObject({ [score.id]: 15 })
    expect(logged?.title).toBe('Ada scored 14')
    expect(automations.find((a) => a.id === saved.id)).toMatchObject({ lastStatus: 'done' })
  })

  it('notices only what an edit wrote, and two edits that end at once apart', async () => {
    const schema = { properties: [{ id: 'flag', name: 'Flag', type: 'checkbox', slot: 'check1' }, { id: 'count', name: 'Count', type: 'number', slot: 'num1' }], clearing: [] }
    const timers: { key: string; data: RowEvent }[] = []
    const ctx = {
      user: { id: people.employee.id },
      db: { collection: (name: string) => ({ list: async () => (name === 'cells' ? [{ id: 'cell', page: 'row', check1: true, num1: 1, version: 5, updatedAt: '2026-01-01T00:00:00.000Z' }] : []) }) },
      timers: { set: async (t: { key: string; data: RowEvent }) => void timers.push(t) },
    } as unknown as Ctx
    const watched = (chain: string[]) => ({ row: 'row', database: 'db', schema, before: { flag: false, count: null }, chain }) as unknown as Parameters<typeof noticeEdit>[1]
    await noticeEdit(ctx, watched(['one']), { count: 1 })
    await noticeEdit(ctx, watched(['two']), { flag: true })
    expect(timers.map((t) => [t.data.chain, t.data.changed])).toEqual([[['one'], ['count']], [['two'], ['flag']]])
    expect(new Set(timers.map((t) => t.key)).size).toBe(2)
  })

  it('does not fire a row trigger while its database is locked', async () => {
    const records: Record<string, unknown> = {
      row: { id: 'row', slug: 'before-the-lock', title: 'Before the lock', status: 'active', kind: 'row', parent: 'db', version: 1 },
      db: { id: 'db', slug: 'frozen', title: 'Frozen', status: 'active', kind: 'database', locked: true, version: 1, schema: { properties: [] } },
    }
    const ctx = {
      user: { id: people.employee.id },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => (name === 'pages' ? (records[id] ?? null) : null),
          list: async () => (name === 'automations' ? [{ id: 'added', database: 'db', on: true, rule: { trigger: { kind: 'added' }, steps: [{ kind: 'addRow', title: 'Added row' }] } }] : []),
        }),
      },
    } as unknown as Ctx
    expect(await automate(ctx, { row: 'row', database: 'db', event: 'added', changed: [], chain: [] }, 'automate:row:added')).toEqual([])
  })

  it('does not fire a timed trigger while its database is locked', async () => {
    const db = await database('Frozen days')
    const daily = await employee.action<Automation>('saveAutomation', { database: db, name: 'Daily', trigger: { kind: 'daily', at: '08:00' }, steps: [{ kind: 'addRow', title: 'Daily row' }], zone: 'UTC' })
    const [armed] = await Promise.all([employee.collection('automations').get(daily.id), employee.action('setPageOptions', { id: db, locked: true })])
    await client.triggers.fire('automationDue', armed!.timer!)
    await settle()
    const [made, { automations }] = await Promise.all([
      employee.collection('cells').list({ where: { database: db, title: 'Daily row' } }),
      employee.action<{ automations: Automation[] }>('automations', { database: db }),
    ])
    expect(made).toEqual([])
    expect(automations.find((a) => a.id === daily.id)!.lastRun).toBeNull()
  })
})
