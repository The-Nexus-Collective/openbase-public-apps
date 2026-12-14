import type { FormSpec, Question } from './doc'
import { response } from './rsvp'

export const ACCESS = ['public', 'link', 'invite'] as const
export type Variant = { id: string; label: string; access: typeof ACCESS[number] }
export type RegistrationLinks = Record<string, { key: string; access: Variant['access']; emails?: string[] }>

export function readVariants(raw: unknown, issues: string[]): Variant[] | undefined {
  if (raw == null) return
  const result: Variant[] = []
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 12) {
    issues.push('Use 2 to 12 registration variants or omit variants')
    return
  }
  for (const item of raw) {
    if (typeof item?.id !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(item.id) ||
        typeof item.label !== 'string' || !item.label.trim() || item.label.length > 60 ||
        !ACCESS.includes(item.access) || result.some(v => v.id === item.id || v.label === item.label.trim())) {
      issues.push('Use distinct variant IDs and names and a valid access mode')
      continue
    }
    result.push({ id: item.id, label: item.label.trim(), access: item.access })
  }
  if (result[0]?.id !== 'default' || result[0].access !== 'public') issues.push('The first variant must be public with ID default')
  return result
}

export function readScope(raw: unknown, variants: Variant[] | undefined, q: Question, earlier: Question[], issues: string[]) {
  const ids = variants?.map(v => v.id) ?? []
  if (raw != null) {
    if (!Array.isArray(raw) || !raw.length || raw.some(id => !ids.includes(id)) || new Set(raw).size !== raw.length) {
      issues.push(q.id + ': choose existing registration variants')
    } else q.variants = [...raw]
  }
  const parents = [...q.showIf ?? [], ...q.optionRules?.flatMap(rule => rule.showIf) ?? []]
  for (const condition of parents) {
    const scope = earlier.find(p => p.id === condition.question)?.variants
    if (scope && (q.variants ?? ids).some(id => !scope.includes(id))) issues.push(q.id + ': condition missing in this variant')
  }
}

/** Guests get only this form, with no sibling names, IDs, or question scopes. */
export function formFor(form: FormSpec, id = 'default'): FormSpec {
  const { variants, questions, ...copy } = form
  if (!variants) return form
  // An invitation is bound to the verified address, including on a form that otherwise skips email.
  if (variants.some(v => v.id === id && v.access === 'invite')) delete copy.noEmail
  return { ...copy, questions: questions.filter(q => !q.variants || q.variants.includes(id)).map(({ variants: _, ...q }) => q) }
}

export function seatLimit(form: FormSpec, selected: FormSpec, maxSeats: number) {
  if (response(selected.questions, {}).hasCompanion) return 2
  return form.variants && response(form.questions, {}).hasCompanion ? 1 : maxSeats
}
