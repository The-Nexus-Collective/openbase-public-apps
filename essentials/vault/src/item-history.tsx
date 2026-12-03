import { vaultMessage } from './vault-message'
import { useEffect, useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { Badge, Banner, Button, Card, Dialog, EmptyState, Progress, Stack, Text } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import { currentSession } from './session-state'
import { oldPasswords, readVersions, restoredVersion, type SavedVersion, type Slot, type VersionRow } from './recover'
import type { Contents } from './item'
import type { T } from './i18n'
import { historyFactors, isPrivateField } from './secret-ui'
import { vaultActions } from './vault-api'
import { historyTruncation, HISTORY_VERSION_LIMIT, type HistoryTruncation } from './recovery-limits'

type Vault = RecordOf<typeof app.collections.vaults>
type Item = RecordOf<typeof app.collections.items>
const api = createClient(app)
const vaultAction = vaultActions(api)
const HIDDEN = '••••••••'

function HistoryLimit({ truncation, t }: { truncation: HistoryTruncation; t: T }) {
  if (!truncation) return null
  return <Banner tone="warning">{truncation === 'scan'
    ? t('historyScanLimited')
    : t('historyDisplayLimited', { n: HISTORY_VERSION_LIMIT })}</Banner>
}

function Value({ label, value, concealed, t, touch }: { label: string; value: string; concealed?: boolean; t: T; touch: () => void }) {
  return <Stack direction="horizontal" justify="between" align="center">
    <Stack gap="xs" grow><Text size="sm" tone="muted">{label}</Text><Text>{concealed ? HIDDEN : value}</Text></Stack>
    <Button size="sm" icon="copy" copy={value} onPress={touch}>{t('copy')}</Button>
  </Stack>
}

function Factor({ label, text }: { label: string; text: string }) {
  return <Stack gap="xs"><Text size="sm" tone="muted">{label}</Text><Text>{text}</Text></Stack>
}

function Fields({ c, t, touch }: { c: Contents; t: T; touch: () => void }) {
  const factors = historyFactors(c)
  return <Stack>
    {c.username && <Value label={t('username')} value={c.username} t={t} touch={touch} />}
    {c.password && <Value label={t('password')} value={c.password} concealed t={t} touch={touch} />}
    {[...(c.url ? [{ label: t('website'), url: c.url }] : []), ...c.urls].filter((l) => l.url).map((l, i) => <Value key={`url-${i}`} label={l.label || t('website')} value={l.url} t={t} touch={touch} />)}
    {factors.oneTimePassword && <Factor label={t('typedOneTimePassword')} text={t('historyOtpSaved')} />}
    {factors.passkey && <Factor label={t('passkey')} text={[factors.passkey.site, factors.passkey.account].filter(Boolean).join(' · ')} />}
    {c.sections.flatMap((s, i) => s.fields.filter((f) => f.value).map((f, j) => {
      const key = `field-${i}-${j}`, label = [s.title, f.label].filter(Boolean).join(' · ') || t('details')
      return f.kind?.toLowerCase() === 'otp' ? <Factor key={key} label={label} text={t('historyOtpSaved')} />
        : <Value key={key} label={label} value={f.value} concealed={isPrivateField(f)} t={t} touch={touch} />
    }))}
    {c.notes && <Value label={t('notes')} value={c.notes} t={t} touch={touch} />}
    {c.tags.length > 0 && <Stack gap="xs"><Text size="sm" tone="muted">{t('tags')}</Text><Text>{c.tags.join(', ')}</Text></Stack>}
  </Stack>
}

export function ItemHistory({ vault, item, canEdit, onClose, onRestored, touch, t, locale, name }: {
  vault: Vault | undefined
  item: Item | null
  canEdit: boolean
  onClose: () => void
  onRestored: (vault: Vault, record: Item) => void
  touch: () => void
  t: T
  locale: string
  name: (person: string) => string
}) {
  const [saved, setSaved] = useState<SavedVersion[]>([])
  const [read, setRead] = useState<{ rows: VersionRow[]; unreadable: number; truncation: HistoryTruncation } | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(false)
  useEffect(() => {
    setSaved([]); setRead(null); setOpen(null); setError('')
    if (!vault || !item) { setDone(false); return }
    let current = true
    void vaultAction('itemHistory', { vault: vault.id, item: item.id }).then(({ versions, truncation }) => {
      const session = currentSession()
      if (!current || !session) return
      setSaved(versions)
      setRead({ ...readVersions((n) => { try { return session.vault(vault.keyId, n) } catch { return null } }, vault, item, versions),
        truncation: historyTruncation(truncation, versions, item.version) })
    }).catch((e: unknown) => { if (current) setError(vaultMessage(e, t, 'somethingWrong')) })
    return () => { current = false }
  }, [vault?.id, item?.id, item?.version])
  async function restore(version: number) {
    const session = currentSession()
    const from = saved.find((s) => s.version === version)
    if (!session || !vault || !item || !from || busy) return
    setBusy(true); setError(''); touch()
    try {
      const payload = restoredVersion(session.vault(vault.keyId, from.keyVersion), session.vault(vault.keyId, vault.keyVersion), vault, item, from)
      const { results: [updated, record] } = await vaultAction('saveItem', { vault: vault.id, expectedVersion: vault.version, keyId: item.keyId, keyVersion: vault.keyVersion, payload, item: item.id, expectedItemVersion: item.version })
      setDone(true)
      onRestored(updated, record)
    } catch (e) { setError(vaultMessage(e, t, 'somethingWrong')) } finally { setBusy(false) }
  }
  const date = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <Dialog open={!!item} title={t('itemHistory')} description={read?.rows[0]?.contents.title} size="lg" onClose={() => { setDone(false); onClose() }}>
    <Stack gap="lg">
      {error && <Banner tone="danger">{error}</Banner>}
      {done && <Banner tone="success">{t('restoredVersion')}</Banner>}
      <HistoryLimit truncation={read?.truncation ?? null} t={t} />
      {!read && !error && <Progress label={t('loading')} />}
      {read && !read.rows.length && <EmptyState icon="history" title={t('noVersions')} />}
      {read?.rows.map((row) => <Card key={row.version}><Stack gap="sm">
        <Stack direction="horizontal" justify="between" align="start" wrap>
          <Stack gap="xs"><Text weight="semibold">{date(row.at)}</Text><Text size="sm" tone="muted">{t('savedBy', { name: row.actor ? name(row.actor) : t('someone') })}</Text></Stack>
          <Stack direction="horizontal" gap="xs">{row.current && <Badge tone="info">{t('current')}</Badge>}{row.passwordChanged && <Badge tone="warning">{t('passwordChanged')}</Badge>}</Stack>
        </Stack>
        <Text>{row.contents.title}</Text>
        {[row.contents.username, row.contents.url].filter(Boolean).map((line, i) => <Text key={i} size="sm" tone="muted" truncate>{line}</Text>)}
        {open === row.version && <Fields c={row.contents} t={t} touch={touch} />}
        <Stack direction="horizontal" wrap>
          <Button size="sm" icon={open === row.version ? 'eye-off' : 'eye'} onPress={() => { touch(); setOpen(open === row.version ? null : row.version) }}>{open === row.version ? t('hideFields') : t('showFields')}</Button>
          {row.contents.password && <Button size="sm" icon="copy" copy={row.contents.password} onPress={touch}>{t('copyPassword')}</Button>}
          {canEdit && !row.current && <Button size="sm" icon="restore" loading={busy} onPress={() => void restore(row.version)}>{t('restoreVersion')}</Button>}
        </Stack>
      </Stack></Card>)}
      {!!read?.unreadable && <Text size="sm" tone="muted">{read.unreadable === 1 ? t('unreadableOne') : t('unreadableMany', { n: read.unreadable })}</Text>}
      {read && !canEdit && <Text size="sm" tone="muted">{t('historyReadOnly')}</Text>}
    </Stack>
  </Dialog>
}

export function PasswordHistory({ vault, item, slot, label, onClose, touch, t, locale }: {
  vault: Vault | undefined
  item: Item | null
  slot: Slot | null
  label: string
  onClose: () => void
  touch: () => void
  t: T
  locale: string
}) {
  const [entries, setEntries] = useState<Array<{ replaced: string; value: string }> | null>(null)
  const [limited, setLimited] = useState<HistoryTruncation>(null)
  const [shown, setShown] = useState<Set<number>>(new Set()), [error, setError] = useState('')
  const slotKey = JSON.stringify(slot)
  useEffect(() => {
    setEntries(null); setLimited(null); setShown(new Set()); setError('')
    if (!vault || !item || !slot) return
    let current = true
    void vaultAction('itemHistory', { vault: vault.id, item: item.id }).then(({ versions, truncation }) => {
      const session = currentSession()
      if (!current || !session) return
      const { rows } = readVersions((n) => { try { return session.vault(vault.keyId, n) } catch { return null } }, vault, item, versions)
      setEntries(oldPasswords(rows, slot))
      setLimited(historyTruncation(truncation, versions, item.version))
    }).catch((e: unknown) => { if (current) setError(vaultMessage(e, t, 'somethingWrong')) })
    return () => { current = false }
  }, [vault?.id, item?.id, item?.version, slotKey])
  const date = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const toggle = (i: number) => { touch(); setShown((old) => { const next = new Set(old); if (!next.delete(i)) next.add(i); return next }) }
  return <Dialog open={!!item && !!slot} title={t('passwordHistory')} description={label} onClose={onClose}>
    <Stack gap="lg">
      {error && <Banner tone="danger">{error}</Banner>}
      <HistoryLimit truncation={limited} t={t} />
      {!entries && !error && <Progress label={t('loading')} />}
      {entries && !entries.length && <EmptyState icon="history" title={t('noOldPasswords')} description={t('noOldPasswordsText')} />}
      {entries?.map((entry, i) => <Stack key={i} direction="horizontal" justify="between" align="center">
        <Stack gap="xs" grow><Text>{shown.has(i) ? entry.value : HIDDEN}</Text><Text size="sm" tone="muted">{t('replacedOn', { date: date(entry.replaced) })}</Text></Stack>
        <Button size="sm" icon={shown.has(i) ? 'eye-off' : 'eye'} onPress={() => toggle(i)}>{shown.has(i) ? t('hide') : t('show')}</Button>
        <Button size="sm" icon="copy" copy={entry.value} onPress={touch}>{t('copy')}</Button>
      </Stack>)}
    </Stack>
  </Dialog>
}
