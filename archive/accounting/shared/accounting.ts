import type { BalanceRow } from '@openbase/app-sdk'
import type { Bill, CustomerInvoice, Line, Period } from '../openbase.app'

export const chart = [
  'bank',
  'clearing',
  'cash',
  'customer',
  'inputVAT',
  'payable',
  'outputVAT',
  'equity',
  'revenue',
  'expense',
  'other',
] as const
export type Account = (typeof chart)[number]
export type DraftLine = { account: string; side: 'debit' | 'credit'; amount: string }
export type Choice = { label: string; value: string }
export type PeriodList = { months: Period[]; size: number; operator: boolean; more: boolean }
export type SalesRow = CustomerInvoice & {
  status: 'draft' | 'approved' | 'posted' | 'partial' | 'settled' | 'reversed'
  outstanding: string
  paid: string
}
export const primaryAccount = 'primary'
export type ReceiptOption = { movementId: string; reference: string; amount: string; applied: string; clearing: string }
export type PaymentReview = { requiresResolution: true; version: number; candidates: ReceiptOption[] }
export type SalesReport = { period: Period; bankAccounts: string[]; rows: SalesRow[]; more: boolean; size: number }
export type NamedAccount = { code: string; name: string; namePl: string; path?: string; inactive?: boolean }
export type Report = {
  accounts: NamedAccount[]
  period: Period
  size: number
  journalPrefix: string
  journal: Array<Line & { journalNumber?: string; postedAccount?: NamedAccount }>
  moreLines: boolean
  moreBills: boolean
  trial: Trial[]
  bills: Array<Bill & { status: 'draft' | 'approved' | 'posted' | 'reversed' }>
  reconciled: string[]
  reversed: string[]
}
export type Trial = { account: string; opening: string; debit: string; credit: string; closing: string }
export function decimal(value: bigint): string {
  const magnitude = value < 0n ? -value : value
  return (value < 0n ? '-' : '') + String(magnitude / 100n) + '.' + String(magnitude % 100n).padStart(2, '0')
}
export function units(value: string): bigint {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole! + fraction.padEnd(2, '0'))
}
export const pln = (units: bigint) => ({ amount: decimal(units), currency: 'PLN' })

export function trialBalance(groups: BalanceRow[]): Trial[] {
  const amounts = new Map<string, { opening: bigint; debit: bigint; credit: bigint }>()
  for (const { group, money } of groups) {
    const key = String(group.account)
    const row = amounts.get(key) ?? { opening: 0n, debit: 0n, credit: 0n }
    const value = units(money!.amount!.PLN!)
    if (group.kind === 'opening') row.opening += value
    else if (group.debit) row.debit += value
    else row.credit -= value
    amounts.set(key, row)
  }
  return Array.from(amounts, ([account, row]) => ({
    account,
    opening: decimal(row.opening),
    debit: decimal(row.debit),
    credit: decimal(row.credit),
    closing: decimal(row.opening + row.debit - row.credit),
  }))
}
