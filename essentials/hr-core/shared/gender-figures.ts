/**
 * Figures by gender (Q8, decision of 2026-12-01): gender leaves HR Core only
 * as counts per group, and only where no person's gender can be read from
 * them. A count below the minimum group size is hidden, and so is every
 * count it could be worked out from: another count of the same group (the
 * group's headcount is known) and the same gender in another group of the
 * same grouping (the company's count is known). Pay is shown per gender
 * only where every gender paid in that currency reaches the minimum.
 */

/** The groupings HR Analytics already uses that HR Core counts by gender; `company` is everyone. */
export const GENDER_DIMENSIONS = ['company', 'team', 'location', 'legalEntity', 'relationship'] as const
export type GenderDimension = (typeof GENDER_DIMENSIONS)[number]

/** A row holds the headcount of a group, or its pay in one currency. */
export const GENDER_MEASURES = ['headcount', 'pay'] as const
export type GenderMeasure = (typeof GENDER_MEASURES)[number]

/** The genders as counted; a person without one recorded counts as not stated. */
export const GENDER_KEYS = ['female', 'male', 'diverse', 'notStated'] as const
export type GenderKey = (typeof GENDER_KEYS)[number]

/**
 * Five, the threshold statistics offices and HR tools commonly use for
 * small cells (OpenHR hides groups under 5 as well): small enough for teams
 * of a mid-sized company, large enough that a count rarely points at a
 * person. A workspace may raise it, or lower it to three at least.
 */
export const DEFAULT_MIN_GROUP = 5
export const MIN_GROUP_FLOOR = 3
export const MIN_GROUP_CEILING = 50

export type Counts = Record<GenderKey, number>
export type Shown = Record<GenderKey, number | null>

/** The gender as stored in personal details, as counted here. */
export function genderKeyOf(stored: string | null | undefined): GenderKey {
  return stored === 'female' || stored === 'male' || stored === 'diverse' ? stored : 'notStated'
}

export type Row = { id: string; dimension: GenderDimension; counts: Counts }

/**
 * Which counts of each row stay visible. Rows are the company (id
 * `company`) and the groups of every grouping. Repeats until nothing more
 * needs hiding; it only ever hides, so it ends.
 */
export function suppress(rows: readonly Row[], minimum: number): Map<string, Shown> {
  const hidden = new Map<string, Set<GenderKey>>(rows.map((r) => [r.id, new Set<GenderKey>()]))
  const hide = (row: Row, g: GenderKey) => {
    const set = hidden.get(row.id)!
    if (set.has(g)) return false
    set.add(g)
    return true
  }
  const smallestShown = (candidates: readonly { row: Row; g: GenderKey }[]) =>
    candidates.filter((c) => !hidden.get(c.row.id)!.has(c.g) && c.row.counts[c.g] > 0).sort((a, b) => a.row.counts[a.g] - b.row.counts[b.g] || a.row.id.localeCompare(b.row.id))[0] ?? null

  const company = rows.find((r) => r.dimension === 'company') ?? null
  for (let round = 0, changed = true; changed && round < 1000; round++) {
    changed = false
    for (const row of rows) {
      const nonZero = GENDER_KEYS.filter((g) => row.counts[g] > 0)
      // Everyone of one gender: any count would name the gender of each of them.
      if (nonZero.length <= 1) {
        for (const g of GENDER_KEYS) changed = hide(row, g) || changed
        continue
      }
      for (const g of GENDER_KEYS) if (row.counts[g] < minimum) changed = hide(row, g) || changed
      // One hidden count is the headcount minus the others: hide a second one.
      const hiddenNonZero = nonZero.filter((g) => hidden.get(row.id)!.has(g))
      if (hiddenNonZero.length === 1) {
        const next = smallestShown(GENDER_KEYS.map((g) => ({ row, g })))
        if (next) changed = hide(next.row, next.g) || changed
      }
    }
    if (!company) continue
    for (const dimension of GENDER_DIMENSIONS) {
      if (dimension === 'company') continue
      const groups = rows.filter((r) => r.dimension === dimension)
      for (const g of GENDER_KEYS) {
        if (hidden.get(company.id)!.has(g)) continue
        // One hidden count of a gender is the company's count minus the other groups': hide a second one.
        const hiddenNonZero = groups.filter((r) => hidden.get(r.id)!.has(g) && r.counts[g] > 0)
        if (hiddenNonZero.length !== 1) continue
        const next = smallestShown(groups.map((row) => ({ row, g })))
        changed = (next ? hide(next.row, g) : hide(company, g)) || changed
      }
    }
  }
  return new Map(rows.map((r) => [r.id, Object.fromEntries(GENDER_KEYS.map((g) => [g, hidden.get(r.id)!.has(g) ? null : r.counts[g]])) as Shown]))
}

/**
 * A group's full-time yearly base pay of women and men in one currency:
 * how many, the mean and the median, rounded to whole units, and the gap
 * (men's minus women's, in percent of men's). All of it stays empty unless
 * women and men are both shown and every gender paid in that currency
 * reaches the minimum: else the group's overall pay, which pay readers see
 * elsewhere, would give away a hidden group's pay and with it who is in it.
 */
export type PayByGender = {
  currency: string
  paidFemale: number | null
  paidMale: number | null
  meanFemale: string | null
  medianFemale: string | null
  meanMale: string | null
  medianMale: string | null
  meanGap: number | null
  medianGap: number | null
}

const whole = (n: number) => Math.round(n).toFixed(2)

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

const gap = (men: number, women: number) => (men > 0 ? Math.round(((men - women) / men) * 1000) / 10 : null)

/** Pay figures of a group from full-time yearly amounts per gender and currency, given which counts of the group are shown. */
export function payByGender(values: readonly { gender: GenderKey; currency: string; amount: number }[], shown: Shown, minimum: number): PayByGender[] {
  const byCurrency = new Map<string, Record<GenderKey, number[]>>()
  for (const v of values) {
    const set = byCurrency.get(v.currency) ?? { female: [], male: [], diverse: [], notStated: [] }
    set[v.gender].push(v.amount)
    byCurrency.set(v.currency, set)
  }
  const out: PayByGender[] = []
  for (const [currency, set] of [...byCurrency].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const paid = GENDER_KEYS.filter((g) => set[g].length > 0)
    const ok = set.female.length > 0 && set.male.length > 0 && paid.every((g) => shown[g] !== null && set[g].length >= minimum)
    if (!ok) {
      out.push({ currency, paidFemale: null, paidMale: null, meanFemale: null, medianFemale: null, meanMale: null, medianMale: null, meanGap: null, medianGap: null })
      continue
    }
    const stats = (list: number[]) => {
      const sorted = [...list].sort((a, b) => a - b)
      return { mean: sorted.reduce((s, n) => s + n, 0) / sorted.length, median: median(sorted) }
    }
    const women = stats(set.female)
    const men = stats(set.male)
    out.push({
      currency,
      paidFemale: set.female.length,
      paidMale: set.male.length,
      meanFemale: whole(women.mean),
      medianFemale: whole(women.median),
      meanMale: whole(men.mean),
      medianMale: whole(men.median),
      meanGap: gap(Math.round(men.mean), Math.round(women.mean)),
      medianGap: gap(Math.round(men.median), Math.round(women.median)),
    })
  }
  return out
}
