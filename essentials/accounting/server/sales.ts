import { f } from '@openbase/app-sdk'
import { defineAction, pageSize } from '@openbase/app-sdk/server'
import app, { type CustomerInvoice, type Period } from '../openbase.app'
import { decimal, units, type SalesReport, type SalesRow } from '../shared/accounting'
import { label, source } from '../shared/strings'
import { opaqueId, primaryAccount, reserve, type Receipt } from './bank-identity'
import { documentKey, partyName } from './directory'
import type { ManualPayment } from './payment-resolution'
import { clean, fail, guard, positive, type Ctx } from './policy'
import { post } from './postings'
import { proposeReceivable, ReceivableError, type Allocation, type Invoice } from './receivables'

const scope = {
  book: f.string({ ...label('book'), required: true }),
  period: f.string({ ...label('period'), required: true }),
}
const selection = { ...scope, invoice: f.string({ ...label('invoice'), required: true }) }
const day = f.date({ ...label('day'), required: true })
const reference = f.string({ ...label('reference'), required: true, maxLength: 80 })

async function loadInvoice(ctx: Ctx, input: { book: string; period: string; invoice: string }) {
  const period = await guard(ctx, input.book, input.period)
  const row = await ctx.db.collection('invoices').get(input.invoice)
  if (!row || row.book !== input.book || row.period !== input.period) return fail(ctx, 'denied', 403)
  return { period, row }
}

function invoiceEvent(row: CustomerInvoice): Invoice {
  return {
    type: 'invoice', book: row.book, period: row.period, invoiceId: row.id,
    customer: row.partner ?? row.buyer, reference: row.reference, day: row.day,
    net: { currency: 'PLN', amount: row.net.amount }, vat: { currency: 'PLN', amount: row.vat.amount },
  }
}

async function submit(ctx: Ctx, period: Period, invoice: Invoice, allocation?: Allocation, receipt?: Receipt, manual?: ManualPayment) {
  try {
    // The invoice is immutable. Prior payments and reversals are summed by the ledger under the period version.
    const { proposal } = proposeReceivable(
      { book: period.book, period: period.id, month: period.month },
      allocation ? [invoice] : [], allocation ?? invoice,
    )
    if (!proposal) return fail(ctx, 'conflict', 409)
    return post(ctx, period, { ...proposal, receipt, manual, invoice: invoice.invoiceId, kind: allocation ? 'allocation' : 'sale' })
  } catch (error) {
    if (!(error instanceof ReceivableError)) throw error
    return fail(ctx, error.code === 'overpayment' ? 'overpayment' : 'invalid')
  }
}

const registerInvoice = defineAction(app, {
  title: source('registerInvoice'), effect: 'write',
  description: 'Create a PLN customer invoice draft with a customer name or organization, document number, date, net and VAT.',
  input: {
    ...scope, day, reference,
    buyer: f.string({ ...label('buyer'), maxLength: 160 }),
    partner: f.string({ ...label('partner'), maxLength: 300 }),
    net: f.money({ ...label('net'), required: true, currency: 'PLN' }),
    vat: f.money({ ...label('vat'), required: true, currency: 'PLN' }),
  },
}, async ({ book, period, day, reference, net, vat, buyer, partner }, ctx) => {
  const p = await guard(ctx, book, period)
  if (p.state !== 'open') return fail(ctx, 'locked', 409)
  const number = clean(reference)
  if (!number || day.slice(0, 7) !== p.month || net.currency !== 'PLN' || vat.currency !== 'PLN' ||
      !positive(net.amount) || units(net.amount) <= 0n || !positive(vat.amount))
    return fail(ctx, 'invalid')
  const name = await partyName(ctx, partner, buyer)
  return ctx.db.collection('invoices').insert({
    book, period, day, reference: number, net, vat, buyer: name,
    ...(partner ? { partner } : {}), identity: documentKey(partner, name, number.toLowerCase()),
  })
})

const approveInvoice = defineAction(app, {
  title: source('approveInvoice'), effect: 'write',
  description: 'Approve a customer invoice in an open month as a book operator.',
  input: selection,
}, async (input, ctx) => {
  const { period } = await loadInvoice(ctx, input)
  if (period.state !== 'open') return fail(ctx, 'locked', 409)
  const data = { period: period.id, invoice: input.invoice }
  if (await ctx.db.collection('invoiceApprovals').count(data)) return { replay: true }
  await ctx.db.collection('periods').transition(period.id, 'approve', {
    expectedVersion: period.version, entries: [{ collection: 'invoiceApprovals', data }],
  })
  return { replay: false }
})

const postInvoice = defineAction(app, {
  title: source('postInvoice'), effect: 'write',
  description: 'Post an approved customer invoice to receivables, revenue and output VAT once.',
  input: selection,
}, async (input, ctx) => {
  const { period, row } = await loadInvoice(ctx, input)
  if (!await ctx.db.collection('invoiceApprovals').count({ invoice: row.id, period: period.id }))
    return fail(ctx, 'needsApproval')
  return submit(ctx, period, invoiceEvent(row))
})

