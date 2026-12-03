import { afterEach, expect, it } from 'vitest'
import { VaultKey } from '../../src/crypto/vault'
import { VaultSession } from '../../src/crypto/session'
import { canImportInto, defaultTargets, importVaultItems, retryDestination } from '../../src/import/run'
import { EMPTY } from '../../src/item'
import { testIdentity } from '../identity'

const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const keys: VaultKey[] = []
afterEach(() => keys.splice(0).forEach((k) => k.lock()))
const vaultKey = async (id = crypto.randomUUID()) => { const k = await VaultKey.create(id); keys.push(k); return k }
const parsed = (n: number) => Array.from({ length: n }, (_, i) => ({ source: `1p-${i}`, content: { ...EMPTY, title: `Item ${i}` } }))

function fakeApi() {
  const calls: Array<{ input: any; extra: unknown[] }> = []
  let version = 7
  return {
    calls,
    action: async <O,>(name: string, input: any, ...extra: unknown[]): Promise<O> => {
      expect(name).toBe('importItems')
      expect(input.expectedVersion).toBe(version)
      calls.push({ input, extra })
      version++
      return { results: [{ id: input.vault, version }, ...input.items.map((r: any) => ({ id: crypto.randomUUID(), version: 1, keyId: r.keyId }))] } as O
    },
  }
}

it('derives a stable UUIDv4 per vault key and 1Password item', async () => {
  const key = await vaultKey()
  expect(key.deriveId('1p-1')).toMatch(UUID_V4)
  expect(key.deriveId('1p-1')).toBe(key.deriveId('1p-1'))
  expect(key.deriveId('1p-1')).not.toBe(key.deriveId('1p-2'))
  expect((await vaultKey()).deriveId('1p-1')).not.toBe(key.deriveId('1p-1'))
})

it('imports in batches, chaining the vault version, without a retry key', async () => {
  const key = await vaultKey(), api = fakeApi(), progress: number[] = []
  const sealed: string[] = []
  const result = await importVaultItems({
    api, vault: { id: 'v', version: 7, keyVersion: 1 }, key: () => key, items: parsed(91), existing: new Set(),
    seal: (_key, content, keyId) => { sealed.push(keyId); return JSON.stringify({ t: content.title }) },
    onProgress: (done) => progress.push(done),
  })
  expect(result).toEqual({ imported: 91, alreadyThere: 0, inTrash: 0, version: 9 })
  expect(api.calls.map((c) => c.input.items.length)).toEqual([90, 1])
  expect(api.calls.every((c) => c.input.keyVersion === 1 && c.input.vault === 'v')).toBe(true)
  expect(api.calls.every((c) => c.extra.length === 0)).toBe(true)
  expect(progress).toEqual([90, 91])
  expect(sealed).toEqual(parsed(91).map((p) => key.deriveId(p.source)))
})

it('skips items a previous run already imported', async () => {
  const key = await vaultKey(), api = fakeApi()
  const items = parsed(5)
  const existing = new Set([key.deriveId('1p-0'), key.deriveId('1p-3')])
  const result = await importVaultItems({ api, vault: { id: 'v', version: 7, keyVersion: 1 }, key: () => key, items, existing, seal: () => '{}', onProgress: () => {} })
  expect(result).toMatchObject({ imported: 3, alreadyThere: 2 })
  expect(api.calls[0]!.input.items.map((r: any) => r.keyId)).toEqual(['1p-1', '1p-2', '1p-4'].map((s) => key.deriveId(s)))
})

it('sends nothing when everything is already there', async () => {
  const key = await vaultKey(), api = fakeApi()
  const items = parsed(2)
  const result = await importVaultItems({ api, vault: { id: 'v', version: 7, keyVersion: 1 }, key: () => key, items, existing: new Set(items.map((i) => key.deriveId(i.source))), seal: () => '{}', onProgress: () => {} })
  expect(result).toEqual({ imported: 0, alreadyThere: 2, inTrash: 0, version: 7 })
  expect(api.calls).toHaveLength(0)
})

it('keeps importing when the key handle it started with is locked and replaced between batches', async () => {
  const id = crypto.randomUUID()
  const me = testIdentity('person-1')
  const original = await vaultKey(id)
  const context = { vaultId: id, keyVersion: 1, recipientId: me.personId }
  const grant = me.grant(original, me.publicKey, context)
  let current = me.accept(grant, me.publicKey, context); keys.push(current)
  const api = fakeApi()
  const result = await importVaultItems({
    api, vault: { id: 'v', version: 7, keyVersion: 1 }, key: () => current, items: parsed(91), existing: new Set(),
    seal: (key, content, keyId) => JSON.stringify(key.encrypt(new TextEncoder().encode(content.title), { vaultId: id, itemId: keyId, keyVersion: 1, revision: 1 })),
    onProgress: () => { current.lock(); current = me.accept(grant, me.publicKey, context); keys.push(current) },
  })
  me.lock()
  expect(result).toMatchObject({ imported: 91, alreadyThere: 0 })
  expect(api.calls.flatMap((c) => c.input.items.map((r: any) => r.keyId))).toEqual(parsed(91).map((p) => original.deriveId(p.source)))
})

