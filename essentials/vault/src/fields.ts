import type { Field, ItemSection } from './item'
import { stored } from './field-kinds'

const place = <T>(list: T[], from: number, to: number): T[] => {
  if (from === to || from < 0 || from >= list.length || to < 0 || to >= list.length) return list
  const next = [...list]
  next.splice(to, 0, next.splice(from, 1)[0]!)
  return next
}
const at = <T>(list: T[], index: number, change: (value: T) => T) => list.map((value, i) => (i === index ? change(value) : value))

export const FIELD_TYPES = ['password', 'url', 'email', 'phone', 'date', 'otp', 'securityAnswer', 'address', 'signIn'] as const
export type FieldType = (typeof FIELD_TYPES)[number]
export const newField = (kind: FieldType | 'text', label = ''): Field =>
  kind === 'text' ? { label, value: '', concealed: false } : { label, value: '', concealed: kind === 'password' || kind === 'otp' || kind === 'securityAnswer', kind }

const addField = (sections: ItemSection[], section: number, field: Field) => at(sections, section, (s) => ({ ...s, fields: [...s.fields, field] }))
export const appendField = (sections: ItemSection[], field: Field): ItemSection[] => {
  const last = sections.length - 1
  return last >= 0 && !sections[last]!.title.trim() ? addField(sections, last, field) : [...sections, { title: '', fields: [field] }]
}
export const changeField = (sections: ItemSection[], section: number, field: number, patch: Partial<Field>) => at(sections, section, (s) => ({ ...s, fields: at(s.fields, field, (f) => ({ ...f, ...patch })) }))
export const placeField = (sections: ItemSection[], section: number, from: number, to: number) => at(sections, section, (s) => ({ ...s, fields: place(s.fields, from, to) }))
export const removeField = (sections: ItemSection[], section: number, field: number) => at(sections, section, (s) => ({ ...s, fields: s.fields.filter((_, i) => i !== field) }))

export function tidySections(sections: ItemSection[]): ItemSection[] {
  return sections
    .map((s) => ({ ...s, title: s.title.trim(), fields: s.fields.filter((f) => f.label.trim() || f.value).map((f) => ({ ...f, label: f.label.trim(), value: stored(f.kind, f.value) })) }))
    .filter((s) => s.fields.length)
}

export function mergeTags(tags: string[], more: string[]): string[] {
  return more.map((tag) => tag.trim()).filter(Boolean).reduce((all, tag) => all.some((t) => t.toLowerCase() === tag.toLowerCase()) ? all : [...all, tag], tags)
}

export function sortIds<T>(items: T[], key: (item: T) => string): string[] {
  const seen = new Map<string, number>()
  return items.map((item) => { const k = key(item), n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}\u0000${n}` })
}
