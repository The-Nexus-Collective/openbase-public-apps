import { placeText } from '../shared/place'
import type { DatabaseProperty, PropertyType, SelectChoice, Unmatched } from '../openbase.app'

export const CONVERTIBLE: ReadonlySet<PropertyType> = new Set<PropertyType>(['text', 'number', 'date', 'select', 'multi', 'checkbox', 'url', 'email', 'phone', 'place', 'status', 'person', 'relation'])
export const CONVERTIBLE_FROM: ReadonlySet<PropertyType> = CONVERTIBLE
export const LINKED: ReadonlySet<PropertyType> = new Set<PropertyType>(['person', 'relation'])

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^\+?[0-9 ()./-]{3,40}$/
const URL = /^https?:\/\/\S+$/i
const YES = /^(yes|true|1|✓|x|on|ja|tak)$/i
const TEXT_MAX = 2_000
const MISSED_KEPT = 20
const LABEL_MAX = 100

export type Target = { type: PropertyType; slot: string; options: SelectChoice[] }
export type AddOption = (label: string) => string | null

const endOf = (slot: string) => slot.replace(/^date/, 'dateEnd')
const idsOf = (raw: unknown): string[] => (typeof raw === 'string' ? raw.split('|').filter(Boolean) : [])

export function textOf(from: DatabaseProperty, cell: Record<string, unknown>): string | null {
  const raw = cell[from.slot]
  if (raw === null || raw === undefined || raw === '') return null
  const label = (id: unknown) => (from.options ?? []).find((o) => o.id === id)?.label ?? null
  switch (from.type) {
    case 'number':
      return typeof raw === 'number' ? String(raw) : null
    case 'date': {
      const end = cell[endOf(from.slot)]
      return typeof raw === 'string' ? (typeof end === 'string' && end ? `${raw} → ${end}` : raw) : null
    }
    case 'select':
    case 'status':
      return label(raw)
    case 'multi': {
      const labels = idsOf(raw).map(label).filter((l): l is string => !!l)
      return labels.length ? labels.join(', ') : null
    }
    case 'checkbox':
      return raw === true ? 'Yes' : null
    default:
      return typeof raw === 'string' ? raw : null
  }
}

const pad = (n: string) => n.padStart(2, '0')

function real(y: string, m: string, d: string): string | null {
  const iso = `${y}-${pad(m)}-${pad(d)}`
  const at = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : null
}

function dateOf(text: string): string | null {
  const v = text.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(v)
  if (iso) return real(iso[1]!, iso[2]!, iso[3]!)
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v)
  if (dotted) return real(dotted[3]!, dotted[2]!, dotted[1]!)
  const slashed = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(v)
  if (slashed) return real(slashed[1]!, slashed[2]!, slashed[3]!)
  return null
}

function numberOf(text: string): number | null {
  let v = text.replace(/[^\d.,eE+-]/g, '')
  if (!/\d/.test(v)) return null
  const dot = v.lastIndexOf('.')
  const comma = v.lastIndexOf(',')
  if (dot >= 0 && comma >= 0) v = comma > dot ? v.replace(/\./g, '').replace(',', '.') : v.replace(/,/g, '')
  else if (comma >= 0) v = /^-?\d{1,3}(,\d{3})+$/.test(v) ? v.replace(/,/g, '') : v.replace(',', '.')
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function fromText(to: Target, text: string, addOption: AddOption): Record<string, unknown> | null {
  const v = text.trim()
  if (!v) return null
  switch (to.type) {
    case 'text':
      return { [to.slot]: v.slice(0, TEXT_MAX) }
    case 'url':
      return URL.test(v) ? { [to.slot]: v.slice(0, TEXT_MAX) } : null
    case 'email':
      return EMAIL.test(v) && v.length <= 254 ? { [to.slot]: v } : null
    case 'phone':
      return PHONE.test(v) && v.replace(/\D/g, '').length >= 3 ? { [to.slot]: v } : null
    case 'place': {
      const text = placeText(v)
      return text === null ? null : { [to.slot]: text }
    }
    case 'number': {
      const n = numberOf(v)
      return n === null ? null : { [to.slot]: n }
    }
    case 'date': {
      const [a, b] = v.split(' → ')
      const start = a ? dateOf(a) : null
      if (!start) return null
      const end = b ? dateOf(b) : null
      return { [to.slot]: start, [endOf(to.slot)]: end && end >= start ? end : null }
    }
    case 'checkbox':
      return YES.test(v) ? { [to.slot]: true } : null
    case 'select':
    case 'status': {
      const id = addOption(v.slice(0, LABEL_MAX))
      return id ? { [to.slot]: id } : null
    }
    case 'multi': {
      const ids = [...new Set(v.split(',').map((p) => p.trim()).filter(Boolean).map((p) => addOption(p.slice(0, LABEL_MAX))).filter((id): id is string => !!id))]
      return ids.length ? { [to.slot]: `|${ids.join('|')}|` } : null
    }
    default:
      return null
  }
}

/** The fields to write into the target slot for one row, or null when the value does not fit the new type. */
export function converted(from: DatabaseProperty, cell: Record<string, unknown>, to: Target, addOption: AddOption): Record<string, unknown> | null {
  const raw = cell[from.slot]
  const single = (t: string) => t === 'select' || t === 'status'
  if (single(from.type) && single(to.type)) return typeof raw === 'string' && raw ? { [to.slot]: raw } : null
  if (single(from.type) && to.type === 'multi') return typeof raw === 'string' && raw ? { [to.slot]: `|${raw}|` } : null
  if (from.type === 'multi' && single(to.type)) {
    const first = idsOf(raw)[0]
    return first ? { [to.slot]: first } : null
  }
  if (from.type === 'checkbox' && to.type === 'number') return raw === true ? { [to.slot]: 1 } : null
  if (from.type === 'number' && to.type === 'checkbox') return typeof raw === 'number' && raw !== 0 ? { [to.slot]: true } : null
  const text = textOf(from, cell)
  return text === null ? null : fromText(to, text, addOption)
}

export const namesIn = (text: string | null): string[] => (text ? [...new Set(text.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean))] : [])

export const isEmail = (v: string) => EMAIL.test(v) && v.length <= 254

export function matchedIds(names: string[], found: ReadonlyMap<string, string>, max: number, missed: Unmatched): string[] {
  const ids: string[] = []
  for (const name of names) {
    const id = found.get(name.toLowerCase())
    if (id) {
      if (!ids.includes(id) && ids.length < max) ids.push(id)
      continue
    }
    missed.count += 1
    if (missed.values.length < MISSED_KEPT && !missed.values.includes(name)) missed.values.push(name.slice(0, LABEL_MAX))
  }
  return ids
}
