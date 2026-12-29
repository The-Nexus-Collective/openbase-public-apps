export type Scope = Readonly<{ book: string; period: string; month: string }>
export type PLN = Readonly<{ amount: string; currency: 'PLN' }>
type Document = Readonly<{
  book: string
  period: string
  invoiceId: string
  customer: string
  reference: string
  day: string
}>
export type Invoice = Document & Readonly<{ type: 'invoice'; net: PLN; vat: PLN }>
export type Allocation = Document & Readonly<{ type: 'allocation'; allocationId: string; amount: PLN }>
export type ReceivableEvent = Invoice | Allocation
type Account = 'customer' | 'revenue' | 'outputVAT' | 'bank'
type Line = { account: Account; amount: PLN }
export type JournalProposal = {
  book: string
  period: string
  operation: string
  reference: string
  day: string
  kind: 'general'
  lines: Line[]
}

type Failure = 'invalid' | 'scope' | 'conflict' | 'missing_invoice' | 'overpayment'
export class ReceivableError extends Error {
  readonly code: Failure
  constructor(code: Failure) {
    super(code)
    this.code = code
  }
}

function grosze(value: PLN): bigint {
  if (value?.currency !== 'PLN' || typeof value.amount !== 'string' || !/^\d{1,13}(?:\.\d{1,2})?$/.test(value.amount))
    throw new ReceivableError('invalid')
  const [whole, fraction = ''] = value.amount.split('.')
  return BigInt(whole! + fraction.padEnd(2, '0'))
}

function pln(value: bigint): PLN {
  const magnitude = value < 0n ? -value : value
  const sign = value < 0n ? '-' : ''
  return { currency: 'PLN', amount: sign + String(magnitude / 100n) + '.' + String(magnitude % 100n).padStart(2, '0') }
}

function identifier(value: string, limit: number) {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > limit)
    throw new ReceivableError('invalid')
}

function normalize(scope: Scope, event: ReceivableEvent): ReceivableEvent {
  if (scope.book !== event.book || scope.period !== event.period) throw new ReceivableError('scope')
  identifier(event.invoiceId, 112)
  identifier(event.customer, 160)
  if (typeof event.reference !== 'string' || typeof event.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(event.day))
    throw new ReceivableError('invalid')
  const reference = event.reference.normalize('NFC').trim().replace(/\s+/gu, ' ')
  identifier(reference, 80)
  const date = new Date(event.day)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== event.day)
    throw new ReceivableError('invalid')
  if (event.day.slice(0, 7) !== scope.month) throw new ReceivableError('scope')
  const { book, period, invoiceId, customer, day } = event
  const common = { book, period, invoiceId, customer, day, reference }
  if (event.type === 'invoice') {
    const net = grosze(event.net)
    if (!net) throw new ReceivableError('invalid')
    return { ...common, type: 'invoice', net: pln(net), vat: pln(grosze(event.vat)) }
  }
  if (event.type !== 'allocation') throw new ReceivableError('invalid')
  identifier(event.allocationId, 109)
  const amount = grosze(event.amount)
  if (!amount) throw new ReceivableError('invalid')
  return { ...common, type: 'allocation', allocationId: event.allocationId, amount: pln(amount) }
}

function operationOf(event: ReceivableEvent) {
  return event.type === 'invoice' ? 'invoice/' + event.invoiceId : 'allocation/' + event.allocationId
}

function linesFor(event: ReceivableEvent): Line[] {
  if (event.type === 'allocation') {
    return [
      { account: 'bank', amount: event.amount },
      { account: 'customer', amount: pln(-grosze(event.amount)) },
    ]
  }
  const net = grosze(event.net)
  const vat = grosze(event.vat)
  const lines: Line[] = [
    { account: 'customer', amount: pln(net + vat) },
    { account: 'revenue', amount: pln(-net) },
  ]
  if (vat) lines.push({ account: 'outputVAT', amount: pln(-vat) })
  return lines
}

/** Project one change against accepted events in one authorized book and month, in acceptance order.
 * The caller must commit the event and proposed lines together under its period version check.
 */
export function proposeReceivable(scope: Scope, accepted: readonly ReceivableEvent[], request: ReceivableEvent) {
  identifier(scope.book, 120)
  identifier(scope.period, 120)
  const candidate = normalize(scope, request)
  const operation = operationOf(candidate)
  const seen = new Map<string, ReceivableEvent>()
  const invoices = new Map<string, { invoice: Invoice; gross: bigint; remaining: bigint }>()
  const references = new Set<string>()

  function apply(event: ReceivableEvent) {
    const key = operationOf(event)
    if (seen.has(key)) throw new ReceivableError('conflict')
    if (event.type === 'invoice') {
      const identity = JSON.stringify([event.customer, event.reference.toLowerCase()])
      if (references.has(identity)) throw new ReceivableError('conflict')
      references.add(identity)
      const gross = grosze(event.net) + grosze(event.vat)
      invoices.set(event.invoiceId, { invoice: event, gross, remaining: gross })
    } else {
      const target = invoices.get(event.invoiceId)
      if (!target || target.invoice.customer !== event.customer) throw new ReceivableError('missing_invoice')
      if (event.day < target.invoice.day) throw new ReceivableError('invalid')
      const amount = grosze(event.amount)
      if (amount > target.remaining) throw new ReceivableError('overpayment')
      target.remaining -= amount
    }
    seen.set(key, event)
  }

  for (const event of accepted) apply(normalize(scope, event))
  const prior = seen.get(operation)
  // Compare canonical fields before checking the residual, including retries after settlement.
  if (prior && JSON.stringify(prior) !== JSON.stringify(candidate)) throw new ReceivableError('conflict')
  if (!prior) apply(candidate)
  const { gross, remaining } = invoices.get(candidate.invoiceId)!
  const proposal: JournalProposal | null = prior ? null : {
    book: scope.book, period: scope.period, operation, day: candidate.day,
    reference: candidate.reference, kind: 'general', lines: linesFor(candidate),
  }
  return {
    operation, replay: !!prior, proposal, event: prior ? null : candidate,
    gross: pln(gross), allocated: pln(gross - remaining), outstanding: pln(remaining),
    projectedStatus: remaining === 0n ? 'settled' : remaining === gross ? 'posted' : 'partial',
  }
}
