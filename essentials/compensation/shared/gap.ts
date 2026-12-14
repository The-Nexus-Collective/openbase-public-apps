/**
 * The indicators of the gender pay gap report (C15, Art. 9(1) Directive 2023/970), computed in memory from pay and
 * gender HR reads (C4); only these figures are kept. Pay is in cents a year at full time: `base` the base pay,
 * `extra` the complementary or variable components (everything but base pay). A gap is the difference of the men's
 * and the women's figure in percent of the men's; positive when women earn less. Not legal advice.
 */

/** `hours`: the hours of a full-time year where the person works (the full-time week × 52), for the hourly pay level; 2080 when unknown. */
export type GapMember = { sex: 'female' | 'male' | 'diverse' | 'not-stated' | null; base: number; extra: number; category: string | null; hours?: number | null }

/** Hours of a full-time year when the working time names no full-time week. */
export const DEFAULT_YEAR_HOURS = 40 * 52

/** A gap figure, or null when a sex has fewer people than the minimum, so no one's pay can be read from it. */
export type Gap = number | null

export type Indicators = {
  women: number
  men: number
  /** (a) mean gap of all pay, (c) median gap of all pay. */
  meanGap: Gap
  medianGap: Gap
  /** (a), (c) on the hourly pay level (Art. 3(1)(b)): gross pay of the year per hour of a full-time year where the person works. */
  meanGapHourly: Gap
  medianGapHourly: Gap
  /** (b), (d) the same for complementary or variable components, among those who receive them. */
  meanGapExtra: Gap
  medianGapExtra: Gap
  /** (e) share of women and of men receiving complementary or variable components, in percent. */
  extraShareWomen: number | null
  extraShareMen: number | null
  /** (f) per pay quartile from the lowest, the share of women and of men in percent. */
  quartiles: { women: number; men: number }[] | null
}

export type CategoryFigures = { category: string; women: number; men: number; gapBase: Gap; gapExtra: Gap; hidden: boolean }

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
const pct = (x: number) => Math.round(x * 10) / 10

/** The gap of two groups' figures in percent of the men's, or null when either group is below the minimum or the men's figure is 0. */
export function gapOf(women: number[], men: number[], f: (xs: number[]) => number, min: number): Gap {
  if (women.length < min || men.length < min || !women.length || !men.length) return null
  const m = f(men)
  return m > 0 ? pct(((m - f(women)) / m) * 100) : null
}

/** Indicators (a)–(f) of a legal entity for a year. Only women and men count; other genders and unknown are left out, as the Directive compares those two. */
export function indicatorsOf(members: readonly GapMember[], min: number): Indicators {
  const w = members.filter((m) => m.sex === 'female')
  const m = members.filter((x) => x.sex === 'male')
  const total = (x: GapMember) => x.base + x.extra
  const hourly = (x: GapMember) => total(x) / (x.hours && x.hours > 0 ? x.hours : DEFAULT_YEAR_HOURS)
  const ok = w.length >= min && m.length >= min
  const wExtra = w.filter((x) => x.extra > 0)
  const mExtra = m.filter((x) => x.extra > 0)
  let quartiles: Indicators['quartiles'] = null
  if (ok) {
    const both = [...w, ...m].sort((a, b) => total(a) - total(b))
    quartiles = [0, 1, 2, 3].map((q) => {
      const part = both.slice(Math.floor((both.length * q) / 4), Math.floor((both.length * (q + 1)) / 4))
      const women = part.filter((x) => x.sex === 'female').length
      return part.length ? { women: pct((women / part.length) * 100), men: pct(((part.length - women) / part.length) * 100) } : { women: 0, men: 0 }
    })
  }
  return {
    women: w.length,
    men: m.length,
    meanGap: gapOf(w.map(total), m.map(total), mean, min),
    medianGap: gapOf(w.map(total), m.map(total), median, min),
    meanGapHourly: gapOf(w.map(hourly), m.map(hourly), mean, min),
    medianGapHourly: gapOf(w.map(hourly), m.map(hourly), median, min),
    meanGapExtra: gapOf(wExtra.map((x) => x.extra), mExtra.map((x) => x.extra), mean, min),
    medianGapExtra: gapOf(wExtra.map((x) => x.extra), mExtra.map((x) => x.extra), median, min),
    extraShareWomen: ok ? pct((wExtra.length / w.length) * 100) : null,
    extraShareMen: ok ? pct((mExtra.length / m.length) * 100) : null,
    quartiles,
  }
}

