import type { Contents } from './item'
import type { T } from './i18n'
import { categories, categoryOf, type Category } from './item-types'
import { isEmptyQuery, localKeywords, matchesQuery, parseQuery, tagTree, titledBy, under, type TagNode } from './search'

export type SortBy = 'title' | 'modified' | 'created' | 'recent'
export type ItemSort = { by: SortBy; ascending: boolean }
export const SORT_BY: SortBy[] = ['title', 'modified', 'created', 'recent']
export const RECENT_ROWS = 10
export const DEFAULT_SORT: ItemSort = { by: 'title', ascending: true }

export type Filter = { query: string; category: string; tag: string; favorites: boolean; passkeys: boolean; archive: boolean }
export const NO_FILTER: Filter = { query: '', category: '', tag: '', favorites: false, passkeys: false, archive: false }

export type TagCount = TagNode
type Stamped = { id: string; createdAt: string; updatedAt?: string | null; contentModifiedAt?: string | null }
export type Listable = { record: Stamped; content: Contents; damaged?: true; unsupported?: true }

export const modifiedAt = (record: Stamped): string => record.contentModifiedAt || record.updatedAt || record.createdAt

const lower = (text: string) => text.trim().toLowerCase()

export const hasTag = (content: Pick<Contents, 'tags'>, tag: string) => content.tags.some((own) => under(own, tag))

export function tagList(contents: Iterable<Pick<Contents, 'tags'>>, locale: string): TagCount[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return tagTree(contents, (a, b) => collator.compare(a, b))
}

export type Facets = { categories: Category[]; tags: TagCount[] }

export function facets(rows: Iterable<Listable>, archive: boolean, locale: string): Facets {
  const shown = [...rows].filter((row) => !row.damaged && !!row.content.archived === archive).map((row) => row.content)
  return { categories: categories(shown), tags: tagList(shown, locale) }
}

export function within(filter: Filter, { categories: present, tags }: Facets): Filter {
  return { ...filter, category: present.some((c) => c.name === filter.category) ? filter.category : '', tag: tags.find((tag) => lower(tag.name) === lower(filter.tag))?.name ?? '' }
}

export function sortRows<R extends Listable>(rows: R[], sort: ItemSort, locale: string, title: (row: R) => string, opened: readonly string[] = []): R[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  const stamp = (row: R) => Date.parse(sort.by === 'created' ? row.record.createdAt : modifiedAt(row.record))
  const ranks = new Map(opened.map((id, i) => [id, i]))
  const direction = sort.ascending ? 1 : -1
  const recency = (a: R, b: R) => {
    const x = ranks.get(a.record.id), y = ranks.get(b.record.id)
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1
    return direction * (y - x)
  }
  return [...rows].sort((a, b) => {
    const byTitle = collator.compare(title(a), title(b))
    const first = sort.by === 'recent' ? recency(a, b) : direction * (sort.by === 'title' ? byTitle : stamp(a) - stamp(b))
    return first || byTitle || (a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0)
  })
}

export function emptyItemList(rows: Iterable<Listable>, filter: Filter): 'noItems' | 'archiveEmpty' | 'onlyArchived' | 'noMatches' | 'noFavorites' {
  const available = [...rows]
  const narrowed = !!(filter.query.trim() || filter.category || filter.tag || filter.passkeys)
  if (!available.length) return 'noItems'
  if (filter.archive && !narrowed && !filter.favorites) return 'archiveEmpty'
  if (!filter.archive && available.every((row) => !row.damaged && row.content.archived)) return 'onlyArchived'
  return narrowed || !filter.favorites ? 'noMatches' : 'noFavorites'
}

export function recentRows<R extends Listable>(rows: Iterable<R>, opened: readonly string[], limit = RECENT_ROWS): R[] {
  const byId = new Map([...rows].filter((row) => !row.damaged && !row.content.archived).map((row) => [row.record.id, row]))
  return opened.flatMap((id) => byId.get(id) ?? []).slice(0, limit)
}

export function shownRows<R extends Listable>(rows: Iterable<R>, filter: Filter, sort: ItemSort, locale: string, t: T, vaultName: (row: R) => string = () => '', opened: readonly string[] = []): R[] {
  const query = parseQuery(filter.query, localKeywords(t))
  const title = (row: R) => row.unsupported ? t('unsupportedItem') : row.damaged ? t('damagedItem') : row.content.title
  const kept = [...rows].filter(({ content, damaged }) => !!content.archived === filter.archive
    && (!filter.favorites || content.favorite) && (!filter.passkeys || !!content.passkey)
    && (!filter.category || (!damaged && categoryOf(content) === filter.category))
    && (!filter.tag || (!damaged && hasTag(content, filter.tag))))
  if (isEmptyQuery(query)) return sortRows(kept, sort, locale, title, opened)
  const matches = kept.filter((row) => row.damaged ? matchesQuery({ ...row.content, title: title(row) }, vaultName(row), query, t) : matchesQuery(row.content, vaultName(row), query, t))
  const titled = new Set(matches.filter((row) => titledBy(title(row), query)))
  return [...sortRows([...titled], sort, locale, title, opened), ...sortRows(matches.filter((row) => !titled.has(row)), sort, locale, title, opened)]
}

export { monogram } from './monogram'
