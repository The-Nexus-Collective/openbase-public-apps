import type { Contents } from './item'
import type { T } from './i18n'
import { categories, categoryOf, typeName, type Category } from './item-types'

export type SortBy = 'title' | 'modified' | 'created'
export type ItemSort = { by: SortBy; ascending: boolean }
export const SORT_BY: SortBy[] = ['title', 'modified', 'created']
export const DEFAULT_SORT: ItemSort = { by: 'title', ascending: true }

export type Filter = { query: string; category: string; tag: string; favorites: boolean; passkeys: boolean; archive: boolean }
export const NO_FILTER: Filter = { query: '', category: '', tag: '', favorites: false, passkeys: false, archive: false }

export type TagCount = { name: string; count: number }
type Stamped = { id: string; createdAt: string; updatedAt?: string | null }
export type Listable = { record: Stamped; content: Contents; damaged?: true }

const lower = (text: string) => text.trim().toLowerCase()

export function found(content: Contents, query: string, t: T): boolean {
  const typed = content.type ? [content.type, typeName(content.type, t)] : []
  const sections = content.sections.flatMap((section) => [section.title, ...section.fields.flatMap((field) => field.concealed ? [field.label] : [field.label, field.value])])
  return [content.title, content.username, content.url, content.notes, ...content.urls.map((link) => link.url), ...content.tags, ...typed, ...sections].some((text) => text.toLowerCase().includes(query))
}

export const hasTag = (content: Pick<Contents, 'tags'>, tag: string) => content.tags.some((own) => lower(own) === lower(tag))

export function tagList(contents: Iterable<Pick<Contents, 'tags'>>, locale: string): TagCount[] {
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>()
  for (const content of contents) {
    const seen = new Set<string>()
    for (const tag of content.tags.map((own) => own.trim()).filter(Boolean)) {
      const key = tag.toLowerCase()
      const group = groups.get(key) ?? { count: 0, spellings: new Map<string, number>() }
      group.spellings.set(tag, (group.spellings.get(tag) ?? 0) + 1)
      if (!seen.has(key)) { seen.add(key); group.count++ }
      groups.set(key, group)
    }
  }
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return [...groups.values()].map(({ count, spellings }) => ({
    name: [...spellings].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0]![0],
    count,
  })).sort((a, b) => collator.compare(a.name, b.name))
}

export type Facets = { categories: Category[]; tags: TagCount[] }

export function facets(rows: Iterable<Listable>, archive: boolean, locale: string): Facets {
  const shown = [...rows].filter((row) => !row.damaged && !!row.content.archived === archive).map((row) => row.content)
  return { categories: categories(shown), tags: tagList(shown, locale) }
}

export function within(filter: Filter, { categories: present, tags }: Facets): Filter {
  return { ...filter, category: present.some((c) => c.name === filter.category) ? filter.category : '', tag: tags.find((tag) => lower(tag.name) === lower(filter.tag))?.name ?? '' }
}

export function sortRows<R extends Listable>(rows: R[], sort: ItemSort, locale: string, title: (row: R) => string): R[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  const stamp = (row: R) => Date.parse(sort.by === 'created' ? row.record.createdAt : row.record.updatedAt || row.record.createdAt)
  const direction = sort.ascending ? 1 : -1
  return [...rows].sort((a, b) => {
    const byTitle = collator.compare(title(a), title(b))
    const first = sort.by === 'title' ? byTitle : stamp(a) - stamp(b)
    return direction * first || byTitle || (a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0)
  })
}

export function shownRows<R extends Listable>(rows: Iterable<R>, filter: Filter, sort: ItemSort, locale: string, t: T): R[] {
  const query = lower(filter.query)
  const title = (row: R) => row.damaged ? t('damagedItem') : row.content.title
  const kept = [...rows].filter(({ content, damaged }) => !!content.archived === filter.archive
    && (!filter.favorites || content.favorite) && (!filter.passkeys || !!content.passkey)
    && (!filter.category || (!damaged && categoryOf(content) === filter.category))
    && (!filter.tag || (!damaged && hasTag(content, filter.tag))))
  if (!query) return sortRows(kept, sort, locale, title)
  const matches = kept.filter((row) => row.damaged ? title(row).toLowerCase().includes(query) : found(row.content, query, t))
  const titled = new Set(matches.filter((row) => title(row).toLowerCase().includes(query)))
  return [...sortRows([...titled], sort, locale, title), ...sortRows(matches.filter((row) => !titled.has(row)), sort, locale, title)]
}

export function monogram(title: string, locale: string): string {
  const first = [...title.trim()][0]
  return first ? first.toLocaleUpperCase(locale) : '•'
}