/** Indicator (g): the mean gap per category of workers, base and complementary apart; a category with too few of either sex is hidden. */
export function categoriesOf(members: readonly GapMember[], min: number): CategoryFigures[] {
  const names = [...new Set(members.map((m) => m.category).filter((c): c is string => Boolean(c)))].sort((a, b) => a.localeCompare(b))
  return names.map((category) => {
    const of = members.filter((m) => m.category === category)
    const w = of.filter((m) => m.sex === 'female')
    const m = of.filter((x) => x.sex === 'male')
    const hidden = w.length < min || m.length < min
    return {
      category,
      women: hidden ? 0 : w.length,
      men: hidden ? 0 : m.length,
      gapBase: hidden ? null : gapOf(w.map((x) => x.base), m.map((x) => x.base), mean, min),
      gapExtra: hidden ? null : gapOf(w.map((x) => x.extra), m.map((x) => x.extra), mean, min),
      hidden,
    }
  })
}

/** The categories whose gap reaches the threshold (5 % under the Directive) in either direction: each needs a justification or a remedy. */
export function flagged(categories: readonly CategoryFigures[], threshold: number): CategoryFigures[] {
  return categories.filter((c) => !c.hidden && ((c.gapBase !== null && Math.abs(c.gapBase) >= threshold) || (c.gapExtra !== null && Math.abs(c.gapExtra) >= threshold)))
}

export type Component = { kind: string; amount: { amount: string; currency: string }; recurrence: string; validFrom: string; validTo?: string | null }

const TIMES: Record<string, number> = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1 }

/**
 * The complementary or variable pay of a year in cents, in one currency: every recurring component in force on `day`
 * for a whole year, and every one-time payment paid in the year. A target bonus is a promise, not pay, so it is left out.
 */
export function extraOfYear(components: readonly Component[], year: number, day: string, currency: string): number {
  let total = 0
  for (const c of components) {
    if (c.kind === 'target-bonus' || c.amount.currency !== currency) continue
    const cents = Math.round(Number(c.amount.amount) * 100)
    if (c.recurrence === 'once') {
      if (c.validFrom.startsWith(`${year}-`)) total += cents
    } else if (c.validFrom <= day && (!c.validTo || c.validTo >= day)) total += cents * (TIMES[c.recurrence] ?? 0)
  }
  return total
}

/** One person against the colleagues of the other sex in their category paid more at full time. */
export type PairRow = { employee: string; category: string; sex: 'female' | 'male'; total: number; higher: number; largest: number }

/**
 * The pairwise view (BAG 23 October 2025, 8 AZR 300/24): one colleague of the other sex doing work of equal value and
 * paid more suffices for the presumption of discrimination; group sizes and medians do not matter for it. For each
 * woman and man, the colleagues of the other sex in the same category paid more (base and other pay, a year at full
 * time) and the largest difference in percent of their own pay; only people with at least one. HR's check, never kept.
 */
export function pairwise(members: readonly (GapMember & { employee: string })[]): PairRow[] {
  const total = (m: GapMember) => m.base + m.extra
  const rows: PairRow[] = []
  for (const m of members) {
    if ((m.sex !== 'female' && m.sex !== 'male') || !m.category || total(m) <= 0) continue
    const above = members.filter((o) => o.category === m.category && o.sex !== m.sex && (o.sex === 'female' || o.sex === 'male') && total(o) > total(m))
    if (!above.length) continue
    const top = Math.max(...above.map(total))
    rows.push({ employee: m.employee, category: m.category, sex: m.sex, total: total(m), higher: above.length, largest: pct(((top - total(m)) / total(m)) * 100) })
  }
  return rows.sort((a, b) => a.category.localeCompare(b.category) || b.largest - a.largest)
}

/** What an analysis compares: all pay, base pay, other pay, or one component kind among those who receive it. */
export type PayBasis = 'total' | 'base' | 'extra' | `kind:${string}`
export const SEGMENTS = ['none', 'category', 'family', 'level', 'tenure', 'location', 'team'] as const
export type Segment = (typeof SEGMENTS)[number]

