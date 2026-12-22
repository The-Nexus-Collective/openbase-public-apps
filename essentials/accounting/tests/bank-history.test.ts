import { expect, it } from 'vitest'
import type { BankDecision } from '../openbase.app'
import { line, match, reconcile, totals, undo } from './bank-support'
import { collect, sale, sales } from './sales-support'
import { access, admin, pln, report, reverse, reviewer, setup } from './support'

it('[S38] a reviewer can follow a correction through both history pages until access is revoked', async () => {
  const { scope, company } = await setup('History', true)
  const { selection } = await sale(scope)
  await reconcile(scope, [match('a', selection), match('b', selection)])
  await reconcile(scope, [undo('correct', 'a'), match('replacement', selection)])
  const history = (offset: number) => reviewer.action<{ rows: BankDecision[]; more: boolean; size: number }>('receiptHistory', {
    ...scope, bankAccount: 'primary', lineId: line().id, offset,
  })
  const first = await history(0)
  expect(first.more).toBe(true)
  expect(first.rows.map(row => [row.sequence, row.decisionId])).toEqual([[1, 'a'], [2, 'b'], [3, 'correct']])
  expect(first.rows[2]).toMatchObject({ kind: 'reversal', matchId: 'a', allocationId: 'a', reason: 'Wrong invoice' })
  expect((await history(first.size)).rows).toMatchObject([{ sequence: 4, decisionId: 'replacement', kind: 'allocation' }])
  await access(company, [], [])
  await expect(history(0)).rejects.toMatchObject({ status: 403 })
})

it('a bank movement has one cash line and cannot be reversed as a manual payment', async () => {
  const { scope } = await setup('Cash immutable')
  const { selection } = await sale(scope)
  await reconcile(scope, [match('one', selection)])
  const first = await report(scope)
  const second = await report(scope, admin, first.size)
  const cash = [...first.journal, ...second.journal].filter(l => l.account === 'bank')
  expect(cash).toHaveLength(1)
  expect(cash[0]).toMatchObject({ movementId: line().id, bankAccount: 'primary', amount: pln('100.00') })
  await expect(reverse(scope, cash[0]!.operation)).rejects.toMatchObject({ status: 409 })
  await expect(reconcile(scope, [match('two', selection, '50.01')])).rejects.toMatchObject({ status: 400 })
  expect(await report(scope)).toEqual(first)
})

it('a previously reversed allocation cannot reopen credit a second time', async () => {
  const { scope } = await setup('Double undo')
  const { selection } = await sale(scope)
  await reconcile(scope, [match('one', selection)])
  await reconcile(scope, [undo('undo', 'one')])
  await reconcile(scope, [match('two', selection)])
  await expect(reconcile(scope, [undo('again', 'one')])).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '-50.00', customer: '196.00' })
})

it('a manual posting cannot use a provider alias already linked to a different movement', async () => {
  const { scope } = await setup('Provider alias')
  const { selection } = await sale(scope)
  await collect(selection, '100', 'Original')
  await reconcile(scope, [match('link', selection, '100', 'original')])
  await expect(admin.action('allocatePayment', {
    ...selection, day: line().day, reference: 'Statement', amount: line().amount, bankAccount: 'primary', movementId: line().id,
  })).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00', customer: '146.00' })
})

it('legacy or reversed receipts cannot be selected by a similar name, different amount or stale operation', async () => {
  const { scope } = await setup('Stale receipt')
  const { selection } = await sale(scope)
  const receipt = await collect(selection, '100', 'Original')
  const batch = [match('link', selection, '100', 'original')]
  await expect(reconcile(scope, batch, { ...line(), party: 'Buyer B' })).rejects.toMatchObject({ status: 400 })
  await expect(reconcile(scope, batch, line('101'))).rejects.toMatchObject({ status: 409 })
  await reverse(scope, receipt.operation)
  await expect(reconcile(scope, batch)).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '0.00', customer: '246.00' })
})

it('multiple matches to one invoice share its residual including prior receipts', async () => {
  const { scope } = await setup('Residual')
  const { selection } = await sale(scope)
  await collect(selection, '146.01', 'Original')
  await expect(reconcile(scope, [match('a', selection), match('b', selection)])).rejects.toMatchObject({ status: 400 })
  expect((await sales(scope)).rows[0]?.outstanding).toBe('99.99')
  expect(await totals(scope)).toMatchObject({ bank: '146.01' })
})

it('neither a foreign amount nor nested account or line substitution is trusted', async () => {
  const { scope } = await setup('Foreign match')
  const { selection } = await sale(scope)
  const m = match('one', selection)
  const before = await report(scope)
  await expect(reconcile(scope, [{ ...m, bankAccount: 'wrong' }])).rejects.toMatchObject({ status: 400 })
  await expect(reconcile(scope, [{ ...m, lineId: 'wrong' }])).rejects.toMatchObject({ status: 400 })
  await expect(reconcile(scope, [m], { ...line(), amount: { currency: 'EUR', amount: '100' } })).rejects.toMatchObject({ status: 400 })
  await expect(reconcile(scope, [{ ...m, amount: { currency: 'EUR', amount: '50' } }])).rejects.toMatchObject({ status: 400 })
  expect(await report(scope)).toEqual(before)
})

it('the largest atomic match batch fits the native limit and an extra match is refused intact', async () => {
  const { scope } = await setup('Maximum batch')
  const { selection } = await sale(scope)
  const batch = Array.from({ length: 6 }, (_, index) => match('share-' + index, selection, '10'))
  const before = await report(scope)
  await expect(reconcile(scope, [...batch, match('extra', selection, '10')])).rejects.toMatchObject({ status: 400 })
  expect(await report(scope)).toEqual(before)
  const result = await reconcile(scope, batch)
  expect(result.unallocated.amount).toBe('40.00')
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '-40.00', customer: '186.00' })
})

it('a direct movement and both possible delivery orders share the same bank key', async () => {
  const { scope } = await setup('Delivery order')
  const { selection } = await sale(scope)
  const payment = { ...selection, day: line().day, reference: 'R', amount: line().amount, bankAccount: 'primary', movementId: line().id }
  await reconcile(scope, [match('one', selection)])
  await expect(admin.action('allocatePayment', payment)).rejects.toMatchObject({ status: 409 })
  const other = { ...payment, movementId: 'other', reference: 'Other' }
  const receipt = await admin.action<{ allocationId: string }>('allocatePayment', other)
  const link = [match('link', selection, '100', receipt.allocationId)]
  await reconcile(scope, link, line('100', 'other'))
  expect(await admin.action('allocatePayment', other)).toMatchObject({ replay: true })
  expect(await totals(scope)).toMatchObject({ bank: '200.00', clearing: '-50.00', customer: '96.00' })
})
