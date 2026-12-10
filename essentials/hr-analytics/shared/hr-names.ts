/**
 * HR Core's names for the values its contracts publish (the contracts' `names` action, OPEN-267 #32):
 * `{ [field]: { [value]: { [language]: name } } }`. The app shows HR Core's word for a relationship, an exit
 * type or a pay interval instead of translating the value again, and keeps its own word only while HR Core
 * names none (HR Core not installed, or a value added later).
 */
export type HrNames = Record<string, Record<string, Record<string, string>>>

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What the holder answered, keeping only names that are words; anything else names nothing. */
export function namesOf(answer: unknown): HrNames {
  const fields: HrNames = {}
  if (!isMap(answer)) return fields
  for (const [field, values] of Object.entries(answer)) {
    if (!isMap(values)) continue
    const named: Record<string, Record<string, string>> = {}
    for (const [value, names] of Object.entries(values)) {
      if (!isMap(names)) continue
      const words = Object.fromEntries(Object.entries(names).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''))
      if (Object.keys(words).length) named[value] = words
    }
    fields[field] = named
  }
  return fields
}

/** HR Core's word for `value` of `field` in `language`, or the app's own word while HR Core names none. */
export function hrName(names: HrNames | null | undefined, field: string, value: string, language: string, own: string): string {
  const named = names && Object.hasOwn(names, field) ? names[field] : undefined
  const words = named && Object.hasOwn(named, value) ? named[value] : undefined
  return (words && Object.hasOwn(words, language) ? words[language] : undefined) ?? own
}
