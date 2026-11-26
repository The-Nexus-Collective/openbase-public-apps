import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { Ctx } from '../server/engine'
import { countPublished } from '../server/publish'

type Pub = { id: string; version: number; root: string; size?: number }

function fake(rows: Pub[]) {
  const ctx = {
    db: {
      collection: () => ({
        get: async (id: string) => {
          const row = rows.find((r) => r.id === id)
          return row ? { ...row } : null
        },
        list: async ({ where }: { where: { root: string } }) => rows.filter((r) => r.root === where.root).map((r) => ({ ...r })),
        update: async (id: string, patch: Partial<Pub>, opts?: { expectedVersion?: number }) => {
          const row = rows.find((r) => r.id === id)!
          if (opts?.expectedVersion !== undefined && opts.expectedVersion !== row.version) throw new OpenBaseError(409, 'conflict', 'Record not found or changed')
          Object.assign(row, patch, { version: row.version + 1 })
          return { ...row }
        },
      }),
    },
  }
  return ctx as unknown as Ctx
}

describe('pages made at the same moment in a page on the web', () => {
  it('counts both when two runs count the published pages together', async () => {
    const rows: Pub[] = [
      { id: 'root', version: 4, root: 'root', size: 1 },
      { id: 'a', version: 1, root: 'root' },
      { id: 'b', version: 1, root: 'root' },
    ]
    const ctx = fake(rows)
    await Promise.all([countPublished(ctx, 'root', 'root'), countPublished(ctx, 'root', 'root')])
    expect(rows[0]).toMatchObject({ size: 3, version: 6 })
  })
})
