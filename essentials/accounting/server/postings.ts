import { OpenBaseError, type Money, type TransitionEntry } from '@openbase/app-sdk'
import type { Bill, Line, Period } from '../openbase.app'
import { chart, pln, units } from '../shared/accounting'
import { chartAccountKey, type ChartAccount, type ChartVersion } from '../shared/chart-preview'
import { primaryAccount, type Receipt } from './bank-identity'
import { formattedNumber, namedAccounts, numberEntry, numberFor } from './journal-numbers'
import { resolvePayment, type ManualPayment } from './payment-resolution'
import { clean, fail, sameSupplier, type Ctx } from './policy'

type PostingLine = { account: string; amount: Money }
type Posting = {
  operation: string
  reference: string
  day: string
  kind: Line['kind']
  lines: PostingLine[]
  bill?: Bill
  invoice?: string
  receipt?: Receipt
  manual?: ManualPayment
  settings?: ChartVersion
  expectedChart?: string | null
}
export const billOperation = (id: string) => 'bill/' + id
// A company code can itself contain punctuation used as a delimiter. Keep each pair intact.
const key = (rows: PostingLine[]) =>
  JSON.stringify(rows.map(r => JSON.stringify([r.account, r.amount.amount])).sort())

export function parseLines(input: unknown, accounts: ChartAccount[] = []): PostingLine[] | null {
  if (!Array.isArray(input) || input.length < 2 || input.length > 20) return null
  const allowed = new Set<string>([...chart, ...accounts.map(a => chartAccountKey(a.code))])
  const lines: PostingLine[] = []
  for (const raw of input as unknown[]) {
    if (!raw || typeof raw !== 'object') return null
    const { account, amount, side } = raw as Record<string, unknown>
    if (
      typeof account !== 'string' ||
      account === 'clearing' ||
      !allowed.has(account) ||
      (side !== 'debit' && side !== 'credit') ||
      typeof amount !== 'string' ||
      !/^\d{1,13}(?:[.,]\d{1,2})?$/.test(amount)
    )
      return null
    const value = units(amount.replace(',', '.'))
    if (value <= 0n) return null
    lines.push({ account, amount: pln(side === 'debit' ? value : -value) })
  }
  return lines
}

export function fromBill(bill: Bill): Posting {
  const net = units(bill.net.amount)
  const vat = units(bill.vat.amount)
  const sign = bill.original ? -1n : 1n
  const lines = [
    { account: 'expense', amount: pln(sign * net) },
    ...(vat ? [{ account: 'inputVAT', amount: pln(sign * vat) }] : []),
    { account: 'payable', amount: pln(-sign * (net + vat)) },
  ]
  return {
    operation: billOperation(bill.id),
    reference: bill.reference,
    day: bill.day,
    kind: bill.original ? 'credit' : 'bill',
    lines,
    bill,
  }
}

async function credited(ctx: Ctx, period: Period, id: string) {
  const groups = await ctx.db.collection('ledger').balance({
    where: { book: period.book, period: period.id, appliesTo: id },
    sum: ['amount'],
    groupBy: ['account'],
  })
  const total = (account: string) =>
    -units(groups.find((r) => r.group.account === account)?.money?.amount?.PLN ?? '0')
  return { net: total('expense'), vat: total('inputVAT') }
}
async function creditAllowed(ctx: Ctx, p: Period, d: Bill, id: string) {
  const original = await ctx.db.collection('bills').get(id)
  if (
    !original ||
    original.original ||
    original.period !== p.id ||
    original.book !== p.book ||
    !sameSupplier(original, d) ||
    original.day > d.day
  )
    return false
  const [sums, previous] = await Promise.all([
    credited(ctx, p, id),
    ctx.db
      .collection('ledger')
      .balance({ where: { period: p.id, source: id }, sum: ['amount'], groupBy: ['reversal'] }),
  ])
  return (
    previous.length === 1 &&
    previous[0]!.group.reversal === false &&
    units(d.net.amount) + sums.net <= units(original.net.amount) &&
    units(d.vat.amount) + sums.vat <= units(original.vat.amount)
  )
}

