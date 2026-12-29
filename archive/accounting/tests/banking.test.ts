import { expect, it } from 'vitest'
import { line, match, reconcile, split, totals, undo } from './bank-support'
import { collect, sale, sales } from './sales-support'
import { admin, pln, report, reverse, setup } from './support'

it('[S33] links a posted PLN 100.01 receipt without a second bank or customer entry', async () => {
  const { scope } = await setup('Prior receipt')
  const { selection } = await sale(scope)
  const prior = await collect(selection, '100.01', 'Original')
  const statement = line('100.01', 'provider-101')
  const link = { ...match('link-1', selection, '100.01'), receiptOperation: prior.operation }
  const before = await report(scope)
  const saved = await reconcile(scope, [link], statement)
  expect(saved).toMatchObject({ replay: false, unallocated: pln('0.00') })
  expect((await reconcile(scope, [link], statement)).replay).toBe(true)
  const after = await report(scope)
  expect(after.journal).toEqual(before.journal)
  expect(after.reconciled).toEqual([prior.operation])
  expect(await totals(scope)).toMatchObject({ bank: '100.01', customer: '145.99' })
})

it('[S34] splits a single PLN 100 debit between two invoices with independent allocation IDs', async () => {
  const { scope } = await setup('Split receipt')
  const { left, right } = await split(scope)
  const result = await reconcile(scope, [left, right])
  expect(result.unallocated.amount).toBe('0.00')
  expect((await reconcile(scope, [left, right])).replay).toBe(true)
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '0.00', customer: '392.00' })
  expect((await sales(scope)).rows.map(r => r.paid)).toEqual(['50.00', '50.00'])
})

it('[S35] resumes a split after an interruption without posting cash again', async () => {
  const { scope } = await setup('Interrupted')
  const { left, right } = await split(scope)
  expect((await reconcile(scope, [left])).unallocated).toEqual(pln('50.00'))
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '-50.00' })
  expect((await reconcile(scope, [left, right])).unallocated.amount).toBe('0.00')
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '0.00' })
})

it('reverses and replaces one share of a split without moving cash', async () => {
  const { scope } = await setup('Correct split')
  const { left, right, b } = await split(scope)
  await reconcile(scope, [left, right])
  const correction = [undo('undo-left', left.id), match('moved', b)]
  await reconcile(scope, correction)
  expect((await reconcile(scope, correction)).replay).toBe(true)
  expect((await reconcile(scope, [left, right])).replay).toBe(true)
  expect((await sales(scope)).rows.map(r => r.paid).sort()).toEqual(['0.00', '100.00'])
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '0.00' })
})

it('undoing a prior receipt allocation reopens the invoice and keeps cash in clearing', async () => {
  const { scope } = await setup('Correct link')
  const { selection } = await sale(scope)
  const receipt = await collect(selection, '100', 'Original')
  await reconcile(scope, [match('link', selection, '100', 'original')])
  await expect(reverse(scope, receipt.operation)).rejects.toMatchObject({ status: 409 })
  await reconcile(scope, [undo('undo', 'link')])
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '-100.00', customer: '246.00' })
  await reconcile(scope, [match('replacement', selection, '100')])
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '0.00', customer: '146.00' })
  await expect(admin.collection('bankDecisions').list()).rejects.toMatchObject({ status: 403 })
})
