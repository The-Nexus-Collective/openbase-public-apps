import { VaultNotice, vaultMessage } from '../vault-message'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Checkbox, Command, deviceStore, Dialog, EmptyState, Heading, Icon, List, ListItem, Menu, Page, PersonSelect, Progress, Properties, Property, Section, Select, Sortable, SortableItem, Stack, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { VaultKey, publicKeyFingerprint, type LockedProfile, type ItemContext, type Ciphertext, type KeyGrant } from '../crypto/vault'
import { currentSession, lockSession, sessionGeneration, rememberVaultName, rememberVaultNames, subscribeSession, trustedKeys, vaultLabels } from '../session-state'
import { PERSONAL_NAME, shownName, sortedVaults, vaultTitle } from '../navigation'
import { NO_FILTER, facets, modifiedAt, monogram, shownRows, within, type Filter } from '../listing'
import { idleMinutes, idleText, keepIdle, keepSort, savedPreferences, savedSort } from '../preferences'
import { noteOpened, openedItems, subscribeOpened } from '../recent'
import { duplicated, transfer, transferMenu, type TransferKind, type Transferred } from '../transfer'
import { linkIdFor, localItemLink } from '../item-links'
import { ItemFilters } from '../item-filters'
import { EmptyItemList } from '../item-list-empty'
import { website } from '../website'
import { readItem, type ItemReading } from '../item-reading'
import { nameVaults } from '../naming'
import { batches } from '../batches'
import { EMPTY, MAX_ITEM_TEXT, withArchived, withIgnoredAlerts, withoutPasskey, type Contents, type Field, type ItemSection, type FillRule } from '../item'
import { WatchBanners } from '../watch-banners'
import { AttachmentPanel } from '../attachment-panel'
import { openAttachmentDescriptor, sealAttachmentDescriptor } from '../attachments'
import { appendField, changeField, FIELD_TYPES, mergeTags, newField, placeField, removeField, sortIds, tidySections, type FieldType } from '../fields'
import { confirmOwnerPin } from '../owner-pins'
import { fieldStillPresent, HIDDEN_SECRET, isPrivateField, isRevealed, toggledReveal, type FieldTarget, type Reveal } from '../secret-ui'
import { SecretReplacement } from '../secret-replacement'
import { PasswordGenerator, quickPassword } from '../password-generator'
import { ItemHistory, PasswordHistory } from '../item-history'
import { ShareItemDialog } from '../share-dialog'
import { SharedLinksSection } from '../shared-links'
import type { Slot } from '../recover'
import { defaultAvatar, encrypt, nameContext, readLabel, sealLabel, validVaultLabel, VAULT_COLORS, VAULT_ICONS, type VaultAvatar, type VaultLabel } from '../sealing'
import { parseTotp } from '../crypto/totp'
import { formatOneTimeCode, oneTimeCode, watchCodeSeconds } from '../one-time-code'
import { Fingerprint, FingerprintCheck } from '../fingerprint'
import { Locked } from './locked'
import { canEditVaultLabel, itemSubtitle, moreEntries, vaultAccess, vaultSummary } from '../screen'
import { useT, type Key, type T } from '../i18n'
import { categoryOf, creatable, fieldKey, hasTemplate, passwordOnly, template, templateField, templateOptionLabel, typed, typeIcon, typeName } from '../item-types'
import { cardBrand, dateValid, displayed, localDate, warning, type Warning } from '../field-kinds'
import { STRENGTH_TEXT, passwordStrength } from '../strength'
import type { GrantRow } from '../dtos'
import { vaultActions } from '../vault-api'
import { VaultLoad, vaultOpening, type VaultOpenFailure } from '../vault-load'
import { keepCurrentMetadata, saveRevision } from '../edit-conflict'
import { DialogAttempts, type DialogErrors, type VaultDialog } from '../dialog-errors'

type Vault = RecordOf<typeof app.collections.vaults>
const FIELD_TYPE_KEYS: Record<FieldType, Key> = { password: 'typedPassword', url: 'typedUrl', email: 'typedEmail', phone: 'typedPhone', date: 'typedDate', otp: 'typedOneTimePassword', securityAnswer: 'typedSecurityQuestion', address: 'typedAddress', signIn: 'typedSignIn' }
type Item = RecordOf<typeof app.collections.items>
type Grant = RecordOf<typeof app.collections.keyGrants>
type Details = { vault: Vault; items: Item[]; grants: Grant[]; senderPublicKey: string }
type Row = { record: Item } & ItemReading
type Loaded = { data: Details; rows: Map<string, Row> }
const PAGE = 200
const WARNINGS: Record<Warning, Key> = { cardDigits: 'warnCardDigits', cardCheck: 'warnCardCheck', cvv: 'warnCvv', pin: 'warnPin', expiry: 'warnExpiry', iban: 'warnIban', date: 'warnDate', email: 'warnEmail', phone: 'warnPhone' }
const api = createClient(app)
const vaultAction = vaultActions(api)
const itemContext = (v: Vault, item: Item): ItemContext => ({ vaultId: v.keyId, itemId: item.keyId, keyVersion: item.keyVersion, revision: item.version })
function readRow(key: VaultKey, v: Vault, record: Item): Row {
  return { record, ...readItem(record.payload, (envelope) => key.decrypt(envelope, itemContext(v, record))) }
}

const capital = (c: string) => c[0]!.toUpperCase() + c.slice(1)
function PicturePicker({ value, onChange, disabled, t }: { value: VaultAvatar; onChange: (next: VaultAvatar) => void; disabled?: boolean; t: T }) {
  return <Stack direction="horizontal" wrap>
    <Select label={t('colour')} value={value.color} disabled={disabled} onChange={(color) => onChange({ ...value, color: color as VaultAvatar['color'] })} options={VAULT_COLORS.map((c) => ({ value: c, label: t(`color${capital(c)}` as Key) }))} />
    <Select label={t('picture')} value={value.icon} disabled={disabled} onChange={(icon) => onChange({ ...value, icon: icon as VaultAvatar['icon'] })} options={VAULT_ICONS.map((i) => ({ value: i, label: t(`icon${capital(i)}` as Key) }))} />
  </Stack>
}

