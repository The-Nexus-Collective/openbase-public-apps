import { addMonths } from './requests'

/** A base pay entry at full time a year, in cents, from the day it took effect. */
export type PayStep = { validFrom: string; yearly: number; currency: string }

/**
 * Whether the pay rose after a return from leave (Art. 10(2)(e) Directive 2023/970): a base pay entry that took
 * effect after the return day, within a year of it and not after `today`, paying more at full time than the entry
 * before it in the same currency. At full time, so coming back part-time is no cut and going back to full time no raise.
 */
export function raisedAfter(returnedOn: string, steps: readonly PayStep[], today: string): boolean {
  const until = addMonths(returnedOn, 12) < today ? addMonths(returnedOn, 12) : today
  const sorted = [...steps].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  return sorted.some((s, i) => i > 0 && s.validFrom > returnedOn && s.validFrom <= until && s.currency === sorted[i - 1]!.currency && s.yearly > sorted[i - 1]!.yearly)
}

export type ReturnShares = { women: { returned: number; raised: number }; men: { returned: number; raised: number } }

/** The share of women and men with a raise after returning, from one return per person (the first of the year). */
export function sharesOf(people: readonly { sex: string | null; raised: boolean }[]): ReturnShares {
  const of = (sex: string) => {
    const group = people.filter((p) => p.sex === sex)
    return { returned: group.length, raised: group.filter((p) => p.raised).length }
  }
  return { women: of('female'), men: of('male') }
}
