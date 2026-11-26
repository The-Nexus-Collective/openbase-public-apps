import { useEffect, useState, useSyncExternalStore } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, List, ListItem, Page, Progress, Section, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { LockedProfile } from '../crypto/vault'
import { sessionGeneration, subscribeSession, vaultLabels } from '../session-state'
import { vaultTitle } from '../navigation'
import { NO_FILTER, facets, monogram, shownRows, within, type Filter } from '../listing'
import { keepSort, savedPreferences, savedSort } from '../preferences'
import { ItemFilters } from '../item-filters'
import { itemSubtitle } from '../screen'
import { categoryOf, typeIcon } from '../item-types'
import { useAllRows, type Vault } from '../all-rows'
import { Locked } from './locked'
import { useT } from '../i18n'

const PAGE = 200
const api = createClient(app)

export function AllItemsPage() {
  const [generation, setGeneration] = useState(sessionGeneration())
  useEffect(() => subscribeSession(() => setGeneration(sessionGeneration())), [])
  return <AllItemsScreen key={generation} generation={generation} />
}

function AllItemsScreen({ generation }: { generation: number }) {
  const shell = useShellContext()
  const { t, locale } = useT()
  const navigate = useNavigate()
  const profile = useReadAction<LockedProfile | null>(app, 'getProfile', {}, { collections: ['profiles', 'publicKeys'] })
  const { session, vaults, rows, unchecked, error } = useAllRows(generation, t)
  const directory = usePeople(app)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const [filter, setFilter] = useState<Filter>(NO_FILTER), [sort, setSort] = useState(savedSort), [shown, setShown] = useState(PAGE)
  const touch = () => { if (session && !session.locked) session.touch() }

  if (shell.secureInput !== true || shell.foreground === undefined) return <Page title={t('allItems')} icon="grid"><EmptyState icon="lock" title={t('updateTitle')} description={t('updateText')} /></Page>
  if (!session) return <Locked profile={profile} generation={generation} />
  const present = facets(rows ?? [], filter.archive, locale)
  const shownFilter = within(filter, present)
  const filtered = shownRows(rows ?? [], shownFilter, sort, locale, t)
  const name = (v: Vault) => vaultTitle(v, labels, directory.name, t)
  const narrowed = shownFilter.query || shownFilter.category || shownFilter.tag || shownFilter.passkeys
  return <Page title={t('allItems')} icon="grid">
    {(error || vaults.error) && <Banner tone="danger">{error || vaults.error?.message}</Banner>}
    {unchecked.map((v) => <Banner key={v.id} tone="info">{t('checkOwnerForAll', { vault: name(v) })}</Banner>)}
    {!rows ? <Progress label={t('loadingItems')} /> : <Section>
      <ItemFilters filter={shownFilter} onFilter={(next) => { touch(); setFilter(next); setShown(PAGE) }} categories={present.categories} tags={present.tags} sort={sort} onSort={(next) => { touch(); keepSort(next); setSort(next); void api.action('savePreferences', savedPreferences()).catch(() => {}) }} placeholder={t('searchAllVaults')} t={t} />
      <List>{filtered.slice(0, shown).map(({ vault, record, content, damaged }) => damaged
        ? <ListItem key={record.id} icon="x" title={t('damagedItem')} subtitle={t('undecryptable')} meta={name(vault)} onPress={() => { touch(); navigate(`/vaults/${vault.id}`) }} />
        : <ListItem key={record.id} {...(categoryOf(content) === 'Login' ? { avatar: { name: monogram(content.title, locale) } } : { icon: typeIcon(categoryOf(content)) })}
          marker={content.favorite ? 'star-filled' : undefined} markerLabel={content.favorite ? t('favorite') : undefined}
          title={content.title} subtitle={itemSubtitle(content, t)} meta={[content.passkey ? t('passkey') : '', name(vault)].filter(Boolean).join(' · ')}
          menu={content.username ? [{ id: 'user', label: t('copyUsername'), icon: 'copy', copy: content.username }] : undefined} quickActions={content.username ? ['user'] : undefined} onMenuSelect={touch}
          onPress={() => { touch(); navigate(`/vaults/${vault.id}/items/${record.id}`) }} />)}</List>
      {filtered.length > shown && <Button onPress={() => { touch(); setShown(shown + PAGE) }}>{t('showMore', { n: filtered.length - shown })}</Button>}
      {!filtered.length && (!rows.length
        ? <EmptyState icon="document" title={t('noItems')} />
        : shownFilter.archive && !narrowed && !shownFilter.favorites
          ? <EmptyState icon="archive" title={t('archiveEmpty')} description={t('archiveEmptyText')} />
          : narrowed
            ? <EmptyState icon="search" title={t('noMatches')} description={shownFilter.favorites ? t('noMatchesFavorites') : t('noMatchesText')} />
            : <EmptyState icon="star" title={t('noFavorites')} description={t('noFavoritesText')} />)}
    </Section>}
  </Page>
}
