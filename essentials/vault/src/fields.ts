import type { Field, ItemSection } from './item'
import { stored } from './field-kinds'

const move = <T>(list: T[], from: number, by: -1 | 1): T[] => {
  const to = from + by
  if (to < 0 || to >= list.length) return list
  const next = [...list]
  next.splice(to, 0, next.splice(from, 1)[0]!)
  return next
}
const at = <T>(list: T[], index: number, change: (value: T) => T) => list.map((value, i) => (i === index ? change(value) : value))

export const addSection = (sections: ItemSection[], concealed: boolean): ItemSection[] => [...sections, { title: '', fields: [{ label: '', value: '', concealed }] }]
export const renameSection = (sections: ItemSection[], section: number, title: string) => at(sections, section, (s) => ({ ...s, title }))
export const moveSection = (sections: ItemSection[], section: number, by: -1 | 1) => move(sections, section, by)
export const removeSection = (sections: ItemSection[], section: number) => sections.filter((_, i) => i !== section)

export const addField = (sections: ItemSection[], section: number, concealed: boolean) => at(sections, section, (s) => ({ ...s, fields: [...s.fields, { label: '', value: '', concealed }] }))
export const changeField = (sections: ItemSection[], section: number, field: number, patch: Partial<Field>) => at(sections, section, (s) => ({ ...s, fields: at(s.fields, field, (f) => ({ ...f, ...patch })) }))
export const moveField = (sections: ItemSection[], section: number, field: number, by: -1 | 1) => at(sections, section, (s) => ({ ...s, fields: move(s.fields, field, by) }))
export const removeField = (sections: ItemSection[], section: number, field: number) => at(sections, section, (s) => ({ ...s, fields: s.fields.filter((_, i) => i !== field) }))

export function tidySections(sections: ItemSection[]): ItemSection[] {
  return sections
    .map((s) => ({ ...s, title: s.title.trim(), fields: s.fields.filter((f) => f.label.trim() || f.value).map((f) => ({ ...f, label: f.label.trim(), value: stored(f.kind, f.value) })) }))
    .filter((s) => s.fields.length)
}
