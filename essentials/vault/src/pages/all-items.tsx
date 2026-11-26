import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, List, ListItem, Page, Progress, Section, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import type { Ciphertext, LockedProfile, VaultKey } from '../crypto/vault'
import { currentSession, rememberVaultName, sessionGeneration, subscribeSession, trustedKeys, vaultLabels } from '../session-state'
import { vaultKey } from '../recover'
import { nameContext, readLabel } from '../sealing'
import { vaultTitle } from '../navigation'
import type { NamePage } from '../naming'
import { EMPTY, readContents, type Contents } from '../item'
import { NO_FILTER, facets, monogram, shownRows, within, type Filter } from '../listing'
import { keepSort, savedSort } from '../preferences'
import { ItemFilters } from '../item-filters'
import { itemSubtitle } from '../screen'
import { categoryOf, typeIcon } from '../item-types'
import { Locked } from './locked'
import { useT } from '../i18n'

type Vault = RecordOf<typeof app.collections.vaults>
type Item = RecordOf<typeof app.collections.items>
type ItemsPage = NamePage & { vault: Vault; items: Item[]; next: string | null }
type Row = { vault: Vault; record: Item; content: Contents; damaged?: true }
const PAGE = 200
const GROUP = 8
const DAMAGED: Contents = { ...EMPTY, kind: 'note', title: '' }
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
  const session = currentSession()
  const profile = useReadAction<LockedProfile | null>(app, 'getProfile', {}, { collections: ['profiles', 'publicKeys'] })
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const directory = usePeople(app)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const [rows, setRows] = useState<Row[] | null>(null), [unchecked, setUnchecked] = useState<Vault[]>([]), [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>(NO_FILTER), [sort, setSort] = useState(savedSort), [shown, setShown] = useState(PAGE)
  const serial = useRef(0)
  const alive = () => generation === sessionGeneration()
  const touch = () => { if (session && !session.locked) session.touch() }

  async function readVault(v: Vault): Promise<Row[] | null> {
    if (!session) return null
    const me = session.identity()
    let page = await api.action<ItemsPage>('listItems', { vault: v.id, limit: PAGE })
    const first = page
    const ownerKey = first.vault.owner === me.personId ? me.publicKey : trustedKeys().get(first.vault.owner)
    const key = vaultKey(session, first, ownerKey)
    if (!key) return null
    if (!vaultLabels()[v.id]) rememberVaultName(v.id, readLabel(key.decrypt(JSON.parse(first.vault.encryptedName) as Ciphertext, nameContext(first.vault)), first.vault.keyId))
    const items = [...page.items]
    while (page.next) {
      page = await api.action<ItemsPage>('listItems', { vault: v.id, limit: PAGE, after: page.next })
      items.push(...page.items)
    }
    const keys = new Map<number, VaultKey | null>([[first.vault.keyVersion, key]])
    const keyFor = (version: number) => {
      if (!keys.has(version)) keys.set(version, vaultKey(session, first, ownerKey, version))
      return keys.get(version) ?? null
    }
    return items.map((record) => {
      const held = keyFor(record.keyVersion)
      const content = held ? readContents(() => held.decrypt(JSON.parse(record.payload) as Ciphertext, { vaultId: first.vault.keyId, itemId: record.keyId, keyVersion: record.keyVersion, revision: record.version })) : null
      return content ? { vault: first.vault, record, content } : { vault: first.vault, record, content: DAMAGED, damaged: true as const }
    })
  }

  async function load() {
    if (!session) return
    const request = ++serial.current
    const listed = vaults.items
    const read = new Map<string, Row[] | null>()
    let problem = ''
    for (let i = 0; i < listed.length; i += GROUP) {
      await Promise.all(listed.slice(i, i + GROUP).map(async (v) => {
        try { read.set(v.id, await readVault(v)) } catch (e) { problem = e instanceof Error ? e.message : t('somethingWrong') }
      }))
      if (!alive() || request !== serial.current) return
    }
    setRows(listed.flatMap((v) => read.get(v.id) ?? []))
    setUnchecked(listed.filter((v) => read.has(v.id) && read.get(v.id) === null))
    setError(problem)
  }
  const listed = vaults.items.map((v) => `${v.id}:${v.version}`).join()
  useEffect(() => { if (session && !vaults.loading) void load().catch((e: Error) => alive() && setError(e.message)) }, [session, vaults.loading, listed])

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
      <ItemFilters filter={shownFilter} onFilter={(next) => { touch(); setFilter(next); setShown(PAGE) }} categories={present.categories} tags={present.tags} sort={sort} onSort={(next) => { touch(); keepSort(next); setSort(next) }} placeholder={t('searchAllVaults')} t={t} />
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
