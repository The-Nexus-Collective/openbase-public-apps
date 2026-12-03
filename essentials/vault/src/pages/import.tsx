import { VaultNotice, vaultMessage } from '../vault-message'
import { useEffect, useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Checkbox, EmptyState, Heading, List, ListItem, Page, Section, Select, Stack, Text, readLocalFile, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { VaultKey, type Ciphertext, type KeyGrant } from '../crypto/vault'
import { currentSession, rememberVaultName, sessionGeneration, subscribeSession } from '../session-state'
import { parseOnePux, type ParsedVault, type Skipped } from '../import/onepux'
import { parseCsv, UnknownCsvError } from '../import/csv'
import { defaultTargets, importVaultItems } from '../import/run'
import { defaultAvatar, encrypt, nameContext, readLabel, sealLabel } from '../sealing'
import { useT } from '../i18n'
import { shownName } from '../navigation'
import { vaultActions } from '../vault-api'

type Vault = RecordOf<typeof app.collections.vaults>
type Item = RecordOf<typeof app.collections.items>
type Grant = RecordOf<typeof app.collections.keyGrants>
type ItemsPage = { vault: Vault; items: Item[]; grant: Grant; senderPublicKey: string; next: string | null }
type Target = { vault: Vault; name: string }
const targetList = (targets: Target[]) => targets.map((t) => ({ id: t.vault.id, name: t.name, personal: t.vault.kind === 'personal' }))
type Outcome = { name: string; imported: number; alreadyThere: number; skipped: Skipped[]; shared: boolean }
const api = createClient(app)
const vaultAction = vaultActions(api)
const MAX_EXPORT_BYTES = 50 * 1024 * 1024

export function ImportPage() {
  const [generation, setGeneration] = useState(sessionGeneration())
  useEffect(() => subscribeSession(() => setGeneration(sessionGeneration())), [])
  return <ImportScreen key={generation} generation={generation} />
}

function ImportScreen({ generation }: { generation: number }) {
  const shell = useShellContext()
  const { t, locale } = useT()
  const navigate = useNavigate()
  const session = currentSession()
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const [includeArchived, setIncludeArchived] = useState(false)
  const [parsed, setParsed] = useState<ParsedVault[] | null>(null)
  const [targets, setTargets] = useState<Target[]>([])
  const [choice, setChoice] = useState<string[]>([])
  const [picked, setPicked] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [progress, setProgress] = useState('')
  const [outcomes, setOutcomes] = useState<Outcome[]>([])
  const alive = () => generation === sessionGeneration()

  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError('')
    try { session?.touch(); await task() } catch (e) { if (alive()) setError(vaultMessage(e, t, 'importFailed')) }
    finally { if (alive()) { setBusy(false); setProgress('') } }
  }

  useEffect(() => {
    if (!session || vaults.loading) return
    let cancelled = false
    const me = session.identity()
    void (async () => {
      const found: Target[] = []
      for (const vault of vaults.items.filter((v) => v.owner === me.personId && !v.rotationRequired)) {
        const page = await vaultAction('listItems', { vault: vault.id, limit: 1 })
        if (cancelled || !alive()) return
        if (page.senderPublicKey !== me.publicKey) continue
        const key = me.accept(JSON.parse(page.grant.wrappedKey) as KeyGrant, me.publicKey, { vaultId: page.vault.keyId, keyVersion: page.vault.keyVersion, recipientId: me.personId })
        try {
          const label = readLabel(key.decrypt(JSON.parse(page.vault.encryptedName) as Ciphertext, nameContext(page.vault)), page.vault.keyId)
          session.attach(key)
          rememberVaultName(page.vault.id, label)
          found.push({ vault: page.vault, name: label.name })
        } catch { key.lock() }
      }
      if (!cancelled && alive()) setTargets(found)
    })().catch((e: Error) => alive() && setError(vaultMessage(e, t)))
    return () => { cancelled = true }
  }, [session, vaults.loading, vaults.items.length])

  async function choose() {
    const file = await readLocalFile({ accept: ['.1pux', '.csv'], maxBytes: MAX_EXPORT_BYTES })
    if (!file || !alive()) return
    const zip = file.bytes[0] === 0x50 && file.bytes[1] === 0x4b
    let found: ParsedVault[]
    try {
      found = zip ? parseOnePux(file.bytes, { includeArchived, t }).vaults : parseCsv(file.bytes, { includeArchived, t, reasons: { archived: t('skipArchived'), tooLarge: t('skipTooLarge') } }).vaults
    } catch (e) { throw e instanceof UnknownCsvError ? new VaultNotice('csvUnknown') : e }
    setOutcomes([])
    setParsed(found)
    setPicked(false)
    setChoice(defaultTargets(found, targetList(targets)))
  }

  useEffect(() => {
    if (parsed && !picked) setChoice(defaultTargets(parsed, targetList(targets)))
  }, [targets])

  async function createTarget(source: ParsedVault): Promise<Vault> {
    const me = session!.identity()
    const keyId = crypto.randomUUID()
    const key = await VaultKey.create(keyId)
    try {
      const label = { name: source.name, avatar: defaultAvatar(keyId) }
      const { results: [vault] } = await vaultAction('createVault', { kind: 'shared', keyId, encryptedName: sealLabel(key, label, nameContext({ keyId, keyVersion: 1 })), wrappedKey: JSON.stringify(me.grant(key, me.publicKey, { vaultId: keyId, keyVersion: 1, recipientId: me.personId })) })
      session!.attach(key)
      rememberVaultName(vault.id, label)
      return vault
    } catch (e) { key.lock(); throw e }
  }

  async function existingTarget(id: string): Promise<{ vault: Vault; keyIds: Set<string> }> {
    const keyIds = new Set<string>()
    let after: string | null = null
    let page: ItemsPage
    do {
      page = await vaultAction('listItems', { vault: id, limit: 500, ...(after ? { after } : {}) })
      page.items.forEach((item) => keyIds.add(item.keyId))
      after = page.next
    } while (after)
    return { vault: page.vault, keyIds }
  }

  async function runImport() {
    if (!session || !parsed) return
    const done: Outcome[] = []
    for (const [i, source] of parsed.entries()) {
      if (!source.items.length) { done.push({ name: source.name, imported: 0, alreadyThere: 0, skipped: source.skipped, shared: source.shared }); continue }
      setProgress(t('preparing', { name: source.name }))
      const { vault, keyIds } = choice[i] === 'new' ? { vault: await createTarget(source), keyIds: new Set<string>() } : await existingTarget(choice[i]!)
      if (!alive()) return
      const result = await importVaultItems({
        api, key: () => session.vault(vault.keyId, vault.keyVersion), items: source.items, existing: keyIds,
        vault: { id: vault.id, version: vault.version, keyVersion: vault.keyVersion },
        seal: (key, content, keyId) => encrypt(key, content, { vaultId: vault.keyId, itemId: keyId, keyVersion: vault.keyVersion, revision: 1 }),
        onProgress: (n, total) => { if (alive()) { session.touch(); setProgress(t('importProgress', { name: source.name, n, total })) } },
      })
      if (!alive()) return
      done.push({ name: source.name, imported: result.imported, alreadyThere: result.alreadyThere, skipped: source.skipped, shared: source.shared })
      setOutcomes([...done])
    }
    setParsed(null)
  }

  const compare = new Intl.Collator(locale, { sensitivity: 'base', numeric: true }).compare
  const destinations = targets.map((target) => ({ value: target.vault.id, label: shownName(target.vault, target.name, t) })).sort((a, b) => compare(a.label, b.label))
  const title = t('importTitle')
  if (shell.localFiles !== true) return <Page title={title} icon="upload"><EmptyState icon="monitor" title={t('importNeedsComputer')} description={t('importNeedsComputerText')} /></Page>
  if (!session) return <Page title={title} icon="upload"><EmptyState icon="lock" title={t('unlockFirst')} description={t('unlockFirstText')} /><Button variant="primary" icon="unlock" onPress={() => navigate('/')}>{t('goToVault')}</Button></Page>
  return <Page title={title} icon="upload" subtitle={t('importSubtitle')}>
    {error && <Banner tone="danger">{error}</Banner>}
    {progress && <Banner tone="info">{progress}</Banner>}
    {(parsed || !outcomes.length) && <Banner tone="info">{t('importBackgroundLock')}</Banner>}
    {!parsed && !outcomes.length && <Card><Stack>
      <Heading>{t('chooseExport')}</Heading>
      <Text>{t('chooseExportText')}</Text>
      <Checkbox label={t('includeArchived')} checked={includeArchived} onChange={setIncludeArchived} disabled={busy} />
      <Button variant="primary" icon="upload" loading={busy} onPress={() => void run(choose)}>{t('chooseFile')}</Button>
    </Stack></Card>}
    {parsed && <Section title={t('exportVaults')}>
      {!parsed.length && <EmptyState icon="lock" title={t('exportEmpty')} description={t('exportEmptyText')} />}
      <List>{parsed.map((p, i) => <ListItem key={`${p.name}-${i}`} icon="lock" title={p.name} subtitle={`${t('toImport', { n: p.items.length })}${p.skipped.length ? t('leftOut', { n: p.skipped.length }) : ''}`} actions={<Select label={t('importInto')} value={choice[i] ?? 'new'} disabled={busy} onChange={(value) => { setPicked(true); setChoice((old) => old.map((c, j) => (j === i ? value : c))) }} options={[{ value: 'new', label: t('newVaultNamed', { name: p.name }) }, ...destinations]} />} />)}</List>
      <Stack direction="horizontal"><Button variant="primary" loading={busy} disabled={!parsed.some((p) => p.items.length)} onPress={() => void run(runImport)}>{t('import')}</Button><Button disabled={busy} onPress={() => setParsed(null)}>{t('cancel')}</Button></Stack>
    </Section>}
    {outcomes.length > 0 && <Section title={t('importReport')} actions={!parsed && <Stack direction="horizontal"><Button disabled={busy} onPress={() => setOutcomes([])}>{t('importAnother')}</Button><Button variant="primary" onPress={() => navigate('/')}>{t('goToVaults')}</Button></Stack>}>
      {outcomes.map((o, i) => <Section key={`${o.name}-${i}`} title={o.name} description={`${t('imported', { n: o.imported })}${o.alreadyThere ? t('alreadyThere', { n: o.alreadyThere }) : ''}`}>
        {o.shared && <Text tone="muted">{t('membersNotImported')}</Text>}
        {o.skipped.length > 0 && <List>{o.skipped.map((s, j) => <ListItem key={j} icon="x" title={s.title} subtitle={s.reason} />)}</List>}
      </Section>)}
    </Section>}
  </Page>
}
