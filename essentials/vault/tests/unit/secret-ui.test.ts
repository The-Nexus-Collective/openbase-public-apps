import { expect, it } from 'vitest'
import { DEFAULT_OPTIONS, quickPasswordRecipe, recipeOf } from '../../src/generator'
import { EMPTY } from '../../src/item'
import { fieldStillPresent, historyFactors, isPrivateField, isRevealed, toggledReveal } from '../../src/secret-ui'

it('uses a random password instead of a remembered PIN for quick generation', () => {
  expect(quickPasswordRecipe({ ...DEFAULT_OPTIONS, kind: 'pin', pinLength: 4 })).toEqual(recipeOf(DEFAULT_OPTIONS))
  expect(quickPasswordRecipe({ ...DEFAULT_OPTIONS, kind: 'memorable', words: 5 })).toMatchObject({ kind: 'memorable', words: 5 })
})

it('keeps reveals scoped to the unchanged snapshot rather than the next field at an index', () => {
  const snapshot = {}, afterReorder = {}, afterRefresh = {}
  const open = toggledReveal(null, snapshot, 'field-0-0')
  expect(isRevealed(open, snapshot, 'field-0-0')).toBe(true)
  expect(isRevealed(open, snapshot, 'field-0-1')).toBe(false)
  expect(isRevealed(open, afterReorder, 'field-0-0')).toBe(false)
  expect(isRevealed(open, afterRefresh, 'field-0-0')).toBe(false)
  expect(isRevealed(toggledReveal(open, snapshot, 'field-0-0'), snapshot, 'field-0-0')).toBe(false)
})

it('allows replacing a hidden field only while the original field still occupies the target', () => {
  const key = { label: 'Private key', value: 'synthetic private material', concealed: true, kind: 'multiline' }
  const other = { label: 'Public key', value: 'test public value', concealed: false, kind: 'multiline' }
  const target = { section: 0, index: 0, field: key }
  expect(isPrivateField(key)).toBe(true)
  expect(isPrivateField({ ...key, concealed: false, id: 'private_key' })).toBe(true)
  expect(isPrivateField(other)).toBe(false)
  expect(fieldStillPresent([{ title: 'SSH', fields: [key, other] }], target)).toBe(true)
  expect(fieldStillPresent([{ title: 'SSH', fields: [other, key] }], target)).toBe(false)
  expect(fieldStillPresent([{ title: 'SSH', fields: [{ ...key }] }], target)).toBe(false)
})

it('summarizes saved one-time codes and passkeys without including credential material', () => {
  const passkey = { v: 1, rpId: 'site.example', userDisplayName: 'Sample account', userName: 'sample',
    credentialId: 'synthetic-id', userHandle: 'synthetic-handle', algorithm: -7, privateKey: 'not-rendered', created: 0 }
  expect(historyFactors({ ...EMPTY, totp: 'synthetic-seed', passkey })).toEqual({
    oneTimePassword: true, passkey: { site: 'site.example', account: 'Sample account' },
  })
  expect(historyFactors(EMPTY)).toEqual({ oneTimePassword: false, passkey: null })
})
