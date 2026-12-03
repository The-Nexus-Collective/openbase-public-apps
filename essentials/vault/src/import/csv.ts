import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { EMPTY, MAX_ITEM_TEXT, type Contents, type Field } from '../item'
import type { ParsedItem, ParsedVault } from './onepux'
import type { T } from '../strings'

type Column = 'title' | 'url' | 'username' | 'email' | 'password' | 'otp' | 'notes' | 'favorite' | 'archived' | 'tags' | 'folder' | 'type' | 'fields' | 'ignored' | 'other'
export type CsvReasons = { archived: string; tooLarge: string }

export class UnknownCsvError extends Error {}

const COLUMNS: Record<string, Column> = {}
const name = (column: Column, keys: string[]) => keys.forEach((k) => { COLUMNS[k] = column })
name('title', ['title', 'name', 'itemname'])
name('url', ['url', 'urls', 'website', 'websites', 'loginuri', 'loginuris', 'uri', 'loginurl', 'weburl', 'site'])
name('username', ['username', 'user', 'login', 'loginusername', 'loginname'])
name('email', ['email', 'emailaddress'])
name('password', ['password', 'loginpassword', 'pass'])
name('otp', ['otpauth', 'otp', 'totp', 'logintotp', 'onetimepassword', '2fa'])
name('notes', ['notes', 'note', 'comments', 'comment', 'extra'])
name('favorite', ['favorite', 'favourite', 'fav', 'starred'])
name('archived', ['archived'])
name('tags', ['tags', 'tag', 'labels', 'collections'])
name('folder', ['folder', 'grouping', 'group'])
name('type', ['type'])
name('fields', ['fields'])
name('ignored', ['httprealm', 'formactionorigin', 'guid', 'id', 'uuid', 'reprompt', 'timecreated', 'timelastused', 'timepasswordchanged', 'created', 'modified', 'lastmodified', 'lastused'])
const APPLE = ['notes', 'otpauth', 'password', 'title', 'url', 'username']

const key = (text: string) => [...text].filter((c) => /[\p{L}\p{N}]/u.test(c)).join('').toLowerCase()
const field = (label: string, value: string, concealed = false): Field => ({ label, value, concealed })
const yes = (value: string) => ['1', 'true', 'yes', 'y', 'x'].includes(key(value))

export function csvRows(text: string): string[][] {
  if (text.startsWith('﻿')) text = text.slice(1)
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

function columns(headers: string[]): Column[] {
  const taken = new Set<Column>()
  return headers.map((h) => {
    const found = COLUMNS[key(h)] ?? 'other'
    if (found === 'ignored' || found === 'other' || !taken.has(found)) { taken.add(found); return found }
    return 'other'
  })
}

function sourceName(headers: string[]): string {
  const keys = headers.map(key)
  if (keys.some((k) => k === 'loginuri' || k === 'loginusername')) return 'Bitwarden'
  return JSON.stringify([...keys].sort()) === JSON.stringify(APPLE) ? 'Apple Passwords' : 'CSV'
}

function host(url: string): string {
  for (const candidate of [url, `https://${url}`]) {
    try { return new URL(candidate).hostname } catch { continue }
  }
  return ''
}

function custom(value: string, t?: T): Field[] {
  return value.split('\n').map((line) => line.replace(/\r$/, '')).filter((line) => line.trim()).map((line) => {
    const at = line.indexOf(': ')
    return at < 0 ? field(t?.('importField') ?? 'Field', line) : field(line.slice(0, at).trim(), line.slice(at + 2))
  })
}

function item(headers: string[], cols: Column[], row: string[], splitUris: boolean, t?: T): Contents {
  const content: Contents = { ...EMPTY, urls: [], tags: [], sections: [] }
  let email = '', note = false
  const urls: string[] = [], fields: Field[] = [], others: Field[] = []
  cols.forEach((column, i) => {
    const value = row[i] ?? ''
    if (!value.trim()) return
    switch (column) {
      case 'title': content.title = value.trim(); break
      case 'url': urls.push(...value.split(splitUris ? /[\n,]/ : /\n/).map((u) => u.trim()).filter(Boolean)); break
      case 'username': content.username = value; break
      case 'email': email = value; break
      case 'password': content.password = value; break
      case 'otp': content.totp = value.trim(); break
      case 'notes': content.notes = value; break
      case 'favorite': content.favorite = yes(value); break
      case 'archived': if (yes(value)) content.archived = true; else delete content.archived; break
      case 'tags': content.tags.push(...value.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean)); break
      case 'folder': content.tags.push(value.trim().replaceAll('\\', '/')); break
      case 'type': note = ['note', 'securenote'].includes(key(value)); break
      case 'fields': fields.push(...custom(value, t)); break
      case 'other': others.push(field(headers[i]!.trim(), value)); break
    }
  })
  if (!content.username) content.username = email
  else if (email) others.unshift(field('email', email))
  content.url = urls[0] ?? ''
  content.urls = urls.slice(1).map((url) => ({ label: '', url }))
  content.tags = [...new Set(content.tags)]
  const login = !note && [content.username, content.password, content.url, content.totp].some(Boolean)
  content.kind = login ? 'login' : 'note'
  content.type = login ? 'Login' : 'Secure Note'
  if (!content.title) content.title = host(content.url) || content.username || (t?.('importUntitled') ?? 'Untitled')
  for (const [title, list] of [[t?.('importCustomFields') ?? 'Custom fields', fields], [t?.('importOtherFields') ?? 'Other fields', others]] as const) {
    if (list.length) content.sections.push({ title, fields: list })
  }
  return content
}

export function parseCsv(bytes: Uint8Array, options: { includeArchived: boolean; reasons: CsvReasons; t?: T }): { vaults: ParsedVault[] } {
  let text: string
  try { text = new TextDecoder().decode(bytes) } finally { bytes.fill(0) }
  const lines = csvRows(text).filter((row) => row.some((cell) => cell.trim()))
  const headers = lines.shift()
  if (!headers) throw new UnknownCsvError()
  const cols = columns(headers)
  if (!cols.some((c) => c === 'url' || c === 'username' || c === 'password' || c === 'otp')) throw new UnknownCsvError()
  const splitUris = headers.some((h) => key(h) === 'loginuri')
  const vault: ParsedVault = { name: sourceName(headers), shared: false, personal: true, items: [], skipped: [] }
  const seen = new Map<string, number>()
  for (const row of lines) {
    const content = item(headers, cols, row, splitUris, options.t)
    if (content.archived && !options.includeArchived) { vault.skipped.push({ title: content.title, reason: options.reasons.archived }); continue }
    if (new TextEncoder().encode(JSON.stringify(content)).length > MAX_ITEM_TEXT) { vault.skipped.push({ title: content.title, reason: options.reasons.tooLarge }); continue }
    const digest = bytesToHex(sha256(new TextEncoder().encode(row.join('\u001f'))))
    const count = seen.get(digest) ?? 0
    seen.set(digest, count + 1)
    vault.items.push({ source: `csv:${digest}:${count}`, content } satisfies ParsedItem)
  }
  return { vaults: [vault] }
}
