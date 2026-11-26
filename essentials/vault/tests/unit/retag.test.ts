import { expect, it } from 'vitest'
import { EMPTY } from '../../src/item'
import { affected, retag, type RetagRow } from '../../src/retag'
import type { VaultKey } from '../../src/crypto/vault'

const vault = (id: string, owner = 'me', extra = {}) => ({ id, version: 4, keyId: `k-${id}`, keyVersion: 1, owner, editors: [] as string[], ...extra })
const row = (v: RetagRow['vault'], n: number, tags: string[]): RetagRow => ({ vault: v, record: { id: `${v.id}-${n}`, keyId: `key-${v.id}-${n}`, version: 2, keyVersion: 1 }, content: { ...EMPTY, title: `Item ${n}`, tags } })

function fakeApi(fail?: string) {
  const calls: Array<{ vault: string; expectedVersion: number; items: Array<{ id: string; keyId: string; expectedItemVersion: number; payload: string }> }> = []
  const versions = new Map<string, number>()
  return {
    calls,
    action: async <O,>(name: string, input: any): Promise<O> => {
      expect(name).toBe('updateItems')
      if (fail && input.vault === fail) throw new Error('The vault changed. Refresh and try again.')
      calls.push(input)
      const version = (versions.get(input.vault) ?? input.expectedVersion) + 1
      versions.set(input.vault, version)
      return { results: [{ id: input.vault, version }, ...input.items.map((r: any) => ({ id: r.id, version: r.expectedItemVersion + 1 }))] } as O
    },
  }
}
const run = (api: ReturnType<typeof fakeApi>, rows: RetagRow[], change: Parameters<typeof retag>[0]['change']) => {
  const progress: number[] = []
  const sealed: Array<{ tags: string[]; revision: number }> = []
  const result = retag({ api, rows, change, me: 'me', key: () => ({}) as VaultKey, seal: (_key, content, context) => { sealed.push({ tags: content.tags, revision: context.revision }); return JSON.stringify(content.tags) }, onProgress: (done) => progress.push(done) })
  return result.then((r) => ({ ...r, progress, sealed }))
}

it('renames a tag and its nested tags in atomic batches per vault, chaining the vault version', async () => {
  const personal = vault('p'), team = vault('t', 'owner', { editors: ['me'] })
  const rows = [...Array.from({ length: 95 }, (_, n) => row(personal, n, [n % 2 ? 'work' : 'Work/Code', 'dev'])), row(personal, 99, ['Workshop']), row(team, 1, ['WORK'])]
  const api = fakeApi()
  const result = await run(api, rows, { kind: 'rename', from: 'work', to: 'Job' })
  expect(result).toMatchObject({ changed: 96, skipped: [], failed: '' })
  expect(api.calls.map((c) => [c.vault, c.expectedVersion, c.items.length])).toEqual([['p', 4, 90], ['p', 5, 5], ['t', 4, 1]])
  expect(result.sealed[0]).toEqual({ tags: ['Job/Code', 'dev'], revision: 3 })
  expect(result.sealed[1]!.tags).toEqual(['Job', 'dev'])
  expect(api.calls[0]!.items[0]).toMatchObject({ id: 'p-0', keyId: 'key-p-0', expectedItemVersion: 2 })
  expect(result.progress).toEqual([90, 95, 96])
})

it('deletes a tag, skips items in vaults the person cannot edit and names them', async () => {
  const mine = vault('p'), viewed = vault('v', 'owner'), frozen = vault('f', 'me', { rotationRequired: true })
  const rows = [row(mine, 1, ['work/x', 'dev']), row(viewed, 2, ['work']), row(frozen, 3, ['Work']), row(mine, 4, ['home'])]
  const api = fakeApi()
  const result = await run(api, rows, { kind: 'delete', tag: 'Work' })
  expect(result).toMatchObject({ changed: 1, skipped: ['Item 2', 'Item 3'], failed: '' })
  expect(result.sealed).toEqual([{ tags: ['dev'], revision: 3 }])
})

it('stops a vault on a refused batch, keeps the others and finds the rest when run again', async () => {
  const a = vault('a'), b = vault('b')
  const rows = [row(a, 1, ['old']), row(b, 2, ['old'])]
  const result = await run(fakeApi('a'), rows, { kind: 'rename', from: 'old', to: 'new' })
  expect(result).toMatchObject({ changed: 1, failed: 'The vault changed. Refresh and try again.' })
  const after = [row(a, 1, ['old']), row(b, 2, ['new'])]
  expect(affected(after, { kind: 'rename', from: 'old', to: 'new' }).map((r) => r.record.id)).toEqual(['a-1'])
})

it('writes only the items whose tags change', async () => {
  const api = fakeApi()
  const result = await run(api, [row(vault('p'), 1, ['work']), row(vault('p'), 2, ['Work'])], { kind: 'rename', from: 'work', to: 'Work' })
  expect(result.changed).toBe(1)
  const none = await run(api, [row(vault('p'), 1, ['home'])], { kind: 'delete', tag: 'work' })
  expect(none.changed).toBe(0)
  expect(api.calls).toHaveLength(1)
})
