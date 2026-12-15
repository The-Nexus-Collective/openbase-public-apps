import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import type { Ctx } from '../server/model'
import { remindDueRequests } from '../server/requests'

type Row = { id: string; version: number } & Record<string, unknown>
type Sent = { to: string[]; key: string; record: { id: string } }

/**
 * The records and calls the daily reminder makes, kept as the platform keeps them: versions that move with each
 * write and refuse a stale one, and atomic writes refused for a collection with guarantees, as the real `requests`
 * collection has (OPEN-315: the run failed every night on it).
 */
function memoryCtx(data: Record<string, Row[]>, sent: Sent[], beforeUpdate: (name: string) => void = () => {}) {
  const writes: string[] = []
  const collection = (name: string) => {
    const rows = (data[name] ??= [])
    return {
      list: async ({ limit = 500, offset = 0 }: { limit?: number; offset?: number } = {}) => rows.slice(offset, offset + limit).map((r) => ({ ...r })),
      insert: async (values: Record<string, unknown>) => {
        writes.push(`insert ${name}`)
        const row = { ...values, id: `${name}-${rows.length + 1}`, version: 1 }
        rows.push(row)
        return { ...row }
      },
      update: async (id: string, patch: Record<string, unknown>, opts: { expectedVersion?: number } = {}) => {
        writes.push(`update ${name}`)
        beforeUpdate(name)
        const row = rows.find((r) => r.id === id)
        if (!row || (opts.expectedVersion !== undefined && row.version !== opts.expectedVersion)) throw new OpenBaseError(409, 'conflict', 'Record not found or changed')
        Object.assign(row, patch, { version: row.version + 1 })
        return { ...row }
      },
    }
  }
  const ctx = {
    db: {
      collection,
      atomic: async ({ operations }: { operations: { collection: string }[] }) => {
        const collections = app.collections as Record<string, { guarantees?: unknown }>
        if (operations.some((op) => collections[op.collection]?.guarantees)) throw new OpenBaseError(400, 'invalid', 'Atomic writes currently support ordinary records without files or sealed guarantees')
        throw new Error('the reminder writes nothing atomically')
      },
    },
    formats: { list: async () => ({ items: [], next: null }) },
    access: { members: async () => [{ userId: 'hr-1' }] },
    people: { list: async () => [{ id: 'admin-1', role: 'admin' }, { id: 'member-1', role: 'member' }] },
    notify: async (n: Sent) => {
      sent.push(n)
    },
  }
  return { ctx: ctx as unknown as Ctx, writes }
}

const request = (id: string, dueOn: string, state = 'open', remindedOn: string | null = null): Row => ({ id, version: 1, state, dueOn, remindedOn })

afterEach(() => {
  vi.useRealTimers()
})

describe('HR is reminded of requests coming due (OPEN-315)', () => {
  it('[S61] the requests keep their revision guarantee: the run keeps whom it reminded beside them and reminds HR of each request once', async () => {
    expect((app.collections.requests as { guarantees?: unknown }).guarantees).toEqual({ revision: true })
    vi.useFakeTimers({ toFake: ['Date'] })
    const on = async (day: string) => {
      vi.setSystemTime(new Date(`${day}T12:00:00Z`))
      return remindDueRequests(memory.ctx)
    }
    const data: Record<string, Row[]> = {
      requests: [
        request('a', '2027-03-10'),
        request('b', '2027-03-15', 'drafted'),
        request('c', '2027-03-16'),
        request('d', '2027-03-05', 'answered'),
        request('e', '2027-02-20', 'open', '2027-02-06'),
      ],
    }
    const sent: Sent[] = []
    const memory = memoryCtx(data, sent)

    // Due in nine days and in two weeks: one notification to HR and the admins; due in 15 days, answered or reminded before: not.
    expect(await on('2027-03-01')).toBe(2)
    expect(sent).toEqual([expect.objectContaining({ to: ['hr-1', 'admin-1'], key: 'due:2027-03-01:a', record: expect.objectContaining({ id: 'a' }) })])
    expect(data.reminders).toEqual([expect.objectContaining({ requests: ['a', 'b', 'e'], on: '2027-03-01' })])
    expect(data.requests!.every((r) => r.version === 1)).toBe(true)

    // The same day again: nothing new, nothing written.
    expect(await on('2027-03-01')).toBe(0)
    expect(sent).toHaveLength(1)
    expect(memory.writes).toEqual(['insert reminders'])

    // The next day c comes within two weeks; a was answered and drops out of what is kept.
    data.requests![0]!.state = 'answered'
    expect(await on('2027-03-02')).toBe(1)
    expect(sent.at(-1)).toMatchObject({ key: 'due:2027-03-02:c' })
    expect(data.reminders![0]).toMatchObject({ requests: ['b', 'c', 'e'], on: '2027-03-02' })

    // A request due soon recorded later that day is told in a notification of its own, not swallowed by the day's key.
    data.requests!.push(request('f', '2027-03-03'))
    expect(await on('2027-03-02')).toBe(1)
    expect(sent.map((n) => n.key)).toEqual(['due:2027-03-01:a', 'due:2027-03-02:c', 'due:2027-03-02:f'])
    expect(memory.writes).toEqual(['insert reminders', 'update reminders', 'update reminders'])
  })

  it('[S61] a run that finds another one kept the reminder first leaves telling HR to it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'))
    const data: Record<string, Row[]> = { requests: [request('a', '2027-03-10')], reminders: [{ id: 'r1', version: 1, requests: [], on: '2027-02-28' }] }
    const sent: Sent[] = []
    // Another run writes between this run's read and its write.
    const memory = memoryCtx(data, sent, (name) => {
      if (name === 'reminders') data.reminders![0]!.version++
    })
    expect(await remindDueRequests(memory.ctx)).toBe(0)
    expect(sent).toEqual([])
  })
})
