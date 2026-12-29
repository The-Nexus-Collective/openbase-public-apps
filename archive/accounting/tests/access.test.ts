import { expect, it } from 'vitest'
import {
  access,
  admin,
  close,
  cr,
  dr,
  entry,
  operator,
  periods,
  posted,
  register,
  report,
  reviewer,
  setup,
} from './support'

it('[S1] the owner names one book’s reviewers and operators', async () => {
  const { company, p } = await setup('Shared', true)
  expect((await periods(company.id, reviewer)).operator).toBe(false)
  expect((await periods(company.id, operator)).months[0]?.id).toBe(p.id)
  await expect(operator.action('setAccess', { book: company.id, version: company.version })).rejects.toMatchObject({
    status: 403,
  })
})
it('[S2] a member cannot create books', async () => {
  await expect(operator.action('createBook', { name: 'Restricted' })).rejects.toMatchObject({ status: 403 })
})
it('[S3] an operator permanently closes a month', async () => {
  const { scope, p } = await setup('January', true)
  expect((await close(scope, p.version, operator)).state).toBe('closed')
  expect((await report(scope)).period.state).toBe('closed')
})
it('[S4] reviewer closure and late posting are refused', async () => {
  const { scope, p } = await setup('Closed', true)
  await expect(close(scope, p.version, reviewer)).rejects.toMatchObject({ status: 403 })
  await close(scope, p.version)
  await expect(entry(scope, 'late', [dr('expense', '1'), cr('bank', '1')])).rejects.toMatchObject({
    code: 'conflict',
  })
  expect((await report(scope)).journal).toEqual([])
})
it('[S12] an assigned reviewer reads only one set of books', async () => {
  const a = await setup('A', true)
  const b = await setup('B')
  await posted(a.scope)
  await posted(b.scope)
  const visible = await report(a.scope, reviewer)
  expect(visible.journal).toHaveLength(3)
  expect(visible.journal.every((r) => r.book === a.company.id)).toBe(true)
  expect(visible.trial.find((t) => t.account === 'expense')?.closing).toBe('100.00')
  await expect(report(b.scope, reviewer)).rejects.toMatchObject({ status: 403 })
  await expect(report({ ...a.scope, period: b.p.id }, reviewer)).rejects.toMatchObject({ status: 403 })
})
it('[S13] no direct ledger, single-line reversal, approval receipt or period access', async () => {
  const { scope } = await setup('Raw', true)
  const { operation } = await posted(scope)
  const line = (await report(scope)).journal[0]!
  const forbidden = { status: 403 }
  await expect(reviewer.collection('ledger').list()).rejects.toMatchObject(forbidden)
  await expect(operator.collection('ledger').reverse(line.id)).rejects.toMatchObject(forbidden)
  await expect(operator.collection('ledger').insert(line)).rejects.toMatchObject(forbidden)
  await expect(operator.collection('periods').transition(scope.period, 'book')).rejects.toMatchObject(forbidden)
  await expect(reviewer.collection('periods').transition(scope.period, 'close')).rejects.toMatchObject(forbidden)
  await expect(
    operator.collection('approvals').insert({ period: scope.period, source: line.source! }),
  ).rejects.toMatchObject(forbidden)
  await expect(reviewer.action('reversePosting', { ...scope, operation, reason: 'Test' })).rejects.toMatchObject(
    forbidden,
  )
})
it('[S15] contracts without a holder leave manual entry available', async () => {
  expect(await admin.action('partners', { format: 'organization@1' })).toEqual([])
})
it('[S18] revocation protects both the report and the original attachment', async () => {
  const { company, scope } = await setup('Files', true)
  const attachment = await admin.files.upload(new Blob(['synthetic'], { type: 'text/plain' }), {
    collection: 'bills',
    field: 'attachment',
    name: 'test.txt',
  })
  await register(scope, { attachment })
  expect(await (await reviewer.files.download(attachment.id)).text()).toEqual('synthetic')
  await access(company, [], [])
  await expect(report(scope, reviewer)).rejects.toMatchObject({ status: 403 })
  await expect(reviewer.files.download(attachment.id)).rejects.toMatchObject({ status: expect.toBeOneOf([403, 404]) })
})
it('[S20] a reviewer cannot freeze a source or approve it by any supported path', async () => {
  const { scope, p } = await setup('Approval', true)
  const bill = await register(scope)
  const request = { ...scope, source: bill.id, version: bill.version }
  await expect(reviewer.action('approveBill', request)).rejects.toMatchObject({ status: 403 })
  await expect(reviewer.collection('bills').transition(bill.id, 'lock')).rejects.toMatchObject({ status: 403 })
  await expect(reviewer.collection('periods').transition(p.id, 'approve')).rejects.toMatchObject({ status: 403 })
  const current = await report(scope)
  expect(current.bills[0]).toMatchObject({ status: 'draft', version: bill.version })
  expect(current.period.version).toBe(p.version)
})
it('[S21] a closed period rejects operator approval, including a direct transition', async () => {
  const { scope, p } = await setup('Late approval', true)
  const bill = await register(scope)
  const closed = await close(scope, p.version)
  await expect(
    operator.action('approveBill', { ...scope, source: bill.id, version: bill.version }),
  ).rejects.toMatchObject({ status: 409 })
  await expect(operator.collection('periods').transition(p.id, 'approve')).rejects.toMatchObject({ status: 403 })
  const result = await report(scope)
  expect(result.bills[0]).toMatchObject({ status: 'draft', version: bill.version })
  expect(result.period.version).toBe(closed.version)
  expect(result.journal).toEqual([])
})