async function commit(ctx: Ctx, p: Period, operation: string, entries: TransitionEntry[]) {
  if (entries.length < 2 || entries.length > 20) return fail(ctx, 'limit')
  if (p.state !== 'open') return fail(ctx, 'locked', 409)
  await ctx.db.collection('periods').transition(p.id, 'book', { expectedVersion: p.version, entries })
  return { operation, replay: false }
}
export async function post(ctx: Ctx, p: Period, posting: Posting) {
  const { operation, reference, day, kind, lines, bill, invoice } = posting
  if (!clean(reference) || day.slice(0, 7) !== p.month) return fail(ctx, 'invalid')
  if (lines.reduce((n, r) => n + units(r.amount.amount), 0n) !== 0n) return fail(ctx, 'unbalanced')
  const where = { book: p.book, period: p.id, operation, reversal: false }
  const ledger = ctx.db.collection('ledger')
  // An operation always fits one transition. Read its entire bounded set even in small-page tests.
  const prior = () => ledger.list({ where, limit: 20 })
  const result = async (replay: boolean) => {
    if (!posting.settings?.journalPrefix) return { operation, replay }
    const number = await numberFor(ctx, p, operation, false)
    return { operation, replay, ...(number ? { journalNumber: formattedNumber(p, number) } : {}) }
  }
  const replay = (rows: Line[]) =>
    posting.manual?.choice !== 'existing' && rows.every((r) => r.day === day && r.kind === kind && r.reference === reference && (r.invoice ?? undefined) === invoice &&
      (!posting.receipt || ((r.bankAccount ?? primaryAccount) === posting.receipt.bankAccount &&
        (r.movementId ?? 'native/' + p.id + '/' + operation.slice('allocation/'.length)) === posting.receipt.movementId))) &&
    key(rows) === key(lines)
      ? result(true)
      : fail(ctx, 'conflict', 409)
  // Read the balance before looking for a replay. A simultaneous payment can settle the invoice
  // between these reads. The period version guards any new write after the replay check.
  const groups = kind === 'allocation' && invoice
    ? await ledger.balance({
        where: { book: p.book, period: p.id, invoice, account: 'customer' },
        groupBy: ['kind', 'reversal'], sum: ['amount'],
      })
    : []
  const found = await prior()
  if (found.length) return replay(found)
  if (bill?.original && !(await creditAllowed(ctx, p, bill, bill.original))) return fail(ctx, 'badCredit')
  if (kind === 'allocation') {
    const customer = lines.find(line => line.account === 'customer')
    if (!invoice || !customer) return fail(ctx, 'invalid')
    if (!groups.some(g => g.group.kind === 'sale') || groups.some(g => g.group.kind === 'sale' && g.group.reversal))
      return fail(ctx, 'needsSale')
    if (posting.manual) {
      const resolved = await resolvePayment(ctx, p, posting.manual, operation, day, reference, -units(customer.amount.amount))
      if (resolved) return resolved
    }
    const available = groups.reduce((sum, g) => sum + units(g.money!.amount!.PLN!), 0n)
    if (available + units(customer.amount.amount) < 0n) return fail(ctx, 'overpayment')
  }
  if (posting.expectedChart != null && posting.expectedChart !== posting.settings?.id) return fail(ctx, 'chartUpdated', 409)
  const prefix = posting.settings?.journalPrefix
  if (prefix && lines.length > 19) return fail(ctx, 'numberedLimit')
  const labels = new Map((posting.settings ? namedAccounts(posting.settings) : []).map(a => [chartAccountKey(a.code), a]))
  if (lines.some(line => labels.get(line.account)?.inactive)) return fail(ctx, 'inactivePosting')
  const snapshot = (key: string) => {
    const account = labels.get(key)
    return account ? {
      bookedName: account.name, ...(account.namePl ? { bookedNamePl: account.namePl } : {}),
      ...(account.path ? { bookedPath: account.path } : {}),
    } : {}
  }
  const entries: TransitionEntry[] = lines.map(({ account, amount }) => ({
    collection: 'ledger',
    data: {
      ...where,
      reference,
      day,
      kind,
      account,
      ...snapshot(account),
      amount,
      debit: units(amount.amount) > 0n,
      ...(bill ? { source: bill.id } : {}),
      ...(invoice ? { invoice } : {}),
      ...posting.receipt,
      ...(posting.manual?.choice === 'separate' ? { separate: true } : {}),
      ...(bill?.original ? { appliesTo: bill.original } : {}),
    },
  }))
  if (prefix) entries.push(numberEntry(p, operation, prefix, false))
  try {
    await commit(ctx, p, operation, entries)
    return result(false)
  } catch (e) {
    if (!(e instanceof OpenBaseError) || e.status !== 409) throw e
    const winner = await prior()
    if (winner.length) return replay(winner)
    throw e
  }
}

export async function reverse(ctx: Ctx, p: Period, operation: string, reason: string) {
  if (operation.startsWith('bank/') || await ctx.db.collection('bankDecisions').count({
    book: p.book, period: p.id, kind: 'link', operation,
  })) return fail(ctx, 'bankCorrection', 409)
  if (!clean(reason)) return fail(ctx, 'invalid')
  const rows = await ctx.db.collection('ledger').list({ where: { period: p.id, book: p.book, operation }, limit: 40 })
  if (!rows.length) return fail(ctx, 'denied', 403)
  if (rows.some((r) => r.reversal)) return { operation, replay: true }
  const first = rows[0]!
  if (first.kind === 'sale' && first.invoice) {
    const payments = await ctx.db.collection('ledger').balance({
      where: { book: p.book, period: p.id, invoice: first.invoice, kind: 'allocation', account: 'customer' },
      groupBy: ['invoice'], sum: ['amount'],
    })
    if (units(payments[0]?.money?.amount?.PLN ?? '0') !== 0n) return fail(ctx, 'reverseReceipts')
  }
  if (first.kind === 'bill' && first.source) {
    const amounts = await credited(ctx, p, first.source)
    if (amounts.net || amounts.vat) return fail(ctx, 'badCredit')
  }
  const entries: TransitionEntry[] = rows.map(r => ({
    collection: 'ledger',
    reverse: r.id,
    data: { reversal: true, debit: !r.debit, reason: clean(reason) },
  }))
  if ((first.kind === 'general' || first.kind === 'opening') && p.accountChart) {
    const original = await numberFor(ctx, p, operation, false)
    if (original) entries.push(numberEntry(p, operation, original.prefix, true))
  }
  return commit(ctx, p, operation, entries)
}
