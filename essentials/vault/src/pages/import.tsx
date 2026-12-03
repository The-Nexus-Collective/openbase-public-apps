import { VaultNotice, vaultMessage } from '../vault-message'
import { useEffect, useRef, useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Checkbox, EmptyState, Heading, List, ListItem, Page, Section, Select, Stack, Text, readLocalFile, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { ItemsPage, Request, VaultRecord as Vault } from '../dtos'
import app from '../../openbase.app'
import { VaultKey, type Ciphertext, type KeyGrant } from '../crypto/vault'
import { currentSession, rememberVaultName, sessionGeneration, subscribeSession, trustedKeys } from '../session-state'
import { parseOnePux, type ParsedVault, type Skipped } from '../import/onepux'
import { parseCsv, UnknownCsvError } from '../import/csv'
import { canImportInto, defaultTargets, importVaultItems, retryDestination } from '../import/run'
import { defaultAvatar, encrypt, nameContext, readLabel, sealLabel } from '../sealing'
import { useT } from '../i18n'
import { shownName } from '../navigation'
import { vaultActions } from '../vault-api'

type Target = { vault: Vault; name: string }
const targetList = (targets: Target[]) => targets.map((t) => ({ id: t.vault.id, personal: t.vault.kind === 'personal' }))
type Outcome = { name: string; imported: number; alreadyThere: number; inTrash: number; skipped: Skipped[]; shared: boolean }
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
  const attempts = useRef(new Map<number, () => Promise<string>>())
  const running = useRef(false)
  const alive = () => generation === sessionGeneration()

  async function run(task: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true); setError('')
    try { session?.touch(); await task() } catch (e) { if (alive()) setError(vaultMessage(e, t, 'importFailed')) }
    finally { running.current = false; if (alive()) { setBusy(false); setProgress('') } }
  }

  function openTarget(page: ItemsPage, id: string) {
    if (!session || !alive() || session.locked) throw new VaultNotice('unlockFirst')
    const me = session.identity()
    const { vault, grant, senderPublicKey } = page
    if (vault.id !== id || !canImportInto(vault, me.personId)) throw new VaultNotice('vaultChanged')
    const known = vault.owner === me.personId ? me.publicKey : trustedKeys().get(vault.owner)
    if ((known && known !== senderPublicKey) || grant.sender !== vault.owner || grant.vault !== id ||
      grant.recipient !== me.personId || grant.keyVersion !== vault.keyVersion) throw new VaultNotice('keyInconsistent')
    session.observe(vault.keyId, vault.keyVersion, vault.pendingKeyVersion)
    const key = me.accept(JSON.parse(grant.wrappedKey) as KeyGrant, senderPublicKey, { vaultId: vault.keyId, keyVersion: vault.keyVersion, recipientId: me.personId })
    try {
      session.check(key)
      const label = readLabel(key.decrypt(JSON.parse(vault.encryptedName) as Ciphertext, nameContext(vault)), vault.keyId)
      session.attach(key)
      rememberVaultName(vault.id, label)
      return label
    } catch (e) { key.lock(); throw e }
  }

  const targetVersion = JSON.stringify(vaults.items.map((v) => [v.id, v.version]))
  useEffect(() => {
    if (!session || vaults.loading) return
    let cancelled = false
    const me = session.identity()
    void (async () => {
      const found: Target[] = []
      for (const vault of vaults.items.filter((v) => canImportInto(v, me.personId))) {
        try {
          const page = await vaultAction('listItems', { vault: vault.id, limit: 1 })
          if (cancelled || !alive()) return
          const label = openTarget(page, vault.id)
          found.push({ vault: page.vault, name: label.name })
        } catch { /* An unavailable vault must not hide the other destinations. */ }
      }
      if (!cancelled && alive()) setTargets(found)
    })()
    return () => { cancelled = true }
  }, [session, vaults.loading, targetVersion])

  async function choose() {
    const file = await readLocalFile({ accept: ['.1pux', '.csv'], maxBytes: MAX_EXPORT_BYTES })
    if (!file || !alive()) return
    const zip = file.bytes[0] === 0x50 && file.bytes[1] === 0x4b
    let found: ParsedVault[]
    try {
      found = zip ? parseOnePux(file.bytes, { includeArchived, t }).vaults : parseCsv(file.bytes, { includeArchived, t, reasons: { archived: t('skipArchived'), tooLarge: t('skipTooLarge') } }).vaults
    } catch (e) { throw e instanceof UnknownCsvError ? new VaultNotice('csvUnknown') : e }
    attempts.current.clear()
    setOutcomes([])
    setParsed(found)
    setPicked(false)
    setChoice(defaultTargets(found, targetList(targets)))
  }

  useEffect(() => {
    if (parsed && !picked) setChoice(defaultTargets(parsed, targetList(targets)))
  }, [targets])

  function newTarget(index: number, source: ParsedVault): Promise<string> {
    let attempt = attempts.current.get(index)
    if (!attempt) {
      attempt = retryDestination<Request<'createVault'>>(async () => {
        const me = session!.identity()
        const keyId = crypto.randomUUID()
        const key = await VaultKey.create(keyId)
        try {
          const label = { name: source.name, avatar: defaultAvatar(keyId) }
          return { kind: 'shared', keyId, encryptedName: sealLabel(key, label, nameContext({ keyId, keyVersion: 1 })), wrappedKey: JSON.stringify(me.grant(key, me.publicKey, { vaultId: keyId, keyVersion: 1, recipientId: me.personId })) }
        } finally { key.lock() }
      }, async (input) => {
        try {
          const { results: [vault] } = await api.action<{ results: [Vault] }>('createVault', input, { key: input.keyId })
          return vault.id
        } catch (e) {
          if (!alive() || session!.locked) throw e
          const owner = session!.identity().personId
          // The create may have committed even if the response was lost.
          const [created] = await api.collection('vaults').list({ where: { keyId: input.keyId, owner }, limit: 1 }).catch(() => [])
          if (!created || created.keyId !== input.keyId || created.owner !== owner || created.kind !== 'shared') throw e
          return created.id
        }
      }, () => !!session && !session.locked && alive())
      attempts.current.set(index, attempt)
    }
    return attempt()
  }

  async function existingTarget(id: string): Promise<{ vault: Vault; keyIds: Set<string> }> {
    const keyIds = new Set<string>()
    let after: string | null = null
    let page: ItemsPage
    do {
      page = await vaultAction('listItems', { vault: id, limit: 500, ...(after ? { after } : {}) })
      if (!alive()) throw new VaultNotice('unlockFirst')
      if (!after) openTarget(page, id)
      page.items.forEach((item) => keyIds.add(item.keyId))
      after = page.next
    } while (after)
    return { vault: page.vault, keyIds }
  }

  async function runImport() {
    if (!session || !parsed) return
    if (parsed.some((p, i) => p.items.length && !choice[i])) return
    const done = [...outcomes]
    for (const [i, source] of parsed.entries()) {
      if (i < outcomes.length) continue
      if (!source.items.length) {
        done.push({ name: source.name, imported: 0, alreadyThere: 0, inTrash: 0, skipped: source.skipped, shared: source.shared })
        setOutcomes([...done])
        continue
      }
      setProgress(t('preparing', { name: source.name }))
      const id = choice[i] === 'new' ? await newTarget(i, source) : choice[i]!
      if (!alive()) return
      const { vault, keyIds } = await existingTarget(id)
      if (!alive()) return
      const result = await importVaultItems({
        api, key: () => session.vault(vault.keyId, vault.keyVersion), items: source.items, existing: keyIds,
        vault: { id: vault.id, version: vault.version, keyVersion: vault.keyVersion },
        seal: (key, content, keyId) => encrypt(key, content, { vaultId: vault.keyId, itemId: keyId, keyVersion: vault.keyVersion, revision: 1 }),
        onProgress: (n, total) => { if (alive()) { session.touch(); setProgress(t('importProgress', { name: source.name, n, total })) } },
      })
      if (!alive()) return
      done.push({ name: source.name, imported: result.imported, alreadyThere: result.alreadyThere, inTrash: result.inTrash, skipped: source.skipped, shared: source.shared })
      setOutcomes([...done])
    }
    attempts.current.clear()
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
      <List>{parsed.map((p, i) => <ListItem key={`${p.name}-${i}`} icon="lock" title={p.name} subtitle={`${t('toImport', { n: p.items.length })}${p.skipped.length ? t('leftOut', { n: p.skipped.length }) : ''}`} actions={p.items.length > 0 && <Select label={t('importInto')} placeholder={t('chooseImportTarget')} value={choice[i] ?? ''} disabled={busy || i < outcomes.length} onChange={(value) => { setPicked(true); setChoice((old) => old.map((c, j) => (j === i ? value : c))) }} options={[{ value: 'new', label: t('newVaultNamed', { name: p.name }) }, ...destinations]} />} />)}</List>
      <Stack direction="horizontal"><Button variant="primary" loading={busy} disabled={!parsed.some((p) => p.items.length) || parsed.some((p, i) => p.items.length > 0 && !choice[i])} onPress={() => void run(runImport)}>{t('import')}</Button><Button disabled={busy} onPress={() => { attempts.current.clear(); setParsed(null) }}>{t('cancel')}</Button></Stack>
    </Section>}
    {outcomes.length > 0 && <Section title={t('importReport')} actions={!parsed && <Stack direction="horizontal"><Button disabled={busy} onPress={() => setOutcomes([])}>{t('importAnother')}</Button><Button variant="primary" onPress={() => navigate('/')}>{t('goToVaults')}</Button></Stack>}>
      {outcomes.map((o, i) => <Section key={`${o.name}-${i}`} title={o.name} description={`${t('imported', { n: o.imported })}${o.alreadyThere ? t('alreadyThere', { n: o.alreadyThere }) : ''}${o.inTrash ? t('importInTrash', { n: o.inTrash }) : ''}`}>
        {o.shared && <Text tone="muted">{t('membersNotImported')}</Text>}
        {o.skipped.length > 0 && <List>{o.skipped.map((s, j) => <ListItem key={j} icon="x" title={s.title} subtitle={s.reason} />)}</List>}
      </Section>)}
    </Section>}
  </Page>
}
