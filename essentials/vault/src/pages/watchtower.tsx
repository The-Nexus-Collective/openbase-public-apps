import { useEffect, useState, useSyncExternalStore } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Checkbox, EmptyState, List, ListItem, Page, Progress, Section, Stack, Text, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { LockedProfile } from '../crypto/vault'
import { sessionGeneration, subscribeSession, vaultLabels } from '../session-state'
import { vaultTitle } from '../navigation'
import { withIgnoredAlerts } from '../item'
import { encrypt } from '../sealing'
import { restorable } from '../recover'
import { categoryOf, typeIcon } from '../item-types'
import { useAllRows, type Row, type Vault } from '../all-rows'
import { today, watchtower, type Issue, type Watched } from '../watchtower'
import { ISSUE_ICONS, issueTitle, watchMenu, watchNote } from '../watch-banners'
import { Locked } from './locked'
import { useT, type Key } from '../i18n'
import { vaultActions } from '../vault-api'

const api = createClient(app)
const vaultAction = vaultActions(api)
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1)
const SHOWN: Issue[] = ['reused', 'weak', 'unsecured', 'weakBesidePasskey', 'expired', 'expiring', 'duplicates', 'twoFactorAvailable', 'passkeyAvailable']

export function WatchtowerPage() {
  const [generation, setGeneration] = useState(sessionGeneration())
  useEffect(() => subscribeSession(() => setGeneration(sessionGeneration())), [])
  return <WatchtowerScreen key={generation} generation={generation} />
}

function WatchtowerScreen({ generation }: { generation: number }) {
  const shell = useShellContext()
  const { t, locale } = useT()
  const navigate = useNavigate()
  const profile = useReadAction<LockedProfile | null>(app, 'getProfile', {}, { collections: ['profiles', 'publicKeys'] })
  const { session, vaults, rows, setRows, unchecked, error, setError, alive } = useAllRows(generation, t)
  const directory = usePeople(app)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const [showIgnored, setShowIgnored] = useState(false), [busy, setBusy] = useState(false)
  const touch = () => { if (session && !session.locked) session.touch() }

  if (shell.secureInput !== true || shell.foreground === undefined) return <Page title={t('watchtower')} icon="eye"><EmptyState icon="lock" title={t('updateTitle')} description={t('updateText')} /></Page>
  if (!session) return <Locked profile={profile} generation={generation} />
  const me = session.identity().personId
  const live = (rows ?? []).filter((row) => !row.damaged && !row.content.archived)
  const view = watchtower(live.map((row) => ({ row, content: row.content, title: row.content.title })), today(), locale)
  const name = (v: Vault) => vaultTitle(v, labels, directory.name, t)
  const current = (v: Vault) => vaults.items.find((x) => x.id === v.id) ?? v
  const flagged = new Set(SHOWN.flatMap((issue) => view[issue].map((w) => w.row.record.id))).size

  async function ignore(row: Row, alerts: string[], ignoring: boolean) {
    if (!session || busy) return
    const v = current(row.vault)
    if (!restorable(v, me)) return
    setBusy(true); setError(''); touch()
    try {
      const content = withIgnoredAlerts(row.content, alerts, ignoring)
      const payload = encrypt(session.vault(v.keyId, v.keyVersion), content, { vaultId: v.keyId, itemId: row.record.keyId, keyVersion: v.keyVersion, revision: row.record.version + 1 })
      const { results: [vault, record] } = await vaultAction('saveItem', { vault: v.id, expectedVersion: v.version, keyId: row.record.keyId, keyVersion: v.keyVersion, payload, item: row.record.id, expectedItemVersion: row.record.version })
      if (alive()) setRows((old) => old && old.map((r) => (r.record.id === record.id ? { vault, record, content } : r.vault.id === vault.id ? { ...r, vault } : r)))
    } catch (e) { if (alive()) setError(e instanceof Error ? e.message : t('somethingWrong')) } finally { if (alive()) setBusy(false) }
  }
  const alertsOf = (row: Row) => SHOWN.filter((issue) => view[issue].some((w) => w.row === row))
  function choose(w: Watched<Row>, id: string) {
    touch()
    if (id === 'open') navigate(`/vaults/${w.row.vault.id}/items/${w.row.record.id}`)
    else if (id === 'ignore') void ignore(w.row, [w.issue], true)
    else if (id === 'ignoreAll') void ignore(w.row, alertsOf(w.row), true)
    else if (id === 'restore') void ignore(w.row, [w.issue], false)
    else if (id === 'restoreAll') void ignore(w.row, w.row.content.ignoredAlerts ?? [], false)
  }
  const item = (w: Watched<Row>, ignored: boolean) => <ListItem key={`${w.issue}/${w.row.record.id}`} icon={categoryOf(w.row.content) === 'Login' ? ISSUE_ICONS[w.issue] : typeIcon(categoryOf(w.row.content))}
    title={w.row.content.title} subtitle={ignored ? issueTitle(w.issue, t) : watchNote(w, locale, t) || w.row.content.username} meta={name(w.row.vault)}
    menu={watchMenu(ignored, restorable(current(w.row.vault), me), t)} onMenuSelect={(id) => choose(w, id)}
    onPress={() => { touch(); navigate(`/vaults/${w.row.vault.id}/items/${w.row.record.id}`) }} />
  const source = (issue: Issue) => (issue === 'passkeyAvailable' ? t('watchPasskeySource') : issue === 'twoFactorAvailable' ? t('watchTwoFactorSource') : '')

  return <Page title={t('watchtower')} icon="eye">
    {(error || vaults.error) && <Banner tone="danger">{error || vaults.error?.message}</Banner>}
    {unchecked.map((v) => <Banner key={v.id} tone="info">{t('checkOwnerForAll', { vault: name(v) })}</Banner>)}
    {!rows ? <Progress label={t('loadingWatchtower')} /> : <Stack gap="lg">
      <Text tone="muted">{flagged ? t('watchSummary', { shown: flagged.toLocaleString(locale), total: live.length.toLocaleString(locale) }) : t('watchAllClear')}</Text>
      {SHOWN.map((issue) => <Section key={issue} title={`${issueTitle(issue, t)} (${view[issue].length.toLocaleString(locale)})`} description={source(issue) || undefined}>
        {view[issue].length ? <List>{view[issue].map((w) => item(w, false))}</List> : <Text tone="muted">{t(`watchNo${capital(issue)}` as Key)}</Text>}
      </Section>)}
      <Checkbox label={t('watchShowIgnored')} checked={showIgnored} onChange={(value) => { touch(); setShowIgnored(value) }} />
      {showIgnored && <Section title={`${t('watchIgnored')} (${view.ignored.length.toLocaleString(locale)})`} description={t('watchIgnoreExplain')}>
        {view.ignored.length ? <List>{view.ignored.map((w) => item(w, true))}</List> : <Text tone="muted">{t('watchNoIgnored')}</Text>}
      </Section>}
      <Text size="sm" tone="muted">{t('watchMacOnly')}</Text>
    </Stack>}
  </Page>
}
