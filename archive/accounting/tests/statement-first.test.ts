import { expect, it } from 'vitest'
import type { PaymentReview } from '../shared/accounting'
import { line, match, reconcile, split, totals, undo } from './bank-support'
import { approveSale, collect, postSale, sale, sales, type Selection } from './sales-support'
import { admin, close, operator, pln, report, reviewer, setup } from './support'

const request = (selection: Selection, amount = '100.01', bankAccount = 'primary') => ({
  ...selection, day: line().day, bankAccount, amount: pln(amount), reference: 'Manual',
})
const review = (input: ReturnType<typeof request>, client = admin) =>
  client.action<PaymentReview>('allocatePayment', { ...input, resolution: 'review' })
const existing = (input: ReturnType<typeof request>, prompt: PaymentReview, index = 0) => ({
  ...input, resolution: 'existing', reviewVersion: prompt.version, selectedMovement: prompt.candidates[index]!.movementId,
})
const separate = (input: ReturnType<typeof request>, prompt: PaymentReview) => ({
  ...input, resolution: 'separate', reviewVersion: prompt.version,
})

async function statementFirst(name: string, shared = false) {
  const { scope } = await setup(name, shared)
  const { selection } = await sale(scope)
  await reconcile(scope, [match('one', selection, '100.01')], line('100.01', 'provider-1'))
  return { scope, selection, input: request(selection) }
}

it('[S40] a manual receipt after a matched PLN 100.01 statement requires an explicit choice', async () => {
  const { scope } = await setup('Statement first')
  const { selection } = await sale(scope)
  await reconcile(scope, [match('paid', selection, '100.01')], line('100.01'))
  const [attempt] = await Promise.allSettled([collect(selection, '100.01', 'Original')])
  expect(await totals(scope)).toMatchObject({ bank: '100.01', customer: '145.99' })
  expect(attempt).toMatchObject({ status: 'rejected', reason: { status: 409 } })
  expect((await sales(scope)).rows[0]?.paid).toBe('100.01')
})

it('[S41] selecting an existing movement records one reference without changing cash or invoice allocations', async () => {
  const { scope, input } = await statementFirst('Choose matching movement')
  const before = await report(scope)
  const prompt = await review(input)
  expect(prompt).toMatchObject({ requiresResolution: true, candidates: [
    { movementId: 'provider-1', amount: '100.01', applied: '100.01', clearing: '0.00' },
  ] })
  expect(await report(scope)).toEqual(before)
  const choice = existing(input, prompt)
  expect(await admin.action('allocatePayment', choice)).toMatchObject({ linked: true, replay: false })
  expect(await admin.action('allocatePayment', choice)).toMatchObject({ linked: true, replay: true })
  expect((await report(scope)).journal).toEqual(before.journal)
  await expect(admin.action('allocatePayment', separate(input, prompt))).rejects.toMatchObject({ status: 409 })
  await expect(admin.collection('paymentReferences').list()).rejects.toMatchObject({ status: 403 })
})

it('[S42] confirmation allows two real identical payments with a single manual posting on retry', async () => {
  const { scope, input } = await statementFirst('Distinct payment')
  const prompt = await review(input)
  const confirmed = separate(input, prompt)
  expect(await admin.action('allocatePayment', confirmed)).toMatchObject({ replay: false })
  expect(await admin.action('allocatePayment', confirmed)).toMatchObject({ replay: true })
  expect(await totals(scope)).toMatchObject({ bank: '200.02', customer: '45.98' })
  expect((await sales(scope)).rows[0]?.paid).toBe('200.02')
})

it('an interrupted split shows the amount paid and clearing separately', async () => {
  const { scope } = await setup('Review split')
  const { left, right, a } = await split(scope)
  await reconcile(scope, [left])
  expect((await review(request(a, '50'))).candidates).toMatchObject([{ applied: '50.00', clearing: '50.00' }])
  await reconcile(scope, [right])
  const prompt = await review(request(a, '50'))
  expect(prompt.candidates).toMatchObject([{ amount: '100.00', applied: '50.00', clearing: '0.00' }])
  await admin.action('allocatePayment', existing(request(a, '50'), prompt))
  expect(await totals(scope)).toMatchObject({ bank: '100.00', customer: '392.00' })
})

it('a correction invalidates a prior choice and preserves the original movement in clearing', async () => {
  const { scope, input } = await statementFirst('Stale prompt')
  const prompt = await review(input)
  await reconcile(scope, [undo('undo', 'one')], line('100.01', 'provider-1'))
  await expect(admin.action('allocatePayment', existing(input, prompt))).rejects.toMatchObject({ status: 409 })
  await expect(admin.action('allocatePayment', separate(input, prompt))).rejects.toMatchObject({ status: 409 })
  const updated = await review(input)
  expect(updated.candidates).toMatchObject([{ applied: '0.00', clearing: '100.01' }])
  expect(await totals(scope)).toMatchObject({ bank: '100.01', clearing: '-100.01', customer: '246.00' })
})

