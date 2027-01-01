import { daysBetween, firstOfMonth, intersect, lastOfMonth, minDay, onMonthDay, round, yearSpan, type Day, type Facts, type Span, type WorkingTime } from '../rules/core'
import type { AccountUnit, Grant, LeavePack } from '../rules/leave'
import { PARTS, type DrawOrder, type EntryKind, type Part, type Rounding, type Unit } from './catalog'
import type { CountedDay } from './counting'

/** One entry of the leave account as the rules need it. */
export type Entry = {
  id?: string
  year: number
  part: Part
  kind: EntryKind
  amount: number
  label?: string | null
  rule?: string | null
  keys?: readonly string[] | null
  absence?: string | null
  on?: Day | null
  note?: string | null
  /** Set on an entry that reverses another; such pairs net to zero. */
  reverses?: string | null
}

/** A policy as it applies in one year (L1, L6, L7, L20). */
export type Policy = { extraDays: number; defaultDays: number | null; negativeDays: number; rounding: Rounding; contractualExpires: string | null; carryCap: number | null; limitDays: number | null; drawOrder: DrawOrder }
export const DEFAULT_POLICY: Policy = { extraDays: 0, defaultDays: null, negativeDays: 0, rounding: 'up-half', contractualExpires: null, carryCap: null, limitDays: null, drawOrder: 'statutory' }

export const unitName = (u: AccountUnit): Unit => u.unit
/** Days of the account unit in one day: 1, or the hours of a day. */
export const perDay = (u: AccountUnit) => (u.unit === 'hours' ? u.hoursPerDay : 1)

export function roundDays(days: number, rounding: Rounding): number {
  if (rounding === 'up-half') return Math.ceil(round(days * 2, 6)) / 2
  if (rounding === 'nearest-half') return Math.round(days * 2) / 2
  return round(days, 2)
}

/** The leave year a day falls in, named by the year it starts in. */
export function leaveYearOf(day: Day, yearStart: string): number {
  const y = Number(day.slice(0, 4))
  return day >= onMonthDay(yearStart, y) ? y : y - 1
}

/** The year start a pack declares (`<cc>.leave.yearStart`), or 1 January. */
export function yearStartOf(pack: LeavePack, on: Day): string {
  if (!pack.country) return '01-01'
  return pack.values.find((v) => v.key === `${pack.country!.toLowerCase()}.leave.yearStart` && v.validFrom <= on && (v.validUntil === null || on <= v.validUntil))?.value as string ?? '01-01'
}

/** The part of a span's months a span covers, summed in twelfths of a year: a full month is 1/12, a half month 1/24. */
function shareOfYear(span: Span): number {
  let months = 0
  for (let m = firstOfMonth(span.from); m <= span.to; m = nextMonth(m)) {
    const month = { from: m, to: lastOfMonth(m) }
    const cut = intersect(month, span)
    if (cut) months += (daysBetween(cut.from, cut.to) + 1) / (daysBetween(month.from, month.to) + 1)
  }
  return months / 12
}

const nextMonth = (m: Day): Day => {
  const y = Number(m.slice(0, 4))
  const mo = Number(m.slice(5, 7))
  return mo === 12 ? `${String(y + 1).padStart(4, '0')}-01-01` : `${m.slice(0, 4)}-${String(mo + 1).padStart(2, '0')}-01`
}

/** The days of a leave year the employment covers. */
export function employedIn(facts: Facts, year: number, yearStart: string): Span | null {
  const y = yearSpan(year, yearStart)
  return intersect(y, { from: facts.start, to: facts.exit ?? '9999-12-31' })
}

/**
 * The contractual and company parts of a year (L1, L7). Per working-time period, the contract's days beyond the
 * statutory part a whole year at that working time gives (`fullYear`, in the account's unit) are the contractual
 * days, pro rata by the share of the year the period covers; the policy's extra days likewise. Each rounded by the
 * policy. In the account's unit. The statutory part follows the law alone, so someone who joins in the first half
 * of a year (a full statutory year under § 4 BUrlG) still gets their share of the contractual days (OPEN-220, Max
 * to confirm).
 */
export function companyTargets(input: { facts: Facts; year: number; yearStart: string; unit: AccountUnit; fullYear: (w: WorkingTime) => number; policy: Policy }): { contractual: number; company: number } {
  const employed = employedIn(input.facts, input.year, input.yearStart)
  if (!employed) return { contractual: 0, company: 0 }
  const per = perDay(input.unit)
  let extra = 0
  for (const w of input.facts.workingTime) {
    const span = intersect(employed, { from: w.from, to: w.to ?? '9999-12-31' })
    if (!span) continue
    const days = w.contractualLeave ?? input.policy.defaultDays ?? 0
    extra += Math.max(0, days - input.fullYear(w) / per) * shareOfYear(span)
  }
  const contractual = Math.max(0, roundDays(extra, input.policy.rounding)) * per
  const company = roundDays(input.policy.extraDays * shareOfYear(employed), input.policy.rounding) * per
  return { contractual: round(contractual, 4), company: round(company, 4) }
}

/** What has been posted, net of reversals, per key. */
function net(entries: readonly Entry[], keyOf: (e: Entry) => string | null): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of entries) {
    const k = keyOf(e)
    if (k !== null) out.set(k, round((out.get(k) ?? 0) + e.amount, 6))
  }
  return out
}

/**
 * The grant entries to post so a year's grants are what the rules say today: the pack's statutory grants per
 * kind, the contractual and the company part. Only the difference is posted; nothing is edited.
 */
