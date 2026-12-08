import { countOf, ruleKey } from './findings'
import { strings, type Key } from './strings'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A day as a language writes it, e.g. 8 Dec 2026 or 08.12.2026. */
export const formatDay = (day: string, locale: string): string => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))

/** Values for a text in one language: a day as that language writes it, a number in its format; never `2026-12-08`. */
export function localised(vars: Readonly<Record<string, string | number>>, locale: string): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(vars).map(([k, v]) => [
      k,
      // `count` stays a number: it picks the plural form.
      k === 'count' ? v : typeof v === 'number'
        ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v)
        : ISO_DAY.test(v)
          ? formatDay(v, locale)
          : v,
    ]),
  )
}

type T = ReturnType<typeof strings.for>
type Vars = Readonly<Record<string, string | number>>

/** A rule's warning in one language, its days and numbers in that language's format. */
export const warningText = (t: T, rule: string, data: Readonly<Record<string, string | number>>): string => t(ruleKey(rule), { ...localised(data, t.language), ...countOf(rule, data) })

/**
 * A notification's title in every language Time ships, each with its own day
 * and number format. `vars` may depend on the language, for a text inside the
 * text such as a rule's warning.
 */
export function notice(key: Key, vars: Vars | ((t: T) => Vars) = {}): { title: string; translations: Record<string, { title: string }> } {
  const titles = Object.fromEntries(
    strings.languages.map((tag) => {
      const t = strings.for(tag)
      return [tag, t(key, localised(typeof vars === 'function' ? vars(t) : vars, t.language))]
    }),
  )
  const { [strings.source]: title = '', ...others } = titles
  return { title, translations: Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }])) }
}
