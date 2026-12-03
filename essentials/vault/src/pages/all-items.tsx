import { vaultMessage } from '../vault-message'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, List, ListItem, Page, Progress, Section, Stack, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { LockedProfile } from '../crypto/vault'
import { sessionGeneration, subscribeSession, vaultLabels } from '../session-state'
import { vaultTitle } from '../navigation'
import { NO_FILTER, facets, monogram, recentRows, shownRows, within, type Filter } from '../listing'
import { keepSort, savedPreferences, savedSort } from '../preferences'
import { openedItems, subscribeOpened } from '../recent'
import { ItemFilters } from '../item-filters'
import { itemSubtitle } from '../screen'
import { categoryOf, typeIcon } from '../item-types'
import { useAllRows, type Row, type Vault } from '../all-rows'
import { encrypt } from '../sealing'
import { retag, type RetagResult, type TagChange } from '../retag'
import { Locked } from './locked'
import { useT } from '../i18n'
import { vaultActions } from '../vault-api'

const PAGE = 200
const api = createClient(app)
const vaultAction = vaultActions(api)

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
  const opened = useSyncExternalStore(subscribeOpened, openedItems)
  const [filter, setFilter] = useState<Filter>(NO_FILTER), [sort, setSort] = useState(savedSort), [shown, setShown] = useState(PAGE)
  const touch = () => { if (session && !session.locked) session.touch() }
  const [asking, setAsking] = useState<'rename' | 'delete' | null>(null), [newName, setNewName] = useState('')
  const [progress, setProgress] = useState<[number, number] | null>(null), [outcome, setOutcome] = useState<RetagResult | null>(null)

  async function changeTag(change: TagChange) {
    if (!session || !rows) return
    touch(); setAsking(null); setOutcome(null); setProgress([0, 0])
    try {
      const result = await retag({ api, rows, change, me: session.identity().personId, key: (v) => session.vault(v.keyId, v.keyVersion), seal: encrypt, message: (error) => vaultMessage(error, t), onProgress: (done, total) => { touch(); setProgress([done, total]) } })
      setOutcome(result)
      if (change.kind === 'rename' && !result.failed) setFilter({ ...filter, tag: change.to })
      if (change.kind === 'delete' && !result.failed) setFilter({ ...filter, tag: '' })
    } catch (e) { setOutcome({ changed: 0, skipped: [], failed: vaultMessage(e, t, 'somethingWrong') }) }
    finally { setProgress(null) }
  }

  if (shell.secureInput !== true || shell.foreground === undefined) return <Page title={t('allItems')} icon="grid"><EmptyState icon="lock" title={t('updateTitle')} description={t('updateText')} /></Page>
  if (!session) return <Locked profile={profile} generation={generation} />
  const present = facets(rows ?? [], filter.archive, locale)
  const shownFilter = within(filter, present)
  const name = (v: Vault) => vaultTitle(v, labels, directory.name, t)
  const filtered = shownRows(rows ?? [], shownFilter, sort, locale, t, (row) => name(row.vault), opened)
  const narrowed = shownFilter.query || shownFilter.category || shownFilter.tag || shownFilter.passkeys
  const recent = narrowed || shownFilter.favorites || shownFilter.archive ? [] : recentRows(rows ?? [], opened)
  const listed = ({ vault, record, content, damaged }: Row) => damaged
    ? <ListItem key={record.id} icon="x" title={t('damagedItem')} subtitle={t('undecryptable')} meta={name(vault)} onPress={() => { touch(); navigate(`/vaults/${vault.id}`) }} />
    : <ListItem key={record.id} {...(categoryOf(content) === 'Login' ? { avatar: { name: monogram(content.title, locale) } } : { icon: typeIcon(categoryOf(content)) })}
      marker={content.favorite ? 'star-filled' : undefined} markerLabel={content.favorite ? t('favorite') : undefined}
      title={content.title} subtitle={itemSubtitle(content, t)} meta={[content.passkey ? t('passkey') : '', name(vault)].filter(Boolean).join(' · ')}
      menu={content.username ? [{ id: 'user', label: t('copyUsername'), icon: 'copy', copy: content.username }] : undefined} quickActions={content.username ? ['user'] : undefined} onMenuSelect={touch}
      onPress={() => { touch(); navigate(`/vaults/${vault.id}/items/${record.id}`) }} />
  return <Page title={t('allItems')} icon="grid">
    {(error || vaults.error) && <Banner tone="danger">{error || vaultMessage(vaults.error, t)}</Banner>}
    {unchecked.map((v) => <Banner key={v.id} tone="info">{t('checkOwnerForAll', { vault: name(v) })}</Banner>)}
    {!rows ? <Progress label={t('loadingItems')} /> : <Section>
      <ItemFilters filter={shownFilter} onFilter={(next) => { touch(); setFilter(next); setShown(PAGE) }} categories={present.categories} tags={present.tags} sort={sort} onSort={(next) => { touch(); keepSort(next); setSort(next); void vaultAction('savePreferences', savedPreferences()).catch(() => {}) }} placeholder={t('searchAllVaults')} t={t} />
      {shownFilter.tag && <Stack direction="horizontal">
        <Button icon="edit" disabled={!!progress} onPress={() => { touch(); setNewName(shownFilter.tag); setAsking('rename') }}>{t('renameTag')}</Button>
        <Button icon="trash" variant="danger" disabled={!!progress} onPress={() => { touch(); setAsking('delete') }}>{t('deleteTag')}</Button>
      </Stack>}
      {progress && <Progress label={t('tagChanging', { done: progress[0], total: progress[1] })} value={progress[0]} max={progress[1] || undefined} />}
      {outcome && <Banner tone={outcome.failed ? 'danger' : 'success'}>{outcome.failed ? t('tagFailed', { reason: outcome.failed }) : t('tagChanged', { n: outcome.changed })}</Banner>}
      {outcome && outcome.skipped.length > 0 && <Banner tone="warning">{t('tagSkipped', { titles: outcome.skipped.join(', ') })}</Banner>}
      {recent.length > 0 && <Section title={t('recentlyOpened')}><List>{recent.map(listed)}</List></Section>}
      <List>{filtered.slice(0, shown).map(listed)}</List>
      {filtered.length > shown && <Button onPress={() => { touch(); setShown(shown + PAGE) }}>{t('showMore', { n: filtered.length - shown })}</Button>}
      {!filtered.length && (!rows.length
        ? <EmptyState icon="document" title={t('noItems')} />
        : shownFilter.archive && !narrowed && !shownFilter.favorites
          ? <EmptyState icon="archive" title={t('archiveEmpty')} description={t('archiveEmptyText')} />
          : narrowed
            ? <EmptyState icon="search" title={t('noMatches')} description={shownFilter.favorites ? t('noMatchesFavorites') : t('noMatchesText')} />
            : <EmptyState icon="star" title={t('noFavorites')} description={t('noFavoritesText')} />)}
    </Section>}
    <Dialog open={asking === 'rename'} title={t('renameTagTitle', { tag: shownFilter.tag })} onClose={() => setAsking(null)}
      actions={<Button variant="primary" disabled={!newName.split('/').some((s) => s.trim()) || newName.trim() === shownFilter.tag} onPress={() => void changeTag({ kind: 'rename', from: shownFilter.tag, to: newName })}>{t('renameTag')}</Button>}>
      <Stack><Text tone="muted">{t('renameTagText')}</Text><TextField label={t('newTagName')} value={newName} autoFocus onChange={(value) => { touch(); setNewName(value) }} /></Stack>
    </Dialog>
    <Dialog open={asking === 'delete'} title={t('deleteTagTitle', { tag: shownFilter.tag })} onClose={() => setAsking(null)}
      actions={<Button variant="danger" onPress={() => void changeTag({ kind: 'delete', tag: shownFilter.tag })}>{t('deleteTag')}</Button>}>
      <Text>{t('deleteTagText')}</Text>
    </Dialog>
  </Page>
}
