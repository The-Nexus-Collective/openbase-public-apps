import { OpenBaseError } from '@openbase/app-sdk'
import { expect, test, vi } from 'vitest'
import { keepCurrentMetadata, saveRevision } from '../../src/edit-conflict'
import { EMPTY } from '../../src/item'

const record = (version: number) => ({ id: 'item', keyId: 'item-key', vault: 'vault', version })
const row = (version: number, title: string) => ({ record: record(version), content: { title } })
const vault = (version: number) => ({ version, keyVersion: 1 })
const conflict = () => new OpenBaseError(409, 'conflict', 'Another save changed the revision')

test('a concurrent save offers the current version without using the draft until explicitly confirmed', async () => {
  const draft = { title: 'What I typed' }
  const current = row(2, 'Other editor’s title')
  const refresh = vi.fn(async () => ({ vault: vault(4), current }))
  let stored = current.content
  const write = vi.fn(async (expected: ReturnType<typeof record>, target: ReturnType<typeof vault>) => {
    if (expected.version !== 2 || target.version !== 4) throw conflict()
    stored = draft
    return record(3)
  })

  const first = await saveRevision({ expected: record(1), known: row(1, 'Original'), vault: vault(3), active: () => true, refresh, write })
  expect(first).toEqual({ kind: 'conflict', current })
  expect(stored).toEqual({ title: 'Other editor’s title' })
  expect(draft.title).toBe('What I typed')
  expect(write).toHaveBeenCalledTimes(1)

  const kept = await saveRevision({ expected: current.record, known: current, vault: vault(4), active: () => true, refresh, write })
  expect(kept).toEqual({ kind: 'saved', record: record(3) })
  expect(stored).toBe(draft)
})

test('a newer revision must be reviewed again even after the user chose to save their draft', async () => {
  const newest = row(3, 'Another change')
  const refresh = vi.fn(async () => ({ current: newest, vault: vault(5) }))
  const write = vi.fn(async () => { throw conflict() })
  const common = { expected: record(2), vault: vault(4), active: () => true, refresh, write }

  expect(await saveRevision({ ...common, known: newest })).toEqual({ kind: 'conflict', current: newest })
  expect(write).not.toHaveBeenCalled()

  expect(await saveRevision({ ...common, known: row(2, 'Reviewed') })).toEqual({ kind: 'conflict', current: newest })
  expect(write).toHaveBeenCalledTimes(1)
})

test('an unrelated vault update can be retried once without changing the item revision', async () => {
  const initial = row(2, 'Original')
  const refresh = vi.fn(async () => ({ vault: vault(4), current: initial }))
  const write = vi.fn()
    .mockRejectedValueOnce(conflict())
    .mockResolvedValueOnce(record(3))
  const result = await saveRevision({ expected: initial.record, known: initial, vault: vault(3), active: () => true, refresh, write })
  expect(result.kind).toBe('saved')
  expect(write.mock.calls).toEqual([[record(2), vault(3)], [record(2), vault(4)]])
})

test('no retry uses a missing, damaged or different item under the old identity', async () => {
  for (const current of [undefined, { ...row(2, 'Unavailable'), damaged: true as const }, { ...row(2, 'Different item'), record: { ...record(2), keyId: 'different' } }]) {
    const write = vi.fn(async () => { throw conflict() })
    expect(await saveRevision({
      expected: record(1), known: row(1, 'Original'), vault: vault(3), active: () => true,
      write, refresh: async () => ({ vault: vault(4), current }),
    })).toEqual({ kind: 'unavailable' })
    expect(write).toHaveBeenCalledTimes(1)
  }
})

test('switching away or locking during refresh drops the result without retrying', async () => {
  let active = true
  const write = vi.fn(async () => { throw conflict() })
  expect(await saveRevision({
    expected: record(1), known: row(1, 'Original'), vault: vault(3), active: () => active, write,
    refresh: async () => { active = false; return { vault: vault(4), current: row(1, 'Original') } },
  })).toEqual({ kind: 'cancelled' })
  expect(write).toHaveBeenCalledTimes(1)
})

test('keeping my draft does not undo the current archive, ignored-alert, or passkey state', () => {
  const samplePasskey = { v: 1, rpId: 'example.invalid', credentialId: 'unit-test', userHandle: 'unit-test', userName: '', userDisplayName: '', algorithm: -7, privateKey: 'not-a-key', created: 0 }
  const draft = { ...EMPTY, title: 'Edited title', passkey: samplePasskey, ignoredAlerts: ['old'] }
  const current = { ...EMPTY, title: 'Other title', ignoredAlerts: ['new'], archived: true as const }
  const combined = keepCurrentMetadata(draft, current)
  expect(combined.title).toBe('Edited title')
  expect(combined).not.toHaveProperty('passkey')
  expect(combined.archived).toBe(true)
  expect(combined.ignoredAlerts).toEqual(['new'])
  expect(keepCurrentMetadata({ ...EMPTY, kind: 'note' }, { ...current, passkey: samplePasskey })).toMatchObject({ kind: 'login', passkey: samplePasskey })
})
