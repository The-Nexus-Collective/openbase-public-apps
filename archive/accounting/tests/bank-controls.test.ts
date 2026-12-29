import { expect, it } from 'vitest'
import type { CustomerInvoice, Period } from '../openbase.app'
import { line, match, reconcile, split, totals, undo } from './bank-support'
import { approveSale, collect, postSale, sale, sales } from './sales-support'
import { admin, close, operator, pln, report, reviewer, setup } from './support'

it('[S36] a failed last match cannot leave the first half or the bank movement behind', async () => {
  const { scope } = await setup('Bad batch')
  const { left, b, right } = await split(scope)
  const before = await report(scope)
  await expect(reconcile(scope, [left, match('right', b, '50.01')])).rejects.toMatchObject({ status: 400 })
  expect(await report(scope)).toEqual(before)
  await reconcile(scope, [left, right])
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '0.00' })
})

it('competing requests cannot spend more than the movement', async () => {
  const { scope } = await setup('Movement race')
  const { selection } = await sale(scope)
  const results = await Promise.allSettled([
    reconcile(scope, [match('first', selection, '60')]),
    reconcile(scope, [match('second', selection, '60')]),
  ])
  expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(1)
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '-40.00', customer: '186.00' })
})

it('a simultaneous retry produces one movement and one allocation', async () => {
  const { scope } = await setup('Same request')
  const { selection } = await sale(scope)
  const batch = [match('one', selection)]
  const pair = await Promise.all([reconcile(scope, batch), reconcile(scope, batch)])
  expect(pair.map(r => r.replay).sort()).toEqual([false, true])
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '-50.00', customer: '196.00' })
})

it('a different account cannot spend the same remaining invoice balance twice', async () => {
  const { scope } = await setup('Invoice race')
  const { selection } = await sale(scope)
  const matches = [match('same', selection, '200')]
  const pair = await Promise.allSettled([
    reconcile(scope, matches, line('200'), 'checking'),
    reconcile(scope, matches, line('200'), 'savings'),
  ])
  expect(pair.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  expect(await totals(scope)).toMatchObject({ bank: '200.00', customer: '46.00' })
})

it('the same provider ID and allocation ID are independent on two bank accounts', async () => {
  const { scope } = await setup('Two accounts')
  const { selection } = await sale(scope)
  const matches = [match('same', selection, '100')]
  await reconcile(scope, matches, line(), 'checking')
  await reconcile(scope, matches, line(), 'savings')
  expect(await totals(scope)).toMatchObject({ bank: '200.00', customer: '46.00' })
})

it('company isolation applies both to invoice selection and the provider key', async () => {
  const first = (await setup('Company One')).scope
  const second = (await setup('Company Two')).scope
  const a = (await sale(first)).selection
  const b = (await sale(second)).selection
  await reconcile(first, [match('same', a)])
  await expect(reconcile(second, [match('same', a)])).rejects.toMatchObject({ status: 403 })
  await reconcile(second, [match('same', b)])
  expect(await totals(first)).toMatchObject({ bank: '100.00', customer: '196.00' })
  expect(await totals(second)).toMatchObject({ bank: '100.00', customer: '196.00' })
})

it('[S39] an account cannot reuse a provider movement in another month', async () => {
  const { scope } = await setup('Provider months')
  const { selection } = await sale(scope)
  await reconcile(scope, [match('one', selection)])
  const feb = await admin.action<Period>('openPeriod', { book: scope.book, month: '2026-02' })
  const next = { book: scope.book, period: feb.id }
  const doc = await admin.action<CustomerInvoice>('registerInvoice', {
    ...next, reference: 'Feb', buyer: 'Buyer A', day: '2026-02-01', net: pln('100'), vat: pln('0'),
  })
  const target = { ...next, invoice: doc.id }
  await approveSale(target)
  await postSale(target)
  await expect(reconcile(next, [match('two', target)], { ...line(), day: '2026-02-08' })).rejects.toMatchObject({ status: 409 })
  expect((await sales(next)).rows[0]?.outstanding).toBe('100.00')
})

it('[S37] closing during a split leaves exact retries safe and refuses both new matches and corrections', async () => {
  const { scope } = await setup('Closed split')
  const { selection } = await sale(scope)
  const first = match('one', selection)
  await reconcile(scope, [first])
  await close(scope, (await report(scope)).period.version)
  expect((await reconcile(scope, [first])).replay).toBe(true)
  await expect(reconcile(scope, [match('two', selection)])).rejects.toMatchObject({ status: 409 })
  await expect(reconcile(scope, [undo('undo', 'one')])).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00', clearing: '-50.00' })
})

it('a closed month also blocks a link with no financial lines', async () => {
  const { scope } = await setup('Closed link')
  const { selection } = await sale(scope)
  await collect(selection, '100', 'Received')
  await close(scope, (await report(scope)).period.version)
  await expect(reconcile(scope, [match('link', selection, '100', 'received')])).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00' })
})

it('a reviewer cannot post and an accountant cannot perform an owner correction', async () => {
  const { scope } = await setup('Bank permissions', true)
  const { selection } = await sale(scope)
  const batch = [match('one', selection)]
  await expect(reconcile(scope, batch, line(), 'primary', reviewer)).rejects.toMatchObject({ status: 403 })
  await reconcile(scope, batch, line(), 'primary', operator)
  await expect(reconcile(scope, [undo('undo', 'one')], line(), 'primary', operator)).rejects.toMatchObject({ status: 403 })
  await expect(operator.collection('bankKeys').list()).rejects.toMatchObject({ status: 403 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00', customer: '196.00' })
})

it('an existing receipt requires an explicit match and cannot be claimed by two lines', async () => {
  const { scope } = await setup('Claim receipt')
  const { selection } = await sale(scope)
  await collect(selection, '100', 'Prior')
  await expect(reconcile(scope, [match('one', selection, '100')])).rejects.toMatchObject({ status: 409 })
  await reconcile(scope, [match('one', selection, '100', 'prior')])
  await expect(reconcile(scope, [match('two', selection, '100', 'prior')], line('100', 'another'))).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00', customer: '146.00' })
})

it('a posted receipt is bound to the exact account and movement ID', async () => {
  const { scope } = await setup('Explicit bank')
  const { selection } = await sale(scope)
  const input = { ...selection, day: line().day, bankAccount: 'savings', movementId: 'original-1', reference: 'P', amount: pln('100') }
  const paid = await admin.action<{ allocationId: string }>('allocatePayment', input)
  const batch = [match('link', selection, '100', paid.allocationId)]
  await expect(reconcile(scope, batch)).rejects.toMatchObject({ status: 409 })
  expect((await reconcile(scope, batch, line(), 'savings')).movementId).toBe(input.movementId)
  await expect(reconcile(scope, [match('new', selection)], line('100', 'original-1'), 'savings')).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00', customer: '146.00' })
})

it('a changed statement or allocation cannot replay under the same ID', async () => {
  const { scope } = await setup('Changed retry')
  const { selection } = await sale(scope)
  const batch = [match('one', selection)]
  await reconcile(scope, batch)
  await expect(reconcile(scope, batch, line('101'))).rejects.toMatchObject({ status: 409 })
  await expect(reconcile(scope, [match('one', selection, '49')])).rejects.toMatchObject({ status: 409 })
  await expect(reconcile(scope, batch, line('100', 'other'))).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.00', customer: '196.00' })
})
