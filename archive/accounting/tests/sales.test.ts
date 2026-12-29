import { fakeHolder, TEST_PAGE_SIZE } from '@openbase/app-sdk/testing'
import { expect, it } from 'vitest'
import type { CustomerInvoice } from '../openbase.app'
import { approveSale, collect, draftSale, postSale, sale, sales } from './sales-support'
import { access, admin, close, operator, pln, report, reverse, reviewer, setup } from './support'

it('[S25] an approved sale posts three balanced PLN lines exactly once', async () => {
  const { scope } = await setup('Sale', true)
  const invoice = await draftSale(scope, 'Sale', operator)
  const selection = { ...scope, invoice: invoice.id }
  expect((await sales(scope)).rows[0]?.status).toBe('draft')
  await approveSale(selection, operator)
  expect((await sales(scope)).rows[0]?.status).toBe('approved')
  await postSale(selection, operator)
  expect((await postSale(selection)).replay).toBe(true)
  const result = await report(scope)
  expect(result.journal.map(r => [r.account, r.amount.amount]).sort()).toEqual([
    ['customer', '246.00'], ['outputVAT', '-46.00'], ['revenue', '-200.00'],
  ])
  expect(result.journal.every(r => r.invoice === invoice.id)).toBe(true)
  expect((await sales(scope)).rows[0]).toMatchObject({ status: 'posted', outstanding: '246.00' })
})

it('[S26] a draft cannot be posted or paid before approval and posting', async () => {
  const { scope } = await setup('Approval')
  const selection = { ...scope, invoice: (await draftSale(scope)).id }
  await expect(postSale(selection)).rejects.toMatchObject({ code: 'invalid' })
  await approveSale(selection)
  await expect(collect(selection, '1')).rejects.toMatchObject({ code: 'invalid' })
  expect((await report(scope)).journal).toEqual([])
})

it('[S27] reviewers see invoices but cannot register, approve, post or allocate', async () => {
  const { scope } = await setup('Review', true)
  const { selection } = await sale(scope)
  expect((await sales(scope, reviewer)).rows[0]?.outstanding).toBe('246.00')
  const denied = { status: 403 }
  await expect(draftSale(scope, 'Second', reviewer)).rejects.toMatchObject(denied)
  await expect(approveSale(selection, reviewer)).rejects.toMatchObject(denied)
  await expect(postSale(selection, reviewer)).rejects.toMatchObject(denied)
  await expect(collect(selection, '12', 'P', reviewer)).rejects.toMatchObject(denied)
  await expect(reviewer.collection('invoices').list()).rejects.toMatchObject(denied)
  await expect(admin.collection('invoiceApprovals').insert(selection)).rejects.toMatchObject(denied)
})

it('[S28] partial and final receipts settle the exact balance and survive retries after settlement', async () => {
  const { scope } = await setup('Partial')
  const { selection } = await sale(scope)
  await collect(selection, '100.01', 'Receipt A')
  expect((await sales(scope)).rows[0]).toMatchObject({ status: 'partial', paid: '100.01', outstanding: '145.99' })
  await collect(selection, '145.99', 'Receipt B')
  const before = await report(scope)
  expect((await collect(selection, '100.01', 'Receipt A')).replay).toBe(true)
  expect((await postSale(selection)).replay).toBe(true)
  expect((await sales(scope)).rows[0]).toMatchObject({ status: 'settled', paid: '246.00', outstanding: '0.00' })
  expect(await report(scope)).toEqual(before)
})

it('[S29] a one-grosz overpayment leaves all financial records unchanged', async () => {
  const { scope } = await setup('Excess')
  const { selection } = await sale(scope)
  await collect(selection, '100.01')
  const before = await report(scope)
  await expect(collect(selection, '146', 'Second')).rejects.toMatchObject({ code: 'invalid' })
  expect(await report(scope)).toEqual(before)
})

it('[S30] reverse the receipt first, restore the balance and then reverse the sale', async () => {
  const { scope } = await setup('Reverse')
  const { selection, operation } = await sale(scope)
  const payment = await collect(selection, '246')
  await expect(reverse(scope, operation)).rejects.toMatchObject({ code: 'invalid' })
  await reverse(scope, payment.operation)
  expect((await sales(scope)).rows[0]).toMatchObject({ status: 'posted', outstanding: '246.00' })
  await reverse(scope, operation)
  expect((await sales(scope)).rows[0]).toMatchObject({ status: 'reversed', outstanding: '0.00' })
  await expect(collect(selection, '1', 'Later')).rejects.toMatchObject({ code: 'invalid' })
  expect((await report(scope)).trial.every(row => row.closing === '0.00')).toBe(true)
})

it('[S31] company access and invoice ownership are checked independently', async () => {
  const a = await setup('Company A', true)
  const b = await setup('Company B')
  const { selection } = await sale(b.scope)
  const mixed = { ...a.scope, invoice: selection.invoice }
  await expect(sales(b.scope, reviewer)).rejects.toMatchObject({ status: 403 })
  await expect(approveSale(mixed)).rejects.toMatchObject({ status: 403 })
  await expect(postSale(mixed)).rejects.toMatchObject({ status: 403 })
  await expect(collect(mixed, '1')).rejects.toMatchObject({ status: 403 })
  expect((await sales(a.scope)).rows).toEqual([])
})

it('[S32] competing allocations cannot both consume the same outstanding amount', async () => {
  const { scope } = await setup('Competing')
  const { selection } = await sale(scope)
  const results = await Promise.allSettled([collect(selection, '200', 'A'), collect(selection, '200', 'B')])
  expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect((await sales(scope)).rows[0]?.outstanding).toBe('46.00')
})

