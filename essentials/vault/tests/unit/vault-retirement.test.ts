import { afterEach, expect, it, vi } from 'vitest'
import { purgeRetiredVaultChunk } from '../../server/index'
import { OpenBaseError } from '@openbase/app-sdk/server'

type Context = Parameters<typeof purgeRetiredVaultChunk>[0]
const due = '2026-01-31T14:00:00.000Z'

function fixture() {
  const job = { id: 'fixture-job', vault: 'fixture-vault', version: 3, due, started: false }
  const queue = {
    get: vi.fn(async () => job),
    update: vi.fn(async () => { job.started = true; job.version++ }),
    delete: vi.fn(),
  }
  const records = (prefix: string, count: number) => {
    const live = Array.from({ length: count }, (_, n) => ({ id: prefix + n }))
    const trash = [{ id: prefix + '-trash' }]
    return {
      list: vi.fn(async ({ where, deleted, limit }: { where: { vault: string }; deleted?: boolean; limit: number }) => {
        expect(where).toEqual({ vault: job.vault })
        return (deleted ? trash : live).slice(0, limit)
      }),
      delete: vi.fn(async (id: string) => {
        const at = live.findIndex((r) => r.id === id)
        if (at >= 0) trash.push(...live.splice(at, 1))
      }),
      purge: vi.fn(async (id: string) => {
        const at = trash.findIndex((r) => r.id === id)
        if (at >= 0) trash.splice(at, 1)
        else throw new OpenBaseError(404, 'not_found', 'Already purged')
      }),
    }
  }
  const items = records('item', 14)
  const shares = records('share', 0)
  const grants = records('grant', 1)
  const collections = { vaultPurgeJobs: queue, items, shares, keyGrants: grants }
  const ctx = { env: 'test-fixture', db: { collection: (name: keyof typeof collections) => collections[name] } } as unknown as Context
  return { job, queue, items, shares, grants, ctx }
}

afterEach(() => vi.useRealTimers())

it('does not claim or touch the contents of a vault inside its recovery window', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.parse(due) - 1))
  const f = fixture()
  expect(await purgeRetiredVaultChunk(f.ctx, f.job.id)).toBe(false)
  expect(f.queue.update).not.toHaveBeenCalled()
  expect(f.items.list).not.toHaveBeenCalled()
})

it('claims the due job once and purges bounded batches before retiring it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(due))
  const f = fixture()
  expect(await purgeRetiredVaultChunk(f.ctx, f.job.id)).toBe(true)
  expect(f.queue.update).toHaveBeenCalledExactlyOnceWith(f.job.id, { started: true }, { expectedVersion: 3 })
  expect(f.items.delete).toHaveBeenCalledTimes(3)
  expect(f.items.purge).toHaveBeenCalledTimes(4)
  expect(f.queue.delete).not.toHaveBeenCalled()
  for (let i = 0; i < 4; i++) expect(await purgeRetiredVaultChunk(f.ctx, f.job.id)).toBe(true)
  expect(await purgeRetiredVaultChunk(f.ctx, f.job.id)).toBe(false)
  expect(f.items.delete).toHaveBeenCalledTimes(14)
  expect(f.grants.purge).toHaveBeenCalledTimes(2)
  expect(f.shares.purge).toHaveBeenCalledTimes(1)
  expect(f.queue.update).toHaveBeenCalledTimes(1)
  expect(f.queue.delete).toHaveBeenCalledExactlyOnceWith(f.job.id)
})
