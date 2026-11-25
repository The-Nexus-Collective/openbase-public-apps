import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { Ctx, PageState } from '../server/engine'
import { syncReminders } from '../server/reminders'

type Row = { id: string; version: number; createdAt: string; page: string; mention: string; person: string; remind: string; zone: string; date: string; time: string; at: string; block: string; seen: boolean; timer: string }

function fake(row: Row, saved: string) {
  const timers = new Set<string>([row.timer])
  const ctx = {
    files: { readText: async () => ({ text: saved }) },
    timers: {
      set: async ({ key }: { key: string }) => { timers.add(key) },
      cancel: async ({ key }: { key: string }) => { timers.delete(key) },
    },
    db: {
      collection: () => ({
        list: async () => [{ ...row }],
        get: async () => ({ ...row }),
        update: async (_id: string, patch: Partial<Row>, opts?: { expectedVersion?: number }) => {
          if (opts?.expectedVersion !== undefined && opts.expectedVersion !== row.version) throw new OpenBaseError(409, 'conflict', 'Record not found or changed')
          Object.assign(row, patch, { version: row.version + 1 })
          return { ...row }
        },
        delete: async () => undefined,
      }),
    },
  }
  return { ctx: ctx as unknown as Ctx, timers }
}

describe('reminders moved by two runs at once', () => {
  it('keeps one timer when two runs move the same reminder together', async () => {
    const later = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10)
    const row: Row = {
      id: 'r1', version: 3, createdAt: new Date().toISOString(), page: 'p1', mention: 'm1', person: 'u1', remind: 'on', zone: 'UTC',
      date: '2099-01-01', time: '14:30', at: '2099-01-01T14:30:00.000Z', block: 'b1', seen: true, timer: 'remind:p1:m1:old',
    }
    const saved = JSON.stringify({ v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'dateMention', props: { date: later, time: '', id: 'm1' } }], children: [] }], provenance: {} })
    const { ctx, timers } = fake(row, saved)
    const page = { id: 'p1', status: 'active', content: { id: 'f1' } } as unknown as PageState
    await Promise.all([syncReminders(ctx, page), syncReminders(ctx, page)])
    expect([...timers]).toEqual([row.timer])
    expect(row.at).toBe(`${later}T09:00:00.000Z`)
  })
})
