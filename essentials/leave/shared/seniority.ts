import { addDays, addYears, spanDays, type Day, type Facts, type Span } from '../rules/core'

/**
 * Leave seniority as the pack reads it (PQ3): HR Core's `employment@1.leaveSeniorityFrom`, the day it counts
 * from as one unbroken stretch, read as "0 years on that day"; without one, HR's interim figure in Leave
 * (`leaveSeniorityYears`, dated); without either, nothing was credited and it counts from the start. When HR
 * Core does not let the reader see the date (a manager), only the interim figure applies.
 */
export function seniorityOf(input: {
  from: Day | null
  masked: boolean
  start: Day
  interim: { years: number; on: Day } | null
}): Facts['leaveSeniority'] {
  if (input.from) return { years: 0, on: input.from }
  if (input.interim) return input.interim
  return input.masked ? null : { years: 0, on: input.start }
}

/**
 * Days of absences that do not count for leave seniority (Poland: unpaid leave, art. 174 § 2 KP) move the day
 * it counts from later, so each threshold is reached that much later. Only absences before the day the largest
 * threshold would be reached count.
 */
export function pauseSeniority(seniority: Facts['leaveSeniority'], paused: readonly Span[], thresholdYears: number): Facts['leaveSeniority'] {
  if (!seniority || !paused.length) return seniority
  let on = seniority.on
  for (const span of [...paused].sort((a, b) => a.from.localeCompare(b.from))) {
    const reached = addYears(on, thresholdYears - seniority.years)
    if (span.from >= reached) break
    on = addDays(on, spanDays(span))
  }
  return { years: seniority.years, on }
}