function Line({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return <Stack direction="horizontal" justify="between" align="center"><Stack gap="xs" grow><Text size="sm" tone="muted">{label}</Text>{typeof value === 'string' ? <Text>{value}</Text> : value}</Stack><Stack direction="horizontal">{children}</Stack></Stack>
}

function useOpened(open: boolean): boolean {
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  return opened || open
}

export function HomePage({ params }: { params: Record<string, string> }) {
  const [generation, setGeneration] = useState(sessionGeneration())
  useEffect(() => subscribeSession(() => setGeneration(sessionGeneration())), [])
  return <VaultScreen key={generation} generation={generation} vaultId={params.id} itemId={params.item} />
}
function VaultScreen({ generation, vaultId, itemId }: { generation: number; vaultId?: string; itemId?: string }) {
  const shell = useShellContext()
  const { t, locale } = useT()
  const navigate = useNavigate()
  const session = currentSession()
  const profile = useReadAction<LockedProfile | null>(app, 'getProfile', {}, { collections: ['profiles', 'publicKeys'] })
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const directory = usePeople(app)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [dialogErrors, setDialogErrors] = useState<DialogErrors>({})
  const dialogAttempts = useRef(new DialogAttempts())
  const reportDialog = (dialog: VaultDialog, problem: string) => setDialogErrors((old) => ({ ...old, [dialog]: problem }))
  const closeDialog = (dialog: VaultDialog) => { dialogAttempts.current.close(dialog); reportDialog(dialog, '') }
  const problemIn = (dialog: VaultDialog) => dialogErrors[dialog] && <Banner tone="danger">{dialogErrors[dialog]}</Banner>
  const [myFingerprint, setMyFingerprint] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null), [details, setDetails] = useState<Details | null>(null)
  const [openFailure, setOpenFailure] = useState<VaultOpenFailure | null>(null)
  const [pending, setPending] = useState<Details | null>(null), [ownerFingerprint, setOwnerFingerprint] = useState('')
  const [verified, setVerified] = useState(false)
  const pendingRef = useRef<Details | null>(null)
  pendingRef.current = pending
  const [pinNotSaved, setPinNotSaved] = useState(false)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const recent = useSyncExternalStore(subscribeOpened, openedItems)
  const trusted = useRef(trustedKeys()), vaultLoad = useRef(new VaultLoad()), recipientRequest = useRef(0)
  const [filter, setFilter] = useState<Filter>(NO_FILTER), [sort, setSort] = useState(savedSort), [deletingPasskey, setDeletingPasskey] = useState(false), [choosing, setChoosing] = useState(false)
  const [idle, setIdle] = useState(idleMinutes), [notice, setNotice] = useState<Transferred | null>(null), [moving, setMoving] = useState<{ row: Row; to: string } | null>(null)
  const [moveResult, setMoveResult] = useState<Transferred | null>(null)
  const closeMove = () => { closeDialog('move'); setMoveResult(null); setMoving(null) }
  const [newVault, setNewVault] = useState(false), [vaultName, setVaultName] = useState(''), [picture, setPicture] = useState<VaultAvatar>(() => defaultAvatar(crypto.randomUUID()))
  const [labelEdit, setLabelEdit] = useState<{ vaultId: string; version: number; label: VaultLabel } | null>(null)
  const personalRequested = useRef(false)
  const closeLabelEdit = () => { closeDialog('vaultLabel'); setLabelEdit(null) }
  const [editing, setEditing] = useState<Item | 'new' | null>(null), [draft, setDraft] = useState<Contents>({ ...EMPTY })
  const [editMode, setEditMode] = useState(false), [reveal, setReveal] = useState<Reveal | null>(null)
  const [replaceSecret, setReplaceSecret] = useState<FieldTarget | null>(null)
  const [conflict, setConflict] = useState<Row | null>(null), [preview, setPreview] = useState(false), [editError, setEditError] = useState('')
  // Position-based controls refer only to this immutable render snapshot.
  const revealScope = useMemo(() => ({}), [draft, editing, conflict, preview, editMode])
  const revealed = (key: string) => isRevealed(reveal, revealScope, key)
  const toggleReveal = (key: string) => { touch(); setReveal((old) => toggledReveal(old, revealScope, key)) }
  const resetReveal = () => setReveal(null)
  const drafted = useRef(draft)
  drafted.current = draft
  const clearConflict = () => { setConflict(null); setPreview(false); setEditError('') }
  const [sharing, setSharing] = useState(false), [recipient, setRecipient] = useState(''), [role, setRole] = useState('viewer')
  const shareOpened = useOpened(sharing)
  const [recipientKey, setRecipientKey] = useState(''), [recipientFingerprint, setRecipientFingerprint] = useState(''), [recipientVerified, setRecipientVerified] = useState(false)
  const [remove, setRemove] = useState<string | null>(null), [deleteTarget, setDeleteTarget] = useState<Item | null>(null)
  const [rotationKeys, setRotationKeys] = useState<Array<{ person: string; publicKey: string; fingerprint: string }> | null>(null)
  const [rotationVerified, setRotationVerified] = useState(false)
  const [generating, setGenerating] = useState(false), [generatingField, setGeneratingField] = useState<[number, number] | null>(null), [history, setHistory] = useState<Item | null>(null)
  const [shareItemOpen, setShareItemOpen] = useState(false), [shareListTick, setShareListTick] = useState(0)
  const [oldPasswords, setOldPasswords] = useState<{ slot: Slot; label: string } | null>(null), [arranging, setArranging] = useState<number | null>(null), [totpOpen, setTotpOpen] = useState(false)
  useEffect(() => { setTotpOpen(false); setReplaceSecret(null) }, [editing, editMode])
  const [rows, setRows] = useState<Map<string, Row>>(new Map()), [shown, setShown] = useState(PAGE), [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const opened = useRef<Details | null>(null)
  opened.current = details
  const shownItem = useRef<Item | 'new' | null>(null)
  shownItem.current = editing
  const alive = () => generation === sessionGeneration()
  const touch = () => { if (session && !session.locked) session.touch() }
  const seen = (id: string) => { if (session && !session.locked) noteOpened(session.identity(), id) }
  async function run(task: () => Promise<void>, dialog?: VaultDialog) {
    if (busy) return
    const current = dialog ? dialogAttempts.current.begin(dialog) : alive
    if (dialog) reportDialog(dialog, '')
    else setError('')
    setBusy(true); setNotice(null); touch()
    try { await task() } catch (e) {
      if (alive() && current()) {
        const problem = vaultMessage(e, t, 'somethingWrong')
        if (dialog) reportDialog(dialog, problem)
        else setError(problem)
      }
    } finally { if (alive()) setBusy(false) }
  }
  function accept(data: Details): Loaded | null {
    if (!session || !alive()) return null
    const versions = [data.vault.keyVersion, data.vault.pendingKeyVersion].filter((n): n is number => !!n)
    if (!data.grants.some((g) => g.keyVersion === data.vault.keyVersion) || data.grants.some((g) => g.sender !== data.vault.owner || !versions.includes(g.keyVersion))) throw new VaultNotice('keyInconsistent')
    session.observe(data.vault.keyId, data.vault.keyVersion, data.vault.pendingKeyVersion)
    const keys = data.grants.map((g) => session.identity().accept(JSON.parse(g.wrappedKey) as KeyGrant, data.senderPublicKey, { vaultId: data.vault.keyId, keyVersion: g.keyVersion, recipientId: session.identity().personId }))
    try {
      keys.forEach((key) => session.check(key))
      const byVersion = new Map(keys.map((key) => [key.keyVersion, key]))
      const label = readLabel(byVersion.get(data.vault.keyVersion)!.decrypt(JSON.parse(data.vault.encryptedName) as Ciphertext, nameContext(data.vault)), data.vault.keyId)
      const decrypted = new Map<string, Row>()
      for (const record of data.items) {
        const key = byVersion.get(record.keyVersion)
        if (!key) throw new VaultNotice('vaultChanged')
        decrypted.set(record.id, readRow(key, data.vault, record))
      }
      keys.forEach((key) => session.attach(key))
      session.retain(data.vault.keyId, versions)
      rememberVaultName(data.vault.id, label)
      setRows(decrypted)
      setDetails(data); setPending(null); setVerified(false)
      return { data, rows: decrypted }
    } catch (e) { keys.forEach((key) => key.lock()); throw e }
  }
  function selectVault(id: string | null) {
    vaultLoad.current.select(id, () => {
      dialogAttempts.current.reset(); setDialogErrors({}); setLabelEdit(null)
      setPinNotSaved(false); setSelected(id); setDetails(null); setRows(new Map()); setPending(null); setShown(PAGE); setOpenFailure(null)
      setEditing(null); setDraft({ ...EMPTY }); setEditMode(false); setShareItemOpen(false); resetReveal(); clearConflict()
    })
  }
  async function openConfirmedVault() {
    if (!session || !pending || !verified) return
    const current = () => alive() && vaultLoad.current.isSelected(pending.vault.id) && pendingRef.current === pending
    if (!current()) return
    const result = await confirmOwnerPin(session.identity(), trusted.current, shell.deviceStore ? deviceStore : null, pending.vault.owner, pending.senderPublicKey, current)
    if (!current() || result === 'stale') return
    if (result === 'changed') throw new VaultNotice('ownerKeyChanged')
    if (result === 'unavailable') throw new VaultNotice('ownerPinUnavailable')
    accept(pending)
    setPinNotSaved(result === 'session' && shell.deviceStore === true)
  }
  async function refreshVault(v: Vault): Promise<Loaded | null> {
    if (!session) return null
    const current = vaultLoad.current.refresh(v.id)
    if (!current) return null
    const valid = () => alive() && current()
    setOpenFailure(null)
    try {
      let page = await vaultAction('listItems', { vault: v.id, limit: PAGE })
      const items = [...page.items]
      while (page.next) {
        if (!valid()) return null
        page = await vaultAction('listItems', { vault: v.id, limit: PAGE, after: page.next })
        items.push(...page.items)
      }
      if (!valid()) return null
      const data: Details = { vault: page.vault, grants: page.grants, senderPublicKey: page.senderPublicKey, items }
      const ownerKey = data.vault.owner === session.identity().personId ? session.identity().publicKey : trusted.current.get(data.vault.owner)
      if (ownerKey && ownerKey !== data.senderPublicKey) {
        session.revoke(data.vault.keyId)
        setError(t('ownerKeyChanged'))
        selectVault(null)
        return null
      }
      if (ownerKey) return accept(data)
      const fingerprint = await publicKeyFingerprint(data.senderPublicKey)
      if (!valid()) return null
      setOwnerFingerprint(fingerprint); setPending(data); setVerified(false)
      return null
    } catch (error) {
      if (!valid()) return null
      if (opened.current?.vault.id !== v.id) {
        setPending(null)
        setOpenFailure({ vault: v.id, message: vaultMessage(error, t, 'somethingWrong') })
      }
      throw error
    }
  }
  const reportRefreshError = (vault: Vault, error: unknown) => {
    if (alive() && opened.current?.vault.id === vault.id) setError(vaultMessage(error, t, 'somethingWrong'))
  }
  // The platform drives invalidation; no polling or persistent plaintext cache.
  const selectedVersion = vaults.items.find((v) => v.id === selected)?.version
  useEffect(() => {
    if (!session || !selected || vaults.loading) return
    const current = vaults.items.find((v) => v.id === selected)
    if (!current) {
      if (details) session.revoke(details.vault.keyId)
      selectVault(null)
    } else if (details && current.version !== details.vault.version) {
      const was = details.vault
      const rekeyed = current.keyVersion !== was.keyVersion || current.pendingKeyVersion !== was.pendingKeyVersion || current.rotationRequired !== was.rotationRequired || current.encryptedName !== was.encryptedName || `${current.editors}` !== `${was.editors}` || `${current.viewers}` !== `${was.viewers}`
      if (rekeyed) void refreshVault(current).catch((error: unknown) => reportRefreshError(current, error))
      else setDetails({ ...details, vault: current })
    }
  }, [selectedVersion, vaults.loading, selected])
  // Item mutations advance the vault's native version atomically. Their live
  // events refresh its contents even though the parent has no data-field change.
  useEffect(() => {
    if (!session || !selected) return
    const reload = () => {
      const current = vaults.items.find((record) => record.id === selected)
      if (current) void refreshVault(current).catch((error: unknown) => reportRefreshError(current, error))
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
  useEffect(() => { if (shell.foreground !== true && session) lockSession('away') }, [shell.foreground, session])
  const routed = vaults.items.find((record) => record.id === vaultId)
  useEffect(() => {
    if (!session || vaults.loading) return
    if (!vaultId) { selectVault(null); return }
    if (!routed) { navigate('/', { replace: true }); return }
    if (routed.id === selected) return
    setError(''); touch()
    selectVault(routed.id)
    void refreshVault(routed).catch((error: unknown) => reportRefreshError(routed, error))
  }, [session, vaultId, routed?.id, vaults.loading])
  const routedItem = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!itemId) { routedItem.current = undefined; return }
    if (editMode || routedItem.current === itemId || details?.vault.id !== vaultId) return
    const row = rows.get(itemId)
    if (!row || row.damaged) return
    routedItem.current = itemId
    touch(); seen(itemId); clearConflict(); setDraft(typed({ ...row.content })); setEditing(row.record); setEditMode(false); resetReveal()
  }, [itemId, details, rows, editMode])

  const named = useRef(new Set<string>())
  const listed = vaults.items.map((record) => record.id).join()
  useEffect(() => {
    if (!session || vaults.loading) return
    void nameVaults(vaults.items, { session, asked: named.current, trusted: trusted.current, labels: vaultLabels, fetch: (vault) => vaultAction('listItems', { vault, limit: 1 }), current: alive, remember: rememberVaultNames }).catch(() => {})
  }, [session, vaults.loading, listed, labels])

  async function addVault(kind: 'personal' | 'shared', label: VaultLabel) {
    if (!session) return
    const keyId = crypto.randomUUID()
    const key = await VaultKey.create(keyId)
    try {
      const self = session.identity()
      const { results: [vault] } = await vaultAction('createVault', { kind, keyId, encryptedName: sealLabel(key, label, nameContext({ keyId, keyVersion: 1 })), wrappedKey: JSON.stringify(self.grant(key, self.publicKey, { vaultId: keyId, keyVersion: 1, recipientId: self.personId })) })
      if (alive()) rememberVaultName(vault.id, label)
    } finally { key.lock() }
  }
  async function createVault() {
    if (!vaultName.trim()) return
    await addVault('shared', { name: vaultName.trim(), avatar: picture })
    if (alive()) { closeDialog('create'); setNewVault(false); setVaultName(''); setPicture(defaultAvatar(crypto.randomUUID())) }
  }
  useEffect(() => {
    if (!session || vaults.loading || personalRequested.current) return
    const me = session.identity().personId
    if (vaults.items.some((record) => record.kind === 'personal' && record.owner === me)) return
    personalRequested.current = true
    void run(() => addVault('personal', { name: PERSONAL_NAME, avatar: { color: 'blue', icon: 'lock' } }))
  }, [session, vaults.loading, vaults.items.length])
  async function saveVaultLabel() {
    if (!session || !alive() || !v || !labelEdit || labelEdit.vaultId !== v.id) return
    if (!canEditVaultLabel(v, session.identity().personId) || labelEdit.version !== v.version) throw new VaultNotice('vaultChanged')
    const label = validVaultLabel(labelEdit.label)
    if (!label) return
    const encryptedName = sealLabel(session.vault(v.keyId, v.keyVersion), label, nameContext(v))
    const { results: [vault] } = await vaultAction('relabelVault', { vault: v.id, expectedVersion: labelEdit.version, encryptedName })
    if (!alive() || opened.current?.vault.id !== v.id) return
    if (opened.current.vault.version === v.version) {
      rememberVaultName(v.id, label)
      setDetails((d) => d?.vault.id === v.id && d.vault.version === v.version
        ? { ...d, vault: { ...d.vault, version: vault.version, encryptedName } }
        : d)
    }
    closeLabelEdit()
  }
  const v = details?.vault
  const editable = (vault: Vault | undefined) => !!(session && vault && !vault.rotationRequired && !vault.pendingKeyVersion &&
    (vault.owner === session.identity().personId || vault.editors?.includes(session.identity().personId)))
  const canEdit = editable(v)
  const isOwner = !!(session && v && v.owner === session.identity().personId)
  const isWriter = !!(session && v && (v.owner === session.identity().personId || v.editors?.includes(session.identity().personId)))
  const canDelete = canEdit || isOwner
  const present = facets(rows.values(), filter.archive, locale)
  const shownFilter = within(filter, present)
  const filtered = shownRows(rows.values(), shownFilter, sort, locale, t, () => (v ? vaultTitle(v, labels, directory.name, t) : ''), recent)
  async function persist(old: Item | null, content: Contents, target = v, active = alive): Promise<Item | null> {
    if (!session || !target || !editable(target) || !active() || (old && old.vault !== target.id)) return null
    const keyId = old?.keyId ?? crypto.randomUUID()
    const { results: [vault, record] } = await vaultAction('saveItem', { vault: target.id, expectedVersion: target.version, keyId, keyVersion: target.keyVersion, payload: encrypt(session.vault(target.keyId, target.keyVersion), content, { vaultId: target.keyId, itemId: keyId, keyVersion: target.keyVersion, revision: old ? old.version + 1 : 1 }), ...(old ? { item: old.id, expectedItemVersion: old.version } : {}) })
    if (!active()) return null
    setDetails((d) => d?.vault.id === vault.id && d.vault.version <= vault.version ? { ...d, vault } : d)
    setRows((before) => (before.get(record.id)?.record.version ?? 0) > record.version ? before : new Map(before).set(record.id, { record, content }))
    return record
  }
  async function save(confirmed?: Row) {
    if (!v || !editing || !canEdit || !draft.title.trim() || (conflict && confirmed !== conflict)) return
    const original = editing
    const active = () => alive() && shownItem.current === original && vaultLoad.current.isSelected(v.id)
    const candidate = { ...draft, title: draft.title.trim(), sections: tidySections(draft.sections) }
    const content = confirmed ? keepCurrentMetadata(candidate, confirmed.content) : candidate
    const finish = (record: Item) => {
      if (!active()) return
      clearConflict(); setEditing(record); resetReveal()
      if (drafted.current === draft) { setDraft(content); setEditMode(false) }
    }
    setEditError('')
    try {
      if (editing === 'new') {
        const record = await persist(null, content, v, active)
        if (record) finish(record)
        return
      }
      const result = await saveRevision({
        expected: confirmed?.record ?? editing,
        vault: v,
        known: rows.get(editing.id),
        active,
        refresh: async () => {
          const loaded = await refreshVault(v)
          return loaded && { vault: loaded.data.vault, current: loaded.rows.get(editing.id) }
        },
        write: (expected, vault) => persist(expected, content, vault, active),
      })
      if (!active()) return
      if (result.kind === 'saved') finish(result.record)
      if (result.kind === 'conflict') { setConflict(result.current); setPreview(true); resetReveal() }
      if (result.kind === 'unavailable' || result.kind === 'stale') setEditError(t(result.kind === 'unavailable' ? 'editConflictUnavailable' : 'vaultChanged'))
    } catch (error) {
      if (active()) setEditError(vaultMessage(error, t, 'somethingWrong'))
    }
  }
  async function deletePasskey() {
    const row = editing && editing !== 'new' ? rows.get(editing.id) : undefined
    if (!row || row.damaged || !row.content.passkey) return
    const content = withoutPasskey(row.content)
    const record = await persist(row.record, content)
    if (!record) return
    closeDialog('passkey'); setDeletingPasskey(false)
    if (shownItem.current === editing) { setEditing(record); setDraft(content) }
  }
  async function archiveItem(archived: boolean) {
    const row = editing && editing !== 'new' ? rows.get(editing.id) : undefined
    if (!row || row.damaged) return
    const record = await persist(row.record, withArchived(row.content, archived))
    if (record && shownItem.current === editing) closeItem()
  }
  async function ignoreAlerts(alerts: string[], ignoring: boolean) {
    const row = editing && editing !== 'new' ? rows.get(editing.id) : undefined
    if (!row || row.damaged) return
    const content = withIgnoredAlerts(row.content, alerts, ignoring)
    const record = await persist(row.record, content)
    if (record && shownItem.current === editing) { setEditing(record); setDraft(typed({ ...content })) }
  }
  function restoredVersion(vault: Vault, record: Item) {
    if (!session || !alive()) return
    const row = readRow(session.vault(vault.keyId, record.keyVersion), vault, record)
    setDetails((d) => d && { ...d, vault })
    setRows((old) => new Map(old).set(record.id, row))
    setHistory(record)
    if (shownItem.current !== 'new' && shownItem.current?.id === record.id && !row.damaged) { setEditing(record); setDraft(typed({ ...row.content })) }
  }
  async function duplicateItem(row: Row) {
    const content = duplicated(row.content, t)
    const record = await persist(null, content)
    if (record) { setDraft(typed({ ...content })); setEditing(record); setEditMode(false); resetReveal() }
  }
  async function transferItem(row: Row, kind: TransferKind, to: string) {
    if (!session || !v) return
    const me = session.identity().personId
    const done = await transfer({
      session, me, t,
      fetch: (vault) => vaultAction('listItems', { vault, limit: 1 }),
      save: async (item) => {
        if (!alive() || !vaultLoad.current.isSelected(v.id)) throw new VaultNotice('vaultChanged')
        await vaultAction('saveItem', kind === 'move' ? { ...item, movedFrom: row.record.id, movedFromVault: v.id, movedFromVersion: row.record.version } : item)
      },
      remove: async () => {
        if (!alive() || !vaultLoad.current.isSelected(v.id)) throw new VaultNotice('vaultChanged')
        const from = opened.current?.vault.id === v.id ? opened.current.vault : v
        const { results: [vault] } = await vaultAction('deleteItem', { vault: from.id, expectedVersion: from.version, item: row.record.id, expectedItemVersion: row.record.version })
        if (alive()) { setDetails((d) => d && { ...d, vault }); setRows((old) => { const next = new Map(old); next.delete(row.record.id); return next }) }
      },
      ownerKey: (owner) => owner === me ? session.identity().publicKey : trusted.current.get(owner),
      name: (vault) => { const record = vaults.items.find((x) => x.id === vault); return record ? vaultTitle(record, labels, directory.name, t) : '' },
    }, v, row.content, kind, to)
    if (!alive()) return
    setNotice(done)
    if (kind === 'move') {
      if (done.kept) { if (moving) setMoveResult(done); return }
      closeMove()
      if (shownItem.current !== 'new' && shownItem.current?.id === row.record.id) { closeDialog('editor'); setEditing(null); setDraft({ ...EMPTY }); resetReveal() }
    }
  }
  function chooseItemAction(row: Row, id: string) {
    touch()
    const [kind, to] = id.split(':')
    const dialog = editing !== null ? 'editor' : undefined
    if (id === 'duplicate') void run(() => duplicateItem(row), dialog)
    else if (kind === 'move' && to) { closeDialog('move'); setMoveResult(null); setMoving({ row, to }) }
    else if (kind === 'copy' && to) void run(() => transferItem(row, 'copy', to), dialog)
  }
  async function openSignInLink(id: string) {
    if (!v || !editing || editing === 'new') return
    const target = localItemLink(rows, id)
    if (target) { openItem(target.record, target.content); return }
    const result = await vaultAction('resolveItemLink', { item: id })
    if (!alive() || !vaultLoad.current.isSelected(v.id) || shownItem.current !== editing) return
    if (!result) throw new VaultNotice('signInMissing')
    navigate(`/vaults/${encodeURIComponent(result.vault)}/items/${encodeURIComponent(result.item)}`)
  }
  async function lookupRecipient() {
    const request = ++recipientRequest.current
    const person = recipient
    const key = await vaultAction('getPublicKey', { person })
    const fingerprint = await publicKeyFingerprint(key.publicKey)
    if (alive() && request === recipientRequest.current) { setRecipientKey(key.publicKey); setRecipientFingerprint(fingerprint); setRecipientVerified(false) }
  }
  async function invite() {
    if (!session || !v || !recipientVerified || !recipientKey) return
    const known = trusted.current.get(recipient)
    if (known && known !== recipientKey) throw new VaultNotice('recipientKeyChanged')
    const grant = session.identity().grant(session.vault(v.keyId, v.keyVersion), recipientKey, { vaultId: v.keyId, keyVersion: v.keyVersion, recipientId: recipient })
    await vaultAction('grantAccess', { vault: v.id, expectedVersion: v.version, recipient, role: role === 'editor' ? 'editor' : 'viewer', wrappedKey: JSON.stringify(grant), keyVersion: v.keyVersion })
    if (alive()) { trusted.current.set(recipient, recipientKey); setRecipient(''); setRecipientKey(''); setRecipientVerified(false); await refreshVault(v) }
  }
  async function prepareRotation() {
    if (!v) return
    const persons = [...new Set([v.owner, ...(v.editors ?? []), ...(v.viewers ?? [])])]
    const keys = await Promise.all(persons.map(async (person) => {
      const key = await vaultAction('getPublicKey', { person })
      const known = person === session?.identity().personId ? session.identity().publicKey : trusted.current.get(person)
      if (known && known !== key.publicKey) throw new VaultNotice('memberKeyChanged')
      return { person, publicKey: key.publicKey, fingerprint: await publicKeyFingerprint(key.publicKey) }
    }))
    if (alive()) { closeDialog('rotate'); setRotationKeys(keys); setRotationVerified(false) }
  }
  async function rotate() {
    if (!session || !v || !rotationKeys || !rotationVerified) return
    let loaded = await refreshVault(v)
    if (!alive()) return
    if (!loaded) throw new VaultNotice('vaultChanged')
    const vault = loaded.data.vault
    if (!vault.pendingKeyVersion) {
      const nextVersion = vault.keyVersion + 1
      const next = await VaultKey.create(vault.keyId, nextVersion)
      try {
        const grants: GrantRow[] = rotationKeys.map((p) => ({ recipient: p.person, wrappedKey: JSON.stringify(session.identity().grant(next, p.publicKey, { vaultId: vault.keyId, keyVersion: nextVersion, recipientId: p.person })) }))
        await vaultAction('startRotation', { vault: vault.id, expectedVersion: vault.version, keyVersion: nextVersion, grants })
      } catch (e) { next.lock(); throw e }
      session.attach(next)
      loaded = await refreshVault(vault)
      if (!alive()) return
      if (!loaded?.data.vault.pendingKeyVersion) throw new VaultNotice('vaultChanged')
    }
    await continueRotation(loaded)
    if (alive()) { closeDialog('rotate'); setRotationKeys(null) }
  }
  async function continueRotation({ data, rows: current }: Loaded) {
    const vault = data.vault, pendingVersion = vault.pendingKeyVersion
    if (!session || !pendingVersion) return
    const key = session.vault(vault.keyId, pendingVersion)
    const todo = [...current.values()].filter(({ record }) => record.keyVersion !== pendingVersion)
    if (todo.some((row) => row.unsupported)) throw new VaultNotice('rotationUnsupported')
    if (todo.some((row) => row.damaged)) throw new VaultNotice('deleteDamagedFirst')
    const tooLarge = todo.find(({ content }) => new TextEncoder().encode(JSON.stringify(content)).length > MAX_ITEM_TEXT)
    if (tooLarge) throw new VaultNotice('deleteTooLargeFirst', { title: tooLarge.content.title })
    const encrypted = function* () {
      for (const { record, content } of todo) {
        const attachmentDescriptor = record.attachmentDescriptor && session
          ? sealAttachmentDescriptor(key, record.keyId, openAttachmentDescriptor(session.vault(vault.keyId, record.keyVersion), record.keyId, record.attachmentDescriptor))
          : undefined
        yield { id: record.id, expectedItemVersion: record.version, payload: encrypt(key, content, { vaultId: vault.keyId, itemId: record.keyId, keyVersion: pendingVersion, revision: record.version + 1 }), ...(attachmentDescriptor ? { attachmentDescriptor } : {}) }
      }
    }
    let done = 0, version = vault.version
    setProgress({ done: 0, total: todo.length })
    try {
      for (const chunk of batches(encrypted())) {
        const { results: [touched] } = await vaultAction('rotateItems', { vault: vault.id, keyVersion: pendingVersion, items: chunk })
        version = touched.version
        if (!alive()) return
        done += chunk.length
        setProgress({ done, total: todo.length })
      }
      await vaultAction('finishRotation', { vault: vault.id, expectedVersion: version, keyVersion: pendingVersion, encryptedName: sealLabel(key, vaultLabels()[vault.id]!, nameContext({ keyId: vault.keyId, keyVersion: pendingVersion })) })
      // The server confirmed completion. Retire the old key even if a
      // subsequent refresh fails or the user navigates away mid-rotation.
      if (alive()) session.observe(vault.keyId, pendingVersion)
    } finally { if (alive()) setProgress(null) }
    if (alive()) await refreshVault(vault)
  }
  const rotationStarted = !!v?.pendingKeyVersion && [...rows.values()].some(({ record }) => record.keyVersion === v.pendingKeyVersion)
  const change = <K extends keyof Contents>(key: K, value: Contents[K]) => { touch(); setDraft((old) => ({ ...old, [key]: value })) }
  const editSections = (edit: (sections: ItemSection[]) => ItemSection[]) => { touch(); setDraft((old) => ({ ...old, sections: edit(old.sections) })) }
  const changeUrl = (index: number, patch: Partial<Contents['urls'][number]>) => { touch(); setDraft((old) => ({ ...old, urls: old.urls.map((u, i) => i !== index ? u : { ...u, ...patch }) })) }
  const totp = editing !== null && draft.totp ? parseTotp(draft.totp) : null
  const [, refreshCodes] = useState(0)
  const ticking = !!totp || (editing !== null && draft.sections.some((section) => section.fields.some((field) => field.kind === 'otp' && field.value)))
  useEffect(() => ticking ? watchCodeSeconds(() => refreshCodes((n) => n + 1)) : undefined, [ticking])
  // Sample on each render, including the first render after opening or switching items.
  const now = ticking ? Date.now() : 0
  const otp = totp ? oneTimeCode(totp, now) : null
  const fieldCode = (value: string) => { const config = parseTotp(value); return config ? oneTimeCode(config, now) : null }
  const openRow = editing && editing !== 'new' ? rows.get(editing.id) : undefined
  useEffect(() => {
    if (!editing || editing === 'new' || editMode) return
    if (!openRow || openRow.damaged) { setEditing(null); setDraft({ ...EMPTY }); resetReveal() }
    else if (openRow.record.version > editing.version) { setEditing(openRow.record); setDraft(typed({ ...openRow.content })) }
  }, [openRow, editMode])
  const errorText = error || (profile.error ? vaultMessage(profile.error, t) : vaults.error ? vaultMessage(vaults.error, t) : '')
  if (shell.secureInput !== true || shell.foreground === undefined) return <Page title={t('vault')} icon="lock"><EmptyState icon="lock" title={t('updateTitle')} description={t('updateText')} /></Page>
  if (!session) return <Locked profile={profile} generation={generation} />
  const me = session.identity().personId
  const subtitle = v ? vaultSummary(v, me, directory.name, t) : undefined
  const canRelabel = !!(v && labels[v.id] && canEditVaultLabel(v, me))
  const more = moreEntries(!!v, canRelabel, busy, t, { minutes: idle, text: (minutes) => idleText(minutes, locale) })
  const listedVaults = sortedVaults(vaults.items, labels, directory.name, me, t, locale)
  const destinations = listedVaults.filter((record) => labels[record.id]).map((record) => ({ ...record, name: shownName(record, labels[record.id]!.name, t) }))
  const itemMenu = v ? transferMenu(v, destinations, me, t) : []
  const stamp = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
  function chooseMore(id: string) {
    touch()
    if (id === 'vault') setNewVault(true)
    if (id === 'vaultLabel' && v && canRelabel && !busy) setLabelEdit({ vaultId: v.id, version: v.version, label: labels[v.id]! })
    if (id.startsWith('idle:')) { const minutes = Number(id.slice(5)); keepIdle(minutes); setIdle(minutes); session!.setIdle(minutes * 60_000); void vaultAction('savePreferences', savedPreferences()).catch(() => {}) }
    if (id === 'fingerprint') void run(async () => { const value = await publicKeyFingerprint(session!.identity().publicKey); if (alive()) setMyFingerprint(value) })
  }
  const openItem = (record: Item, content: Contents) => { touch(); seen(record.id); clearConflict(); closeDialog('editor'); setShareItemOpen(false); setDraft(typed({ ...content })); setEditing(record); setEditMode(false); resetReveal() }
  const newItem = (type: string) => { touch(); clearConflict(); closeDialog('editor'); setChoosing(false); setShareItemOpen(false); setDraft(template(type, t)); setEditing('new'); setEditMode(true); resetReveal() }
  const closeItem = () => { clearConflict(); closeDialog('editor'); setShareItemOpen(false); setEditing(null); setDraft({ ...EMPTY }); resetReveal() }
  const cancelEdit = () => { const row = editing && editing !== 'new' ? rows.get(editing.id) : undefined; if (row && !row.damaged) openItem(row.record, row.content); else closeItem() }
  const useCurrent = () => { if (openRow && !openRow.damaged) openItem(openRow.record, openRow.content) }
  const secret = (key: string, label: string, value: string, shown: ReactNode = value, slot?: Slot) => <Line key={key} label={label} value={revealed(key) ? shown : HIDDEN_SECRET}>
    <Button icon={revealed(key) ? 'eye-off' : 'eye'} onPress={() => toggleReveal(key)}>{revealed(key) ? t('hide') : t('show')}</Button>
    <Button icon="copy" copy={value} onPress={touch}>{t('copy')}</Button>
    {slot && editing && editing !== 'new' && <Button icon="history" onPress={() => { touch(); setOldPasswords({ slot, label }) }}>{t('passwordHistory')}</Button>}
  </Line>
  const reviewSecret = (key: string, label: string, value: string) => <Line key={key} label={label} value={revealed(key) ? value : HIDDEN_SECRET}>
    <Button onPress={() => toggleReveal(key)}>{revealed(key) ? t('hide') : t('show')}</Button>
  </Line>
  const typeLabel = (kind: FieldType) => t(FIELD_TYPE_KEYS[kind])
  const fillMenu = (rule: FillRule | undefined, set: (rule: FillRule | undefined) => void) => <Menu icon="settings" tooltip={t('autofill')} variant="ghost" align="end" disabled={!canEdit} onSelect={(id) => set(id === 'host' || id === 'never' ? id : undefined)}
    items={[{ id: 'domain', label: t('fillDomain'), checked: rule !== 'host' && rule !== 'never' }, { id: 'host', label: t('fillHost'), checked: rule === 'host' }, { id: 'never', label: t('fillNever'), checked: rule === 'never' }]} />
  const fillNote = (rule: FillRule | undefined) => (rule === 'host' || rule === 'never') && <Text size="sm" tone="muted">{rule === 'host' ? t('fillsHost') : t('fillsNever')}</Text>
  const logins = [...rows.values()].filter((row) => !row.damaged && categoryOf(row.content) === 'Login' && !(editing && editing !== 'new' && row.record.id === editing.id)).sort((a, b) => a.content.title.localeCompare(b.content.title, locale))
  const fieldMenu = [{ id: 'text', label: t('textField') }, ...FIELD_TYPES.map((kind) => ({ id: kind, label: typeLabel(kind) }))]
  const addMore = (id: string) => {
    if (id === 'otp' && draft.kind === 'login' && !draft.totp && !totpOpen) { touch(); setTotpOpen(true); return }
    editSections((all) => appendField(all, id === 'text' ? newField('text') : newField(id as FieldType, typeLabel(id as FieldType))))
  }
  const knownTags = mergeTags([], [...rows.values()].flatMap((row) => row.damaged ? [] : row.content.tags))
  const tagOptions = mergeTags(knownTags, draft.tags).map((tag) => ({ value: tag, label: tag }))
  const fieldLabel = (field: Field) => { const fixed = templateField(draft.type, field.id); return fixed ? t(fieldKey(fixed)) : field.label }
  const lines = (text: string) => <Stack gap="none">{text.split('\n').map((line, k) => <Text key={k}>{line || '\u00a0'}</Text>)}</Stack>
  const links = [...(draft.url ? [{ label: t('website'), url: draft.url }] : []), ...draft.urls].filter((link) => link.url)
  const pendingOwner = pending ? directory.name(pending.vault.owner) : ''
  const target = selected ?? (vaults.loading ? vaultId ?? null : null)
  const opening = vaultOpening(target, details?.vault.id, pending?.vault.id, openFailure)
  const retryVault = () => {
    const vault = vaults.items.find((candidate) => candidate.id === selected)
    if (!vault || opening.kind !== 'failed') return
    touch()
    void refreshVault(vault).catch((error: unknown) => reportRefreshError(vault, error))
  }
  const titleVault = v ?? (target === routed?.id ? routed : undefined)
  const title = titleVault && labels[titleVault.id] ? shownName(titleVault, labels[titleVault.id]!.name, t) : target ? t('vault') : t('yourVaults')
  return <Page title={title} subtitle={subtitle} icon="lock" actions={<>
    {v ? <Button icon="add" variant="primary" disabled={!canEdit || busy} onPress={() => { touch(); setChoosing(true) }}>{t('newItem')}</Button> : !target && <Button icon="add" variant="primary" onPress={() => { touch(); setNewVault(true) }}>{t('newVault')}</Button>}
    {v && isOwner && v.kind === 'shared' && <Button icon="users" onPress={() => { touch(); setSharing(true) }}>{t('share')}</Button>}
    <Menu label={t('more')} items={more} onSelect={chooseMore} />
    <Button icon="lock" onPress={() => lockSession()}>{t('lock')}</Button>
  </>}>
    <Command label={t('lockVault')} shortcut="Mod+Shift+L" onRun={() => lockSession()} />
    <Dialog open={myFingerprint !== null} title={t('yourFingerprint')} onClose={() => setMyFingerprint(null)}><Stack><Text tone="muted">{t('fingerprintText')}</Text><Fingerprint value={myFingerprint} /><Button icon="copy" copy={myFingerprint ?? ''} onPress={touch}>{t('copyFingerprint')}</Button></Stack></Dialog>
    {errorText && <Banner tone="danger">{errorText}</Banner>}
    {pinNotSaved && <Banner tone="warning">{t('ownerPinSessionOnly')}</Banner>}
    {notice && <Banner tone={notice.kept ? 'warning' : 'success'}>{notice.text}</Banner>}
    {target && <Stack direction="horizontal"><Button icon="arrow-left" variant="ghost" onPress={() => { touch(); navigate('/') }}>{t('allVaults')}</Button></Stack>}
    {opening.kind === 'loading' && <Section><Progress label={t('openingVault')} /></Section>}
    {opening.kind === 'failed' && <Section><Stack>
      <Banner tone="danger" title={t('openVaultFailed')}>{opening.message}</Banner>
      <Button icon="rotate" onPress={retryVault}>{t('retryOpenVault')}</Button>
    </Stack></Section>}
    {!target && <Section><List>{listedVaults.map((record) => <ListItem key={record.id} icon={record.kind === 'personal' ? 'lock' : 'users'} title={vaultTitle(record, labels, directory.name, t)}
      subtitle={vaultAccess(record, me, !!labels[record.id], directory.name, t)}
      meta={record.rotationRequired ? t('rotateKey') : undefined} marker={record.rotationRequired ? 'rotate' : undefined} markerLabel={record.rotationRequired ? t('rotationRequired') : undefined}
      onPress={() => { touch(); navigate(`/vaults/${record.id}`) }} />)}</List>{!vaults.loading && !vaults.items.length && <EmptyState icon="lock" title={t('noVaults')} description={t('noVaultsText')} />}</Section>}
    {pending && <Card><Stack gap="lg"><Heading>{t('checkOwner', { owner: pendingOwner })}</Heading>
      <FingerprintCheck who={pendingOwner} fingerprint={ownerFingerprint} checked={verified} onChange={setVerified} />
      <Stack direction="horizontal"><Button variant="primary" disabled={!verified || busy} onPress={() => void run(openConfirmedVault)}>{t('openVault')}</Button><Button onPress={() => { touch(); navigate('/') }}>{t('notNow')}</Button></Stack>
    </Stack></Card>}
    {v && <Section>
      {v.rotationRequired && <Banner tone="warning" title={t('rotateTitle')}><Stack>
        <Text>{t('rotateBanner')}</Text>
        {progress && <Progress value={progress.done} max={Math.max(1, progress.total)} label={t('reEncrypting', { done: progress.done, total: progress.total })} />}
        <Stack direction="horizontal" wrap>
          {isOwner && !v.pendingKeyVersion && <Button onPress={() => void run(prepareRotation)} disabled={busy}>{t('rotateKey')}</Button>}
          {isOwner && v.pendingKeyVersion && !progress && <Button onPress={() => void run(() => continueRotation({ data: details!, rows }))} disabled={busy}>{t('continueRotation')}</Button>}
          {isOwner && v.pendingKeyVersion && !rotationStarted && !progress && <Button variant="danger" onPress={() => void run(async () => { await vaultAction('abortRotation', { vault: v.id, expectedVersion: v.version }); session.retain(v.keyId, [v.keyVersion]); if (alive()) await refreshVault(v) })} disabled={busy}>{t('cancelRotation')}</Button>}
        </Stack>
      </Stack></Banner>}
      <ItemFilters filter={shownFilter} onFilter={(next) => { touch(); setFilter(next) }} categories={present.categories} tags={present.tags} sort={sort} onSort={(next) => { touch(); keepSort(next); setSort(next); void vaultAction('savePreferences', savedPreferences()).catch(() => {}) }} placeholder={t('searchVault')} t={t} />
      <List>{filtered.slice(0, shown).map(({ record, content, damaged, unsupported }) => unsupported
        ? <ListItem key={record.id} icon="lock" title={t('unsupportedItem')} subtitle={t('unsupportedItemText')} />
        : damaged
        ? <ListItem key={record.id} icon="x" title={t('damagedItem')} subtitle={canDelete ? t('undecryptableDelete') : t('undecryptable')} onPress={() => { touch(); if (canDelete) setDeleteTarget(record) }} />
        : <ListItem key={record.id} {...(categoryOf(content) === 'Login' ? { avatar: { name: monogram(content.title, locale) } } : { icon: typeIcon(categoryOf(content)) })} marker={content.favorite ? 'star-filled' : undefined} markerLabel={content.favorite ? t('favorite') : undefined} title={content.title} subtitle={itemSubtitle(content, t)} selected={editing !== null && editing !== 'new' && editing.id === record.id}
          meta={content.passkey ? t('passkey') : undefined}
          menu={[...(content.username ? [{ id: 'user', label: t('copyUsername'), icon: 'copy', copy: content.username }, { type: 'separator' as const }] : []), ...itemMenu]} quickActions={content.username ? ['user'] : undefined} onMenuSelect={(id) => { const row = rows.get(record.id); if (row) chooseItemAction(row, id); else touch() }}
          onPress={() => openItem(record, content)} />)}</List>
      {filtered.length > shown && <Button onPress={() => { touch(); setShown(shown + PAGE) }}>{t('showMore', { n: filtered.length - shown })}</Button>}
      {!filtered.length && <EmptyItemList rows={rows.values()} filter={shownFilter} t={t}
        openArchive={() => { touch(); setFilter({ ...NO_FILTER, archive: true }) }} />}
    </Section>}
    <Dialog open={newVault} title={t('newVault')} onClose={() => { closeDialog('create'); setNewVault(false) }} actions={<Button variant="primary" loading={busy} disabled={!vaultName.trim()} onPress={() => void run(createVault, 'create')}>{t('createVault')}</Button>}><Stack>{problemIn('create')}<TextField label={t('vaultName')} value={vaultName} onChange={(value) => { touch(); setVaultName(value) }} /><PicturePicker value={picture} t={t} onChange={(next) => { touch(); setPicture(next) }} /></Stack></Dialog>
    <Dialog open={!!labelEdit && labelEdit.vaultId === v?.id} title={t('editVaultLabel')} onClose={closeLabelEdit} actions={<Button variant="primary" loading={busy} disabled={!labelEdit?.label.name.trim()} onPress={() => void run(saveVaultLabel, 'vaultLabel')}>{t('save')}</Button>}>
      {labelEdit && <Stack>{problemIn('vaultLabel')}
        <TextField label={t('vaultName')} value={labelEdit.label.name} disabled={busy} onChange={(name) => {
          touch(); setLabelEdit((old) => old && { ...old, label: { ...old.label, name } })
        }} />
        <PicturePicker value={labelEdit.label.avatar} disabled={busy} onChange={(avatar) => {
          touch(); setLabelEdit((old) => old && { ...old, label: { ...old.label, avatar } })
        }} t={t} />
      </Stack>}
    </Dialog>
    <Dialog open={editing !== null} title={editing === 'new' ? t('newItem') : draft.title} side="right" size="lg" modal={editMode} dismissible={!editMode} onClose={closeItem} actions={editMode
      ? conflict
        ? <><Button disabled={busy} onPress={cancelEdit}>{t('cancel')}</Button><Button disabled={busy || !openRow || !!openRow.damaged} onPress={useCurrent}>{t('editUseCurrent')}</Button><Button variant="primary" loading={busy} disabled={!canEdit || !draft.title.trim()} onPress={() => void run(() => save(conflict), 'editor')}>{t('editSaveMine')}</Button></>
        : <>{editing !== 'new' && editing && canDelete && <Button variant="danger" disabled={busy} onPress={() => { closeDialog('delete'); setDeleteTarget(editing) }}>{t('delete')}</Button>}<Button disabled={busy} onPress={cancelEdit}>{t('cancel')}</Button><Button variant="primary" loading={busy} disabled={!canEdit || !draft.title.trim()} onPress={() => void run(() => save(), 'editor')}>{t('save')}</Button></>
      : <>{openRow && !openRow.damaged && <Menu label={t('more')} items={itemMenu} onSelect={(id) => chooseItemAction(openRow, id)} />}{canEdit && editing && editing !== 'new' && <Button icon="share" onPress={() => { touch(); setShareItemOpen(true) }}>{t('share')}</Button>}{editing && editing !== 'new' && <Button icon="history" onPress={() => { touch(); setHistory(rows.get(editing.id)?.record ?? editing) }}>{t('history')}</Button>}{canEdit && editing && editing !== 'new' && <Button icon={draft.archived ? 'restore' : 'archive'} loading={busy} onPress={() => { touch(); void run(() => archiveItem(!draft.archived), 'editor') }}>{draft.archived ? t('restoreItem') : t('archiveItem')}</Button>}{canEdit ? <Button icon="edit" onPress={() => { touch(); setEditMode(true) }}>{t('edit')}</Button> : editing && editing !== 'new' && canDelete ? <Button variant="danger" onPress={() => { closeDialog('delete'); setDeleteTarget(editing) }}>{t('delete')}</Button> : undefined}</>}>
      {problemIn('editor')}
      {!editMode ? <Stack gap="lg">
        {draft.archived && <Banner tone="info">{t('archivedBanner')}</Banner>}
        {!draft.archived && editing && editing !== 'new' && <WatchBanners content={draft} canEdit={canEdit} busy={busy} locale={locale} t={t} onIgnore={(alerts, ignoring) => { touch(); void run(() => ignoreAlerts(alerts, ignoring), 'editor') }} onOpen={touch} />}
        <Stack direction="horizontal" align="center" gap="xs"><Icon name={typeIcon(categoryOf(draft))} tone="muted" size="sm" /><Text tone="muted">{typeName(categoryOf(draft), t)}</Text></Stack>
        {draft.username && <Line label={t('username')} value={draft.username}><Button icon="copy" copy={draft.username} onPress={touch}>{t('copy')}</Button></Line>}
        {draft.password && secret('password', t('password'), draft.password, draft.password, { kind: 'password' })}
        {otp && <Line label={t('oneTimeCode')} value={formatOneTimeCode(otp)}><Button icon="copy" copy={otp.code} onPress={touch}>{t('copy')}</Button></Line>}
        {draft.totp && !otp && <Text tone="muted">{t('totpUnsupported')}</Text>}
        {draft.passkey && <Section title={t('passkey')} actions={canEdit && <Button variant="danger" icon="trash" onPress={() => { touch(); setDeletingPasskey(true) }}>{t('deletePasskey')}</Button>}><Stack gap="lg">
          <Line label={t('vault')} value={v ? shownName(v, labels[v.id]?.name ?? '', t) : ''} />
          <Line label={t('passkeySite')} value={draft.passkey.rpId} />
          <Line label={t('username')} value={draft.passkey.userName} />
          <Line label={t('passkeyCreated')} value={new Date(draft.passkey.created).toLocaleDateString(locale)} />
        </Stack></Section>}
        {session && v && openRow && !openRow.damaged && <AttachmentPanel key={openRow.record.id} item={openRow.record} vault={v} content={openRow.content} session={session} generation={generation} canEdit={canEdit} t={t} onSaved={(vault, item) => {
          if (!alive()) return
          setDetails((d) => d?.vault.id === vault.id && d.vault.version <= vault.version ? { ...d, vault } : d)
          setRows((before) => {
            const row = before.get(item.id)
            return !row || row.record.version > item.version ? before : new Map(before).set(item.id, { ...row, record: item })
          })
          setEditing((current) => current && current !== 'new' && current.id === item.id && current.version <= item.version ? item : current)
        }} />}
        {links.map((link, i) => {
          const href = website(link.url)?.href
          return <Line key={`url-${i}`} label={link.label || t('website')} value={link.url}>
            {href && <Button icon="external" href={href} onPress={touch}>{t('open')}</Button>}
            <Button icon="copy" copy={link.url} onPress={touch}>{t('copy')}</Button>
          </Line>
        })}
        {draft.sections.map((section, i) => section.fields.some((field) => field.value) && <Section key={`section-${i}`} title={section.title || (hasTemplate(draft.type) ? undefined : t('details'))}><Stack gap="lg">{section.fields.map((field, j) => {
          if (!field.value) return null
          const brand = field.kind === 'cardNumber' ? cardBrand(field.value) : null
          const label = `${fieldLabel(field)}${brand ? ` · ${brand}` : ''}`
          const key = `field-${i}-${j}`
          if (field.kind === 'otp') {
            const code = fieldCode(field.value)
            return code
              ? <Line key={key} label={label} value={formatOneTimeCode(code)}><Button icon="copy" copy={code.code} onPress={touch}>{t('copy')}</Button></Line>
              : <Line key={key} label={label} value={t('totpUnsupported')} />
          }
          if (field.kind === 'signIn') {
            const target = localItemLink(rows, field.value)
            return <Line key={key} label={label} value={target?.content.title || t('signInLinked')}>
              <Button icon="external" disabled={busy} onPress={() => void run(() => openSignInLink(field.value), 'editor')}>{t('open')}</Button>
            </Line>
          }
          const href = field.kind === 'url' ? website(field.value)?.href : undefined
          const shown = field.kind === 'multiline' || field.kind === 'address' ? lines(field.value) : field.kind === 'date' ? localDate(field.value, locale) : displayed(field.kind, templateOptionLabel(templateField(draft.type, field.id), field.value, t))
          return isPrivateField(field)
            ? secret(key, label, field.value, shown, field.kind === 'password' ? { kind: 'field', id: field.id, section: section.title, label: field.label } : undefined)
            : <Line key={key} label={label} value={shown}>
              {href && <Button icon="external" href={href} onPress={touch}>{t('open')}</Button>}
              {field.kind === 'email' && !warning('email', field.value) && <Button icon="mail" href={`mailto:${field.value.trim()}`} onPress={touch}>{t('writeEmail')}</Button>}
              {field.kind === 'phone' && !warning('phone', field.value) && <Button icon="phone" href={`tel:${field.value.replace(/[^\d+]/g, '')}`} onPress={touch}>{t('call')}</Button>}
              <Button icon="copy" copy={field.value} onPress={touch}>{t('copy')}</Button>
            </Line>
        })}</Stack></Section>)}
        {draft.notes && <Section title={t('notes')} actions={<Button icon="copy" copy={draft.notes} onPress={touch}>{t('copy')}</Button>}><Stack gap="none">{draft.notes.split('\n').map((line, i) => <Text key={i}>{line || '\u00a0'}</Text>)}</Stack></Section>}
        {draft.tags.length > 0 && <Line label={t('tags')} value={draft.tags.join(', ')} />}
        {editing && editing !== 'new' && <Stack gap="lg"><Line label={t('lastModified')} value={stamp(modifiedAt(editing))} /><Line label={t('itemCreated')} value={stamp(editing.createdAt)} /></Stack>}
        {v && editing && editing !== 'new' && isWriter && <SharedLinksSection vault={v} item={editing} refreshKey={shareListTick} t={t} locale={locale} name={directory.name} touch={touch} />}
      </Stack> : <Stack gap="lg">
      <Text size="sm" tone="muted">{t('editBackgroundLock')}</Text>
      {editError && <Banner tone="danger">{editError}</Banner>}
      {conflict && <><Banner tone="warning">{t('editConflictText')}</Banner>
        <Stack direction="horizontal">
          <Button disabled={preview} onPress={() => { touch(); setPreview(true) }}>{t('editCurrentVersion')}</Button>
          <Button disabled={!preview} onPress={() => { touch(); setPreview(false); resetReveal() }}>{t('editYourDraft')}</Button>
        </Stack></>}
      {conflict && preview ? <Section title={t('editCurrentVersion')}><Stack gap="lg">
        <Line label={t('title')} value={conflict.content.title} />
        {conflict.content.username && <Line label={t('username')} value={conflict.content.username} />}
        {conflict.content.password && reviewSecret('review-password', t('password'), conflict.content.password)}
        {conflict.content.totp && reviewSecret('review-totp', t('oneTimeSecret'), conflict.content.totp)}
        {conflict.content.passkey && <Line label={t('passkey')} value={conflict.content.passkey.rpId} />}
        {conflict.content.url && <Line label={t('website')} value={conflict.content.url} />}
        {conflict.content.urls.map((link, index) => <Line key={index} label={link.label || t('website')} value={link.url} />)}
        {conflict.content.sections.map((section, index) => <Section key={index} title={section.title || t('details')}><Stack>
          {section.fields.map((field, j) => {
            const fixed = templateField(conflict.content.type, field.id)
            const label = fixed ? t(fieldKey(fixed)) : field.label
            if (!field.value) return null
            return isPrivateField(field)
              ? reviewSecret(`review-field-${index}-${j}`, label, field.value)
              : <Line key={j} label={label} value={field.kind === 'signIn' ? localItemLink(rows, field.value)?.content.title || t('signInLinked') : field.value} />
          })}
        </Stack></Section>)}
        {conflict.content.notes && <Line label={t('notes')} value={lines(conflict.content.notes)} />}
        {conflict.content.tags.length > 0 && <Line label={t('tags')} value={conflict.content.tags.join(', ')} />}
        <Line label={t('lastModified')} value={stamp(modifiedAt(conflict.record))} />
      </Stack></Section> : <>
      <Stack direction="horizontal" align="center">
        <Icon name={typeIcon(categoryOf(draft))} tone="primary" size="xl" />
        {!draft.type && !draft.passkey && canEdit && <Menu icon="chevron-down" tooltip={t('type')} variant="ghost" size="sm" onSelect={(kind) => change('kind', kind as 'login' | 'note')}
          items={[{ id: 'login', label: t('login'), checked: draft.kind === 'login' }, { id: 'note', label: t('secureNote'), checked: draft.kind === 'note' }]} />}
        <Stack grow><TextField size="lg" placeholder={t('title')} value={draft.title} disabled={!canEdit} onChange={(s) => change('title', s)} /></Stack>
        <Button icon={draft.favorite ? 'star-filled' : 'star'} variant="ghost" label={t('favorite')} disabled={!canEdit} onPress={() => change('favorite', !draft.favorite)} />
      </Stack>
      {draft.type && <Text tone="muted">{typeName(draft.type, t)}</Text>}
      {draft.kind === 'login' && <Card><Stack>
        {!passwordOnly(draft) && <TextField label={t('username')} value={draft.username} disabled={!canEdit} onChange={(s) => change('username', s)} />}
        <Stack direction="horizontal" align="end"><Stack grow><TextField label={t('password')} type="password" value={draft.password} disabled={!canEdit} onChange={(s) => change('password', s)} /></Stack><Button icon="sliders" variant="ghost" label={t('generatePassword')} disabled={!canEdit} onPress={() => { touch(); setGenerating(true) }} /></Stack>
        {!draft.password && canEdit && <Stack direction="horizontal"><Button icon="sparkles" variant="ghost" size="sm" onPress={() => { touch(); const origin = shownItem.current; void quickPassword().then((value) => {
          if (value && alive() && shownItem.current === origin) setDraft((current) => current !== draft || current.password ? current : { ...current, password: value })
        }, () => {}) }}>{t('createPassword')}</Button></Stack>}
      </Stack></Card>}
      {((draft.kind === 'login' && !passwordOnly(draft)) || draft.urls.length > 0) && <Card><Stack>
        {draft.kind === 'login' && !passwordOnly(draft) && <Stack gap="xs">
          <Stack direction="horizontal" align="end"><Stack grow><TextField label={t('website')} type="url" value={draft.url} disabled={!canEdit} onChange={(s) => change('url', s)} /></Stack>{fillMenu(draft.urlMatch, (rule) => change('urlMatch', rule))}</Stack>
          {fillNote(draft.urlMatch)}
        </Stack>}
        {draft.urls.map((link, i) => <Stack key={`url-${i}`} gap="xs">
          <Stack direction="horizontal" align="center"><Stack grow><TextField size="sm" placeholder={t('website')} value={link.label} disabled={!canEdit} onChange={(s) => changeUrl(i, { label: s })} /></Stack>
            {canEdit && <Button icon="trash" variant="ghost" size="sm" label={t('removeWebsite')} onPress={() => change('urls', draft.urls.filter((_, j) => j !== i))} />}</Stack>
          <Stack direction="horizontal" align="end"><Stack grow><TextField type="url" placeholder="https://" value={link.url} disabled={!canEdit} onChange={(s) => changeUrl(i, { url: s })} /></Stack>{fillMenu(link.match, (rule) => changeUrl(i, { match: rule }))}</Stack>
          {fillNote(link.match)}
        </Stack>)}
        {canEdit && <Stack direction="horizontal"><Button icon="add" variant="ghost" size="sm" onPress={() => change('urls', [...draft.urls, { label: '', url: '' }])}>{t('addWebsite')}</Button></Stack>}
      </Stack></Card>}
      {(!!draft.totp || totpOpen) && <Card><Stack>
        <TextField label={t('oneTimeSecret')} type="password" value={draft.totp} disabled={!canEdit} onChange={(s) => change('totp', s)} />
        {otp && <Stack direction="horizontal" wrap><Text>{formatOneTimeCode(otp)}</Text><Button icon="copy" copy={otp.code} onPress={touch}>{t('copyCode')}</Button></Stack>}
        {draft.totp && !otp && <Text tone="muted">{t('totpUnsupported')}</Text>}
      </Stack></Card>}
      {draft.sections.map((section, i) => section.fields.length > 0 && <Section key={`section-${i}`} title={section.title || undefined} actions={canEdit && section.fields.length > 1 && <Button icon="drag" variant="ghost" size="sm" onPress={() => { touch(); setArranging(i) }}>{t('arrangeFields')}</Button>}><Card><Stack>
        {section.fields.map((field, j) => {
          const fixed = templateField(draft.type, field.id)
          const warned = warning(field.kind, field.value)
          const multiline = field.kind === 'multiline' || field.kind === 'address' || field.id === 'private_key'
          const privateField = isPrivateField(field)
          const strength = field.kind === 'password' && field.value ? passwordStrength(field.value) : null
          const shownLabel = fixed ? fieldLabel(field) : undefined
          const value = field.kind === 'signIn'
            ? <Select label={shownLabel} value={field.value} disabled={!canEdit} onChange={(s) => editSections((all) => changeField(all, i, j, { value: s }))}
              options={[{ value: '', label: t('chooseLogin') },
                ...logins.map((row) => ({ value: linkIdFor(row.record), label: row.content.title })),
                ...(field.value && !logins.some((row) => linkIdFor(row.record) === field.value) ? [{ value: field.value, label: localItemLink(rows, field.value)?.content.title || t('signInLinked') }] : []),
              ]} />
            : multiline && privateField
              ? <Line label={shownLabel || field.label || t('details')} value={field.value ? HIDDEN_SECRET : '–'}>
                {canEdit && <Button icon="edit" onPress={() => { touch(); setReplaceSecret({ section: i, index: j, field }) }}>{t('replaceHidden')}</Button>}
              </Line>
              : <TextField label={shownLabel} type={multiline ? 'text' : privateField ? 'password' : field.kind === 'url' || field.kind === 'email' ? field.kind : field.kind === 'date' && (!field.value || dateValid(field.value)) ? 'date' : 'text'} multiline={multiline} value={templateOptionLabel(fixed, field.value, t)} disabled={!canEdit} placeholder={field.kind === 'expiry' ? t('expiryFormat') : undefined}
            description={warned ? t(WARNINGS[warned]) : undefined} onChange={(s) => editSections((all) => changeField(all, i, j, { value: s }))} />
          const generate = (field.kind === 'password' || field.kind === 'securityAnswer') && <Button icon="sliders" variant="ghost" label={field.kind === 'securityAnswer' ? t('generateAnswer') : t('generatePassword')} disabled={!canEdit} onPress={() => { touch(); setGeneratingField([i, j]) }} />
          const meter = strength && <Stack gap="xs"><Progress value={strength.score} max={3} tone={strength.tone} label={t('passwordStrength')} /><Text size="sm" tone={strength.tone}>{t(STRENGTH_TEXT[strength.label])}</Text></Stack>
          if (fixed) return <Stack key={`field-${i}-${j}`} gap="xs"><Stack direction="horizontal" align="end"><Stack grow>{value}</Stack>
            {fixed.options && canEdit && <Menu label={t('chooseOption')} items={fixed.options.map((option) => ({ id: option, label: templateOptionLabel(fixed, option, t) }))} onSelect={(option) => editSections((all) => changeField(all, i, j, { value: option }))} />}
            {generate}</Stack>{meter}</Stack>
          return <Stack key={`field-${i}-${j}`} gap="xs">
            <Stack direction="horizontal" align="center"><Stack grow><TextField size="sm" placeholder={field.kind === 'securityAnswer' ? t('question') : t('fieldLabel')} value={field.label} disabled={!canEdit} onChange={(s) => editSections((all) => changeField(all, i, j, { label: s }))} /></Stack>
              {(field.kind === 'date' || field.kind === 'expiry') && <Checkbox label={t('expiryAlert')} checked={field.expiryAlert === true} disabled={!canEdit} onChange={(b) => editSections((all) => changeField(all, i, j, { expiryAlert: b || undefined }))} />}
              {canEdit && <Button icon="trash" variant="ghost" size="sm" label={t('removeField')} onPress={() => editSections((all) => removeField(all, i, j))} />}</Stack>
            <Stack direction="horizontal" align="end"><Stack grow>{value}</Stack>{generate}</Stack>
            {meter}
          </Stack>
        })}
      </Stack></Card></Section>)}
      {canEdit && <Menu label={t('addMore')} icon="add" variant="secondary" items={fieldMenu} onSelect={addMore} />}
      <TextField label={t('notes')} multiline value={draft.notes} disabled={!canEdit} onChange={(s) => change('notes', s)} />
      <Properties><Property label={t('tags')} type="multi-select" value={draft.tags} options={tagOptions} placeholder={t('addTag')} readOnly={!canEdit}
        onChange={(value) => change('tags', mergeTags([], Array.isArray(value) ? value : [value]))} onOptionCreate={(tag) => change('tags', mergeTags(draft.tags, [tag]))} /></Properties>
      </>}
    </Stack>}</Dialog>
    <Dialog open={choosing} title={t('chooseItemType')} onClose={() => setChoosing(false)}><List>{creatable().map((type) => <ListItem key={type.name} icon={type.icon} title={typeName(type.name, t)} onPress={() => newItem(type.name)} />)}</List></Dialog>
    {replaceSecret && editMode && canEdit && !preview && fieldStillPresent(draft.sections, replaceSecret) &&
      <SecretReplacement label={fieldLabel(replaceSecret.field) || t('replaceHidden')} hasValue={!!replaceSecret.field.value} t={t} close={() => setReplaceSecret(null)} apply={(value) => {
        if (alive()) setDraft((current) => fieldStillPresent(current.sections, replaceSecret)
          ? { ...current, sections: changeField(current.sections, replaceSecret.section, replaceSecret.index, { value, concealed: true }) }
          : current)
        setReplaceSecret(null)
        touch()
      }} />}
    <PasswordGenerator open={generating || generatingField !== null} t={t} touch={touch} onClose={() => { setGenerating(false); setGeneratingField(null) }} onUse={(value) => {
      if (generatingField) { const [i, j] = generatingField; editSections((all) => changeField(all, i, j, { value })) } else change('password', value)
      setGenerating(false); setGeneratingField(null)
    }} />
    <Dialog open={arranging !== null && editMode} title={t('arrangeFields')} description={t('arrangeText')} onClose={() => setArranging(null)} actions={<Button variant="primary" onPress={() => setArranging(null)}>{t('done')}</Button>}>
      {arranging !== null && draft.sections[arranging] && <Sortable label={t('arrangeFields')} onReorder={({ from, to }) => editSections((all) => placeField(all, arranging, from, to))}>{sortIds(draft.sections[arranging]!.fields, (field) => JSON.stringify(field)).map((id, j) => <SortableItem key={id} id={id}><Card><Text>{fieldLabel(draft.sections[arranging]!.fields[j]!) || t('fieldValue')}</Text></Card></SortableItem>)}</Sortable>}
    </Dialog>
    <PasswordHistory vault={v} item={oldPasswords && editing && editing !== 'new' ? rows.get(editing.id)?.record ?? editing : null} slot={oldPasswords?.slot ?? null} label={oldPasswords?.label ?? ''} t={t} locale={locale} touch={touch} onClose={() => setOldPasswords(null)} />
    <ItemHistory vault={v} item={history} canEdit={canEdit} t={t} locale={locale} name={directory.name} touch={touch} onClose={() => setHistory(null)} onRestored={restoredVersion} />
    <ShareItemDialog open={shareItemOpen && canEdit && !!editing && editing !== 'new'} vault={v} item={editing && editing !== 'new' ? editing : null} content={editing && editing !== 'new' ? draft : null} t={t} touch={touch} onClose={() => setShareItemOpen(false)} onCreated={() => setShareListTick((n) => n + 1)} />
    <Dialog open={deletingPasskey && !!draft.passkey} title={t('deletePasskeyTitle')} onClose={() => { closeDialog('passkey'); setDeletingPasskey(false) }} actions={<Button variant="danger" loading={busy} disabled={!canEdit} onPress={() => void run(deletePasskey, 'passkey')}>{t('deletePasskey')}</Button>}>{problemIn('passkey')}<Text>{t('deletePasskeyText')}</Text></Dialog>
    <Dialog open={moving !== null} title={moving ? t('moveTitle', { title: moving.row.content.title, vault: destinations.find((d) => d.id === moving.to)?.name ?? '' }) : ''} onClose={closeMove} dismissible={!busy} actions={moveResult ? <Button variant="primary" onPress={closeMove}>{t('done')}</Button> : <Button variant="primary" loading={busy} onPress={() => { if (moving) void run(() => transferItem(moving.row, 'move', moving.to), 'move') }}>{t('move')}</Button>}>{problemIn('move')}{moveResult && <Banner tone="warning">{moveResult.text}</Banner>}<Text>{moving ? t('moveText', { to: destinations.find((d) => d.id === moving.to)?.name ?? '', from: v && labels[v.id] ? shownName(v, labels[v.id]!.name, t) : '' }) : ''}</Text></Dialog>
    <Dialog open={deleteTarget !== null} title={t('deleteItemTitle')} onClose={() => { closeDialog('delete'); setDeleteTarget(null) }} actions={<Button variant="danger" loading={busy} onPress={() => void run(async () => { if (!v || !deleteTarget) return; const target = deleteTarget; if (rows.get(target.id)?.unsupported) throw new VaultNotice('unsupportedItemText'); const { results: [vault] } = await vaultAction('deleteItem', { vault: v.id, expectedVersion: v.version, item: target.id, expectedItemVersion: target.version }); if (alive()) { setDetails((d) => d && { ...d, vault }); setRows((old) => { const next = new Map(old); next.delete(target.id); return next }); closeDialog('delete'); closeDialog('editor'); setDeleteTarget(null); setEditing(null); setDraft({ ...EMPTY }) } }, 'delete')}>{t('deleteItem')}</Button>}>{problemIn('delete')}<Text>{t('deleteItemText')}</Text></Dialog>
    <Dialog open={sharing && !!v} title={t('shareTitle')} size="lg" onClose={() => { closeDialog('share'); setSharing(false) }}><Stack gap="lg">
      {problemIn('share')}
      {v?.rotationRequired && <Banner tone="warning">{t('membersFrozen')}</Banner>}
      {v && <List>{[v.owner, ...(v.editors ?? []), ...(v.viewers ?? [])].map((person) => <ListItem key={person} person={person} title={directory.name(person)} subtitle={person === v.owner ? t('owner') : v.editors?.includes(person) ? t('canEdit') : t('canView')} actions={person !== v.owner && <Stack direction="horizontal" align="center">
        <Select label={t('access')} value={v.editors?.includes(person) ? 'editor' : 'viewer'} disabled={busy || v.rotationRequired} onChange={(role) => void run(async () => { await vaultAction('changeRole', { vault: v.id, expectedVersion: v.version, recipient: person, role: role === 'editor' ? 'editor' : 'viewer' }); if (alive()) await refreshVault(v) }, 'share')} options={[{ value: 'viewer', label: t('canView') }, { value: 'editor', label: t('canEdit') }]} />
        <Button variant="danger" size="sm" disabled={busy || v.rotationRequired} onPress={() => setRemove(person)}>{t('remove')}</Button>
      </Stack>} />)}</List>}
      <Section title={t('addSomeone')}><Stack>
        {shareOpened && <PersonSelect app={app} label={t('person')} value={recipient} onChange={(person) => { touch(); recipientRequest.current++; closeDialog('share'); setRecipient(person); setRecipientKey(''); setRecipientVerified(false) }} />}<Select label={t('access')} value={role} onChange={setRole} options={[{ value: 'viewer', label: t('canView') }, { value: 'editor', label: t('canEdit') }]} />
        {!recipientKey && <Button disabled={!recipient || busy || v?.rotationRequired} onPress={() => void run(lookupRecipient, 'share')}>{t('continue')}</Button>}
        {recipientKey && <><FingerprintCheck who={directory.name(recipient)} fingerprint={recipientFingerprint} checked={recipientVerified} onChange={setRecipientVerified} /><Button variant="primary" disabled={!recipientVerified || busy || v?.rotationRequired} onPress={() => void run(invite, 'share')}>{t('grantAccess')}</Button></>}
      </Stack></Section>
    </Stack></Dialog>
    <Dialog open={remove !== null} title={t('removeTitle', { name: remove ? directory.name(remove) : t('thisPerson') })} onClose={() => { closeDialog('remove'); setRemove(null) }} actions={<Button variant="danger" loading={busy} onPress={() => void run(async () => { if (!v || !remove) return; await vaultAction('revokeAccess', { vault: v.id, expectedVersion: v.version, recipient: remove }); if (alive()) { await refreshVault(v); closeDialog('remove'); setRemove(null) } }, 'remove')}>{t('removeAccess')}</Button>}>{problemIn('remove')}<Text>{t('removeText')}</Text></Dialog>
    <Dialog open={rotationKeys !== null} title={t('rotateTitle')} size="lg" dismissible={!busy} onClose={() => { closeDialog('rotate'); setRotationKeys(null) }} actions={<Button variant="primary" loading={busy} disabled={!rotationVerified} onPress={() => void run(rotate, 'rotate')}>{v?.pendingKeyVersion ? t('continueRotation') : t('rotateKey')}</Button>}><Stack gap="lg">{problemIn('rotate')}
      {progress && <Progress value={progress.done} max={Math.max(1, progress.total)} label={t('reEncrypting', { done: progress.done, total: progress.total })} />}<Text tone="muted">{t('rotateText')}</Text>{rotationKeys?.map((p) => <Stack key={p.person} gap="xs"><Text weight="semibold">{directory.name(p.person)}</Text><Fingerprint value={p.fingerprint} /></Stack>)}<Checkbox label={t('comparedAll')} checked={rotationVerified} onChange={setRotationVerified} /></Stack></Dialog>
  </Page>
}
