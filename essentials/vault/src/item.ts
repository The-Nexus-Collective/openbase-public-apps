export type FillRule = 'domain' | 'host' | 'never'
export type Field = { label: string; value: string; concealed: boolean; kind?: string; id?: string; expiryAlert?: boolean }
export type ItemSection = { title: string; fields: Field[] }
export type Passkey = { v: number; rpId: string; credentialId: string; userHandle: string; userName: string; userDisplayName: string; algorithm: number; privateKey: string; created: number }
export type Contents = {
  title: string
  kind: 'login' | 'note'
  username: string
  password: string
  url: string
  urlMatch?: FillRule
  notes: string
  favorite: boolean
  type: string
  urls: Array<{ label: string; url: string; match?: FillRule }>
  totp: string
  tags: string[]
  sections: ItemSection[]
  passkey?: Passkey
  archived?: true
  ignoredAlerts?: string[]
}
export const EMPTY: Contents = { title: '', kind: 'login', username: '', password: '', url: '', notes: '', favorite: false, type: '', urls: [], totp: '', tags: [], sections: [] }
export const MAX_ITEM_TEXT = 7168

const isString = (v: unknown): v is string => typeof v === 'string'
const isList = <T>(v: unknown, item: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(item)
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isLink = (v: unknown): v is Contents['urls'][number] => isRecord(v) && isString(v.label) && isString(v.url)
const isField = (v: unknown): v is Field => isRecord(v) && isString(v.label) && isString(v.value) && typeof v.concealed === 'boolean'
  && (v.kind === undefined || isString(v.kind)) && (v.id === undefined || isString(v.id))
const isSection = (v: unknown): v is ItemSection => isRecord(v) && isString(v.title) && isList(v.fields, isField)
const isInteger = (v: unknown): v is number => Number.isSafeInteger(v)
const isBase64url = (v: unknown): v is string => isString(v) && /^[A-Za-z0-9_-]+$/.test(v)
const isPasskey = (v: unknown): v is Passkey => isRecord(v) && isInteger(v.v) && v.v >= 1 && isString(v.rpId) && v.rpId !== ''
  && isBase64url(v.credentialId) && isBase64url(v.userHandle) && isString(v.userName) && isString(v.userDisplayName)
  && isInteger(v.algorithm) && isBase64url(v.privateKey) && isInteger(v.created) && v.created >= 0

export function parseContents(data: unknown): Contents {
  const valid = isRecord(data)
    && isString(data.title) && (data.kind === 'login' || data.kind === 'note')
    && ['username', 'password', 'url', 'notes'].every((k) => isString(data[k]))
    && (data.type === undefined || isString(data.type))
    && (data.totp === undefined || isString(data.totp))
    && (data.urls === undefined || isList(data.urls, isLink))
    && (data.tags === undefined || isList(data.tags, isString))
    && (data.sections === undefined || isList(data.sections, isSection))
    && (data.passkey === undefined || (data.kind === 'login' && isPasskey(data.passkey)))
  if (!valid) throw new Error('An encrypted item has an unsupported format')
  const { archived, ignoredAlerts, ...rest } = data as Partial<Contents>
  const ignored = withIgnored([], Array.isArray(ignoredAlerts) ? ignoredAlerts.filter(isString) : [], true)
  return { ...EMPTY, ...rest, favorite: data.favorite === true, ...(archived === true ? { archived } : {}), ...(ignored.length ? { ignoredAlerts: ignored } : {}) }
}

export function withArchived(contents: Contents, archived: boolean): Contents {
  const { archived: _, ...rest } = contents
  return archived ? { ...rest, archived: true } : rest
}

function withIgnored(ignored: string[], alerts: string[], ignore: boolean): string[] {
  const next = ignore ? [...ignored, ...alerts.filter(Boolean)] : ignored.filter((alert) => !alerts.includes(alert))
  return [...new Set(next)].sort()
}

export function withIgnoredAlerts(contents: Contents, alerts: string[], ignore: boolean): Contents {
  const { ignoredAlerts, ...rest } = contents
  const next = withIgnored(ignoredAlerts ?? [], alerts, ignore)
  return next.length ? { ...rest, ignoredAlerts: next } : rest
}

export function withoutPasskey(contents: Contents): Contents {
  const { passkey: _, ...rest } = contents
  return rest
}

export function readContents(open: () => Uint8Array): Contents | null {
  let bytes: Uint8Array | undefined
  try {
    bytes = open()
    return parseContents(JSON.parse(new TextDecoder().decode(bytes)))
  } catch { return null } finally { bytes?.fill(0) }
}
