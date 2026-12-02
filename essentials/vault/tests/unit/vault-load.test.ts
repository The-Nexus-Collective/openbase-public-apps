import { expect, it, vi } from 'vitest'
import { VaultLoad } from '../../src/vault-load'

it('refreshes the selected vault for sharing updates without resetting the editor', () => {
  const load = new VaultLoad()
  let draft = ''
  const reset = vi.fn(() => { draft = '' })
  load.select('work', reset)
  draft = 'unsaved note'
  const first = load.refresh('work')
  expect(first?.()).toBe(true)
  expect(load.refresh('personal')).toBeNull()
  expect(first?.()).toBe(true)
  const next = load.refresh('work')
  expect(next?.()).toBe(true)
  expect(first?.()).toBe(false)
  expect(draft).toBe('unsaved note')
  expect(reset).toHaveBeenCalledTimes(1)
})

it('only resets on navigation or when access is removed and discards late loads', () => {
  const load = new VaultLoad()
  const reset = vi.fn()
  load.select('work', reset)
  const work = load.refresh('work')
  load.select('work', reset)
  expect(work?.()).toBe(true)
  load.select('personal', reset)
  expect(work?.()).toBe(false)
  const personal = load.refresh('personal')
  expect(personal?.()).toBe(true)
  load.select(null, reset)
  expect(personal?.()).toBe(false)
  expect(load.refresh('personal')).toBeNull()
  expect(reset).toHaveBeenCalledTimes(3)
})
