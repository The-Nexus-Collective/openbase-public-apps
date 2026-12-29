import { f, type TransitionEntry } from '@openbase/app-sdk'
import { defineAction, OpenBaseError, pageSize } from '@openbase/app-sdk/server'
import app, { type BankDecision } from '../openbase.app'
import { decimal, pln, units } from '../shared/accounting'
import { label, source } from '../shared/strings'
import { primaryAccount, reserve } from './bank-identity'
import { decisions, statement, type BankScope, type Decision, type Statement } from './bank-input'
import { priorReceipt, reversalSources, validateBalances } from './bank-receipts'
import { access, fail, guard, type Ctx } from './policy'

const signature = (line: Statement) => [line.day, line.reference, line.party, decimal(line.amount)]

function same(row: BankDecision, line: Statement, decision: Decision) {
  if (row.lineId !== line.id || JSON.stringify(row.statement) !== JSON.stringify(signature(line))) return false
  if ('matchId' in decision) return row.kind === 'reversal' && row.matchId === decision.matchId && row.reason === decision.reason
  return row.kind === (decision.receiptId ? 'link' : 'allocation') && row.invoice === decision.documentId &&
    units(row.amount.amount) === decision.amount && row.allocationId === (decision.receiptId ?? decision.id)
}

async function snapshot(ctx: Ctx, scope: BankScope, line: Statement, batch: Decision[]) {
  const events = ctx.db.collection('bankDecisions')
  const where = { ...scope, lineId: line.id }
  const ids = batch.flatMap(d => 'matchId' in d ? [d.id, d.matchId] : [d.id])
  const history = await events.list({ where: { ...scope, decisionId: { in: ids } }, limit: ids.length })
  const [first, totals] = await Promise.all([
    events.list({ where, limit: 1 }),
    events.balance({ where, groupBy: ['movementId'], sum: ['amount'] }),
  ])
  const previous = first[0]
  if (previous && JSON.stringify(previous.statement) !== JSON.stringify(signature(line))) return fail(ctx, 'conflict', 409)
  const known = new Map(history.map(d => [d.decisionId, d]))
  if (batch.some(d => known.has(d.id) && !same(known.get(d.id)!, line, d))) return fail(ctx, 'conflict', 409)
  const pending = batch.filter(d => !known.has(d.id))
  const applied = units(totals[0]?.money?.amount?.PLN ?? '0')
  return { previous, known, pending, applied, count: totals[0]?.count ?? 0 }
}

const bankFields = {
  book: f.string({ ...label('book'), required: true }),
  period: f.string({ ...label('period'), required: true }),
  bankAccount: f.string({ ...label('bankAccount'), required: true, maxLength: 100 }),
}

export const receiptHistory = defineAction(app, {
  title: source('bankDecisions'), effect: 'read',
  description: 'Read the original allocations, prior receipt links and reasoned corrections for one bank statement line.',
  input: {
    ...bankFields,
    lineId: f.string({ ...label('bankLine'), required: true, maxLength: 160 }),
    offset: f.number({ min: 0, integer: true }),
  },
}, async ({ book, period, bankAccount, lineId, offset }, ctx) => {
  await guard(ctx, book, period, false)
  const size = pageSize(ctx, 30)
  const rows = await ctx.db.collection('bankDecisions').list({
    where: { book, period, bankAccount, lineId }, orderBy: { field: 'sequence', direction: 'asc' },
    limit: size + 1, offset: offset ?? 0,
  })
  return { rows: rows.slice(0, size), size, more: rows.length > size }
})

