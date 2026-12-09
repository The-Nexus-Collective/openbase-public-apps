import type { Contents } from '../item'
import { ShareCryptoError, VaultCryptoError, openShareBytes, sealShareBytes } from './vault'

export const MAX_SHARE_PAYLOAD = 14_000
export const MAX_SHARE_BYTES = 10_240

export type ShareWebsite = { label: string; url: string }
export type ShareField = { label: string; value: string; concealed: boolean; kind?: string; id?: string }
export type ShareSection = { title: string; fields: ShareField[] }
export type ShareSnapshot = {
  v: 1
  kind: 'login' | 'note'
  type: string
  title: string
  username: string
  password: string
  websites: ShareWebsite[]
  sections: ShareSection[]
  notes: string
  totp?: string
}

const SNAPSHOT_KEYS = new Set(['v', 'kind', 'type', 'title', 'username', 'password', 'websites', 'sections', 'notes', 'totp'])
const WEBSITE_KEYS = new Set(['label', 'url'])
const SECTION_KEYS = new Set(['title', 'fields'])
const FIELD_KEYS = new Set(['label', 'value', 'concealed', 'kind', 'id'])

const isString = (v: unknown): v is string => typeof v === 'string'
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const onlyKeys = (v: Record<string, unknown>, allowed: Set<string>) => Object.keys(v).every((k) => allowed.has(k))
const isOtpField = (kind: string | undefined) => kind?.toLowerCase() === 'otp'

export function hasOneTimePassword(contents: Pick<Contents, 'totp' | 'sections'>): boolean {
  if (contents.totp.trim()) return true
  return contents.sections.some((section) => section.fields.some((field) => isOtpField(field.kind) && field.value.trim().length > 0))
}

export function buildShareSnapshot(contents: Contents, options: { includeTotp?: boolean } = {}): ShareSnapshot {
  const includeTotp = options.includeTotp === true
  const websites: ShareWebsite[] = [
    ...(contents.url ? [{ label: '', url: contents.url }] : []),
    ...contents.urls.filter((link) => link.url).map((link) => ({ label: link.label, url: link.url })),
  ]
  const sections: ShareSection[] = contents.sections
    .map((section) => ({
      title: section.title,
      fields: section.fields
        .filter((field) => field.value && field.kind !== 'signIn' && (includeTotp || !isOtpField(field.kind)))
        .map((field): ShareField => ({
          label: field.label,
          value: field.value,
          concealed: field.concealed,
          ...(field.kind !== undefined ? { kind: field.kind } : {}),
          ...(field.id !== undefined ? { id: field.id } : {}),
        })),
    }))
    .filter((section) => section.fields.length > 0)
  return {
    v: 1,
    kind: contents.kind,
    type: contents.type,
    title: contents.title,
    username: contents.username,
    password: contents.password,
    websites,
    sections,
    notes: contents.notes,
    ...(includeTotp && contents.totp ? { totp: contents.totp } : {}),
  }
}

function parseWebsite(value: unknown): ShareWebsite {
  if (!isRecord(value) || !onlyKeys(value, WEBSITE_KEYS) || !isString(value.label) || !isString(value.url)) {
    throw new ShareCryptoError()
  }
  return { label: value.label, url: value.url }
}

function parseField(value: unknown): ShareField {
  if (
    !isRecord(value)
    || !onlyKeys(value, FIELD_KEYS)
    || !isString(value.label)
    || !isString(value.value)
    || typeof value.concealed !== 'boolean'
    || (value.kind !== undefined && !isString(value.kind))
    || (value.id !== undefined && !isString(value.id))
  ) {
    throw new ShareCryptoError()
  }
  return {
    label: value.label,
    value: value.value,
    concealed: value.concealed,
    ...(value.kind !== undefined ? { kind: value.kind } : {}),
    ...(value.id !== undefined ? { id: value.id } : {}),
  }
}

function parseSection(value: unknown): ShareSection {
  if (!isRecord(value) || !onlyKeys(value, SECTION_KEYS) || !isString(value.title) || !Array.isArray(value.fields)) {
    throw new ShareCryptoError()
  }
  return { title: value.title, fields: value.fields.map(parseField) }
}

export function parseShareSnapshot(data: unknown): ShareSnapshot {
  if (
    !isRecord(data)
    || !onlyKeys(data, SNAPSHOT_KEYS)
    || data.v !== 1
    || (data.kind !== 'login' && data.kind !== 'note')
    || !isString(data.type)
    || !isString(data.title)
    || !isString(data.username)
    || !isString(data.password)
    || !isString(data.notes)
    || (data.totp !== undefined && !isString(data.totp))
    || !Array.isArray(data.websites)
    || !Array.isArray(data.sections)
  ) {
    throw new ShareCryptoError()
  }
  return {
    v: 1,
    kind: data.kind,
    type: data.type,
    title: data.title,
    username: data.username,
    password: data.password,
    websites: data.websites.map(parseWebsite),
    sections: data.sections.map(parseSection),
    notes: data.notes,
    ...(data.totp !== undefined ? { totp: data.totp } : {}),
  }
}

export async function sealShare(snapshot: ShareSnapshot, keyId: string): Promise<{ payload: string; fragment: string }> {
  const plain = new TextEncoder().encode(JSON.stringify(snapshot))
  try {
    const { envelope, fragment } = await sealShareBytes(plain, keyId, MAX_SHARE_BYTES)
    const payload = JSON.stringify(envelope)
    if (payload.length > MAX_SHARE_PAYLOAD) throw new VaultCryptoError('Item is too large')
    return { payload, fragment }
  } finally {
    plain.fill(0)
  }
}

export function openShare(payload: string, fragment: string, keyId: string): ShareSnapshot {
  let plain: Uint8Array | undefined
  try {
    if (!isString(payload) || !payload || payload.length > MAX_SHARE_PAYLOAD) throw new ShareCryptoError()
    const envelope: unknown = JSON.parse(payload)
    plain = openShareBytes(envelope, fragment, keyId, MAX_SHARE_BYTES)
    const decoded: unknown = JSON.parse(new TextDecoder().decode(plain))
    return parseShareSnapshot(decoded)
  } catch {
    throw new ShareCryptoError()
  } finally {
    plain?.fill(0)
  }
}

export { ShareCryptoError, SHARE_CRYPTO_ERROR } from './vault'
