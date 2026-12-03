import { vaultMessage } from '../vault-message'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection, usePeople } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, List, ListItem, Page, Progress, Section, Text, useNavigate } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import type { Ciphertext } from '../crypto/vault'
import { currentSession, rememberVaultName, sessionGeneration, subscribeSession, trustedKeys, vaultLabels } from '../session-state'
import { readDeleted, restorable, restoredPayload, vaultKey, writer, type Deleted } from '../recover'
import { nameContext, readLabel } from '../sealing'
import { vaultTitle } from '../navigation'
import type { Contents } from '../item'
import { useT } from '../i18n'
import { vaultActions } from '../vault-api'
import { DELETED_LIST_LIMIT } from '../recovery-limits'

type Vault = RecordOf<typeof app.collections.vaults>
type Row = { vault: string; record: Deleted; content: Contents }
const api = createClient(app)
const vaultAction = vaultActions(api)

export function DeletedPage() {
  const [generation, setGeneration] = useState(sessionGeneration())
  useEffect(() => subscribeSession(() => setGeneration(sessionGeneration())), [])
  return <DeletedScreen key={generation} generation={generation} />
}

function DeletedScreen({ generation }: { generation: number }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const session = currentSession()
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const directory = usePeople(app)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const [rows, setRows] = useState<Row[] | null>(null), [unchecked, setUnchecked] = useState<Vault[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [limited, setLimited] = useState<string[]>([])
  const serial = useRef(0)
  const alive = () => generation === sessionGeneration()
  const me = session?.identity().personId ?? ''
  const mine = vaults.items.filter((v) => writer(v, me))

  async function load() {
    if (!session) return
    const request = ++serial.current
    const found: Row[] = [], skipped: Vault[] = [], capped: string[] = []
    let problem = ''
    for (const v of mine) {
      try {
        const page = await vaultAction('listItems', { vault: v.id, limit: 1 })
        const ownerKey = page.vault.owner === me ? session.identity().publicKey : trustedKeys().get(page.vault.owner)
        const key = vaultKey(session, page, ownerKey)
        if (!key) { skipped.push(v); continue }
        if (!vaultLabels()[v.id]) rememberVaultName(v.id, readLabel(key.decrypt(JSON.parse(page.vault.encryptedName) as Ciphertext, nameContext(page.vault)), page.vault.keyId))
        const { items, hasMore } = await vaultAction('listDeletedItems', { vault: v.id })
        if (hasMore ?? items.length >= DELETED_LIST_LIMIT) capped.push(v.id)
        for (const record of items) {
          const content = readDeleted(key, page.vault, v.id, record)
          if (content) found.push({ vault: v.id, record, content })
        }
      } catch (e) { problem = vaultMessage(e, t, 'somethingWrong') }
    }
    if (!alive() || request !== serial.current) return
    found.sort((a, b) => b.record.deletedAt.localeCompare(a.record.deletedAt))
    setRows(found); setUnchecked(skipped); setLimited(capped); setError(problem)
  }
  const listed = mine.map((v) => `${v.id}:${v.version}`).join()
  useEffect(() => { if (session && !vaults.loading) void load() }, [session, vaults.loading, listed])

  async function restore(row: Row) {
    const v = vaults.items.find((x) => x.id === row.vault)
    if (!session || !v || busy) return
    setBusy(true); setError(''); setNotice(''); session.touch()
    try {
      const payload = restoredPayload(session.vault(v.keyId, v.keyVersion), v, v.id, row.record)
      await vaultAction('restoreItem', { vault: v.id, expectedVersion: v.version, item: row.record.id, keyId: row.record.keyId, expectedItemVersion: row.record.version, payload })
      if (!alive()) return
      setRows((old) => old?.filter((r) => r.record.id !== row.record.id) ?? old)
      setNotice(t('restoredItem', { title: row.content.title }))
    } catch (e) {
      if (alive()) { setError(vaultMessage(e, t, 'somethingWrong')); void load() }
    } finally { if (alive()) setBusy(false) }
  }

  const title = t('recentlyDeleted')
  if (!session) return <Page title={title} icon="trash"><EmptyState icon="lock" title={t('unlockFirst')} description={t('unlockToSeeDeleted')} /><Button variant="primary" icon="unlock" onPress={() => navigate('/')}>{t('goToVault')}</Button></Page>
  const name = (id: string) => { const v = vaults.items.find((x) => x.id === id); return v ? vaultTitle(v, labels, directory.name, t) : '' }
  const date = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <Page title={title} icon="trash">
    {error && <Banner tone="danger">{error}</Banner>}
    {notice && <Banner tone="success">{notice}</Banner>}
    {limited.map((id) => <Banner key={id} tone="warning">{t('deletedListLimited', { vault: name(id), n: DELETED_LIST_LIMIT })}</Banner>)}
    {unchecked.map((v) => <Banner key={v.id} tone="info">{t('checkOwnerFirst', { vault: vaultTitle(v, labels, directory.name, t) })}</Banner>)}
    {!rows ? <Progress label={t('loadingDeleted')} />
      : !rows.length ? <EmptyState icon="trash" title={t('noDeleted')} description={t('noDeletedText')} />
      : <Section>
        {rows.some((row) => !restorable(vaults.items.find((x) => x.id === row.vault) ?? { owner: '', rotationRequired: true }, me)) && <Banner tone="warning">{t('restoreFrozen')}</Banner>}
        <List>{rows.map((row) => {
          const v = vaults.items.find((x) => x.id === row.vault)
          const can = !!v && restorable(v, me)
          return <ListItem key={row.record.id} icon={row.content.kind === 'login' ? 'lock' : 'document'} title={row.content.title}
            subtitle={[name(row.vault), row.content.username || row.content.url].filter(Boolean).join(' · ')}
            preview={t('deletedBy', { date: date(row.record.deletedAt), name: row.record.deletedBy ? directory.name(row.record.deletedBy) : t('someone') })}
            actions={<Button size="sm" icon="restore" disabled={!can || busy} onPress={() => void restore(row)}>{t('restore')}</Button>} />
        })}</List>
      </Section>}
    <Text size="sm" tone="muted">{t('deletedFooter')}</Text>
  </Page>
}
