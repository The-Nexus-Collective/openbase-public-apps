import { addDays, type Day } from '../rules/core'

/**
 * The leave the Directive asks about (Art. 10(2)(e) 2023/970): maternity, paternity, parental and carers' leave.
 * Leave's categories: maternity; parental, which holds paternity and parental leave and Poland's childcare leave;
 * care, which holds carers' leave (DE PflegeZG, PL art. 173¹ KP).
 */
export const RETURN_CATEGORIES: readonly string[] = ['maternity', 'parental', 'care']

/**
 * The days a person came back from such leave: the day after each unbroken stretch of it (leave that follows on
 * the next day joins the stretch, so maternity leave straight into parental leave is one return). Only days that
 * have come, and none at or after the employment's end: leaving from leave is no return.
 */
export function returnDays(leave: readonly { startDate: Day; endDate: Day }[], exit: Day | null, today: Day): Day[] {
  const sorted = [...leave].sort((a, b) => a.startDate.localeCompare(b.startDate))
  const out: Day[] = []
  let end: Day | null = null
  for (const s of sorted) {
    if (end !== null && s.startDate <= addDays(end, 1)) {
      if (s.endDate > end) end = s.endDate
      continue
    }
    if (end !== null) out.push(addDays(end, 1))
    end = s.endDate
  }
  if (end !== null) out.push(addDays(end, 1))
  return out.filter((d) => d <= today && (!exit || d <= exit))
}
