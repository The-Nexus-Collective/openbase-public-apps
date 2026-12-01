import { describe, expect, it } from 'vitest'
import type { DatabaseProperty, DatabaseSchema } from '../openbase.app'
import { withComputed, type RowValues } from '../server/database'
import type { Ctx } from '../server/engine'

const TARGET = { id: 'tasks', kind: 'database', status: 'active', schema: { properties: [{ id: 'hours', name: 'Hours', type: 'number', slot: 'number1' }] } }
const relation = (id: string, slot: string): DatabaseProperty => ({ id, name: id, type: 'relation', slot, relation: TARGET.id })
const rollup = (id: string, via: string): DatabaseProperty => ({ id, name: id, type: 'rollup', slot: '', rollup: { relation: via, property: 'hours', aggregate: 'sum' } })
const SCHEMA: DatabaseSchema = { properties: [relation('main', 'relation1'), relation('also', 'relation2'), rollup('mainHours', 'main'), rollup('alsoHours', 'also')] }

function counting() {
  const reads: string[] = []
  const ctx = {
    db: {
      collection: (name: string) => ({
        get: async (id: string) => {
          reads.push(`${name}:${id}`)
          return name === 'pages' && id === TARGET.id ? TARGET : null
        },
        list: async (q: { where: { page: { in: string[] } } }) => {
          reads.push(`${name}:list`)
          return name === 'cells' ? q.where.page.in.map((page) => ({ page, title: page, number1: 2 })) : []
        },
      }),
    },
    people: { list: async () => [] },
  } as unknown as Ctx
  return { ctx, reads }
}

const row = (id: string, main: string[], also: string[]) => ({ id, title: id, values: { main, also, mainHours: null, alsoHours: null } as RowValues })

describe('reading the databases rollups point at', () => {
  it('reads a target database once, however many relations and batches of rows point at it', async () => {
    const { ctx, reads } = counting()
    const targets = new Map()
    const first = await withComputed(ctx, SCHEMA, [row('a', ['t1'], ['t2', 't3'])], targets)
    const second = await withComputed(ctx, SCHEMA, [row('b', ['t1', 't2'], [])], targets)
    expect(reads.filter((r) => r.startsWith('pages:'))).toEqual(['pages:tasks'])
    expect([first[0]!.values.mainHours, first[0]!.values.alsoHours, second[0]!.values.mainHours, second[0]!.values.alsoHours]).toEqual([2, 4, 4, null])
  })
})
