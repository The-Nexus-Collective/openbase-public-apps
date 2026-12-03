import table from './item-types.json'
import { EMPTY, type Contents, type Field, type ItemSection } from './item'
import { cardBrand, cardDigits } from './field-kinds'
import type { Key, T } from './strings'

export type TemplateField = { id: string; key?: string; label: string; kind?: string; options?: string[]; concealed?: boolean }
export type TemplateSection = { name: string; title: string; fields: TemplateField[] }
export type ItemType = { name: string; label: string; kind: 'login' | 'note'; symbol: string; icon: string; creatable: boolean; primary?: string; summary?: string[]; sections?: TemplateSection[] }
export type Category = { name: string; count: number }

export const ITEM_TYPES = table.types as ItemType[]
const LOGIN = 'Login', SECURE_NOTE = 'Secure Note'
const find = (name: string) => ITEM_TYPES.find((type) => type.name === name)
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1).replace(/_(\w)/g, (_, c: string) => c.toUpperCase())
const CARD_TYPES: Record<string, string> = table.cardTypes

export const categoryOf = (content: Pick<Contents, 'type' | 'kind'>) => content.type || (content.kind === 'login' ? LOGIN : SECURE_NOTE)
export const typeKey = (name: string) => `type${name.replace(/[^A-Za-z]/g, '')}` as Key
export const typeName = (name: string, t: T) => (find(name) ? t(typeKey(name)) : name)
export const typeIcon = (name: string) => find(name)?.icon ?? table.generic.icon
export const fieldKey = (field: TemplateField) => `field${capital(field.key ?? field.id)}` as Key
export const cardTypeName = (value: string) => CARD_TYPES[value.trim().toLowerCase()] ?? value
export const sectionKey = (name: string) => `section${capital(name)}` as Key
const OPTION_LABELS = {
  None: 'optionNone', Other: 'optionOther', Bearer: 'optionBearer',
  Checking: 'optionChecking', Savings: 'optionSavings', 'Line of credit': 'optionCreditLine',
  ATM: 'optionATM', 'Money market': 'optionMoneyMarket', Password: 'password',
  'MD5 challenge-response': 'optionMD5',
  'WPA2 Personal': 'optionWPA2Personal', 'WPA2 Enterprise': 'optionWPA2Enterprise',
  'WPA3 Personal': 'optionWPA3Personal', 'WPA3 Enterprise': 'optionWPA3Enterprise',
} satisfies Record<string, Key>
export function templateOptionLabel(field: TemplateField | undefined, value: string, t: T): string {
  if (!field?.options?.includes(value) || !Object.hasOwn(OPTION_LABELS, value)) return value
  return t(OPTION_LABELS[value as keyof typeof OPTION_LABELS])
}


export function categories(contents: Iterable<Pick<Contents, 'type' | 'kind'>>): Category[] {
  const counts = new Map<string, number>()
  for (const content of contents) { const name = categoryOf(content); counts.set(name, (counts.get(name) ?? 0) + 1) }
  const position = (name: string) => { const i = ITEM_TYPES.findIndex((type) => type.name === name); return i < 0 ? ITEM_TYPES.length : i }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => position(a.name) - position(b.name) || a.name.localeCompare(b.name))
}

export const creatable = () => ITEM_TYPES.filter((type) => type.creatable)

const templateFields = (name: string) => (find(name)?.sections ?? []).flatMap((section) => section.fields)
export const templateField = (type: string, id: string | undefined) => (id ? templateFields(type).find((field) => field.id === id) : undefined)
export const hasTemplate = (type: string) => templateFields(type).length > 0

function newField(field: TemplateField, t: T): Field {
  return { label: t(fieldKey(field)), value: '', concealed: !!field.concealed || (!!field.kind && table.concealed.includes(field.kind)), ...(field.kind ? { kind: field.kind } : {}), id: field.id }
}

export function template(name: string, t: T): Contents {
  const type = find(name)
  const sections: ItemSection[] = (type?.sections ?? []).map((section) => ({ title: section.name ? t(sectionKey(section.name)) : '', fields: section.fields.map((field) => newField(field, t)) }))
  return { ...EMPTY, kind: type?.kind ?? 'login', type: name === LOGIN || name === SECURE_NOTE ? '' : name, sections }
}

export function typed<C extends Pick<Contents, 'type' | 'sections'>>(content: C): C {
  const fields = templateFields(content.type)
  if (!fields.length) return content
  const taken = new Set(content.sections.flatMap((section) => section.fields.flatMap((field) => (field.id ? [field.id] : []))))
  const card = (field: Field) => (content.type === 'Credit Card' && field.id === 'type' ? { ...field, value: cardTypeName(field.value) } : field)
  const sections = content.sections.map((section) => ({ ...section, fields: section.fields.map((field) => {
    if (field.id) return card(field)
    const match = fields.find((f) => !taken.has(f.id) && f.label.toLowerCase() === field.label.trim().toLowerCase())
    if (!match) return field
    taken.add(match.id)
    return card({ ...field, ...(match.kind && !field.kind ? { kind: match.kind } : {}), id: match.id })
  }) }))
  return { ...content, sections }
}

export function primaryField(content: Pick<Contents, 'type' | 'sections'>): Field | undefined {
  const id = find(content.type)?.primary
  return id ? typed(content).sections.flatMap((section) => section.fields).find((field) => field.id === id && field.value) : undefined
}

export function summary(content: Pick<Contents, 'type' | 'sections'>): string {
  const fields = typed(content).sections.flatMap((section) => section.fields)
  const value = (id: string) => fields.find((field) => field.id === id && field.value && !field.concealed)?.value
  if (content.type !== 'Credit Card') return (find(content.type)?.summary ?? []).map(value).find(Boolean) ?? ''
  const number = fields.find((field) => field.id === 'ccnum')?.value ?? ''
  const digits = cardDigits(number)
  const brand = cardBrand(number) ?? fields.find((field) => field.id === 'type')?.value ?? ''
  return [brand, digits && digits.length >= 4 ? `•••• ${digits.slice(-4)}` : ''].filter(Boolean).join(' ')
}

export const passwordOnly = (content: Pick<Contents, 'type' | 'username' | 'url'>) => content.type === 'Password' && !content.username && !content.url
