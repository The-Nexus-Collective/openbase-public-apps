import { useEffect, useState, useSyncExternalStore } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Checkbox, Dialog, EmptyState, Page, Section, Select, Stack, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import type { Ciphertext, LockedProfile } from '../crypto/vault'
import { createAccessKey } from '../crypto/vault'
import { cliToken, sealCliKey, type CliKeyGrant } from '../crypto/cli-keys'
import { CLI_KEY_DAY_OPTIONS, MAX_CLI_KEY_VAULTS, cliKeyExpiry } from '../cli-keys'
import type { ListedCliKey } from '../dtos'
import { currentSession, rememberVaultName, sessionGeneration, subscribeSession, trustedKeys, vaultLabels } from '../session-state'
import { vaultKey } from '../recover'
import { nameContext, readLabel, type VaultLabel } from '../sealing'
import { vaultTitle } from '../navigation'
import { Locked } from './locked'
import { useT, type Key, type T } from '../i18n'
import { vaultActions } from '../vault-api'
import { VaultNotice, vaultMessage } from '../vault-message'

type Vault = RecordOf<typeof app.collections.vaults>
const api = createClient(app)
const vaultAction = vaultActions(api)
const EXPIRY_LABELS = { 7: 'cliExpiry7', 30: 'cliExpiry30', 90: 'cliExpiry90', 365: 'cliExpiry365' } as const satisfies Record<(typeof CLI_KEY_DAY_OPTIONS)[number], Key>
const DEFAULT_DAYS = 90

export function SettingsPage() {
  const [generation, setGeneration] = useState(sessionGeneration())
  useEffect(() => subscribeSession(() => setGeneration(sessionGeneration())), [])
  return <SettingsScreen key={generation} generation={generation} />
}

function SettingsScreen({ generation }: { generation: number }) {
  const shell = useShellContext()
  const { t } = useT()
  const profile = useReadAction<LockedProfile | null>(app, 'getProfile', {}, { collections: ['profiles', 'publicKeys'] })
  const session = currentSession()
  if (shell.secureInput !== true || shell.foreground === undefined) return <Page title={t('settings')} icon="settings"><EmptyState icon="lock" title={t('updateTitle')} description={t('updateText')} /></Page>
  if (!session) return <Locked profile={profile} generation={generation} />
  return <Page title={t('settings')} icon="settings"><AccessKeys generation={generation} /></Page>
}

function AccessKeys({ generation }: { generation: number }) {
  const { t, locale } = useT()
  const directory = usePeople(app)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const keys = useReadAction<{ keys: ListedCliKey[] }>(app, 'listCliKeys', {}, { collections: ['cliKeys'] })
  const [minting, setMinting] = useState(false)
  const [revoking, setRevoking] = useState<ListedCliKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const session = currentSession()
  const touch = () => { if (session && !session.locked) session.touch() }
  const date = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'medium' })
  const named = (id: string) => {
    const vault = vaults.items.find((v) => v.id === id)
    return vault ? vaultTitle(vault, labels, directory.name, t) : t('cliKeyVaultGone')
  }

  async function revoke(key: ListedCliKey) {
    if (busy) return
    setBusy(true)
    setError('')
    touch()
    try {
      await vaultAction('revokeCliKey', { keyId: key.keyId })
      setRevoking(null)
      keys.refresh()
    } catch (e) {
      setError(vaultMessage(e, t, 'somethingWrong'))
    } finally {
      setBusy(false)
    }
  }

  return <Section title={t('cliKeys')} description={t('cliKeysText')} actions={<Button icon="add" variant="primary" onPress={() => { touch(); setError(''); setMinting(true) }}>{t('cliNewKey')}</Button>}>
    <Stack gap="sm">
      {error && <Banner tone="danger">{error}</Banner>}
      {keys.error && <Banner tone="danger">{vaultMessage(keys.error, t, 'somethingWrong')}</Banner>}
      {keys.data?.keys.length === 0 && <Text size="sm" tone="muted">{t('cliKeysEmpty')}</Text>}
      {keys.data?.keys.map((key) => <Card key={key.keyId}>
        <Stack direction="horizontal" justify="between" align="start" wrap>
          <Stack gap="xs" grow>
            <Text weight="semibold">{key.label}</Text>
            <Text size="sm">{key.vaults.map(named).join(' · ')}</Text>
            <Text size="sm" tone="muted">{t('cliKeyCreatedOn', { date: date(key.createdAt) })} · {t('cliKeyExpiresOn', { date: date(key.expiresAt) })}</Text>
          </Stack>
          <Button variant="danger" size="sm" disabled={busy} onPress={() => { touch(); setError(''); setRevoking(key) }}>{t('cliKeyRevoke')}</Button>
        </Stack>
      </Card>)}
    </Stack>
    <NewAccessKey open={minting} generation={generation} vaults={vaults.items} labels={labels} ownerName={directory.name} t={t}
      onClose={() => setMinting(false)} onCreated={() => keys.refresh()} />
    <Dialog open={revoking !== null} title={t('cliKeyRevokeTitle')} dismissible={!busy} onClose={() => { if (!busy) setRevoking(null) }}
      actions={<>
        <Button disabled={busy} onPress={() => setRevoking(null)}>{t('cancel')}</Button>
        <Button variant="danger" loading={busy} onPress={() => { if (revoking) void revoke(revoking) }}>{t('cliKeyRevoke')}</Button>
      </>}>
      <Text>{t('cliKeyRevokeText')}</Text>
    </Dialog>
  </Section>
}