it('same-day receipts on another bank account use their own reference and replay identity', async () => {
  const { scope, selection, input } = await statementFirst('Account review')
  const second = request(selection, '100.01', 'other')
  expect(await admin.action('allocatePayment', second)).toMatchObject({ replay: false })
  expect(await admin.action('allocatePayment', second)).toMatchObject({ replay: true })
  const prompt = await review(input)
  expect(prompt.candidates.map(c => c.movementId)).toEqual(['provider-1'])
  await admin.action('allocatePayment', existing(input, prompt))
  expect(await totals(scope)).toMatchObject({ bank: '200.02', customer: '45.98' })
})

it('a movement in another company cannot be selected and does not block a real receipt', async () => {
  const { input } = await statementFirst('Company A')
  const other = (await setup('Company B')).scope
  const another = request((await sale(other)).selection)
  const prompt = await review(input)
  await expect(admin.action('allocatePayment', existing(another, prompt))).rejects.toMatchObject({ status: 409 })
  expect(await admin.action('allocatePayment', another)).toMatchObject({ replay: false })
  expect(await totals(other)).toMatchObject({ bank: '100.01' })
})

it('a reviewer cannot see or choose movements and closing prevents either decision', async () => {
  const { scope, input } = await statementFirst('Resolution permission', true)
  await expect(review(input, reviewer)).rejects.toMatchObject({ status: 403 })
  const prompt = await review(input, operator)
  await expect(reviewer.action('allocatePayment', existing(input, prompt))).rejects.toMatchObject({ status: 403 })
  await close(scope, prompt.version)
  await expect(operator.action('allocatePayment', existing(input, prompt))).rejects.toMatchObject({ status: 409 })
  await expect(operator.action('allocatePayment', separate(input, prompt))).rejects.toMatchObject({ status: 409 })
  expect(await totals(scope)).toMatchObject({ bank: '100.01' })
})

it('two equally plausible movements require selection by ID even when their references match', async () => {
  const { scope } = await setup('Two matches')
  const { selection } = await sale(scope)
  await reconcile(scope, [match('a', selection)], line('50', 'provider-a'))
  await reconcile(scope, [match('b', selection)], line('50', 'provider-b'))
  const input = request(selection, '50')
  const prompt = await review(input)
  expect(prompt.candidates.map(c => c.movementId).sort()).toEqual(['provider-a', 'provider-b'])
  await expect(admin.action('allocatePayment', { ...existing(input, prompt), selectedMovement: 'wrong' })).rejects.toMatchObject({ status: 409 })
  const choice = existing(input, prompt, 1)
  expect(await admin.action('allocatePayment', choice)).toMatchObject({ linked: true, movementId: choice.selectedMovement })
  expect(await totals(scope)).toMatchObject({ bank: '100.00' })
})

it('simultaneous existing and separate choices can commit only one decision', async () => {
  const { scope, input } = await statementFirst('Competing choices', true)
  const prompt = await review(input)
  const [linked, distinct] = await Promise.allSettled([
    admin.action('allocatePayment', existing(input, prompt)), operator.action('allocatePayment', separate(input, prompt)),
  ])
  expect([linked.status, distinct.status].sort()).toEqual(['fulfilled', 'rejected'])
  expect((await totals(scope)).bank).toBe(linked.status === 'fulfilled' ? '100.01' : '200.02')
})

it('simultaneous statement and unidentified manual receipt cannot post cash twice', async () => {
  const { scope } = await setup('Competing sources')
  const { selection } = await sale(scope)
  const pair = await Promise.allSettled([
    reconcile(scope, [match('one', selection, '100.01')], line('100.01')),
    collect(selection, '100.01', 'Different'),
  ])
  expect(pair.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  expect(await totals(scope)).toMatchObject({ bank: '100.01', customer: '145.99' })
})

it('a different amount is recorded immediately when no plausible movement matches', async () => {
  const { scope, selection } = await statementFirst('Different amounts')
  expect(await collect(selection, '10', 'Second')).toMatchObject({ replay: false })
  expect(await totals(scope)).toMatchObject({ bank: '110.01', customer: '135.99' })
})

it('an unrelated customer with the same day and amount has no matching receipt', async () => {
  const { scope } = await statementFirst('Other buyer')
  const buyer = await admin.action<{id: string}>('registerInvoice', {
    ...scope, reference: 'B', buyer: 'Buyer B', day: '2026-01-03', net: pln('100'), vat: pln('23'),
  })
  const other = { ...scope, invoice: buyer.id }
  await approveSale(other)
  await postSale(other)
  expect(await admin.action('allocatePayment', { ...request(other), resolution: 'review' })).toMatchObject({ replay: false })
  expect(await totals(scope)).toMatchObject({ bank: '200.02' })
})

it('simultaneous confirmations of the same distinct payment are idempotent', async () => {
  const { scope, input } = await statementFirst('Same confirmation', true)
  const confirmed = separate(input, await review(input))
  const pair = await Promise.all([admin.action('allocatePayment', confirmed), operator.action('allocatePayment', confirmed)])
  expect(pair).toEqual(expect.arrayContaining([expect.objectContaining({ replay: true }), expect.objectContaining({ replay: false })]))
  expect(await totals(scope)).toMatchObject({ bank: '200.02', customer: '45.98' })
})
