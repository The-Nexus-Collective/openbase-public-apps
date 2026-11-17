import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Checkbox, Command, Dialog, EmptyState, Form, Heading, List, ListItem, Page, PersonSelect, Section, Select, Stack, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { Identity, VaultKey, generatePassword, publicKeyFingerprint, type LockedProfile, type ItemContext, type Ciphertext, type KeyGrant } from '../crypto/vault'
import { VaultSession } from '../crypto/session'
import { currentSession, installSession, lockSession, sessionGeneration, rememberVaultName, subscribeSession, vaultLabels } from '../session-state'
import { vaultTitle } from '../navigation'
import { nameVaults } from '../naming'
import { batches } from '../batches'
import { EMPTY, MAX_ITEM_TEXT, readContents, type Contents } from '../item'
import { defaultAvatar, encrypt, nameContext, readLabel, sealLabel, VAULT_COLORS, VAULT_ICONS, type VaultAvatar, type VaultLabel } from '../sealing'
import { parseTotp, totpCode } from '../crypto/totp'

const formatFingerprint = (value: string | null) => value?.match(/.{1,4}/g)?.join(' ') ?? ''

type Vault = RecordOf<typeof app.collections.vaults>
type Item = RecordOf<typeof app.collections.items>
type Grant = RecordOf<typeof app.collections.keyGrants>
type Details = { vault: Vault; items: Item[]; grants: Grant[]; senderPublicKey: string }
type ItemsPage = Omit<Details, 'items'> & { items: Item[]; next: string | null }
type Row = { record: Item; content: Contents; damaged?: true }
type Loaded = { data: Details; rows: Map<string, Row> }
const PAGE = 200
const api = createClient(app)
const itemContext = (v: Vault, item: Item): ItemContext => ({ vaultId: v.keyId, itemId: item.keyId, keyVersion: item.keyVersion, revision: item.version })
const DAMAGED: Contents = { ...EMPTY, kind: 'note', title: 'Damaged item' }
function readRow(key: VaultKey, v: Vault, record: Item): Row {
  const content = readContents(() => key.decrypt(JSON.parse(record.payload) as Ciphertext, itemContext(v, record)))
  return content ? { record, content } : { record, content: DAMAGED, damaged: true }
}

const COLOR_LABEL = (c: string) => c[0]!.toUpperCase() + c.slice(1)
function PicturePicker({ value, onChange }: { value: VaultAvatar; onChange: (next: VaultAvatar) => void }) {
  return <Stack direction="horizontal" wrap>
    <Select label="Colour" value={value.color} onChange={(color) => onChange({ ...value, color: color as VaultAvatar['color'] })} options={VAULT_COLORS.map((c) => ({ value: c, label: COLOR_LABEL(c) }))} />
    <Select label="Picture" value={value.icon} onChange={(icon) => onChange({ ...value, icon: icon as VaultAvatar['icon'] })} options={VAULT_ICONS.map((i) => ({ value: i, label: COLOR_LABEL(i) }))} />
  </Stack>
}