export type SegmentRow = { segment: string; women: number; men: number; meanGap: Gap; medianGap: Gap; hidden: boolean }

/** Years since a start day on a day, as a band: under 1, 1–3, 3–5, 5–10, 10 and more. */
export function tenureBand(startDate: string | null, day: string): string | null {
  if (!startDate) return null
  const years = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / (365.25 * 86_400_000)
  return years < 1 ? 'tenure:0-1' : years < 3 ? 'tenure:1-3' : years < 5 ? 'tenure:3-5' : years < 10 ? 'tenure:5-10' : 'tenure:10+'
}

/**
 * The gap per segment for one kind of pay (HR's analysis beyond indicator (g)): mean and median of the men's figure
 * minus the women's in percent of the men's; a segment with fewer than `min` women or men shows no figure. A component
 * kind compares those who receive it. Computed in memory, kept nowhere (C4).
 */
export function segmentGaps(members: readonly (GapMember & { kinds?: Record<string, number> })[], pay: PayBasis, segmentOf: (m: GapMember & { kinds?: Record<string, number> }) => string | null, min: number): SegmentRow[] {
  const value = (m: GapMember & { kinds?: Record<string, number> }): number | null => {
    if (pay === 'total') return m.base + m.extra
    if (pay === 'base') return m.base
    if (pay === 'extra') return m.extra > 0 ? m.extra : null
    const v = m.kinds?.[pay.slice(5)] ?? 0
    return v > 0 ? v : null
  }
  const by = new Map<string, { w: number[]; m: number[] }>()
  for (const x of members) {
    if (x.sex !== 'female' && x.sex !== 'male') continue
    const v = value(x)
    const s = segmentOf(x)
    if (v === null || s === null) continue
    const g = by.get(s) ?? { w: [], m: [] }
    ;(x.sex === 'female' ? g.w : g.m).push(v)
    by.set(s, g)
  }
  return [...by.entries()]
    .map(([segment, g]) => {
      const meanGap = gapOf(g.w, g.m, mean, min)
      return { segment, women: g.w.length, men: g.m.length, meanGap, medianGap: gapOf(g.w, g.m, median, min), hidden: meanGap === null }
    })
    .sort((a, b) => a.segment.localeCompare(b.segment))
}

export type CycleGapRow = { category: string; women: number; men: number; before: Gap; after: Gap; widens: boolean }

/**
 * Whether a cycle's proposals widen the gap in base pay at full time in a category (§ 7 EntgTranspG, CD6): the mean
 * gap before and after, per category; a category with fewer than `min` women or men shows no figure. Widens when the
 * gap after is larger than before by more than a tenth of a point. HR's check, kept nowhere (C4).
 */
export function cycleGaps(rows: readonly { sex: GapMember['sex']; category: string | null; before: number; after: number }[], min: number): CycleGapRow[] {
  const by = new Map<string, { wb: number[]; mb: number[]; wa: number[]; ma: number[] }>()
  for (const r of rows) {
    if ((r.sex !== 'female' && r.sex !== 'male') || !r.category) continue
    const g = by.get(r.category) ?? { wb: [], mb: [], wa: [], ma: [] }
    if (r.sex === 'female') {
      g.wb.push(r.before)
      g.wa.push(r.after)
    } else {
      g.mb.push(r.before)
      g.ma.push(r.after)
    }
    by.set(r.category, g)
  }
  return [...by.entries()]
    .map(([category, g]) => {
      const before = gapOf(g.wb, g.mb, mean, min)
      const after = gapOf(g.wa, g.ma, mean, min)
      return { category, women: g.wb.length, men: g.mb.length, before, after, widens: before !== null && after !== null && after - before > 0.1 }
    })
    .sort((a, b) => Number(b.widens) - Number(a.widens) || a.category.localeCompare(b.category))
}

/** The legal entity a form starts on: the first where the HR person reads anyone, else the first; '' without any. */
export function firstRead(entities: readonly { ref: string; headcount: number }[]): string {
  return (entities.find((e) => e.headcount > 0) ?? entities[0])?.ref ?? ''
}
