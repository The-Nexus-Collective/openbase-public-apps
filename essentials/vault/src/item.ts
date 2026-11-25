export type Field = { label: string; value: string; concealed: boolean; kind?: string; id?: string }
export type ItemSection = { title: string; fields: Field[] }
export type Contents = {
  title: string
  kind: 'login' | 'note'
  username: string
  password: string
  url: string
  notes: string
  favorite: boolean
  type: string
  urls: Array<{ label: string; url: string }>
  totp: string
  tags: string[]
  sections: ItemSection[]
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

export function parseContents(data: unknown): Contents {
  const valid = isRecord(data)
    && isString(data.title) && (data.kind === 'login' || data.kind === 'note')
    && ['username', 'password', 'url', 'notes'].every((k) => isString(data[k]))
    && (data.type === undefined || isString(data.type))
    && (data.totp === undefined || isString(data.totp))
    && (data.urls === undefined || isList(data.urls, isLink))
    && (data.tags === undefined || isList(data.tags, isString))
    && (data.sections === undefined || isList(data.sections, isSection))
  if (!valid) throw new Error('An encrypted item has an unsupported format')
  return { ...EMPTY, ...(data as Partial<Contents>), favorite: data.favorite === true }
}

export function readContents(open: () => Uint8Array): Contents | null {
  let bytes: Uint8Array | undefined
  try {
    bytes = open()
    return parseContents(JSON.parse(new TextDecoder().decode(bytes)))
  } catch { return null } finally { bytes?.fill(0) }
}
