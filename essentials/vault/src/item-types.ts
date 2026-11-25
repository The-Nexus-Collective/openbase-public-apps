import table from './item-types.json'
import { EMPTY, type Contents } from './item'
import type { Key, T } from './i18n'

export type ItemType = { name: string; label: string; kind: 'login' | 'note'; symbol: string; icon: string; creatable: boolean }
export type Category = { name: string; count: number }

export const ITEM_TYPES = table.types as ItemType[]
const LOGIN = 'Login', SECURE_NOTE = 'Secure Note'
const find = (name: string) => ITEM_TYPES.find((type) => type.name === name)

export const categoryOf = (content: Pick<Contents, 'type' | 'kind'>) => content.type || (content.kind === 'login' ? LOGIN : SECURE_NOTE)
export const typeKey = (name: string) => `type${name.replace(/[^A-Za-z]/g, '')}` as Key
export const typeName = (name: string, t: T) => (find(name) ? t(typeKey(name)) : name)
export const typeIcon = (name: string) => find(name)?.icon ?? table.generic.icon

export function categories(contents: Iterable<Pick<Contents, 'type' | 'kind'>>): Category[] {
  const counts = new Map<string, number>()
  for (const content of contents) { const name = categoryOf(content); counts.set(name, (counts.get(name) ?? 0) + 1) }
  const position = (name: string) => { const i = ITEM_TYPES.findIndex((type) => type.name === name); return i < 0 ? ITEM_TYPES.length : i }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => position(a.name) - position(b.name) || a.name.localeCompare(b.name))
}

export const creatable = () => ITEM_TYPES.filter((type) => type.creatable)

export function template(name: string): Contents {
  const type = find(name)
  return { ...EMPTY, kind: type?.kind ?? 'login', type: name === LOGIN || name === SECURE_NOTE ? '' : name }
}

export const passwordOnly = (content: Pick<Contents, 'type' | 'username' | 'url'>) => content.type === 'Password' && !content.username && !content.url
