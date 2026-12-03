import type { Contents } from './item'
import type { Key, T } from './strings'
import { categoryOf, typeName } from './item-types'

export const KEYWORDS = ['favorite', 'untagged', 'passkey', 'tag', 'category', 'vault'] as const
export const KEYWORD_TEXT: Record<(typeof KEYWORDS)[number], Key> = {
  favorite: 'searchKeywordFavorite', untagged: 'searchKeywordUntagged', passkey: 'searchKeywordPasskey',
  tag: 'searchKeywordTag', category: 'searchKeywordCategory', vault: 'searchKeywordVault',
}
export const localKeywords = (t: T): string[] => KEYWORDS.map((name) => t(KEYWORD_TEXT[name]))

export type Query = { terms: string[]; favorite: boolean; untagged: boolean; passkey: boolean; tags: string[]; categories: string[]; vaults: string[] }
const emptyQuery = (): Query => ({ terms: [], favorite: false, untagged: false, passkey: false, tags: [], categories: [], vaults: [] })
export const isEmptyQuery = (q: Query) => !q.terms.length && !q.favorite && !q.untagged && !q.passkey && !q.tags.length && !q.categories.length && !q.vaults.length

const SPACE = /\s/

function tokens(query: string): Array<[string, boolean]> {
  const out: Array<[string, boolean]> = []
  const chars = [...query]
  let i = 0
  for (;;) {
    while (i < chars.length && SPACE.test(chars[i]!)) i++
    if (i >= chars.length) break
    const quoted = chars[i] === '"'
    let text = '', inside = false
    while (i < chars.length && (inside || !SPACE.test(chars[i]!))) {
      const c = chars[i++]!
      if (c === '"') inside = !inside
      else text += c
    }
    out.push([text, quoted])
  }
  return out
}

export const tagPath = (tag: string) => tag.split('/').map((segment) => segment.trim()).filter(Boolean).join('/')

export function parseQuery(query: string, local: string[]): Query {
  const parsed = emptyQuery()
  for (const [text, quoted] of tokens(query)) {
    const lower = text.trim().toLowerCase()
    if (!lower) continue
    let kind = -1, value: string | undefined
    if (!quoted && lower.startsWith('=')) {
      const rest = lower.slice(1), colon = rest.indexOf(':')
      const key = colon < 0 ? rest : rest.slice(0, colon)
      value = colon < 0 ? undefined : rest.slice(colon + 1).trim()
      kind = KEYWORDS.findIndex((k) => k === key)
      if (kind < 0) kind = local.findIndex((k) => k.toLowerCase() === key)
    }
    if (kind === 0 && value === undefined) parsed.favorite = true
    else if (kind === 1 && value === undefined) parsed.untagged = true
    else if (kind === 2 && value === undefined) parsed.passkey = true
    else if (kind === 3 && value !== undefined) { const path = tagPath(value); if (path) parsed.tags.push(path) }
    else if (kind === 4 && value !== undefined) { if (value) parsed.categories.push(value) }
    else if (kind === 5 && value !== undefined) { if (value) parsed.vaults.push(value) }
    else parsed.terms.push(lower)
  }
  return parsed
}

export function under(tag: string, name: string): boolean {
  const own = tagPath(tag).toLowerCase(), parent = tagPath(name).toLowerCase()
  return !!parent && (own === parent || own.startsWith(`${parent}/`))
}

const PRIVATE_FIELD_KINDS = new Set(['password', 'otp', 'securityanswer', 'pin', 'cvv', 'cardnumber', 'passkey'])

export function itemSearchFields(content: Contents): string[] {
  const sections = content.sections.flatMap((section) => [section.title, ...section.fields.flatMap((field) =>
    field.concealed || PRIVATE_FIELD_KINDS.has(field.kind?.toLowerCase() ?? '') ? [field.label] : [field.label, field.value])])
  return [content.title, content.username, content.url, content.notes, ...content.urls.map((link) => link.url), ...content.tags, ...sections]
}

export function found(content: Contents, term: string, t: T): boolean {
  const category = categoryOf(content)
  return [category, typeName(category, t), ...itemSearchFields(content)].some((text) => text.toLowerCase().includes(term))
}

const compact = (text: string) => text.replace(/\s/gu, '').toLowerCase()

export function matchesQuery(content: Contents, vault: string, q: Query, t: T): boolean {
  const category = categoryOf(content)
  const names = [compact(category), compact(typeName(category, t))]
  const place = vault.toLowerCase()
  return (!q.favorite || content.favorite) && (!q.passkey || !!content.passkey)
    && (!q.untagged || content.tags.every((tag) => !tagPath(tag)))
    && q.tags.every((name) => content.tags.some((tag) => under(tag, name)))
    && q.categories.every((name) => names.includes(compact(name)))
    && q.vaults.every((name) => place.startsWith(name))
    && q.terms.every((term) => found(content, term, t))
}

export const titledBy = (title: string, q: Query) => { const lower = title.toLowerCase(); return q.terms.length > 0 && q.terms.every((term) => lower.includes(term)) }

export type TagNode = { name: string; label: string; parent: string; count: number }

export function tagTree(contents: Iterable<Pick<Contents, 'tags'>>, compare: (a: string, b: string) => number): TagNode[] {
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>()
  for (const content of contents) {
    const seen = new Set<string>()
    for (const tag of content.tags) {
      const segments = tagPath(tag).split('/').filter(Boolean)
      for (let depth = 1; depth <= segments.length; depth++) {
        const key = segments.slice(0, depth).map((s) => s.toLowerCase()).join('/')
        const group = groups.get(key) ?? { count: 0, spellings: new Map<string, number>() }
        const segment = segments[depth - 1]!
        group.spellings.set(segment, (group.spellings.get(segment) ?? 0) + 1)
        if (!seen.has(key)) { seen.add(key); group.count++ }
        groups.set(key, group)
      }
    }
  }
  const nodes = [...groups].map(([key, { count, spellings }]) => ({
    key, parentKey: key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '', count,
    label: [...spellings].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0]![0],
  }))
  const out: TagNode[] = []
  const walk = (parentKey: string, parent: string) => {
    for (const node of nodes.filter((n) => n.parentKey === parentKey).sort((a, b) => compare(a.label, b.label))) {
      const name = parent ? `${parent}/${node.label}` : node.label
      out.push({ name, label: node.label, parent, count: node.count })
      walk(node.key, name)
    }
  }
  walk('', '')
  return out
}

function deduped(tags: string[]): string[] {
  const seen = new Set<string>()
  return tags.filter((tag) => { const key = tagPath(tag).toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true })
}

export function renamedTags(tags: string[], from: string, to: string): string[] {
  const source = tagPath(from), target = tagPath(to)
  const cut = [...source].length
  return deduped(tags.map((tag) => (under(tag, source) ? target + [...tagPath(tag)].slice(cut).join('') : tag)))
}

export const removedTags = (tags: string[], name: string) => tags.filter((tag) => !under(tag, name))
