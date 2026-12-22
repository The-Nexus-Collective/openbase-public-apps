import type { BankDecision } from '../openbase.app'
import { units } from '../shared/accounting'
import { primaryAccount } from './bank-identity'
import type { BankScope, Match, Statement } from './bank-input'
import { fail, type Ctx } from './policy'

export async function priorReceipt(ctx: Ctx, scope: BankScope, line: Statement, requested?: Match) {
  const { book, period, bankAccount } = scope
  const ledger = ctx.db.collection('ledger')
  const bank = { book, period, kind: 'allocation' as const, account: 'bank' }
  const receiptId = requested?.receiptId
  if (receiptId) {
    const operation = 'allocation/' + receiptId
    const [rows, claimed] = await Promise.all([
      ledger.list({ where: { ...bank, operation }, limit: 2 }),
      ctx.db.collection('bankDecisions').count({ ...scope, operation, kind: 'link' }),
    ])
    const row = rows[0]
    if (claimed || !row || rows.length !== 1 || row.reversal || row.day !== line.day ||
        (row.bankAccount ?? primaryAccount) !== bankAccount || row.invoice !== requested.documentId ||
        units(row.amount.amount) !== line.amount || requested.amount !== line.amount)
      return fail(ctx, 'conflict', 409)
    return { operation, movementId: row.movementId ?? 'native/' + period + '/' + receiptId, allocationId: receiptId }
  }

  // Pre-integration receipts have no bankAccount column. Only the original primary account
  // can claim them. A coincident date and amount require explicit selection, never an auto-link.
  const groups = await ledger.balance({
    where: { ...bank, day: line.day }, groupBy: ['invoice', 'operation', 'bankAccount'], sum: ['amount'],
  })
  const possible = groups.filter(g => (g.group.bankAccount ?? primaryAccount) === bankAccount &&
    units(g.money!.amount!.PLN!) === line.amount)
  if (possible.length) {
    const ids = [...new Set(possible.map(g => String(g.group.invoice)))]
    const parties = await ctx.db.collection('invoices').list({ where: { book, period, id: { in: ids } }, limit: ids.length })
    if (parties.length !== ids.length) return fail(ctx, 'receiptRequired', 409)
    const sameParty = new Set(parties.filter(i => (i.partner ?? i.buyer) === line.party).map(i => i.id))
    const operations = possible.filter(g => sameParty.has(String(g.group.invoice))).map(g => String(g.group.operation))
    if (operations.length && await ctx.db.collection('bankDecisions').count({
      ...scope, kind: 'link', operation: { in: operations },
    }) !== operations.length) return fail(ctx, 'receiptRequired', 409)
  }
  return null
}

export async function validateBalances(ctx: Ctx, scope: BankScope, line: Statement, changes: Map<string, bigint>) {
  const { book, period } = scope
  const ids = [...changes.keys()]
  const [documents, lines] = await Promise.all([
    ctx.db.collection('invoices').list({ where: { book, period, id: { in: ids } }, limit: ids.length }),
    ctx.db.collection('ledger').balance({
      where: { book, period, invoice: { in: ids }, account: 'customer' },
      groupBy: ['invoice', 'kind', 'reversal'], sum: ['amount'],
    }),
  ])
  if (documents.length !== ids.length) return fail(ctx, 'denied', 403)
  const valid = documents.every(row => {
    const groups = lines.filter(g => g.group.invoice === row.id)
    const sale = groups.filter(g => g.group.kind === 'sale')
    return (row.partner ?? row.buyer) === line.party && row.day <= line.day && sale.length === 1 && !sale[0]!.group.reversal
  })
  if (!valid) return fail(ctx, 'needsSale')
  const excess = documents.some(row => {
    const balance = lines.reduce((n, g) => g.group.invoice === row.id ? n + units(g.money!.amount!.PLN!) : n, 0n)
    return changes.get(row.id)! > balance
  })
  if (excess) return fail(ctx, 'overpayment')
}

export async function reversalSources(ctx: Ctx, scope: BankScope, targets: BankDecision[]) {
  if (!targets.length) return []
  const { book, period } = scope
  const sources = await ctx.db.collection('ledger').list({
    where: { book, period, account: 'customer', kind: 'allocation', reversal: false,
      operation: { in: targets.map(t => t.operation) } },
    limit: targets.length,
  })
  if (!targets.every(t => sources.some(s => s.operation === t.operation && s.invoice === t.invoice &&
      units(s.amount.amount) === -units(t.amount.amount)))) return fail(ctx, 'conflict', 409)
  return sources
}
