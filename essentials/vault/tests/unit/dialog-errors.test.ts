import { expect, test } from 'vitest'
import { DialogAttempts, type VaultDialog } from '../../src/dialog-errors'

const scopes = ['editor', 'delete', 'move', 'share', 'rotate'] as const satisfies readonly VaultDialog[]

test.each(scopes)('a dismissed %s dialog cannot publish the result of its former request', (scope) => {
  const attempts = new DialogAttempts()
  const pending = attempts.begin(scope)
  expect(pending()).toBe(true)
  attempts.close(scope)
  const reopened = attempts.begin(scope)
  expect(pending()).toBe(false)
  expect(reopened()).toBe(true)
})

test('child and parent dialogs can track independent operations', () => {
  const attempts = new DialogAttempts()
  const share = attempts.begin('share'), remove = attempts.begin('remove')
  attempts.close('remove')
  expect(share()).toBe(true)
  expect(remove()).toBe(false)
  attempts.reset()
  expect(share()).toBe(false)
})