const mintable = (v: Vault) => !v.deletionPending && !v.rotationRequired && !v.pendingKeyVersion

function NewAccessKey({ open, generation, vaults, labels, ownerName, t, onClose, onCreated }: {
  open: boolean
  generation: number
  vaults: Vault[]
  labels: Record<string, VaultLabel>
  ownerName: (person: string) => string
  t: T
  onClose: () => void
  onCreated: () => void
}) {
  const [label, setLabel] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [days, setDays] = useState(DEFAULT_DAYS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [token, setToken] = useState('')
  const session = currentSession()
  const touch = () => { if (session && !session.locked) session.touch() }

  useEffect(() => {
    setLabel('')
    setChosen([])
    setDays(DEFAULT_DAYS)
    setBusy(false)
    setError('')
    setToken('')
  }, [open])

  const pick = (id: string, checked: boolean) => {
    touch()
    setChosen((old) => checked ? (old.includes(id) ? old : [...old, id]) : old.filter((v) => v !== id))
  }

  async function create() {
    if (busy || !session || !chosen.length || !label.trim()) return
    setBusy(true)
    setError('')
    touch()
    const alive = () => sessionGeneration() === generation && !session.locked
    const cliKeyId = crypto.randomUUID()
    let access: { bytes: Uint8Array; token: string } | null = null
    try {
      access = await createAccessKey()
      const grants: CliKeyGrant[] = []
      for (const id of chosen) {
        const page = await vaultAction('listItems', { vault: id, limit: 1 })
        if (!alive()) return
        const me = session.identity()
        const owner = page.vault.owner === me.personId ? me.publicKey : trustedKeys().get(page.vault.owner)
        const key = vaultKey(session, page, owner)
        if (!key) throw new VaultNotice('cliKeyNeedsOpen', { vault: vaultTitle(page.vault, labels, ownerName, t) })
        rememberVaultName(id, readLabel(key.decrypt(JSON.parse(page.vault.encryptedName) as Ciphertext, nameContext(page.vault)), page.vault.keyId))
        grants.push({ id, key })
      }
      await vaultAction('createCliKey', { keyId: cliKeyId, label: label.trim(), expiresAt: cliKeyExpiry(days), vaults: sealCliKey(cliKeyId, access.bytes, grants) })
      if (!alive()) return
      setToken(cliToken(cliKeyId, access.token))
      onCreated()
    } catch (e) {
      if (alive()) setError(vaultMessage(e, t, 'somethingWrong'))
    } finally {
      access?.bytes.fill(0)
      if (alive()) setBusy(false)
    }
  }

  const offered = vaults.filter(mintable)
  const frozen = vaults.filter((v) => !v.deletionPending && !mintable(v))
  return <Dialog open={open} title={t('cliNewKeyTitle')} dismissible={!busy} onClose={onClose}
    actions={token
      ? <>
        <Button icon="copy" variant="primary" copy={token}>{t('cliKeyCopy')}</Button>
        <Button onPress={onClose}>{t('done')}</Button>
      </>
      : <>
        <Button disabled={busy} onPress={onClose}>{t('cancel')}</Button>
        <Button variant="primary" loading={busy} disabled={!label.trim() || !chosen.length || chosen.length > MAX_CLI_KEY_VAULTS} onPress={() => void create()}>{t('cliKeyCreate')}</Button>
      </>}>
    <Stack gap="lg">
      {error && <Banner tone="danger">{error}</Banner>}
      {token ? <>
        <Banner tone="warning">{t('cliKeyShownOnce')}</Banner>
        <TextField label={t('cliKeyValue')} value={token} multiline onChange={() => {}} />
        <Text size="sm" tone="muted">{t('cliKeyApiKeyToo')}</Text>
      </> : <>
        <TextField label={t('cliKeyName')} placeholder={t('cliKeyNameHint')} value={label} autoFocus disabled={busy} onChange={(value) => { touch(); setLabel(value) }} />
        <Stack gap="xs">
          <Text size="sm" weight="semibold">{t('cliKeyVaults')}</Text>
          {offered.map((v) => <Checkbox key={v.id} label={vaultTitle(v, labels, ownerName, t)} checked={chosen.includes(v.id)} disabled={busy || (!chosen.includes(v.id) && chosen.length >= MAX_CLI_KEY_VAULTS)} onChange={(checked) => pick(v.id, checked)} />)}
          {frozen.map((v) => <Checkbox key={v.id} label={vaultTitle(v, labels, ownerName, t)} description={t('cliKeyVaultFrozen')} checked={false} disabled />)}
          {!offered.length && <Text size="sm" tone="muted">{t('cliKeyNoVaults')}</Text>}
        </Stack>
        <Select label={t('cliKeyValidFor')} value={String(days)} disabled={busy} onChange={(value) => { touch(); setDays(Number(value)) }}
          options={CLI_KEY_DAY_OPTIONS.map((option) => ({ value: String(option), label: t(EXPIRY_LABELS[option]) }))} />
        <Text size="sm" tone="muted">{t('cliKeyScopeNote')}</Text>
      </>}
    </Stack>
  </Dialog>
}
