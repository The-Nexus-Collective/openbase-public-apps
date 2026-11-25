import type { Calculation, PropertyType } from '../openbase.app'

export type CalcValue = { kind: 'count' | 'number' | 'percent' | 'date' | 'dateRange'; value?: number; from?: string; to?: string }

export const COUNT_CALCULATIONS: Calculation[] = ['countAll', 'countValues', 'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty']
export const NUMBER_CALCULATIONS: Calculation[] = ['sum', 'average', 'median', 'min', 'max', 'range']
export const DATE_CALCULATIONS: Calculation[] = ['earliest', 'latest', 'dateRange']
export const CHECK_CALCULATIONS: Calculation[] = ['countAll', 'checked', 'unchecked', 'percentChecked', 'percentUnchecked']
const NUMERIC: PropertyType[] = ['number', 'formula', 'rollup', 'uniqueId']
const DATED: PropertyType[] = ['date', 'created', 'edited']

/** The calculations a property offers under a table: counts for all, and sums for numbers, earliest and latest for dates, checked for checkboxes. */
export function calculationsFor(type: PropertyType | 'title'): Calculation[] {
  if (type === 'button') return []
  if (type === 'checkbox') return CHECK_CALCULATIONS
  if (NUMERIC.includes(type as PropertyType)) return [...COUNT_CALCULATIONS, ...NUMBER_CALCULATIONS]
  if (DATED.includes(type as PropertyType)) return [...COUNT_CALCULATIONS, ...DATE_CALCULATIONS]
  return COUNT_CALCULATIONS
}