it('one payment operation cannot be reused with a different amount or invoice', async () => {
  const { scope } = await setup('Payment reference')
  const a = await sale(scope, 'A')
  const b = await sale(scope, 'B')
  await collect(a.selection, '10')
  await expect(collect(a.selection, '11')).rejects.toMatchObject({ status: 409 })
  await expect(collect(b.selection, '10')).rejects.toMatchObject({ status: 409 })
  expect((await sales(scope)).rows.find(row => row.id === b.selection.invoice)?.outstanding).toBe('246.00')
})

it('closing blocks new sales, approval, posting and collection', async () => {
  const { scope } = await setup('Closed')
  const { selection } = await sale(scope, 'Posted')
  const approved = { ...scope, invoice: (await draftSale(scope, 'Approved')).id }
  await approveSale(approved)
  const draft = { ...scope, invoice: (await draftSale(scope, 'Draft')).id }
  await close(scope, (await report(scope)).period.version)
  await expect(draftSale(scope, 'New')).rejects.toMatchObject({ status: 409 })
  await expect(approveSale(draft)).rejects.toMatchObject({ status: 409 })
  await expect(postSale(approved)).rejects.toMatchObject({ status: 409 })
  await expect(collect(selection, '10')).rejects.toMatchObject({ status: 409 })
  expect((await sales(scope)).rows.find(row => row.id === selection.invoice)?.outstanding).toBe('246.00')
})

it('duplicate normalized sales references for one customer in one book are rejected', async () => {
  const { scope } = await setup('Numbers')
  await draftSale(scope, 'INV 1')
  await expect(draftSale(scope, ' inv  1 ')).rejects.toMatchObject({ status: 409 })
  expect((await sales(scope)).rows).toHaveLength(1)
})

it('a simultaneous retry of the full receipt records exactly one settlement', async () => {
  const { scope } = await setup('Double click', true)
  const { selection } = await sale(scope)
  const results = await Promise.all([collect(selection, '246'), collect(selection, '246.00', 'Collection', operator)])
  expect(results.map(r => r.replay).sort()).toEqual([false, true])
  expect((await sales(scope)).rows[0]).toMatchObject({ status: 'settled', paid: '246.00' })
  expect((await report(scope)).period.version).toBe(4)
})

it('removing the reviewer revokes access to customer names and balances', async () => {
  const { scope, company } = await setup('Removed reader', true)
  await sale(scope)
  expect((await sales(scope, reviewer)).rows[0]?.buyer).toBe('Buyer A')
  await access(company, [], [])
  await expect(sales(scope, reviewer)).rejects.toMatchObject({ status: 403 })
})

it('a payment dated before issue cannot change the outstanding amount', async () => {
  const { scope } = await setup('Earlier receipt')
  const { selection } = await sale(scope)
  await expect(admin.action('allocatePayment', {
    ...selection, day: '2026-01-05', amount: { currency: 'PLN', amount: '246' }, reference: 'Early',
  })).rejects.toMatchObject({ status: 400 })
  expect((await sales(scope)).rows[0]?.outstanding).toBe('246.00')
})

it('a foreign currency receipt cannot be relabelled as PLN', async () => {
  const { scope } = await setup('Currency')
  const { selection } = await sale(scope)
  await expect(admin.action('allocatePayment', {
    ...selection, day: '2026-01-08', amount: { currency: 'EUR', amount: '246' }, reference: 'Foreign',
  })).rejects.toMatchObject({ status: 400 })
  expect((await sales(scope)).rows[0]?.outstanding).toBe('246.00')
})

it('a renamed customer keeps the original number, display name and payment history', async () => {
  const { scope } = await setup('Buyer rename')
  const directory = (name: string) => fakeHolder('organization@1', {
    records: [{ id: '00000000-0000-4000-8000-000000000003', name }],
  }, admin)
  const partner = (await directory('Initial buyer')).refs[0]!
  const input = { ...scope, partner, reference: 'SI-1', day: '2026-01-03', net: pln('100'), vat: pln('23') }
  const row = await admin.action<CustomerInvoice>('registerInvoice', input)
  const selection = { ...scope, invoice: row.id }
  const renamed = await directory('Renamed buyer')
  expect(renamed.refs[0]).toBe(partner)
  await expect(admin.action('registerInvoice', { ...input, reference: ' si-1 ' })).rejects.toMatchObject({ status: 409 })
  await approveSale(selection)
  await postSale(selection)
  await collect(selection, '23')
  expect((await sales(scope)).rows[0]).toMatchObject({
    buyer: 'Initial buyer', partner, reference: 'SI-1', paid: '23.00', outstanding: '100.00',
  })
})

it('the second invoice page keeps the original balance separate from newer drafts', async () => {
  const { scope } = await setup('Invoice pages')
  const { selection } = await sale(scope)
  await collect(selection, '46')
  await Promise.all(Array.from({ length: TEST_PAGE_SIZE }, (_, index) => draftSale(scope, 'New ' + index)))
  const first = await sales(scope)
  expect(first).toMatchObject({ more: true, size: TEST_PAGE_SIZE })
  expect(first.rows).toHaveLength(TEST_PAGE_SIZE)
  expect(first.rows.every(r => r.status === 'draft' && r.outstanding === '0.00')).toBe(true)
  const next = await sales({ ...scope, offset: first.size })
  expect(next.more).toBe(false)
  expect(next.rows).toHaveLength(1)
  expect(next.rows[0]).toMatchObject({ id: selection.invoice, status: 'partial', outstanding: '200.00' })
})
