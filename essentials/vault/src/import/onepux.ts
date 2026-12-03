import { unzipSync } from 'fflate'
import { EMPTY, MAX_ITEM_TEXT, type Contents, type Field, type ItemSection } from '../item'
import { cardTypeName, templateField } from '../item-types'
import type { T } from '../strings'
import { VaultNotice } from '../vault-message'

export type ParsedItem = { source: string; content: Contents }
export type Skipped = { title: string; reason: string }
export type ParsedVault = { name: string; shared: boolean; personal: boolean; items: ParsedItem[]; skipped: Skipped[] }

type Raw = Record<string, any>
export const CATEGORIES: Record<string, string> = {
  '001': 'Login', '002': 'Credit Card', '003': 'Secure Note', '004': 'Identity', '005': 'Password', '006': 'Document',
  '100': 'Software License', '101': 'Bank Account', '102': 'Database', '103': 'Driver License', '104': 'Outdoor License',
  '105': 'Membership', '106': 'Passport', '107': 'Reward Program', '108': 'Social Security Number', '109': 'Wireless Router',
  '110': 'Server', '111': 'Email Account', '112': 'API Credential', '113': 'Medical Record', '114': 'SSH Key', '115': 'Crypto Wallet',
}
const PLAIN = ['string', 'menu', 'gender', 'reference']
const text = (value: unknown) => (typeof value === 'string' ? value : '')

const MAX_UNPACKED_BYTES = 256 * 1024 * 1024

function notAZip(t?: T): never { throw t ? new VaultNotice('importBadOnePux') : new Error('This file is not a 1Password export (1PUX).') }

function readExport(bytes: Uint8Array, t?: T): Raw {
  let entry: Uint8Array | undefined
  let tooLarge = false
  try { entry = unzipSync(bytes, { filter: (file) => file.name === 'export.data' && !(tooLarge ||= file.originalSize > MAX_UNPACKED_BYTES) })['export.data'] } catch { notAZip(t) }
  finally { bytes.fill(0) }
  if (tooLarge) throw t ? new VaultNotice('importOnePuxTooLarge') : new Error('This export unpacks to more than 256 MB, which is too large to import here.')
  if (!entry) notAZip(t)
  try { return JSON.parse(new TextDecoder().decode(entry)) } catch { notAZip(t) } finally { entry.fill(0) }
}

function convert(label: string, value: Raw, item: { totp: string }, skip: (reason: string) => void, t?: T): Field[] {
  const [kind, raw] = Object.entries(value ?? {})[0] ?? []
  if (kind === undefined) return []
  if (kind === 'totp') {
    if (!raw) return []
    if (!item.totp) { item.totp = text(raw); return [] }
    return [{ label, value: text(raw), concealed: true, kind: 'otp' }]
  }
  if (kind === 'concealed' || kind === 'creditCardNumber') return raw ? [{ label, value: text(raw), concealed: true, kind: kind === 'concealed' ? 'password' : 'cardNumber' }] : []
  if (kind === 'creditCardType') return raw ? [{ label, value: cardTypeName(text(raw)), concealed: false, kind: 'menu' }] : []
  if (kind === 'url' || kind === 'phone') return raw ? [{ label, value: text(raw), concealed: false, kind }] : []
  if (PLAIN.includes(kind)) return raw ? [{ label, value: text(raw), concealed: false }] : []
  if (kind === 'email') return raw?.email_address ? [{ label, value: text(raw.email_address), concealed: false, kind: 'email' }] : []
  if (kind === 'date') return typeof raw === 'number' ? [{ label, value: new Date(raw * 1000).toISOString().slice(0, 10), concealed: false, kind: 'date' }] : []
  if (kind === 'monthYear') return typeof raw === 'number' ? [{ label, value: `${String(raw % 100).padStart(2, '0')}/${Math.floor(raw / 100)}`, concealed: false, kind: 'expiry' }] : []
  if (kind === 'address') {
    const line = ['street', 'city', 'state', 'zip', 'country'].map((k) => text(raw?.[k])).filter(Boolean).join(', ')
    return line ? [{ label, value: line, concealed: false, kind: 'address' }] : []
  }
  if (kind === 'sshKey') {
    const fields: Field[] = []
    if (raw?.privateKey) fields.push({ label, value: text(raw.privateKey), concealed: true })
    for (const [key, id, name] of [['publicKey', 'public_key', 'public key'], ['fingerprint', 'fingerprint', 'fingerprint'], ['keyType', 'key_type', 'key type']] as const) {
      if (raw?.metadata?.[key]) fields.push({ label: name, value: text(raw.metadata[key]), concealed: false, id })
    }
    return fields
  }
  skip(t ? t(kind === 'file' ? 'skipAttachment' : kind === 'passkey' ? 'skipPasskey' : 'skipField', { label })
    : kind === 'file' ? `attachment "${label}" not imported` : kind === 'passkey' ? `passkey "${label}" not imported` : `field "${label}" (${kind}) not imported`)
  return []
}