export const reconcileReceipt = defineAction(app, {
  title: source('reconcileReceipt'), effect: 'write',
  description: 'Match a PLN bank statement line to posted customer invoices. Supply stable line and match IDs. Link an earlier receipt by receiptId. Only the book owner can undo a match with a reason.',
  input: {
    ...bankFields,
    line: f.json({ ...label('bankLine'), required: true }),
    matches: f.json({ ...label('matches'), required: true }),
  },
}, async (input, ctx) => {
  const { book, period, bankAccount } = input
  const scope = { book, period, bankAccount }
  const company = await access(ctx, book, true)
  const p = await ctx.db.collection('periods').get(period)
  if (!p || p.book !== book) return fail(ctx, 'denied', 403)
  const line = statement(scope, p.month, input.line)
  if (!line) return fail(ctx, 'invalid')
  const batch = decisions(scope, line.id, input.matches)
  if (!batch) return fail(ctx, 'invalid')
  const { previous, known, pending, applied, count } = await snapshot(ctx, scope, line, batch)
  const result = (movementId: string, used: bigint, replay: boolean) =>
    ({ ...scope, lineId: line.id, movementId, replay, unallocated: pln(line.amount - used) })
  if (!pending.length && previous) return result(previous.movementId, applied, true)
  if (p.state !== 'open') return fail(ctx, 'locked', 409)

  const requested = pending.find(d => 'receiptId' in d && d.receiptId)
  if (requested && (previous || pending.length !== 1)) return fail(ctx, 'conflict', 409)
  const targets = new Map<string, BankDecision>()
  const changes = new Map<string, bigint>()
  const change = (invoice: string, delta: bigint) => changes.set(invoice, (changes.get(invoice) ?? 0n) + delta)
  let used = applied
  for (const decision of pending) {
    if ('matchId' in decision) {
      const row = known.get(decision.matchId)
      if (!row || row.kind === 'reversal' || row.lineId !== line.id || targets.has(row.decisionId))
        return fail(ctx, 'conflict', 409)
      targets.set(row.decisionId, row)
      used -= units(row.amount.amount)
      change(row.invoice, -units(row.amount.amount))
    } else {
      used += decision.amount
      change(decision.documentId, decision.receiptId ? 0n : decision.amount)
    }
    if (used < 0n || used > line.amount) return fail(ctx, 'overpayment')
  }
  const events = ctx.db.collection('bankDecisions')
  const ledger = ctx.db.collection('ledger')
  const existingReceipts = await ledger.list({
    where: { book, period, account: 'bank', kind: 'allocation', reversal: false,
      operation: { in: pending.map(d => 'allocation/' + d.id) } },
    limit: pending.length,
  })
  if (existingReceipts.some(row => (row.bankAccount ?? primaryAccount) === bankAccount)) return fail(ctx, 'conflict', 409)
  if (targets.size) {
    if (company.steward !== ctx.user.id) return fail(ctx, 'denied', 403)
    if (await events.count({ ...scope, matchId: { in: [...targets.keys()] } })) return fail(ctx, 'conflict', 409)
  }
  const [receipt, sources] = await Promise.all([
    previous ? null : priorReceipt(ctx, scope, line, requested && 'documentId' in requested ? requested : undefined),
    reversalSources(ctx, scope, [...targets.values()]),
    validateBalances(ctx, scope, line, changes),
  ])
  const movementId = previous?.movementId ?? receipt?.movementId ?? line.id
  if (!previous) {
    if (line.id.startsWith('native/') && line.id !== receipt?.movementId) return fail(ctx, 'conflict', 409)
    const reserved = await ledger.list({ where: { book, bankAccount, movementId: line.id, account: 'bank' }, limit: 1 })
    if (reserved.length && reserved[0]?.operation !== receipt?.operation) return fail(ctx, 'conflict', 409)
  }
  const key = await reserve(ctx, p, bankAccount, line.id)
  const entries: TransitionEntry[] = []
  const base = { ...scope, day: line.day, reference: line.reference, movementId, reversal: false }
  const movement = 'bank/' + key.id
  if (!previous && !receipt) {
    const data = { ...base, operation: movement, kind: 'bankMovement' }
    entries.push(
      { collection: 'ledger', data: { ...data, account: 'bank', amount: pln(line.amount), debit: true } },
      { collection: 'ledger', data: { ...data, account: 'clearing', amount: pln(-line.amount), debit: false } },
    )
  }
  for (const [index, d] of pending.entries()) {
    const target = 'matchId' in d ? targets.get(d.matchId)! : null
    const invoice = 'documentId' in d ? d.documentId : target!.invoice
    const delta = 'amount' in d ? d.amount : -units(target!.amount.amount)
    const operation = target?.operation ?? receipt?.operation ?? movement + '/' + (count + index + 1)
    const allocationId = target?.allocationId ?? receipt?.allocationId ?? d.id
    const correction = 'reason' in d ? { matchId: d.matchId, reason: d.reason } : {}
    entries.push({ collection: 'bankDecisions', data: {
      ...scope, lineId: line.id, statement: signature(line), movementId, decisionId: d.id, invoice, sequence: count + index + 1,
      operation, allocationId, amount: pln(delta), kind: target ? 'reversal' : receipt ? 'link' : 'allocation',
      ...correction,
    } })
    if (receipt) continue
    const data = { ...base, operation, allocationId, invoice, kind: 'allocation' }
    // Undo only the customer credit. The bank debit stays in place, even for an older direct receipt.
    if (target && 'reason' in d) {
      const original = sources.find(s => s.operation === target.operation)!
      entries.push({ collection: 'ledger', reverse: original.id, data: { reversal: true, debit: true, reason: d.reason } })
    } else {
      entries.push({ collection: 'ledger', data: { ...data, account: 'customer', amount: pln(-delta), debit: false } })
    }
    entries.push({ collection: 'ledger', data: {
      ...data, account: 'clearing', amount: pln(delta), debit: delta > 0n,
      ...('reason' in d ? { reversal: true, reason: d.reason } : {}),
    } })
  }
  try {
    await ctx.db.collection('periods').transition(period, 'book', { expectedVersion: p.version, entries })
    return result(movementId, used, false)
  } catch (e) {
    if (!(e instanceof OpenBaseError) || e.status !== 409) throw e
    const winner = await snapshot(ctx, scope, line, batch)
    if (winner.pending.length || !winner.previous) throw e
    return result(winner.previous.movementId, winner.applied, true)
  }
})
