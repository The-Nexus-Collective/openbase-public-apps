import { admin, pln, report, type Scope } from './support'
import { sale, type Selection } from './sales-support'

export const line = (amount = '100', id = 'provider-100') => ({
  id, day: '2026-01-08', reference: 'Statement', party: 'Buyer A', amount: pln(amount),
})
export const match = (id: string, selection: Selection, amount = '50', receiptId?: string) =>
  ({ kind: 'match', id, documentId: selection.invoice, amount: pln(amount), receiptId })
export const undo = (id: string, matchId: string) => ({ kind: 'undo', id, matchId, reason: 'Wrong invoice' })
export type Result = { replay: boolean; movementId: string; unallocated: { amount: string; currency: string } }
export const reconcile = (scope: Scope, matches: unknown[], statement = line(), bankAccount = 'primary', client = admin) =>
  client.action<Result>('reconcileReceipt', { ...scope, bankAccount, line: statement, matches })
export async function split(scope: Scope) {
  const a = (await sale(scope, 'First')).selection
  const b = (await sale(scope, 'Second')).selection
  return { a, b, left: match('left', a), right: match('right', b) }
}
export async function totals(scope: Scope) {
  const { trial } = await report(scope)
  return Object.fromEntries(trial.map(t => [t.account, t.closing]))
}