const allocatePayment = defineAction(app, {
  title: source('allocatePayment'), effect: 'write',
  description: 'Record a received PLN payment. For manual receipts use resolution review, then choose existing with selectedMovement or separate with the returned reviewVersion. Keep the same account, invoice, date, amount and payment reference.',
  input: {
    ...selection, day,
    bankAccount: f.string({ ...label('bankAccount'), maxLength: 100 }),
    movementId: f.string({ ...label('movementId'), maxLength: 160 }),
    resolution: f.enum(['review', 'existing', 'separate'] as const, label('paymentChoice')),
    selectedMovement: f.string({ ...label('movementId'), maxLength: 160 }),
    reviewVersion: f.number({ ...label('reviewVersion'), integer: true, min: 1 }),
    reference: f.string({ ...label('paymentRef'), required: true, maxLength: 80 }),
    amount: f.money({ ...label('amount'), required: true, currency: 'PLN' }),
  },
}, async (input, ctx) => {
  const { period, row } = await loadInvoice(ctx, input)
  if (input.amount.currency !== 'PLN') return fail(ctx, 'invalid')
  const invoice = invoiceEvent(row)
  const reference = clean(input.reference)
  const bankAccount = input.bankAccount ?? primaryAccount
  const external = input.movementId
  if (!opaqueId(bankAccount, 100) || (external != null && (!opaqueId(external, 160) || external.startsWith('native/'))) ||
      (external && input.resolution) || (input.resolution === 'existing') !== !!input.selectedMovement ||
      !reference || !positive(input.amount.amount) ||
      units(input.amount.amount) <= 0n || input.day < row.day || input.day.slice(0, 7) !== period.month)
    return fail(ctx, 'invalid')
  const movementId = external ?? 'native/' + period.id + '/' + reference.toLowerCase()
  if (!opaqueId(movementId, 160)) return fail(ctx, 'invalid')
  const token = external || bankAccount !== primaryAccount ? await reserve(ctx, period, bankAccount, movementId) : null
  const allocationId = token?.id ?? reference.toLowerCase()
  const receipt = { bankAccount, movementId, allocationId }
  if (await ctx.db.collection('bankDecisions').count({ book: period.book, period: period.id, bankAccount, decisionId: allocationId }))
    return fail(ctx, 'conflict', 409)
  if (external && await ctx.db.collection('bankDecisions').count({ book: period.book, bankAccount, lineId: external })) {
    const known = await ctx.db.collection('ledger').count({ book: period.book, period: period.id, operation: 'allocation/' + allocationId })
    if (!known) return fail(ctx, 'conflict', 409)
  }
  const result = await submit(ctx, period, invoice, {
    type: 'allocation', book: row.book, period: row.period, invoiceId: row.id, customer: invoice.customer,
    allocationId, reference, day: input.day,
    amount: { currency: 'PLN', amount: input.amount.amount },
  }, receipt, external ? undefined : {
    invoice: row, bankAccount, choice: input.resolution, selected: input.selectedMovement, version: input.reviewVersion,
  })
  if ('requiresResolution' in result || 'linked' in result) return result
  return { ...result, ...receipt }
})

const salesReport = defineAction(app, {
  title: source('salesReport'), effect: 'read',
  description: 'Read customer invoices in one company and month with approval, posting and payment status and exact remaining amounts.',
  input: { ...scope, offset: f.number({ min: 0, integer: true }) },
}, async ({ book, period, offset }, ctx): Promise<SalesReport> => {
  const p = await guard(ctx, book, period, false)
  const size = pageSize(ctx, 30)
  const documents = await ctx.db.collection('invoices').list({
    where: { book, period }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: size + 1, offset: offset ?? 0,
  })
  const page = documents.slice(0, size)
  if (!page.length) return { rows: [], size, more: false, period: p, bankAccounts: [primaryAccount] }
  const invoice = { in: page.map(row => row.id) }
  const [approvals, balances, accounts] = await Promise.all([
    ctx.db.collection('invoiceApprovals').list({ where: { period, invoice }, limit: size }),
    ctx.db.collection('ledger').balance({
      where: { book, period, invoice, account: 'customer' }, groupBy: ['invoice', 'kind', 'reversal'], sum: ['amount'],
    }),
    ctx.db.collection('ledger').balance({
      where: { book, period, account: 'bank' }, groupBy: ['bankAccount'], sum: ['amount'],
    }),
  ])
  const bankAccounts = [...new Set([primaryAccount, ...accounts.filter(r => r.group.bankAccount).map(r => String(r.group.bankAccount))])]
  const approved = new Set(approvals.map(r => r.invoice))
  const rows = page.map((row): SalesRow => {
    const lines = balances.filter(item => item.group.invoice === row.id)
    const reversed = lines.some(item => item.group.kind === 'sale' && item.group.reversal)
    const paid = lines.reduce((sum, item) => item.group.kind === 'allocation' ? sum - units(item.money!.amount!.PLN!) : sum, 0n)
    const outstanding = lines.reduce((sum, item) => sum + units(item.money!.amount!.PLN!), 0n)
    const status = reversed ? 'reversed' : !lines.length ? approved.has(row.id) ? 'approved' : 'draft'
      : outstanding === 0n ? 'settled' : paid > 0n ? 'partial' : 'posted'
    return { ...row, status, paid: decimal(paid), outstanding: decimal(outstanding) }
  })
  return { rows, size, more: documents.length > size, period: p, bankAccounts }
})

export const salesActions = { registerInvoice, approveInvoice, postInvoice, allocatePayment, salesReport }
