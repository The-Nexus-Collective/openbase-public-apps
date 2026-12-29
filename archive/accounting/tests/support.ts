import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app, { type Book, type Period, type Bill } from '../openbase.app'
import type { Report, PeriodList } from '../shared/accounting'

export const admin = createTestClient(app, { as: 'admin' })
export const operator = createTestClient(app, { as: 'employee' })
export const reviewer = createTestClient(app, { as: 'member' })
export const reviewerId = TEST_PEOPLE.member.id
export const operatorId = TEST_PEOPLE.employee.id
export const create = (name: string) => admin.action<Book>('createBook', { name })
export const access = (b: Book, operators: string[] = [operatorId], reviewers: string[] = [reviewerId]) =>
  admin.action<Book>('setAccess', { book: b.id, version: b.version, operators, reviewers })
export const periods = (book: string, client = admin) => client.action<PeriodList>('periodList', { book })
export async function setup(name: string, shared = false) {
  const b = await create(name)
  const company = shared ? await access(b) : b
  const p = await admin.action<Period>('openPeriod', { book: b.id, month: '2026-01' })
  return { company, p, scope: { book: b.id, period: p.id } }
}
export type Scope = { book: string; period: string }
export const report = (scope: Scope, client = admin, linesOffset = 0) =>
  client.action<Report>('report', { ...scope, linesOffset })
export const pln = (amount: string) => ({ amount, currency: 'PLN' })
export const register = (scope: Scope, extra: Record<string, unknown> = {}) =>
  admin.action<Bill>('registerBill', {
    ...scope,
    day: '2026-01-03',
    supplier: 'Supplier 01',
    reference: 'INV-01',
    net: pln('100.00'),
    vat: pln('23.00'),
    ...extra,
  })
export const approve = (bill: Bill) =>
  admin.action<Bill>('approveBill', { book: bill.book, period: bill.period, source: bill.id, version: bill.version })
export const post = (scope: Scope, bill: Bill, client = admin) =>
  client.action<{ operation: string; replay: boolean }>('postBill', { ...scope, source: bill.id })
export const reverse = (scope: Scope, operation: string, client = admin) =>
  client.action<{ replay: boolean }>('reversePosting', { ...scope, operation, reason: 'Duplicate document' })
export const close = (scope: Scope, version: number, client = admin) =>
  client.action<Period>('closePeriod', { ...scope, version })
export const dr = (account: string, amount: string) => ({ account, side: 'debit', amount })
export const cr = (account: string, amount: string) => ({ account, side: 'credit', amount })
export const entry = (scope: Scope, reference: string, lines: unknown[], kind = 'general') =>
  admin.action<{ operation: string; replay: boolean }>('postEntry', {
    ...scope,
    reference,
    day: '2026-01-06',
    kind,
    lines,
  })
export async function posted(scope: Scope) {
  const d = await approve(await register(scope))
  const result = await post(scope, d)
  return { d, operation: result.operation }
}
export const credit = async (scope: Scope, d: Bill, n = 'CN-01', net = '20.00') =>
  approve(await register(scope, { reference: n, original: d.id, day: '2026-01-06', net: pln(net), vat: pln('4.60') }))