export function HomePage({ params }: { params: Record<string, string> }) {
  const [generation, setGeneration] = useState(sessionGeneration())
  useEffect(() => subscribeSession(() => setGeneration(sessionGeneration())), [])
  return <VaultScreen key={generation} generation={generation} vaultId={params.id} />
}
function VaultScreen({ generation, vaultId }: { generation: number; vaultId?: string }) {
  const shell = useShellContext()
  const navigate = useNavigate()
  const session = currentSession()
  const profile = useReadAction<LockedProfile | null>(app, 'getProfile', {}, { collections: ['profiles', 'publicKeys'] })
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const people = usePeople(app)
  const [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [myFingerprint, setMyFingerprint] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null), [details, setDetails] = useState<Details | null>(null)
  const [pending, setPending] = useState<Details | null>(null), [ownerFingerprint, setOwnerFingerprint] = useState('')
  const [verified, setVerified] = useState(false)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const trusted = useRef(new Map<string, string>()), serial = useRef(0), recipientRequest = useRef(0)
  const [query, setQuery] = useState(''), [favorites, setFavorites] = useState(false)
  const [newVault, setNewVault] = useState(false), [vaultName, setVaultName] = useState(''), [picture, setPicture] = useState<VaultAvatar>(() => defaultAvatar(crypto.randomUUID()))
  const [repicturing, setRepicturing] = useState(false), personalRequested = useRef(false)
  const [editing, setEditing] = useState<Item | 'new' | null>(null), [draft, setDraft] = useState<Contents>({ ...EMPTY })
  const [sharing, setSharing] = useState(false), [recipient, setRecipient] = useState(''), [role, setRole] = useState('viewer')
  const [recipientKey, setRecipientKey] = useState(''), [recipientFingerprint, setRecipientFingerprint] = useState(''), [recipientVerified, setRecipientVerified] = useState(false)
  const [remove, setRemove] = useState<string | null>(null), [deleteTarget, setDeleteTarget] = useState<Item | null>(null)
  const [rotationKeys, setRotationKeys] = useState<Array<{ person: string; publicKey: string; fingerprint: string }> | null>(null)
  const [rotationVerified, setRotationVerified] = useState(false)
  const [rows, setRows] = useState<Map<string, Row>>(new Map()), [shown, setShown] = useState(PAGE), [progress, setProgress] = useState('')
  const opened = useRef<Details | null>(null)
  opened.current = details
  const alive = () => generation === sessionGeneration()
  const touch = () => { if (session && !session.locked) session.touch() }
  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError(''); touch()
    try { await task() } catch (e) { if (alive()) setError(e instanceof Error ? e.message : 'Operation failed') }
    finally { if (alive()) setBusy(false) }
  }
  function accept(data: Details): Loaded | null {
    if (!session || !alive()) return null
    const versions = [data.vault.keyVersion, data.vault.pendingKeyVersion].filter((n): n is number => !!n)
    if (!data.grants.some((g) => g.keyVersion === data.vault.keyVersion) || data.grants.some((g) => g.sender !== data.vault.owner || !versions.includes(g.keyVersion))) throw new Error('Vault key metadata is inconsistent')
    session.observe(data.vault.keyId, data.vault.keyVersion, data.vault.pendingKeyVersion)
    const keys = data.grants.map((g) => session.identity().accept(JSON.parse(g.wrappedKey) as KeyGrant, data.senderPublicKey, { vaultId: data.vault.keyId, keyVersion: g.keyVersion, recipientId: session.identity().personId }))
    try {
      keys.forEach((key) => session.check(key))
      const byVersion = new Map(keys.map((key) => [key.keyVersion, key]))
      const label = readLabel(byVersion.get(data.vault.keyVersion)!.decrypt(JSON.parse(data.vault.encryptedName) as Ciphertext, nameContext(data.vault)), data.vault.keyId)
      const decrypted = new Map<string, Row>()
      for (const record of data.items) {
        const key = byVersion.get(record.keyVersion)
        if (!key) throw new Error('The vault changed while it was loading. Open it again.')
        decrypted.set(record.id, readRow(key, data.vault, record))
      }
      keys.forEach((key) => session.attach(key))
      session.retain(data.vault.keyId, versions)
      rememberVaultName(data.vault.id, label)
      setRows(decrypted); setShown(PAGE)
      setDetails(data); setPending(null); setVerified(false)
      return { data, rows: decrypted }
    } catch (e) { keys.forEach((key) => key.lock()); throw e }
  }
  async function openVault(v: Vault): Promise<Loaded | null> {
    if (!session) return null
    const request = ++serial.current
    setSelected(v.id); setDetails(null); setRows(new Map()); setPending(null); setEditing(null); setDraft({ ...EMPTY })
    let page = await api.action<ItemsPage>('listItems', { vault: v.id, limit: PAGE })
    const items = [...page.items]
    while (page.next) {
      if (!alive() || request !== serial.current) return null
      page = await api.action<ItemsPage>('listItems', { vault: v.id, limit: PAGE, after: page.next })
      items.push(...page.items)
    }
    if (!alive() || request !== serial.current) return null
    const data: Details = { vault: page.vault, grants: page.grants, senderPublicKey: page.senderPublicKey, items }
    const ownerKey = data.vault.owner === session.identity().personId ? session.identity().publicKey : trusted.current.get(data.vault.owner)
    if (ownerKey && ownerKey !== data.senderPublicKey) throw new Error('The owner’s key changed. Access is blocked until verified.')
    if (ownerKey) return accept(data)
    const fingerprint = await publicKeyFingerprint(data.senderPublicKey)
    if (!alive() || request !== serial.current) return null
    setOwnerFingerprint(fingerprint); setPending(data); setVerified(false)
    return null
  }
  // The platform drives invalidation; no polling or persistent plaintext cache.
  const selectedVersion = vaults.items.find((v) => v.id === selected)?.version
  useEffect(() => {
    if (!session || !selected || vaults.loading) return
    const current = vaults.items.find((v) => v.id === selected)
    if (!current) {
      if (details) session.revoke(details.vault.keyId)
      setSelected(null); setDetails(null); setPending(null); setEditing(null); setDraft({ ...EMPTY })
    } else if (details && current.version !== details.vault.version) {
      const was = details.vault
      const rekeyed = current.keyVersion !== was.keyVersion || current.pendingKeyVersion !== was.pendingKeyVersion || current.rotationRequired !== was.rotationRequired || current.encryptedName !== was.encryptedName || `${current.editors}` !== `${was.editors}` || `${current.viewers}` !== `${was.viewers}`
      if (rekeyed) void openVault(current).catch((e: Error) => alive() && setError(e.message))
      else setDetails({ ...details, vault: current })
    }
  }, [selectedVersion, vaults.loading, selected])
  // Item mutations advance the vault's native version atomically. Their live
  // events refresh its contents even though the parent has no data-field change.
  useEffect(() => {
    if (!session || !selected) return
    const reload = () => {
      const current = vaults.items.find((record) => record.id === selected)
      if (current) void openVault(current).catch((e: Error) => alive() && setError(e.message))
    }
    return api.live.subscribe((signal) => {
      if (signal.type !== 'change') { reload(); return }
      if (signal.collection !== 'items') return
      if (signal.op === 'delete') { setRows((old) => { if (!old.has(signal.id)) return old; const next = new Map(old); next.delete(signal.id); return next }); return }
      const record = signal.record as Item | undefined
      const vault = opened.current?.vault
      if (!record || !vault || record.vault !== selected) return
      let row: Row
      try { row = readRow(session.vault(vault.keyId, record.keyVersion), vault, record) } catch { reload(); return }
      setRows((old) => {
        const existing = old.get(record.id)
        if (existing && existing.record.version >= record.version) return old
        const next = new Map(old); next.set(record.id, row); return next
      })
    })
  }, [session, selected, selectedVersion])
  useEffect(() => { if (shell.foreground !== true && session) lockSession() }, [shell.foreground, session])
  const routed = vaults.items.find((record) => record.id === vaultId)
  useEffect(() => {
    if (!session || vaults.loading) return
    if (!vaultId) { setSelected(null); setDetails(null); setPending(null); setEditing(null); setDraft({ ...EMPTY }); return }
    if (!routed) { navigate('/', { replace: true }); return }
    if (routed.id === selected) return
    setError(''); touch()
    void openVault(routed).catch((e: Error) => alive() && setError(e.message))
  }, [session, vaultId, routed?.id, vaults.loading])

  const named = useRef(new Set<string>())
  const listed = vaults.items.map((record) => record.id).join()
  useEffect(() => {
    if (!session || vaults.loading) return
    void nameVaults(vaults.items, { session, asked: named.current, trusted: trusted.current, labels: vaultLabels, fetch: (vault) => api.action<ItemsPage>('listItems', { vault, limit: 1 }), current: alive, remember: rememberVaultName }).catch(() => {})
  }, [session, vaults.loading, listed, labels])

  async function unlock() {
    if (!shell.user || shell.secureInput !== true || shell.foreground !== true) throw new Error('This Openbase client must be updated before unlocking Vault')
    const entered = new TextEncoder().encode(password)
    setPassword(''); setConfirmation('')
    let identity: Identity | undefined
    try {
      if (profile.data) identity = await Identity.unlock(profile.data, shell.user.id, entered)
      else {
        if (password !== confirmation) throw new Error('Master passwords do not match')
        const created = await Identity.create(shell.user.id, entered)
        identity = created.identity
        if (!alive()) return
        await api.action('setupProfile', { ...created.profile, personId: undefined, encryptedPrivateKey: JSON.stringify(created.profile.encryptedPrivateKey) })
      }
      if (!alive()) return
      const next = new VaultSession(identity, 5 * 60_000, undefined, lockSession)
      identity = undefined
      installSession(next)
    } finally { entered.fill(0); identity?.lock() }
  }
  async function addVault(kind: 'personal' | 'shared', label: VaultLabel) {
    if (!session) return
    const keyId = crypto.randomUUID()
    const key = await VaultKey.create(keyId)
    try {
      const self = session.identity()
      const { results: [vault] } = await api.action<{ results: [Vault] }>('createVault', { kind, keyId, encryptedName: sealLabel(key, label, nameContext({ keyId, keyVersion: 1 })), wrappedKey: JSON.stringify(self.grant(key, self.publicKey, { vaultId: keyId, keyVersion: 1, recipientId: self.personId })) })
      if (alive()) rememberVaultName(vault.id, label)
    } finally { key.lock() }
  }
  async function createVault() {
    if (!vaultName.trim()) return
    await addVault('shared', { name: vaultName.trim(), avatar: picture })
    if (alive()) { setNewVault(false); setVaultName(''); setPicture(defaultAvatar(crypto.randomUUID())) }
  }
  useEffect(() => {
    if (!session || vaults.loading || personalRequested.current) return
    const me = session.identity().personId
    if (vaults.items.some((record) => record.kind === 'personal' && record.owner === me)) return
    personalRequested.current = true
    void run(() => addVault('personal', { name: 'Personal', avatar: { color: 'blue', icon: 'lock' } }))
  }, [session, vaults.loading, vaults.items.length])
  async function changePicture() {
    if (!session || !v) return
    const label = { name: labels[v.id]?.name ?? '', avatar: picture }
    if (!label.name) return
    const { results: [vault] } = await api.action<{ results: [Vault] }>('relabelVault', { vault: v.id, expectedVersion: v.version, encryptedName: sealLabel(session.vault(v.keyId, v.keyVersion), label, nameContext(v)) })
    if (!alive()) return
    rememberVaultName(v.id, label)
    setDetails((d) => d && { ...d, vault: { ...d.vault, version: vault.version } })
    setRepicturing(false)
  }
  const v = details?.vault
  const canEdit = !!(session && v && !v.rotationRequired && (v.owner === session.identity().personId || v.editors?.includes(session.identity().personId)))
  const isOwner = !!(session && v && v.owner === session.identity().personId)
  const canDelete = canEdit || isOwner
  const filtered = [...rows.values()].filter(({ content }) => (!favorites || content.favorite) && `${content.title} ${content.username} ${content.url} ${content.urls.map((u) => u.url).join(' ')} ${content.tags.join(' ')} ${content.type}`.toLowerCase().includes(query.toLowerCase()))
  async function save() {
    if (!session || !v || !editing || !draft.title.trim() || !canEdit) return
    const old = editing === 'new' ? null : editing
    const keyId = old?.keyId ?? crypto.randomUUID()
    const content = { ...draft, title: draft.title.trim() }
    const { results: [vault, record] } = await api.action<{ results: [Vault, Item] }>('saveItem', { vault: v.id, expectedVersion: v.version, keyId, keyVersion: v.keyVersion, payload: encrypt(session.vault(v.keyId, v.keyVersion), content, { vaultId: v.keyId, itemId: keyId, keyVersion: v.keyVersion, revision: old ? old.version + 1 : 1 }), ...(old ? { item: old.id, expectedItemVersion: old.version } : {}) })
    if (!alive()) return
    setDetails((d) => d && { ...d, vault })
    setRows((rowsBefore) => new Map(rowsBefore).set(record.id, { record, content }))
    setEditing(null); setDraft({ ...EMPTY })
  }
  async function lookupRecipient() {
    const request = ++recipientRequest.current
    const person = recipient
    const key = await api.action<{ publicKey: string }>('getPublicKey', { person })
    const fingerprint = await publicKeyFingerprint(key.publicKey)
    if (alive() && request === recipientRequest.current) { setRecipientKey(key.publicKey); setRecipientFingerprint(fingerprint); setRecipientVerified(false) }
  }
  async function invite() {
    if (!session || !v || !recipientVerified || !recipientKey) return
    const grant = session.identity().grant(session.vault(v.keyId, v.keyVersion), recipientKey, { vaultId: v.keyId, keyVersion: v.keyVersion, recipientId: recipient })
    await api.action('grantAccess', { vault: v.id, expectedVersion: v.version, recipient, role, wrappedKey: JSON.stringify(grant), keyVersion: v.keyVersion })
    if (alive()) { trusted.current.set(recipient, recipientKey); setRecipient(''); setRecipientKey(''); setRecipientVerified(false); await openVault(v) }
  }
  async function prepareRotation() {
    if (!v) return
    const persons = [...new Set([v.owner, ...(v.editors ?? []), ...(v.viewers ?? [])])]
    const keys = await Promise.all(persons.map(async (person) => {
      const key = await api.action<{ publicKey: string }>('getPublicKey', { person })
      const known = person === session?.identity().personId ? session.identity().publicKey : trusted.current.get(person)
      if (known && known !== key.publicKey) throw new Error('A member key changed. Rotation is blocked.')
      return { person, publicKey: key.publicKey, fingerprint: await publicKeyFingerprint(key.publicKey) }
    }))
    if (alive()) { setRotationKeys(keys); setRotationVerified(false) }
  }
  async function rotate() {
    if (!session || !v || !rotationKeys || !rotationVerified) return
    const nextVersion = v.keyVersion + 1
    const next = await VaultKey.create(v.keyId, nextVersion)
    try {
      const grants = rotationKeys.map((p) => ({ recipient: p.person, wrappedKey: JSON.stringify(session.identity().grant(next, p.publicKey, { vaultId: v.keyId, keyVersion: nextVersion, recipientId: p.person })) }))
      await api.action('startRotation', { vault: v.id, expectedVersion: v.version, keyVersion: nextVersion, grants })
    } catch (e) { next.lock(); throw e }
    session.attach(next)
    if (!alive()) return
    setRotationKeys(null)
    const loaded = await openVault(v)
    if (loaded) await continueRotation(loaded)
  }
  async function continueRotation({ data, rows: current }: Loaded) {
    const vault = data.vault, pendingVersion = vault.pendingKeyVersion
    if (!session || !pendingVersion) return
    const key = session.vault(vault.keyId, pendingVersion)
    const todo = [...current.values()].filter(({ record }) => record.keyVersion !== pendingVersion)
    if (todo.some((row) => row.damaged)) throw new Error('Delete the damaged items before rotating the key')
    const tooLarge = todo.find(({ content }) => new TextEncoder().encode(JSON.stringify(content)).length > MAX_ITEM_TEXT)
    if (tooLarge) throw new Error(`Delete “${tooLarge.content.title}” before rotating the key: it holds more than 7 KiB of text`)
    const encrypted = function* () {
      for (const { record, content } of todo) yield { id: record.id, expectedItemVersion: record.version, payload: encrypt(key, content, { vaultId: vault.keyId, itemId: record.keyId, keyVersion: pendingVersion, revision: record.version + 1 }) }
    }
    let done = 0, version = vault.version
    setProgress(`Re-encrypting 0 of ${todo.length} items`)
    try {
      for (const chunk of batches(encrypted())) {
        const { results: [touched] } = await api.action<{ results: [Vault] }>('rotateItems', { vault: vault.id, keyVersion: pendingVersion, items: chunk })
        version = touched.version
        if (!alive()) return
        done += chunk.length
        setProgress(`Re-encrypting ${done} of ${todo.length} items`)
      }
      await api.action('finishRotation', { vault: vault.id, expectedVersion: version, keyVersion: pendingVersion, encryptedName: sealLabel(key, vaultLabels()[vault.id]!, nameContext({ keyId: vault.keyId, keyVersion: pendingVersion })) })
    } finally { if (alive()) setProgress('') }
    if (alive()) await openVault(vault)
  }
  const rotationStarted = !!v?.pendingKeyVersion && [...rows.values()].some(({ record }) => record.keyVersion === v.pendingKeyVersion)
  const change = <K extends keyof Contents>(key: K, value: Contents[K]) => { touch(); setDraft((old) => ({ ...old, [key]: value })) }
  const changeField = (section: number, field: number, value: string) => { touch(); setDraft((old) => ({ ...old, sections: old.sections.map((s, i) => i !== section ? s : { ...s, fields: s.fields.map((f, j) => j !== field ? f : { ...f, value }) }) })) }
  const changeUrl = (index: number, url: string) => { touch(); setDraft((old) => ({ ...old, urls: old.urls.map((u, i) => i !== index ? u : { ...u, url }) })) }
  const totp = editing !== null && draft.totp ? parseTotp(draft.totp) : null
  const [now, setNow] = useState(Date.now())
  useEffect(() => { if (!totp) return; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [!!totp])
  const otp = totp ? totpCode(totp, now) : null
  const [tagText, setTagText] = useState('')
  useEffect(() => { setTagText(draft.tags.join(', ')) }, [editing])
  const errorText = error || profile.error?.message || vaults.error?.message
  if (shell.secureInput !== true || shell.foreground === undefined) return <Page title="Vault" icon="lock"><EmptyState icon="lock" title="Update Openbase to use Vault" description="Vault needs the desktop and mobile shell update that supports secure password entry and background locking." /></Page>
  if (!session) return <Page title="Vault" icon="lock" subtitle="Your secrets, encrypted before they leave this device">
    {errorText && <Banner tone="danger">{errorText}</Banner>}
    <Card><Stack gap="lg"><Heading>{profile.data ? 'Unlock your vaults' : 'Create your master password'}</Heading>
      <Text tone="muted">{profile.data ? 'Enter your master password to unlock this session.' : 'Choose a unique passphrase. There is no administrator recovery if you forget it.'}</Text>
      <Form onSubmit={() => void run(unlock)}><Stack>
        <TextField label="Master password" type="password" value={password} onChange={setPassword} disabled={busy || profile.loading} />
        {!profile.data && <TextField label="Confirm master password" type="password" value={confirmation} onChange={setConfirmation} disabled={busy || profile.loading} />}
        <Button type="submit" variant="primary" icon="unlock" loading={busy} disabled={profile.loading || !!profile.error || !password}>{profile.data ? 'Unlock' : 'Create encrypted profile'}</Button>
      </Stack></Form>
    </Stack></Card>
  </Page>
  return <Page title={v ? labels[v.id]?.name ?? 'Vault' : 'Your vaults'} icon="lock" actions={<Button icon="lock" onPress={lockSession}>Lock</Button>}>
    <Command label="Lock vault" shortcut="Mod+Shift+L" onRun={lockSession} />
    <Dialog open={myFingerprint !== null} title="Your key fingerprint" onClose={() => setMyFingerprint(null)}><Stack><Text>Share this fingerprint with your teammate through a trusted channel. They must compare it with the fingerprint shown when granting you access. This is public information, not your master password.</Text><Text>{formatFingerprint(myFingerprint)}</Text><Button copy={myFingerprint ?? ''} onPress={touch}>Copy fingerprint</Button></Stack></Dialog>
    {errorText && <Banner tone="danger">{errorText}</Banner>}
    <Stack direction="horizontal" wrap>{v && <Button icon="arrow-left" onPress={() => { touch(); navigate('/') }}>All vaults</Button>}{v && <Button icon="add" variant="primary" disabled={!canEdit || busy} onPress={() => { touch(); setDraft({ ...EMPTY }); setEditing('new') }}>New item</Button>}<Button icon="add" variant={v ? 'secondary' : 'primary'} onPress={() => { touch(); setNewVault(true) }}>New vault</Button>{v && isOwner && v.kind === 'shared' && <Button icon="users" onPress={() => { touch(); setSharing(true) }}>Manage sharing</Button>}{v && isOwner && labels[v.id] && !v.rotationRequired && <Button icon="image" onPress={() => { touch(); setPicture(labels[v.id]!.avatar); setRepicturing(true) }}>Change picture</Button>}<Button disabled={busy} onPress={() => void run(async () => { const value = await publicKeyFingerprint(session.identity().publicKey); if (alive()) setMyFingerprint(value) })}>My fingerprint</Button></Stack>
    {!selected && <Section title="Personal and shared vaults"><List>{vaults.items.map((record) => <ListItem key={record.id} icon={record.kind === 'personal' ? 'lock' : 'users'} title={vaultTitle(record, labels, people.name)} subtitle={record.rotationRequired ? 'Key rotation required' : record.kind === 'personal' ? 'Only you' : record.editors?.length || record.viewers?.length ? 'Shared with selected members' : 'Not shared yet'} onPress={() => { touch(); navigate(`/vaults/${record.id}`) }} />)}</List>{!vaults.loading && !vaults.items.length && <EmptyState icon="lock" title="Start with your first vault" description="Create a vault you can share with your team." />}</Section>}
    {pending && <Card><Stack><Heading>Verify the vault owner</Heading><Text>Compare this fingerprint with {people.name(pending.vault.owner)} through a trusted channel before opening their shared vault.</Text><Text>{formatFingerprint(ownerFingerprint)}</Text><Checkbox label="I compared and verified this fingerprint" checked={verified} onChange={setVerified} /><Button variant="primary" disabled={!verified} onPress={() => void run(async () => { trusted.current.set(pending.vault.owner, pending.senderPublicKey); accept(pending) })}>Open shared vault</Button></Stack></Card>}
    {v && <Section title="Items">
      {v.rotationRequired && <Banner tone="warning" title="Rotate the vault key">Access has been revoked. Changes are paused until the owner rotates the key. {isOwner && !v.pendingKeyVersion && <Button onPress={() => void run(prepareRotation)} disabled={busy}>Prepare key rotation</Button>}{isOwner && v.pendingKeyVersion && !progress && <Button onPress={() => void run(() => continueRotation({ data: details!, rows }))} disabled={busy}>Continue key rotation</Button>}{isOwner && v.pendingKeyVersion && !rotationStarted && !progress && <Button variant="danger" onPress={() => void run(async () => { await api.action('abortRotation', { vault: v.id, expectedVersion: v.version }); session.retain(v.keyId, [v.keyVersion]); if (alive()) await openVault(v) })} disabled={busy}>Cancel rotation</Button>}{progress && <Text>{progress}</Text>}</Banner>}
      <Stack direction="horizontal" wrap><TextField label="Search" placeholder="Search titles, usernames and websites" value={query} onChange={(value) => { touch(); setQuery(value) }} /><Checkbox label="Favorites only" checked={favorites} onChange={(value) => { touch(); setFavorites(value) }} /></Stack>
      <List>{filtered.slice(0, shown).map(({ record, content, damaged }) => damaged
        ? <ListItem key={record.id} icon="x" title={content.title} subtitle="This item could not be decrypted" onPress={() => { touch(); if (canDelete) setDeleteTarget(record) }} />
        : <ListItem key={record.id} icon={content.favorite ? 'star-filled' : content.kind === 'login' ? 'lock' : 'document'} title={content.title} subtitle={content.username || content.kind} onPress={() => { touch(); setDraft({ ...content }); setEditing(record) }} />)}</List>
      {filtered.length > shown && <Button onPress={() => { touch(); setShown(shown + PAGE) }}>{`Show more (${filtered.length - shown} left)`}</Button>}
      {!filtered.length && (!rows.size
        ? <EmptyState icon="document" title="No items yet" description="Save a login or secure note in this vault." />
        : query
          ? <EmptyState icon="search" title="No matching items" description={favorites ? 'Try another search, or turn off Favorites only.' : 'Try another search, or clear it to see every item.'} />
          : <EmptyState icon="star" title="No favorites yet" description="Mark an item as a favorite to find it here." />)}
    </Section>}
    <Dialog open={newVault} title="Create a vault" onClose={() => setNewVault(false)} actions={<Button variant="primary" loading={busy} disabled={!vaultName.trim()} onPress={() => void run(createVault)}>Create vault</Button>}><Stack><TextField label="Vault name" value={vaultName} onChange={(value) => { touch(); setVaultName(value) }} /><PicturePicker value={picture} onChange={(next) => { touch(); setPicture(next) }} /></Stack></Dialog>
    <Dialog open={repicturing && !!v} title="Change picture" onClose={() => setRepicturing(false)} actions={<Button variant="primary" loading={busy} onPress={() => void run(changePicture)}>Save picture</Button>}><PicturePicker value={picture} onChange={(next) => { touch(); setPicture(next) }} /></Dialog>
    <Dialog open={editing !== null} title={editing === 'new' ? 'New item' : draft.title} side="right" size="lg" onClose={() => { setEditing(null); setDraft({ ...EMPTY }) }} actions={<Stack direction="horizontal">{editing !== 'new' && editing && canDelete && <Button variant="danger" onPress={() => setDeleteTarget(editing)}>Delete</Button>}<Button variant="primary" loading={busy} disabled={!canEdit || !draft.title.trim()} onPress={() => void run(save)}>Save</Button></Stack>}><Stack>
      <TextField label="Title" value={draft.title} disabled={!canEdit} onChange={(s) => change('title', s)} /><Select label="Type" value={draft.kind} disabled={!canEdit} onChange={(s) => change('kind', s as 'login' | 'note')} options={[{ value: 'login', label: 'Login' }, { value: 'note', label: 'Secure note' }]} />
      {draft.kind === 'login' && <Section title="Credentials"><Stack><TextField label="Username" value={draft.username} disabled={!canEdit} onChange={(s) => change('username', s)} /><TextField label="Password" type="password" value={draft.password} disabled={!canEdit} onChange={(s) => change('password', s)} /><Stack direction="horizontal" wrap><Button icon="copy" copy={draft.password} onPress={touch} disabled={!draft.password}>Copy password</Button><Button disabled={!canEdit} onPress={() => void run(async () => { const value = await generatePassword(); if (alive()) change('password', value) })}>Generate password</Button></Stack><TextField label="Website" type="url" value={draft.url} disabled={!canEdit} onChange={(s) => change('url', s)} /></Stack></Section>}
      {draft.type && <Text tone="muted">{draft.type}</Text>}
      {draft.urls.length > 0 && <Section title="Websites"><Stack>{draft.urls.map((link, i) => <TextField key={`url-${i}`} label={link.label || 'Website'} type="url" value={link.url} disabled={!canEdit} onChange={(s) => changeUrl(i, s)} />)}</Stack></Section>}
      {(draft.kind === 'login' || !!draft.totp) && <Section title="One-time password"><Stack>
        <TextField label="One-time password secret" type="password" value={draft.totp} disabled={!canEdit} onChange={(s) => change('totp', s)} />
        {otp && <Stack direction="horizontal" wrap><Text>{`${otp.code.slice(0, 3)} ${otp.code.slice(3)} · ${otp.remaining}s`}</Text><Button icon="copy" copy={otp.code} onPress={touch}>Copy code</Button></Stack>}
        {draft.totp && !otp && <Text tone="muted">This one-time password secret is not in a supported format.</Text>}
      </Stack></Section>}
      {draft.sections.map((section, i) => <Section key={`section-${i}`} title={section.title || 'Details'}><Stack>{section.fields.map((field, j) => <Stack key={`field-${i}-${j}`} direction="horizontal" wrap><TextField label={field.label} type={field.concealed ? 'password' : 'text'} value={field.value} disabled={!canEdit} onChange={(s) => changeField(i, j, s)} />{field.concealed && <Button icon="copy" copy={field.value} onPress={touch} disabled={!field.value}>Copy</Button>}</Stack>)}</Stack></Section>)}
      <Section title="Notes"><TextField label="Notes" multiline value={draft.notes} disabled={!canEdit} onChange={(s) => change('notes', s)} /></Section>
      <Section title="Organization"><Stack>
        <TextField label="Tags" description="Separate with commas" value={tagText} disabled={!canEdit} onChange={(s) => { setTagText(s); change('tags', s.split(',').map((t) => t.trim()).filter(Boolean)) }} />
        <Checkbox label="Favorite" checked={draft.favorite} disabled={!canEdit} onChange={(b) => change('favorite', b)} />
      </Stack></Section>
    </Stack></Dialog>
    <Dialog open={deleteTarget !== null} title="Delete this item?" onClose={() => setDeleteTarget(null)} actions={<Button variant="danger" loading={busy} onPress={() => void run(async () => { if (!v || !deleteTarget) return; const target = deleteTarget; const { results: [vault] } = await api.action<{ results: [Vault] }>('deleteItem', { vault: v.id, expectedVersion: v.version, item: target.id, expectedItemVersion: target.version }); if (alive()) { setDetails((d) => d && { ...d, vault }); setRows((old) => { const next = new Map(old); next.delete(target.id); return next }); setDeleteTarget(null); setEditing(null); setDraft({ ...EMPTY }) } })}>Delete item</Button>}><Text>The encrypted item will be removed from this vault.</Text></Dialog>
    <Dialog open={sharing && !!v} title="Manage sharing" size="lg" onClose={() => setSharing(false)}><Stack>
      {v && <List>{[v.owner, ...(v.editors ?? []), ...(v.viewers ?? [])].map((person) => <ListItem key={person} title={people.name(person)} subtitle={person === v.owner ? 'Owner' : v.editors?.includes(person) ? 'Editor' : 'Viewer'} actions={person !== v.owner && <Button variant="danger" size="sm" onPress={() => setRemove(person)}>Revoke</Button>} />)}</List>}
      <PersonSelect app={app} label="Invite member" value={recipient} onChange={(person) => { touch(); recipientRequest.current++; setRecipient(person); setRecipientKey(''); setRecipientVerified(false) }} /><Select label="Permission" value={role} onChange={setRole} options={[{ value: 'viewer', label: 'Viewer' }, { value: 'editor', label: 'Editor' }]} /><Button disabled={!recipient || busy || v?.rotationRequired} onPress={() => void run(lookupRecipient)}>Get member fingerprint</Button>
      {recipientKey && <><Text>{formatFingerprint(recipientFingerprint)}</Text><Checkbox label="I verified this fingerprint with the member" checked={recipientVerified} onChange={setRecipientVerified} /><Button variant="primary" disabled={!recipientVerified || busy || v?.rotationRequired} onPress={() => void run(invite)}>Grant access</Button></>}
    </Stack></Dialog>
    <Dialog open={remove !== null} title="Revoke member access?" onClose={() => setRemove(null)} actions={<Button variant="danger" loading={busy} onPress={() => void run(async () => { if (!v || !remove) return; await api.action('revokeAccess', { vault: v.id, expectedVersion: v.version, recipient: remove }); if (alive()) { setRemove(null); await openVault(v) } })}>Revoke access</Button>}><Text>Server access stops immediately. Then rotate the vault key before making further changes. Previously copied secrets cannot be recalled.</Text></Dialog>
    <Dialog open={rotationKeys !== null} title="Rotate the vault key" size="lg" onClose={() => setRotationKeys(null)} actions={<Button variant="primary" loading={busy} disabled={!rotationVerified} onPress={() => void run(rotate)}>Rotate key and re-encrypt items</Button>}><Stack><Text>Verify the remaining members’ fingerprints. Every item is then re-encrypted in batches; if this is interrupted, you can continue later.</Text>{rotationKeys?.map((p) => <Section key={p.person} title={people.name(p.person)}><Text>{formatFingerprint(p.fingerprint)}</Text></Section>)}<Checkbox label="I verified the remaining members’ fingerprints" checked={rotationVerified} onChange={setRotationVerified} /></Stack></Dialog>
  </Page>
}
