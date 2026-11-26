import type { Contents } from './item'
import type { T } from './i18n'
import { categories, categoryOf, type Category } from './item-types'
import { isEmptyQuery, localKeywords, matchesQuery, parseQuery, tagTree, titledBy, under, type TagNode } from './search'

export type SortBy = 'title' | 'modified' | 'created'
export type ItemSort = { by: SortBy; ascending: boolean }
export const SORT_BY: SortBy[] = ['title', 'modified', 'created']
export const DEFAULT_SORT: ItemSort = { by: 'title', ascending: true }

export type Filter = { query: string; category: string; tag: string; favorites: boolean; passkeys: boolean; archive: boolean }
export const NO_FILTER: Filter = { query: '', category: '', tag: '', favorites: false, passkeys: false, archive: false }

export type TagCount = TagNode
type Stamped = { id: string; createdAt: string; updatedAt?: string | null }
export type Listable = { record: Stamped; content: Contents; damaged?: true }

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

export function shownRows<R extends Listable>(rows: Iterable<R>, filter: Filter, sort: ItemSort, locale: string, t: T, vaultName: (row: R) => string = () => ''): R[] {
  const query = parseQuery(filter.query, localKeywords(t))
  const title = (row: R) => row.damaged ? t('damagedItem') : row.content.title
  const kept = [...rows].filter(({ content, damaged }) => !!content.archived === filter.archive
    && (!filter.favorites || content.favorite) && (!filter.passkeys || !!content.passkey)
    && (!filter.category || (!damaged && categoryOf(content) === filter.category))
    && (!filter.tag || (!damaged && hasTag(content, filter.tag))))
  if (isEmptyQuery(query)) return sortRows(kept, sort, locale, title)
  const matches = kept.filter((row) => row.damaged ? matchesQuery({ ...row.content, title: title(row) }, vaultName(row), query, t) : matchesQuery(row.content, vaultName(row), query, t))
  const titled = new Set(matches.filter((row) => titledBy(title(row), query)))
  return [...sortRows([...titled], sort, locale, title), ...sortRows(matches.filter((row) => !titled.has(row)), sort, locale, title)]
}

export function monogram(title: string, locale: string): string {
  const first = [...title.trim()][0]
  return first ? first.toLocaleUpperCase(locale) : '•'
}
