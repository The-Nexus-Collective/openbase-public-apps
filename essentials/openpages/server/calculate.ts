import type { Calculation, DatabaseProperty } from '../openbase.app'
import { NUMBER_CALCULATIONS, type CalcValue } from '../shared/calculations'
import { isCellError } from './computed'

export type { CalcValue }

/** A cell as calculations see it: `null` when empty, a list for several values, a date as its start. */
export function calcInput(prop: DatabaseProperty | null, raw: unknown): unknown {
  if (raw === null || raw === undefined || raw === '' || isCellError(raw as never)) return null
  if (Array.isArray(raw)) return raw.length ? raw.map((v) => (v && typeof v === 'object' && 'id' in v ? (v as { id: string }).id : v)) : null
  if (typeof raw === 'object') return 'start' in raw && typeof (raw as { start: unknown }).start === 'string' ? (raw as { start: string }).start : prop?.type === 'verification' ? 'verified' : null
  return raw
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

const share = (part: number, all: number): CalcValue => ({ kind: 'percent', value: all ? part / all : 0 })

/** One calculation over the values of a property in the rows of a view or a group; `null` when it has nothing to say. */
export function calculate(calc: Calculation, values: unknown[]): CalcValue | null {
  const all = values.length
  const filled = values.filter((v) => v !== null)
  const flat = filled.flatMap((v) => (Array.isArray(v) ? v : [v]))
  switch (calc) {
    case 'countAll':
      return { kind: 'count', value: all }
    case 'countValues':
      return { kind: 'count', value: flat.length }
    case 'countUnique':
      return { kind: 'count', value: new Set(flat.map((v) => JSON.stringify(v))).size }
    case 'countEmpty':
      return { kind: 'count', value: all - filled.length }
    case 'countNotEmpty':
      return { kind: 'count', value: filled.length }
    case 'percentEmpty':
      return share(all - filled.length, all)
    case 'percentNotEmpty':
      return share(filled.length, all)
    case 'checked':
      return { kind: 'count', value: values.filter((v) => v === true).length }
    case 'unchecked':
      return { kind: 'count', value: values.filter((v) => v !== true).length }
    case 'percentChecked':
      return share(values.filter((v) => v === true).length, all)
    case 'percentUnchecked':
      return share(values.filter((v) => v !== true).length, all)
  }
  if (NUMBER_CALCULATIONS.includes(calc)) {
    const xs = flat.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    if (calc === 'sum') return { kind: 'number', value: xs.reduce((a, b) => a + b, 0) }
    if (!xs.length) return null
    if (calc === 'average') return { kind: 'number', value: xs.reduce((a, b) => a + b, 0) / xs.length }
    if (calc === 'median') return { kind: 'number', value: median(xs) }
    if (calc === 'min') return { kind: 'number', value: Math.min(...xs) }
    if (calc === 'max') return { kind: 'number', value: Math.max(...xs) }
    return { kind: 'number', value: Math.max(...xs) - Math.min(...xs) }
  }
  const dates = flat.filter((v): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))).sort()
  if (!dates.length) return null
  if (calc === 'earliest') return { kind: 'date', from: dates[0] }
  if (calc === 'latest') return { kind: 'date', from: dates[dates.length - 1] }
  return { kind: 'dateRange', from: dates[0], to: dates[dates.length - 1], value: Math.round((Date.parse(dates[dates.length - 1]!) - Date.parse(dates[0]!)) / 86_400_000) }
}
