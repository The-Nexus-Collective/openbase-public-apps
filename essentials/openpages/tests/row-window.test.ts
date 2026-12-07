import { beforeAll, describe, expect, it } from 'vitest'
import { scanRows, type Scan } from '../server/row-window'
import { as } from './helpers'

const ROWS = Array.from({ length: 23 }, (_, i) => i)

function scan(over: Partial<Scan<number>> & { keep?: (n: number) => boolean }): Promise<ReturnType<typeof scanRows<number>> extends Promise<infer R> ? R : never> {
  const keep = over.keep ?? (() => true)
  return scanRows<number>({
    from: 0,
    window: 5,
    step: 4,
    scanMax: 100,
    inMemory: false,
    order: null,
    read: async (offset, limit) => {
      const batch = ROWS.filter(keep).slice(offset, offset + limit)
      return { read: batch.length, kept: batch }
    },
    count: async () => ROWS.filter(keep).length,
    ...over,
  })
}

describe('rows past the first window', () => {
  it('gives the next window from a row and says more follow', async () => {
    expect(await scan({ from: 5 })).toMatchObject({ rows: [5, 6, 7, 8, 9], matching: 23, more: true })
  })

  it('says nothing follows on the last window', async () => {
    expect(await scan({ from: 20 })).toMatchObject({ rows: [20, 21, 22], matching: 23, more: false })
  })

  it('filters every row, not only the first window, when the filter runs in memory', async () => {
    const result = await scan({
      inMemory: true,
      read: async (offset, limit) => {
        const batch = ROWS.slice(offset, offset + limit)
        return { read: batch.length, kept: batch.filter((n) => n % 7 === 0) }
      },
    })
    expect(result).toMatchObject({ rows: [0, 7, 14, 21], matching: 4, more: false, truncated: false })
  })

  it('sorts every row before taking a window', async () => {
    const result = await scan({ inMemory: true, from: 5, order: (a, b) => b - a, read: async (offset, limit) => ({ read: ROWS.slice(offset, offset + limit).length, kept: ROWS.slice(offset, offset + limit) }) })
    expect(result).toMatchObject({ rows: [17, 16, 15, 14, 13], matching: 23, more: true })
  })

  it('stops after the most rows it may go through and says so', async () => {
    const result = await scan({ inMemory: true, scanMax: 8, read: async (offset, limit) => ({ read: ROWS.slice(offset, offset + limit).length, kept: ROWS.slice(offset, offset + limit) }) })
    expect(result).toMatchObject({ matching: 8, truncated: true })
  })

  it('asks for the rest of the window and the count together once the first page is full', async () => {
    let open = 0
    let most = 0
    let done = 0
    let doneWhenCounted = -1
    const result = await scan({
      window: 12,
      read: async (offset, limit) => {
        open += 1
        most = Math.max(most, open)
        await Promise.resolve()
        open -= 1
        done += 1
        const batch = ROWS.slice(offset, offset + limit)
        return { read: batch.length, kept: batch }
      },
      count: async () => {
        doneWhenCounted = done
        return ROWS.length
      },
    })
    expect(result).toMatchObject({ rows: ROWS.slice(0, 12), matching: 23, more: true })
    expect(most).toBe(2)
    expect(doneWhenCounted).toBe(1)
  })

  it('stops at the first short page of a wave', async () => {
    const result = await scan({ window: 40, keep: (n) => n < 10 })
    expect(result).toMatchObject({ rows: ROWS.slice(0, 10), matching: 10, more: false })
  })
})

const employee = as('employee')

const rows = { db: '', ids: [] as string[] }
beforeAll(async () => {
  const { own } = await employee.action<{ own: string }>('enter', {})
  rows.db = (await employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Orders' })).id
  for (const title of ['A', 'B', 'C', 'D']) rows.ids.push((await employee.action<{ id: string }>('addRow', { database: rows.db, title })).id)
})

describe('reading a view from a later row', () => {
  it('gives the rows from that row on', async () => {
    const read = await employee.action<{ rows: { title: string }[]; from: number; matching: number; more: boolean }>('queryView', { database: rows.db, from: 2 })
    expect(read).toMatchObject({ from: 2, matching: 4, more: false })
    expect(read.rows.map((r) => r.title)).toEqual(['C', 'D'])
  })
})
