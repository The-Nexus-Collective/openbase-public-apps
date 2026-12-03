import { useState } from 'react'
import { Button, Checkbox, Dialog, Menu, Select, Stack, TextField, type MenuEntry } from '@openbase/app-sdk/ui'
import { typeIcon, typeName, type Category } from './item-types'
import { SORT_BY, type Filter, type ItemSort, type SortBy, type TagCount } from './listing'
import type { Key, T } from './i18n'

const SORT_TEXT: Record<SortBy, Key> = { title: 'sortTitle', modified: 'sortModified', created: 'sortCreated', recent: 'recentlyOpened' }

export function sortMenu(sort: ItemSort, t: T): MenuEntry[] {
  return [
    { type: 'group', label: t('sortBy'), items: SORT_BY.map((by) => ({ id: `by:${by}`, label: t(SORT_TEXT[by]), checked: sort.by === by })) },
    { type: 'group', label: t('sortOrder'), items: [{ id: 'asc', label: t('ascending'), checked: sort.ascending }, { id: 'desc', label: t('descending'), checked: !sort.ascending }] },
  ]
}

export function sorted(sort: ItemSort, id: string): ItemSort {
  if (id === 'asc' || id === 'desc') return { ...sort, ascending: id === 'asc' }
  const by = id.slice(3) as SortBy
  if (!id.startsWith('by:') || !SORT_BY.includes(by)) return sort
  return { by, ascending: by === 'recent' && sort.by !== 'recent' ? false : sort.ascending }
}

const depth = (name: string) => name.split('/').length - 1

type Props = {
  filter: Filter
  onFilter: (next: Filter) => void
  categories: Category[]
  tags: TagCount[]
  sort: ItemSort
  onSort: (next: ItemSort) => void
  placeholder: string
  t: T
}

export function ItemFilters({ filter, onFilter, categories, tags, sort, onSort, placeholder, t }: Props) {
  const [helpOpen, setHelpOpen] = useState(false)
  const set = <K extends keyof Filter>(key: K, value: Filter[K]) => onFilter({ ...filter, [key]: value })
  return <>
    <Stack direction="horizontal" wrap align="end">
      <Stack grow><TextField label={t('search')} placeholder={placeholder} value={filter.query} onChange={(value) => set('query', value)} /></Stack>
      <Select label={t('category')} value={filter.category} onChange={(value) => set('category', value)} options={[{ value: '', label: t('allCategories'), icon: 'grid' }, ...categories.map((c) => ({ value: c.name, label: `${typeName(c.name, t)} (${c.count})`, icon: typeIcon(c.name) }))]} />
      {tags.length > 0 && <Select label={t('tag')} value={filter.tag} onChange={(value) => set('tag', value)} options={[{ value: '', label: t('allTags'), icon: 'tag' }, ...tags.map((tag) => ({ value: tag.name, label: `${'\u2003'.repeat(depth(tag.name))}${tag.label} (${tag.count})`, icon: 'tag' as const }))]} />}
      <Checkbox label={t('favoritesOnly')} checked={filter.favorites} onChange={(value) => set('favorites', value)} />
      <Checkbox label={t('passkeysOnly')} checked={filter.passkeys} onChange={(value) => set('passkeys', value)} />
      <Checkbox label={t('archiveView')} checked={filter.archive} onChange={(value) => set('archive', value)} />
      <Menu label={t('sort')} icon="sort" items={sortMenu(sort, t)} onSelect={(id) => onSort(sorted(sort, id))} />
      <Button icon="info" variant="ghost" onPress={() => setHelpOpen(true)}>{t('searchHelp')}</Button>
    </Stack>
    <Dialog open={helpOpen} title={t('searchHelp')} description={t('searchFilters')} size="sm" onClose={() => setHelpOpen(false)}
      actions={<Button variant="primary" onPress={() => setHelpOpen(false)}>{t('done')}</Button>} />
  </>
}
