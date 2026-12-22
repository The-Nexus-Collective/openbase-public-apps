import { units } from '../shared/accounting'
import { opaqueId } from './bank-identity'
import { clean, positive } from './policy'

export type BankScope = { book: string; period: string; bankAccount: string }
export type Statement = { id: string; day: string; reference: string; party: string; amount: bigint }
export type Match = { id: string; documentId: string; amount: bigint; receiptId?: string }
export type Undo = { id: string; matchId: string; reason: string }
export type Decision = Match | Undo

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function money(v: unknown) {
  return record(v) && v.currency === 'PLN' && typeof v.amount === 'string' && positive(v.amount) ? units(v.amount) : 0n
}
function scoped(scope: BankScope, row: Record<string, unknown>) {
  return Object.entries(scope).every(([key, value]) => !(key in row) || row[key] === value)
}

export function statement(scope: BankScope, month: string, row: unknown): Statement | null {
  if (!opaqueId(scope.bankAccount, 100) || !record(row) || !scoped(scope, row)) return null
  const { id, day, reference, party } = row
  const amount = money(row.amount)
  if (!opaqueId(id, 160) || !opaqueId(reference, 80) || !opaqueId(party, 160) || !amount ||
      typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.slice(0, 7) !== month ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return null
  return { id, day, reference, party, amount }
}

export function decisions(scope: BankScope, lineId: string, input: unknown): Decision[] | null {
  // A new movement needs two lines and each match needs two lines and its journal decision.
  if (!Array.isArray(input) || !input.length || input.length > 6) return null
  const result: Decision[] = []
  const ids = new Set<string>()
  for (const row of input as unknown[]) {
    if (!record(row) || !scoped(scope, row) || !opaqueId(row.id) || ids.has(row.id) ||
        ('lineId' in row && row.lineId !== lineId)) return null
    ids.add(row.id)
    if (row.kind === 'undo') {
      if (!opaqueId(row.matchId) || typeof row.reason !== 'string' || !clean(row.reason) || row.reason.length > 240) return null
      result.push({ id: row.id, matchId: row.matchId, reason: clean(row.reason) })
      continue
    }
    const amount = money(row.amount)
    if (('kind' in row && row.kind !== 'match') || !opaqueId(row.documentId) || !amount) return null
    const op = row.receiptOperation
    if (op !== undefined && (typeof op !== 'string' || !op.startsWith('allocation/'))) return null
    const receiptId = op === undefined ? row.receiptId : op.slice('allocation/'.length)
    if (receiptId !== undefined && (!opaqueId(receiptId) || receiptId === row.id ||
        (row.receiptId !== undefined && row.receiptId !== receiptId))) return null
    result.push({ id: row.id, documentId: row.documentId, amount, receiptId })
  }
  return result
}