function known(type: string, id: string, fields: Field[]): Field[] {
  return fields.map(({ id: own, ...field }, i) => {
    const match = templateField(type, own ?? (i ? undefined : id))
    return match ? { ...field, ...(match.kind ? { kind: match.kind } : {}), id: match.id } : field
  })
}

function mapItem(raw: Raw, skip: (reason: string) => void, t?: T): Contents {
  const overview: Raw = raw.overview ?? {}, details: Raw = raw.details ?? {}
  const category = text(raw.categoryUuid)
  const links: Raw[] = Array.isArray(overview.urls) ? overview.urls : []
  const url = text(overview.url) || text(links[0]?.url)
  const content: Contents = {
    ...EMPTY,
    title: text(overview.title) || (t?.('importUntitled') ?? 'Untitled'),
    kind: category === '001' || category === '005' ? 'login' : 'note',
    type: Object.hasOwn(CATEGORIES, category) ? CATEGORIES[category]! : 'Item',
    url,
    urls: links.filter((l) => text(l.url) && text(l.url) !== url).map((l) => ({ label: text(l.label), url: text(l.url) })),
    notes: text(details.notesPlain),
    favorite: Number(raw.favIndex) > 0,
    tags: Array.isArray(overview.tags) ? overview.tags.filter((t: unknown) => typeof t === 'string') : [],
    sections: [],
  }
  const loginExtras: Field[] = []
  for (const f of Array.isArray(details.loginFields) ? details.loginFields : []) {
    if (f.designation === 'username') content.username = text(f.value)
    else if (f.designation === 'password') content.password = text(f.value)
    else if (text(f.value)) loginExtras.push({ label: text(f.name) || text(f.id) || (t?.('importField') ?? 'Field'), value: text(f.value), concealed: f.fieldType === 'P', ...(f.fieldType === 'P' ? { kind: 'password' } : {}) })
  }
  if (category === '005' && !content.password) content.password = text(details.password)
  if (loginExtras.length) content.sections.push({ title: t?.('importLoginFields') ?? 'Login fields', fields: loginExtras })
  for (const section of Array.isArray(details.sections) ? details.sections : []) {
    const fields = (Array.isArray(section.fields) ? section.fields : []).flatMap((f: Raw) => known(content.type, text(f.id), convert(text(f.title) || text(f.id) || (t?.('importField') ?? 'Field'), f.value, content, skip, t)))
    if (fields.length) content.sections.push({ title: text(section.title) || (t?.('details') ?? 'Details'), fields } satisfies ItemSection)
  }
  return content
}

export function parseOnePux(bytes: Uint8Array, options: { includeArchived: boolean; t?: T }): { vaults: ParsedVault[] } {
  const { t } = options
  const data = readExport(bytes, t)
  const accounts: Raw[] = Array.isArray(data.accounts) ? data.accounts : notAZip(t)
  const vaults: ParsedVault[] = []
  for (const account of accounts) {
    const own: Raw[] = Array.isArray(account.vaults) ? account.vaults : []
    const personal = own.find((v) => v.attrs?.type === 'P') ?? own.find((v) => v.attrs?.type !== 'E')
    for (const vault of own) {
      const name = text(vault.attrs?.name) || (t?.('importDefaultVault') ?? 'Imported vault')
      const parsed: ParsedVault = { name: accounts.length > 1 ? `${text(account.attrs?.accountName) || (t?.('importAccount') ?? 'Account')} · ${name}` : name, shared: vault.attrs?.type !== 'P', personal: vault === personal, items: [], skipped: [] }
      for (const raw of Array.isArray(vault.items) ? vault.items : []) {
        const title = text(raw.overview?.title) || (t?.('importUntitled') ?? 'Untitled')
        const state = text(raw.state) || 'active'
        if (state !== 'active' && !(state === 'archived' && options.includeArchived)) { parsed.skipped.push({ title, reason: t ? t(state === 'archived' ? 'skipArchived' : 'skipNotActive') : state }); continue }
        if (raw.categoryUuid === '006') { parsed.skipped.push({ title, reason: t?.('skipDocument') ?? 'document' }); continue }
        const content = mapItem(raw, (reason) => parsed.skipped.push({ title, reason }), t)
        if (state === 'archived') content.archived = true
        if (new TextEncoder().encode(JSON.stringify(content)).length > MAX_ITEM_TEXT) { parsed.skipped.push({ title, reason: t?.('skipTooLarge') ?? 'too large (over 7 KiB)' }); continue }
        parsed.items.push({ source: text(raw.uuid), content })
      }
      vaults.push(parsed)
    }
  }
  return { vaults }
}