it('does not send an already-sealed follow-up batch after the session locks', async () => {
  const local = await vaultKey()
  const session = new VaultSession(testIdentity('alice'))
  session.attach(local)
  const { action, calls } = fakeApi()
  const api = {
    action: async <O,>(name: string, input: unknown): Promise<O> => {
      const result = await action<O>(name, input)
      session.lock()
      return result
    },
  }
  const progress: number[] = []
  try {
    await expect(importVaultItems({
      api, vault: { id: 'v', version: 7, keyVersion: 1 }, key: () => session.vault(local.vaultId, 1),
      items: parsed(91), existing: new Set(), seal: () => '{}', onProgress: (done) => progress.push(done),
    })).rejects.toThrow('Vault is locked')
    expect(calls.map((call) => call.input.items.length)).toEqual([90])
    expect(progress).toEqual([90])
  } finally {
    session.lock()
  }
})

it('defaults one personal source and requires explicit choices for shared sources', () => {
  const sources = [{ name: 'Employee', personal: true, shared: false }, { name: 'Servers', personal: false, shared: true }, { name: 'Family', personal: false, shared: true }, { name: 'Me', personal: true, shared: false }]
  const targets = [{ id: 'p', name: 'Me', personal: true }, { id: 's', name: 'Servers', personal: false }, { id: 'other', name: 'Servers', personal: false }]
  expect(defaultTargets(sources, targets)).toEqual(['p', '', '', ''])
  expect(defaultTargets(sources, [])).toEqual(['', '', '', ''])
  expect(defaultTargets(sources.slice(1, 2), targets)).toEqual([''])
  const inferred = [{ personal: true, shared: true }, { personal: true, shared: false }]
  expect(defaultTargets(inferred, targets)).toEqual(['', 'p'])
})

it('offers only writable, non-rotating destinations', () => {
  const vault = { owner: 'owner', editors: ['editor'], viewers: ['viewer'], rotationRequired: false }
  expect(canImportInto(vault, 'owner')).toBe(true)
  expect(canImportInto(vault, 'editor')).toBe(true)
  expect(canImportInto(vault, 'viewer')).toBe(false)
  expect(canImportInto({ ...vault, rotationRequired: true }, 'editor')).toBe(false)
})

it('reuses the exact request after a lost creation response, then keeps the created destination', async () => {
  let prepared = 0, sends = 0, active = true
  const created = new Map<string, { keyId: string; cipher: string }>()
  const prepare = async () => { prepared++; return { keyId: crypto.randomUUID(), cipher: 'mock ciphertext' } }
  const attempt = retryDestination(prepare, async (input) => {
    const prior = created.get(input.keyId)
    if (prior) expect(input).toBe(prior)
    else created.set(input.keyId, input)
    if (++sends === 1) throw new Error('test: response lost')
    return 'new destination'
  }, () => active)
  await expect(attempt()).rejects.toThrow('response lost')
  await expect(attempt()).resolves.toBe('new destination')
  await expect(attempt()).resolves.toBe('new destination')
  active = false
  await expect(attempt()).rejects.toThrow('Vault is locked')
  expect([prepared, sends, created.size]).toEqual([1, 2, 1])
})

it('deduplicates within an export and counts only rows the server actually inserted', async () => {
  const key = await vaultKey(), items = parsed(2)
  const { action, calls } = fakeApi()
  const api = { action: async <O,>(name: string, input: unknown): Promise<O> => {
    const request = input as { items: unknown[] }
    expect(request.items).toHaveLength(2)
    const result = await action<Record<string, unknown>>(name, { ...request, items: request.items.slice(1) })
    return { ...result, inTrash: 1 } as O
  } }
  const counts: number[] = []
  const result = await importVaultItems({
    api,
    vault: { id: 'v', version: 7, keyVersion: 1 }, key: () => key,
    items: [...items, items[1]!], existing: new Set(), seal: () => '{}',
    onProgress: (done) => counts.push(done),
  })
  expect(result).toEqual({ imported: 1, alreadyThere: 1, inTrash: 1, version: 8 })
  expect(calls[0]?.input.items).toHaveLength(1)
  expect(counts).toEqual([2])
})
