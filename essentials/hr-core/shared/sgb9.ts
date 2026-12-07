/**
 * § 163 (2) SGB IX: an employer with at least 20 workplaces reports its
 * severely disabled employees and those of equal status for the past
 * calendar year to the Federal Employment Agency by 31 March. Dated values,
 * so a change of the law adds a row instead of changing one. HR Core tells
 * HR ahead of the day with the list it already makes (disabilityList).
 */
export const SGB9_REPORT_VALUES: readonly { validFrom: string; dueMonthDay: string; noticeDays: number; minWorkplaces: number }[] = [
  { validFrom: '2018-01-01', dueMonthDay: '03-31', noticeDays: 30, minWorkplaces: 20 },
]

function valuesOn(day: string) {
  return [...SGB9_REPORT_VALUES].filter((v) => v.validFrom <= day).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null
}

/** The report HR should hear about on `today`: the year it covers and its due day, from `noticeDays` before that day until it; null otherwise. */
export function sgb9ReportDue(today: string): { year: number; dueOn: string; minWorkplaces: number } | null {
  const v = valuesOn(today)
  if (!v) return null
  const dueOn = `${today.slice(0, 4)}-${v.dueMonthDay}`
  const from = new Date(`${dueOn}T00:00:00Z`)
  from.setUTCDate(from.getUTCDate() - v.noticeDays)
  if (today < from.toISOString().slice(0, 10) || today > dueOn) return null
  return { year: Number(today.slice(0, 4)) - 1, dueOn, minWorkplaces: v.minWorkplaces }
}

/**
 * The German legal entities that may have to report for `year`: those with
 * at least `minWorkplaces` employments running in it. More employments than
 * workplaces in the sense of § 156 SGB IX never means fewer, so none that
 * must report is left out; HR decides for the rest.
 */
export function reportingEntities(entities: readonly { id: string; country?: string | null }[], employments: readonly { legalEntity: string; startDate: string; exitDate?: string | null }[], year: number, minWorkplaces: number): string[] {
  const first = `${year}-01-01`
  const last = `${year}-12-31`
  return entities
    .filter((l) => l.country === 'DE')
    .filter((l) => employments.filter((e) => e.legalEntity === l.id && e.startDate <= last && (!e.exitDate || e.exitDate >= first)).length >= minWorkplaces)
    .map((l) => l.id)
}

/** The year the list on the people page covers: before 1 April the past one, which the report is due for. */
export function disabilityListYear(today: string): number {
  const year = Number(today.slice(0, 4))
  return today.slice(5) < '04-01' ? year - 1 : year
}
