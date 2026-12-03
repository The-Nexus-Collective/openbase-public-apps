import { expect, test, vi } from 'vitest'
import { VaultSnapshots } from '../../src/vault-snapshots'

const vault = (id: string, version: number) => ({ id, version })
type Vault = ReturnType<typeof vault>
const snapshot = () => new VaultSnapshots<Vault, string[]>()

test('a change fetches and decrypts only its vault, keeping other results', async () => {
  const cache = snapshot()
  const a = vault('a', 1), b = vault('b', 1), next = vault('a', 2)
  const read = vi.fn(async (v: Vault) => [`${v.id}:${v.version}`])
  const load = (v: Vault) => cache.load(v, () => read(v))
  cache.select([a, b])
  await Promise.all([load(a), load(b)])
  cache.select([next, b])
  expect([...cache.snapshot().keys()]).toEqual(['b'])
  await Promise.all([load(next), load(b)])
  expect(read.mock.calls).toEqual([[a], [b], [next]])
  expect(cache.snapshot().get('a')?.result).toEqual({ kind: 'ready', value: ['a:2'] })
  expect(cache.snapshot().get('b')?.result).toEqual({ kind: 'ready', value: ['b:1'] })
})

test('in-flight loads are shared only for the same revision and cannot overwrite a newer one', async () => {
  const cache = snapshot()
  const a = vault('a', 1), b = vault('a', 2)
  let release!: () => void
  const delayed = new Promise<void>((resolve) => { release = resolve })
  const original = vi.fn(async (current: () => boolean) => {
    await delayed
    expect(current()).toBe(false)
    return ['obsolete']
  })
  cache.select([a])
  const old = cache.load(a, original)
  expect(cache.load(a, original)).toBe(old)
  await Promise.resolve()
  cache.select([b])
  await cache.load(b, async () => ['fresh'])
  release()
  await old
  expect(original).toHaveBeenCalledTimes(1)
  expect(cache.snapshot().get('a')?.result).toEqual({ kind: 'ready', value: ['fresh'] })
})

test('removed vaults and all snapshots on teardown are discarded, including unfinished loads', async () => {
  const cache = snapshot()
  const a = vault('a', 1), b = vault('b', 1)
  cache.select([a, b])
  await cache.load(a, async () => ['private fixture'])
  expect(cache.select([b])).toEqual([a])
  let release!: () => void
  const delayed = new Promise<void>((resolve) => { release = resolve })
  const inFlight = cache.load(b, async (current) => {
    await delayed
    expect(current()).toBe(false)
    return ['must not publish']
  })
  await Promise.resolve()
  cache.clear()
  release()
  await inFlight
  expect(cache.snapshot().size).toBe(0)
})

test('a failed vault can retry without reloading successful vaults', async () => {
  const cache = snapshot()
  const a = vault('a', 1), b = vault('b', 1)
  const readA = vi.fn(async () => ['a'])
  const readB = vi.fn<() => Promise<string[]>>().mockRejectedValueOnce(new Error('synthetic failure')).mockResolvedValueOnce(['b'])
  cache.select([a, b])
  await Promise.all([cache.load(a, readA), cache.load(b, readB)])
  expect(cache.snapshot().get('b')?.result.kind).toBe('error')
  cache.select([a, b])
  await Promise.all([cache.load(a, readA), cache.load(b, readB)])
  expect(readA).toHaveBeenCalledTimes(1)
  expect(readB).toHaveBeenCalledTimes(2)
  expect(cache.snapshot().get('b')?.result).toEqual({ kind: 'ready', value: ['b'] })
})

test('optimistic updates apply only to the same cached vault revision', async () => {
  const cache = snapshot()
  const a = vault('a', 1), b = vault('a', 2)
  cache.select([a])
  await cache.load(a, async () => ['first'])
  cache.patch('a', 1, () => ['locally saved'])
  expect(cache.snapshot().get('a')?.result).toEqual({ kind: 'ready', value: ['locally saved'] })
  cache.select([b])
  await cache.load(b, async () => ['newer'])
  cache.patch('a', 1, () => ['stale'])
  expect(cache.snapshot().get('a')?.result).toEqual({ kind: 'ready', value: ['newer'] })
})