export function grantEntries(input: { year: number; grants: readonly Grant[]; contractual: number; company: number; posted: readonly Entry[] }): Entry[] {
  // A grant is known by its part, kind and day: a grant whose day moved (10 years reached later, PL4) is taken back on the old day and given on the new one.
  const keyOf = (part: string, label: string, on: Day | null | undefined) => `${part}|${label}|${on ?? ''}`
  const posted = net(input.posted.filter((e) => e.kind === 'grant' && e.year === input.year), (e) => keyOf(e.part, e.label ?? '', e.on))
  const want = new Map<string, { part: Part; label: string; amount: number; rule: string | null; keys: readonly string[]; on: Day | null }>()
  for (const g of input.grants) {
    const k = keyOf('statutory', g.kind, g.on)
    const prev = want.get(k)
    want.set(k, { part: 'statutory', label: g.kind, amount: round((prev?.amount ?? 0) + g.amount, 6), rule: g.rule, keys: [...new Set([...(prev?.keys ?? []), ...g.keys])], on: g.on })
  }
  want.set(keyOf('contractual', 'annual', null), { part: 'contractual', label: 'annual', amount: input.contractual, rule: 'core.L1.contractual', keys: [], on: null })
  want.set(keyOf('company', 'annual', null), { part: 'company', label: 'annual', amount: input.company, rule: 'core.L1.company', keys: [], on: null })
  const out: Entry[] = []
  for (const k of new Set([...want.keys(), ...posted.keys()])) {
    const w = want.get(k)
    const [part, label, on] = k.split('|') as [Part, string, string]
    const diff = round((w?.amount ?? 0) - (posted.get(k) ?? 0), 4)
    if (Math.abs(diff) < 1e-6) continue
    out.push({ year: input.year, part, kind: 'grant', amount: diff, label, rule: w?.rule ?? null, keys: w?.keys ?? [], on: on || null })
  }
  return out
}

/** What days before `before` may still take of a part whose leave partly counts from that day on. */
export type Cap = { before: Day; left: number }

/** One part of one year of the account, with what is left and when it expires. */
export type Bucket = { year: number; part: Part; left: number; expiresOn: Day | null; caps?: readonly Cap[] }

/** What a day may take of a part: what is left, without what counts only from a later day on. Below zero when too much was taken. */
export const usableOn = (b: Bucket, on: Day): number => Math.min(b.left, ...(b.caps ?? []).filter((c) => c.before > on).map((c) => c.left))

function takeOn(b: Bucket, amount: number, on: Day): void {
  b.left = round(b.left - amount, 6)
  if (b.caps) b.caps = b.caps.map((c) => (c.before > on ? { ...c, left: round(c.left - amount, 6) } : c))
}

/** What is left per year and part. */
export function bucketsOf(entries: readonly Entry[], expiresOn: (year: number, part: Part) => Day | null): Bucket[] {
  const left = net(entries, (e) => `${e.year}:${e.part}`)
  return [...left.entries()].map(([k, v]) => {
    const [y, part] = k.split(':') as [string, Part]
    return { year: Number(y), part, left: v, expiresOn: expiresOn(Number(y), part) }
  })
}

const RANK: Readonly<Record<DrawOrder, readonly Part[]>> = { statutory: PARTS, contractual: ['contractual', 'company', 'statutory'] }

/**
 * Which days a booking takes (L6, OPEN-231): the older year first, as the older claim is met first; within a
 * year the statutory part before the contractual and company parts (the BAG line for Germany, and art. 168 KP's
 * overdue days first for Poland), unless the policy of the day's year says the contractual days go first. Only
 * years already started and parts not expired on the day. What no part covers is taken from the day's own year,
 * statutory, and leaves it below zero.
 */
export function draw(buckets: Bucket[], days: readonly CountedDay[], yearStart: string, orderOf: (year: number) => DrawOrder = () => 'statutory'): { year: number; part: Part; amount: number; on: Day }[] {
  const taken = new Map<string, { year: number; part: Part; amount: number; on: Day }>()
  const take = (year: number, part: Part, amount: number, on: Day) => {
    const k = `${year}:${part}`
    const t = taken.get(k)
    taken.set(k, { year, part, amount: round((t?.amount ?? 0) + amount, 6), on: t ? minDay(t.on, on) : on })
  }
  for (const d of days) {
    let need = d.amount
    if (need <= 0) continue
    const year = leaveYearOf(d.date, yearStart)
    const rank = RANK[orderOf(year)]
    const usable = buckets
      .filter((b) => b.year <= year && usableOn(b, d.date) > 1e-9 && (b.expiresOn === null || b.expiresOn >= d.date))
      .sort((a, b) => a.year - b.year || rank.indexOf(a.part) - rank.indexOf(b.part) || (a.expiresOn ?? '9999-12-31').localeCompare(b.expiresOn ?? '9999-12-31'))
    for (const b of usable) {
      if (need <= 1e-9) break
      const n = Math.min(usableOn(b, d.date), need)
      takeOn(b, n, d.date)
      need = round(need - n, 6)
      take(b.year, b.part, n, d.date)
    }
    if (need > 1e-9) {
      take(year, 'statutory', need, d.date)
      const own = buckets.find((b) => b.year === year && b.part === 'statutory')
      if (own) takeOn(own, need, d.date)
      else buckets.push({ year, part: 'statutory', left: -need, expiresOn: null })
    }
  }
  return [...taken.values()].map((t) => ({ ...t, amount: round(t.amount, 4) }))
}

/** What is left now to book from, for a day: usable parts not expired on that day, net of what is pending and without leave that counts from a later day on. */
export function available(buckets: readonly Bucket[], on: Day, yearStart: string): number {
  const year = leaveYearOf(on, yearStart)
  return round(
    buckets.filter((b) => b.year <= year && (b.expiresOn === null || b.expiresOn >= on)).reduce((s, b) => s + usableOn(b, on), 0),
    4,
  )
}

