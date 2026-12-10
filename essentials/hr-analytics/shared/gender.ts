import type { Money } from '@openbase/app-sdk'

/**
 * Figures by gender as HR Core counts them (`gender-figures@1`, decision of
 * 2026-12-01): no person's gender ever reaches HR Analytics, only counts per
 * group, empty where a count is under the workspace's minimum or could be
 * worked out from others, and pay per currency only for those who may read
 * every pay counted. HR Analytics groups and names them; it counts nothing.
 */
/** HR Core's default minimum group size (`DEFAULT_MIN_GROUP`), used when the reader gets none of its counts: never laxer than any minimum HR can set. */
export const DEFAULT_MINIMUM = 5

export const GENDER_GROUPINGS = ['team', 'location', 'legalEntity', 'relationship'] as const
export type GenderGrouping = (typeof GENDER_GROUPINGS)[number]

export type FigureRecord = {
  measure: string
  dimension: string
  group: string
  team: string | null
  location: string | null
  legalEntity: string | null
  relationship: string | null
  day: string
  minimum: number
  headcount: number | null
  female: number | null
  male: number | null
  diverse: number | null
  notStated: number | null
  currency: string | null
  paidFemale: number | null
  paidMale: number | null
  meanFemale: Money | null
  medianFemale: Money | null
  meanMale: Money | null
  medianMale: Money | null
  meanGap: number | null
  medianGap: number | null
}

/** `key` is the ref of the team, location or legal entity, the relationship, '' for none, or 'all' for the company. */
export type GenderRow = { key: string; label: string | null; headcount: number; female: number | null; male: number | null; diverse: number | null; notStated: number | null }

export type PayRow = {
  key: string
  label: string | null
  currency: string
  paidFemale: number | null
  paidMale: number | null
  meanFemale: Money | null
  medianFemale: Money | null
  meanMale: Money | null
  medianMale: Money | null
  meanGap: number | null
  medianGap: number | null
}

const NONE = 'none'
const ALL = 'all'

/** The key of a record within its grouping; null for a row whose team, location or legal entity is gone, which waits for HR Core's next count. */
function keyOf(r: FigureRecord): string | null {
  if (r.dimension === 'company') return ALL
  if (r.group === NONE) return ''
  if (r.dimension === 'relationship') return r.relationship ?? r.group
  const ref = r.dimension === 'team' ? r.team : r.dimension === 'location' ? r.location : r.dimension === 'legalEntity' ? r.legalEntity : null
  return ref
}

/**
 * The company and the groups of one grouping (none: the company only),
 * headcount and pay, as far as the reader may read them at HR Core. `names`
 * gives the names of teams, locations and legal entities by ref.
 */
export function genderReport(records: readonly FigureRecord[], groupBy: GenderGrouping | null, names: ReadonlyMap<string, string>) {
  const wanted = (r: FigureRecord) => r.dimension === 'company' || (groupBy !== null && r.dimension === groupBy)
  const label = (r: FigureRecord, key: string) => (r.dimension === 'company' || !key || r.dimension === 'relationship' ? null : (names.get(key) ?? null))
  let company: GenderRow | null = null
  const groups: GenderRow[] = []
  const pay: PayRow[] = []
  let day: string | null = null
  let minimum: number | null = null
  for (const r of records) {
    if (!wanted(r)) continue
    const key = keyOf(r)
    if (key === null) continue
    if (day === null || r.day > (day as string)) day = r.day
    minimum = r.minimum
    if (r.measure === 'headcount') {
      const row: GenderRow = { key, label: label(r, key), headcount: r.headcount ?? 0, female: r.female, male: r.male, diverse: r.diverse, notStated: r.notStated }
      if (r.dimension === 'company') company = row
      else groups.push(row)
    } else if (r.measure === 'pay' && r.currency) {
      pay.push({
        key,
        label: label(r, key),
        currency: r.currency,
        paidFemale: r.paidFemale,
        paidMale: r.paidMale,
        meanFemale: r.meanFemale,
        medianFemale: r.medianFemale,
        meanMale: r.meanMale,
        medianMale: r.medianMale,
        meanGap: r.meanGap,
        medianGap: r.medianGap,
      })
    }
  }
  const byLabel = <T extends { key: string; label: string | null }>(a: T, b: T) =>
    a.key === ALL ? -1 : b.key === ALL ? 1 : !a.key ? 1 : !b.key ? -1 : (a.label ?? a.key).localeCompare(b.label ?? b.key)
  groups.sort((a, b) => b.headcount - a.headcount || byLabel(a, b))
  pay.sort((a, b) => byLabel(a, b) || (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0))
  return { day, minimum, groupBy, company, groups, pay }
}
