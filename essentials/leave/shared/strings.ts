import { defineStrings, type StringKey } from '@openbase/app-sdk'
import de from '../strings/de.json'
import en from '../strings/en.json'
import nb from '../strings/nb.json'
import pl from '../strings/pl.json'
import { formatDate, formatNumber } from './format'

// English is the source; an Essential ships every platform language (ADR 0051).
export const strings = defineStrings('en', { en, de, pl, nb })

export type Key = StringKey<keyof typeof en>

/** A placeholder's value: the same in every language, or written for each (a date, a number). `count` picks the plural form. */
export type Localized = string | number | ((language: string) => string)

/**
 * One string in every language Leave speaks, each with its dates and numbers as that language writes them
 * (OPEN-229): for notices and notifications, which reach people in many languages at once.
 */
export function inEveryLanguage(key: Key, vars: Readonly<Record<string, Localized>> = {}): Record<string, string> {
  return Object.fromEntries(
    strings.languages.map((language) => [language, strings.for(language)(key, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === 'function' ? v(language) : v])))]),
  )
}

/** A day as each language writes it. */
export const inDate = (iso: string) => (language: string) => formatDate(iso, language)

/** A number as each language writes it. */
export const inNumber = (n: number) => (language: string) => formatNumber(n, language)

/** A period of days as each language writes it: one day, or from – to. */
export const inPeriod = (from: string, to: string) => (language: string) => (from === to ? formatDate(from, language) : `${formatDate(from, language)} – ${formatDate(to, language)}`)
