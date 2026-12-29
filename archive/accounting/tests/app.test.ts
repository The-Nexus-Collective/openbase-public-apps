import { expect, it } from 'vitest'
import { collect, sale } from './sales-support'
import {
  admin,
  approve,
  close,
  cr,
  credit,
  dr,
  entry,
  operator,
  post,
  posted,
  register,
  report,
  reverse,
  setup,
} from './support'

it('[S8] posts the approved PLN invoice with exact expense, input VAT and supplier balances', async () => {
  const { scope } = await setup('Invoice')
  const draft = await register(scope)
  await expect(post(scope, draft)).rejects.toMatchObject({ code: 'invalid' })
  const doc = await approve(draft)
  await post(scope, doc)
  const result = await report(scope)
  expect(result.bills[0]).toMatchObject({ id: doc.id, status: 'posted', version: doc.version })
  expect(result.journal.map((r) => [r.account, r.amount.amount, r.amount.currency]).sort()).toEqual([
    ['expense', '100.00', 'PLN'],
    ['inputVAT', '23.00', 'PLN'],
    ['payable', '-123.00', 'PLN'],
  ])
})

it('[S9] a concurrent duplicate supplier reference is refused', async () => {
  const { scope } = await setup('Duplicate')
  const results = await Promise.allSettled([register(scope), register(scope, { reference: ' inv-01 ' })])
  expect(results.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'conflict' } })
})
it('[S10] different users and an uncached retry obtain one posting', async () => {
  const { scope } = await setup('Race', true)
  const d = await approve(await register(scope))
  const r = await Promise.all([post(scope, d), post(scope, d, operator)])
  expect(r.map((x) => x.replay).sort()).toEqual([false, true])
  expect((await post(scope, d)).replay).toBe(true)
  expect((await report(scope)).period.version).toBe(3)
})
it('[S11] complete reversal links every line and preserves the immutable bill', async () => {
  const { scope } = await setup('Reversal')
  const { d, operation } = await posted(scope)
  const before = await report(scope)
  await reverse(scope, operation)
  expect((await reverse(scope, operation)).replay).toBe(true)
  const after = await report(scope)
  expect(after.journal.map((r) => r.reverses).sort()).toEqual(before.journal.map((r) => r.id).sort())
  expect(after.trial.every((r) => r.closing === '0.00')).toBe(true)
  expect(after.bills[0]?.status).toBe('reversed')
  expect(await admin.collection('bills').get(d.id)).toEqual(d)
})
it('[S14] OPEN-386 month agrees with the independent account totals in grosze', async () => {
  const { scope } = await setup('Full month')
  await entry(scope, 'OB', [dr('bank', '1000'), cr('equity', '1000')], 'opening')
  const { d } = await posted(scope)
  await entry(scope, 'Payment', [dr('payable', '123'), cr('bank', '123')])
  await post(scope, await credit(scope, d))
  await entry(scope, 'Refund', [dr('bank', '24.60'), cr('payable', '24.60')])
  const { selection } = await sale(scope)
  await collect(selection, '246')
  const { trial, moreLines, journal } = await report(scope)
  const cents = (v: string) => Number(v.replace('.', ''))
  expect(Object.fromEntries(trial.map((r) => [r.account, cents(r.closing)]))).toEqual({
    bank: 114760,
    equity: -100000,
    expense: 8000,
    inputVAT: 1840,
    payable: 0,
    customer: 0,
    revenue: -20000,
    outputVAT: -4600,
  })
  expect(trial.reduce((n, r) => n + cents(r.debit), 0)).toBe(78720)
  expect(trial.reduce((n, r) => n + cents(r.credit), 0)).toBe(78720)
  expect(trial.reduce((n, r) => n + Math.max(0, cents(r.closing)), 0)).toBe(124600)
  expect(trial.reduce((n, r) => n + Math.min(0, cents(r.closing)), 0)).toBe(-124600)
  expect(moreLines).toBe(true)
  const next = await report(scope, admin, 16)
  expect(next.journal).toHaveLength(1)
  expect(next.journal.every((l) => !journal.some((r) => r.id === l.id))).toBe(true)
})
it('[S16] a close and a posting compete for one version', async () => {
  const { scope, p } = await setup('Closing race')
  const results = await Promise.allSettled([
    close(scope, p.version),
    entry(scope, 'Race', [dr('bank', '1'), cr('equity', '1')]),
  ])
  expect(results.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected'])
  const final = await report(scope)
  expect(final.period.version).toBe(2)
  expect(final.journal).toHaveLength(final.period.state === 'closed' ? 0 : 2)
})
it('[S17] no credit against an unposted invoice', async () => {
  const { scope } = await setup('Missing posting')
  const d = await approve(await register(scope))
  await expect(post(scope, await credit(scope, d))).rejects.toMatchObject({ code: 'invalid' })
})
it('[S19] credits cap further reductions and block premature reversal', async () => {
  const { scope } = await setup('Remaining')
  const { d, operation } = await posted(scope)
  const note = await post(scope, await credit(scope, d))
  await expect(post(scope, await credit(scope, d, 'CN-02', '81'))).rejects.toMatchObject({ code: 'invalid' })
  await expect(reverse(scope, operation)).rejects.toMatchObject({ code: 'invalid' })
  await reverse(scope, note.operation)
  await reverse(scope, operation)
  expect((await report(scope)).trial.every((r) => r.closing === '0.00')).toBe(true)
})
