/**
 * The yearly total compensation statement (C11): what a person's employment is worth in a year, line by line, from
 * pay HR reads in HR Core and the employer contributions HR enters per legal entity. Nothing is computed as payroll
 * would: contributions are the amounts or percentages HR gives, of the pay in the statement.
 */
import type { Component } from './gap'

export type Contribution = { label: string; kind: 'percent' | 'amount'; value: number }
export type StatementLine = { key: 'base' | 'component' | 'oneTime' | 'target' | 'contribution'; label: string | null; cents: number }

const TIMES: Record<string, number> = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1 }
const cents = (amount: string) => Math.round(Number(amount) * 100)

/**
 * The lines of a statement in one currency: base pay of the year as paid, each recurring component for a year, each
 * one-time payment of the year, the target bonus (a promise, outside the total) and the employer contributions; and the
 * total of pay and contributions.
 */
export function statementOf(input: { base: number | null; components: readonly Component[]; year: number; day: string; currency: string; contributions: readonly Contribution[] }): { lines: StatementLine[]; pay: number; total: number } {
  const lines: StatementLine[] = []
  if (input.base) lines.push({ key: 'base', label: null, cents: input.base })
  for (const c of input.components) {
    if (c.amount.currency !== input.currency) continue
    if (c.kind === 'target-bonus') {
      if (c.validFrom <= input.day && (!c.validTo || c.validTo >= input.day)) lines.push({ key: 'target', label: null, cents: cents(c.amount.amount) * (TIMES[c.recurrence] ?? 1) })
      continue
    }
    if (c.recurrence === 'once') {
      if (c.validFrom.startsWith(`${input.year}-`)) lines.push({ key: 'oneTime', label: c.kind, cents: cents(c.amount.amount) })
    } else if (c.validFrom <= input.day && (!c.validTo || c.validTo >= input.day)) lines.push({ key: 'component', label: c.kind, cents: cents(c.amount.amount) * (TIMES[c.recurrence] ?? 0) })
  }
  const pay = lines.filter((l) => l.key !== 'target').reduce((a, l) => a + l.cents, 0)
  for (const k of input.contributions) {
    const value = k.kind === 'percent' ? Math.round((pay * k.value) / 100) : Math.round(k.value * 100)
    if (value) lines.push({ key: 'contribution', label: k.label, cents: value })
  }
  const total = pay + lines.filter((l) => l.key === 'contribution').reduce((a, l) => a + l.cents, 0)
  return { lines, pay, total }
}
