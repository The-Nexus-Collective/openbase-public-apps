import { areaKey, fieldKey, fieldsText, monthText, optionKey, personalKey, ruleKey, strings, type Key } from './strings'
import type { Check, Correction } from './close'
import type { ExportWords, ExportSource, ReadablePart } from './exports'
import { hrName, type HrNames } from './hr-names'

/** HR Core's names (OPEN-267 #32) of the contracts whose values Payroll data shows: employment@1, compensation@1, pay-component@1. */
export type PayrollNames = { employment?: HrNames; compensation?: HrNames; payComponent?: HrNames }

type T = ReturnType<typeof strings.for>
const SOURCE = strings.table('en') ?? {}
const known = (key: string): key is Key => key in SOURCE

/**
 * How the files people read (the readable file, the month file) name things, in the reader's language: parts, fields,
 * sources by the app they come from, never a key or a contract name (UI rule 8). HR Core's values (a relationship, an
 * exit type, a pay interval, a kind of pay component) take HR Core's names where it gives them. A key another app
 * gives that this app has no name for (an absence type of HR Leave) stays as it came.
 */
export function exportWords(t: T, names: PayrollNames = {}): ExportWords {
  const language = t.language
  const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`)) : iso)
  const number = (n: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(n)
  const field = (group: string, key: string): string => {
    if (group === 'personal') return known(personalKey(key)) ? t(personalKey(key)) : key
    if (group === 'job' || group === 'time' || group === 'balance') {
      const k = `${group}Field_${key}`
      return known(k) ? t(k) : key
    }
    return `${known(areaKey(group)) ? t(areaKey(group)) : group}: ${known(fieldKey(key)) ? t(fieldKey(key)) : key}`
  }
  const kindName = (kind: string) => {
    const k = `componentKind_${kind === 'other' ? 'otherValue' : kind.replace(/-/g, '_')}`
    return hrName(names.payComponent, 'kind', kind, language, known(k) ? t(k) : kind)
  }
  const value = (key: string, v: unknown): string => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'boolean') return t(v ? 'yes' : 'no')
    if (typeof v === 'number') return number(v)
    if (Array.isArray(v)) return v.map((x) => value(key, x)).join('; ')
    if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== '').map(([k, x]) => `${known(fieldKey(k)) ? t(fieldKey(k)) : k}: ${value(k, x)}`).join(', ')
    const s = String(v)
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return day(s)
    const option = optionKey(key, s)
    return hrName(names.employment, key, s, language, known(option) ? t(option) : s)
  }
  return {
    part: (part: ReadablePart) => t(`part_${part}` as Key),
    field,
    value,
    day,
    month: (m: string) => monthText(m, language),
    base: (interval: string) => `${t('basePay')} (${hrName(names.compensation, 'interval', interval, language, known(`interval_${interval}`) ? t(`interval_${interval}` as Key) : interval)})`,
    prorated: (method: string) => `${t('proRataForChecking')} (${known(`proration_${method.replace(/-/g, '_')}`) ? t(`proration_${method.replace(/-/g, '_')}` as Key) : method})`,
    component: (kind: string, name: string) => [kindName(kind), name].filter(Boolean).join(': '),
    absence: (type: string, from: string, to: string) => `${type}, ${day(from)} – ${day(to)}`,
    quantity: (n: number, unit: string) => {
      const k = unit === 'hours' ? 'unit_hours' : unit === 'days' ? 'unit_days' : null
      return k ? `${number(n)} ${t(k as Key, { count: n })}` : `${number(n)} ${unit}`
    },
    source: (key: ExportSource, detail?: string) => t(`exportSource_${key}` as Key, { detail: detail ?? '' }).replace(/[,:]\s*$/, ''),
    check: (c: Check) => t(ruleKey(c.rule), Object.fromEntries(Object.entries(c.data ?? {}).map(([k, v]) => [k, k === 'fields' ? fieldsText(t, String(v)) : typeof v === 'number' ? number(v) : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? day(String(v)) : /^\d{4}-\d{2}$/.test(String(v)) ? monthText(String(v), language) : String(v)]))),
    level: (level: Check['level']) => t(`level_${level}` as Key),
    correction: (c: Correction) => {
      const [first = '', ...rest] = c.field.split('.')
      if (c.part === 'master') return field(first, rest.join('.'))
      if (c.part === 'pay') return first === 'component' ? [kindName(rest[0] ?? ''), rest.slice(1).join('.')].filter(Boolean).join(': ') : t('basePay')
      if (c.part === 'time') return `${t('part_time')}: ${field('time', c.field)}`
      if (c.part === 'absence') return t('part_absences')
      return c.part
    },
  }
}
