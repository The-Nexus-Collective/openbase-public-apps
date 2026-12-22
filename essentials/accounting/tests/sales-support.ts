import type { CustomerInvoice } from '../openbase.app'
import type { SalesReport } from '../shared/accounting'
import { admin, pln, type Scope } from './support'

export type Selection = Scope & { invoice: string }
type Result = { operation: string; replay: boolean }

export const draftSale = (scope: Scope, reference = 'Sale', client = admin) =>
  client.action<CustomerInvoice>('registerInvoice', {
    ...scope, reference, buyer: 'Buyer A', day: '2026-01-06', net: pln('200'), vat: pln('46'),
  })
export const approveSale = (selection: Selection, client = admin) =>
  client.action<{ replay: boolean }>('approveInvoice', selection)
export const postSale = (selection: Selection, client = admin) => client.action<Result>('postInvoice', selection)
export const collect = (selection: Selection, amount: string, reference = 'Collection', client = admin) =>
  client.action<Result>('allocatePayment', { ...selection, day: '2026-01-08', amount: pln(amount), reference })
export const sales = (scope: Scope & { offset?: number }, client = admin) => client.action<SalesReport>('salesReport', scope)

export async function sale(scope: Scope, reference = 'Sale') {
  const invoice = await draftSale(scope, reference)
  const selection = { ...scope, invoice: invoice.id }
  await approveSale(selection)
  const { operation } = await postSale(selection)
  return { selection, operation }
}
