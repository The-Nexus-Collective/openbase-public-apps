import { OpenBaseError } from '@openbase/app-sdk'
import type { CustomerInvoice, Period } from '../openbase.app'
import { decimal, pln, primaryAccount, units, type PaymentReview, type ReceiptOption } from '../shared/accounting'
import { fail, type Ctx } from './policy'

export type ManualPayment = {
  invoice: CustomerInvoice
  bankAccount: string
  choice?: 'review' | 'existing' | 'separate' | null
  selected?: string | null
  version?: number | null
}

async function possibleReceipts(ctx: Ctx, input: ManualPayment, day: string, value: bigint) {
  const { invoice, bankAccount } = input
  const { book, period } = invoice
  const ledger = ctx.db.collection('ledger')
  const where = { book, period, day, bankAccount: bankAccount === primaryAccount ? { in: [primaryAccount, null] } : bankAccount }
  const bank = await ledger.balance({
    where: { ...where, account: 'bank', kind: { in: ['allocation', 'bankMovement'] } },
    groupBy: ['movementId', 'reference', 'invoice'], sum: ['amount'],
  })
  const movements = bank.filter(g => units(g.money!.amount!.PLN!) > 0n)
  if (!movements.length) return []

  // Read signed allocations on the same day. Undo entries cancel the original credit.
  // Older direct receipts predate bank metadata and use the native reference on the primary account.
  const credits = await ledger.balance({
    where: { ...where, account: 'customer', kind: 'allocation' },
    groupBy: ['movementId', 'invoice', 'operation'], sum: ['amount'],
  })
  const native = 'native/' + period + '/'
  const byMovement = new Map<string, { invoice: string; paid: bigint }[]>()
  for (const { group, money } of credits) {
    const id = String(group.movementId ?? native + String(group.operation).slice('allocation/'.length))
    const shares = byMovement.get(id) ?? []
    shares.push({ invoice: String(group.invoice), paid: -units(money!.amount!.PLN!) })
    byMovement.set(id, shares)
  }

  const options = new Map<ReceiptOption, Set<string>>()
  const related = new Set<string>()
  for (const movement of movements) {
    const reference = String(movement.group.reference)
    const movementId = String(movement.group.movementId ?? native + reference.toLowerCase())
    const amount = units(movement.money!.amount!.PLN!)
    const shares = byMovement.get(movementId) ?? []
    const here = shares.filter(s => s.invoice === invoice.id)
    const applied = here.reduce((n, share) => n + share.paid, 0n)
    const clearing = shares.reduce((n, share) => n - share.paid, amount)
    if (amount !== value && applied !== value && clearing !== value && !here.some(s => s.paid === value)) continue
    const invoices = new Set(shares.map(s => s.invoice))
    if (!invoices.has(invoice.id)) for (const id of invoices) related.add(id)
    options.set({ movementId, reference, amount: decimal(amount), applied: decimal(applied), clearing: decimal(clearing) }, invoices)
  }
  const sameParty = new Set([invoice.id])
  if (related.size) {
    const rows = await ctx.db.collection('invoices').list({
      where: { book, period, ...(related.size <= 50 ? { id: { in: [...related] } }
        : invoice.partner ? { partner: invoice.partner } : { buyer: invoice.buyer }) },
      limit: related.size <= 50 ? related.size : 200,
    })
    if (rows.length === 200) return fail(ctx, 'possibleReceipt', 409)
    for (const other of rows) {
      if (invoice.partner ? other.partner === invoice.partner : !other.partner && other.buyer === invoice.buyer)
        sameParty.add(other.id)
    }
  }
  return [...options].filter(([, ids]) => [...ids].some(id => sameParty.has(id))).map(([option]) => option)
}

type Linked = { linked: true; replay: boolean; movementId: string; operation: string }

export async function resolvePayment(
  ctx: Ctx, p: Period, input: ManualPayment, operation: string, day: string, reference: string, value: bigint,
): Promise<PaymentReview | Linked | null> {
  const { invoice, bankAccount, choice, selected, version } = input
  const references = ctx.db.collection('paymentReferences')
  const where = { book: p.book, period: p.id, bankAccount, operation }
  const find = async () => (await references.list({ where, limit: 1 }))[0]
  const replay = (row: NonNullable<Awaited<ReturnType<typeof find>>>): Linked | Promise<never> =>
    row.invoice === invoice.id && row.day === day && row.reference === reference && units(row.amount.amount) === value &&
      choice !== 'separate' && (!selected || selected === row.movementId)
      ? { linked: true, replay: true, movementId: row.movementId, operation }
      : fail(ctx, 'conflict', 409)
  const saved = await find()
  if (saved) return replay(saved)
  if (p.state !== 'open') return fail(ctx, 'locked', 409)
  const candidates = await possibleReceipts(ctx, input, day, value)
  if (choice === 'existing' || choice === 'separate') {
    if (!candidates.length || version !== p.version) return fail(ctx, 'changedReceipt', 409)
    if (choice === 'separate') return null
    if (!selected || !candidates.some(m => m.movementId === selected)) return fail(ctx, 'conflict', 409)
    const data = { ...where, invoice: invoice.id, reference, day, amount: pln(value), movementId: selected }
    try {
      await ctx.db.collection('periods').transition(p.id, 'book', {
        expectedVersion: p.version, entries: [{ collection: 'paymentReferences', data }],
      })
      return { linked: true, replay: false, movementId: selected, operation }
    } catch (e) {
      if (!(e instanceof OpenBaseError) || e.status !== 409) throw e
      const winner = await find()
      if (winner) return replay(winner)
      throw e
    }
  }
  if (!candidates.length) return null
  if (choice !== 'review') return fail(ctx, 'possibleReceipt', 409)
  return { requiresResolution: true, version: p.version, candidates }
}
