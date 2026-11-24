import { Inflate, strFromU8 } from 'fflate'

export const ARCHIVE_LIMITS = { entries: 3_000, packedBytes: 25_000_000, entryBytes: 20_000_000, totalBytes: 100_000_000, ratio: 200, pages: 500, columns: 77, cellChars: 10_000, lineChars: 200_000 }
export type Limits = typeof ARCHIVE_LIMITS

export type Entry = { path: string; method: number; at: number; size: number; crc: number }
export type Budget = { bytes: number; input: number }
export type Listed = { entries: Entry[]; skipped: string[] }

export class BadArchive extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

const SLICE = 8_192
const RATIO_FLOOR = 1_000_000
const UNSAFE = /(^|\/)\.\.(\/|$)/
const CONTROL = /[\u0000-\u001f\u007f]/
export const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g

const bad = (code: string, message: string) => new BadArchive(code, message)
const unreadable = () => bad('unreadable_archive', 'The archive cannot be read')

export function cleanPath(name: string): string | null {
  const p = name.replace(/\\/g, '/').normalize('NFKC').replace(INVISIBLE, '')
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p) || UNSAFE.test(p) || CONTROL.test(p)) throw bad('unsafe_path', 'The archive names a file outside itself')
  const parts = p.split('/').filter((s) => s !== '' && s !== '.')
  if (!parts.length || parts[0] === '__MACOSX' || parts.some((s) => s.startsWith('._')) || parts.at(-1) === '.DS_Store') return null
  return parts.join('/')
}

function view(data: Uint8Array) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const fits = (at: number, n: number) => at >= 0 && at + n <= data.length
  return {
    u16: (at: number) => {
      if (!fits(at, 2)) throw unreadable()
      return dv.getUint16(at, true)
    },
    u32: (at: number) => {
      if (!fits(at, 4)) throw unreadable()
      return dv.getUint32(at, true)
    },
  }
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[i] = c
  }
  return t
})()

function crcOf(crc: number, chunk: Uint8Array): number {
  let c = crc
  for (let i = 0; i < chunk.length; i++) c = CRC_TABLE[(c ^ chunk[i]!) & 255]! ^ (c >>> 8)
  return c
}

export function entriesOf(data: Uint8Array, limits: Limits = ARCHIVE_LIMITS): Listed {
  if (data.length > limits.packedBytes) throw bad('archive_too_large', 'The archive is too large to bring in at once')
  const { u16, u32 } = view(data)
  let end = -1
  for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 0xffff); at--) {
    if (u32(at) === 0x06054b50 && at + 22 + u16(at + 20) === data.length && u32(at + 16) + u32(at + 12) === at) {
      end = at
      break
    }
  }
  if (end < 0) throw unreadable()
  const count = u16(end + 10)
  const dirSize = u32(end + 12)
  const dirAt = u32(end + 16)
  if (count === 0xffff || dirSize === 0xffffffff || dirAt === 0xffffffff) throw bad('unsupported_archive', 'The archive is in a format that is not read here')
  if (count > limits.entries) throw bad('too_many_files', `The archive holds more than ${limits.entries} files`)
  const out: Entry[] = []
  const spans: { from: number; to: number }[] = []
  const seen = new Set<string>()
  const skipped: string[] = []
  let at = dirAt
  for (let i = 0; i < count; i++) {
    if (u32(at) !== 0x02014b50) throw unreadable()
    const flags = u16(at + 8)
    const method = u16(at + 10)
    const crc = u32(at + 16)
    const size = u32(at + 20)
    const nameLength = u16(at + 28)
    const next = at + 46 + nameLength + u16(at + 30) + u16(at + 32)
    const local = u32(at + 42)
    if (next > dirAt + dirSize) throw unreadable()
    const name = strFromU8(data.subarray(at + 46, at + 46 + nameLength), (flags & 0x800) === 0)
    at = next
    if (u32(local) !== 0x04034b50) throw unreadable()
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (start + size > dirAt) throw unreadable()
    spans.push({ from: local, to: start + size })
    if (name.endsWith('/')) continue
    const path = cleanPath(name)
    if (path === null) continue
    if (flags & 1) throw bad('encrypted_archive', 'The archive is locked with a password')
    if (method !== 0 && method !== 8) throw bad('unsupported_archive', 'The archive is in a format that is not read here')
    if (size > limits.entryBytes) throw bad('file_too_large', 'A file in the archive is too large')
    if (seen.has(path.toLowerCase())) {
      skipped.push(path)
      continue
    }
    seen.add(path.toLowerCase())
    out.push({ path, method, at: start, size, crc })
  }
  spans.sort((a, b) => a.from - b.from)
  for (let k = 1; k < spans.length; k++) if (spans[k]!.from < spans[k - 1]!.to) throw bad('overlapping_archive', 'Files in the archive share their bytes')
  return { entries: out, skipped }
}

export function inflate(data: Uint8Array, entry: Entry, budget: Budget, limits: Limits = ARCHIVE_LIMITS, keep = true): Uint8Array {
  budget.input += entry.size
  if (budget.input > limits.packedBytes) throw bad('archive_too_large', 'The archive takes more reading than one archive may')
  const chunks: Uint8Array[] = []
  let size = 0
  let crc = -1
  const take = (chunk: Uint8Array) => {
    size += chunk.length
    budget.bytes += chunk.length
    if (size > limits.entryBytes) throw bad('file_too_large', 'A file in the archive unpacks to more than can be brought in')
    if (budget.bytes > limits.totalBytes) throw bad('archive_too_large', 'The archive unpacks to more than can be brought in at once')
    if (size > RATIO_FLOOR && size > Math.max(entry.size, 1) * limits.ratio) throw bad('suspicious_archive', 'A file in the archive unpacks to far more than it takes up')
    crc = crcOf(crc, chunk)
    if (keep) chunks.push(chunk)
  }
  const end = entry.at + entry.size
  if (entry.method === 0) take(data.slice(entry.at, end))
  else {
    const inflater = new Inflate((chunk) => take(chunk))
    try {
      if (entry.size === 0) inflater.push(new Uint8Array(0), true)
      for (let at = entry.at; at < end; at += SLICE) inflater.push(data.subarray(at, Math.min(at + SLICE, end)), at + SLICE >= end)
    } catch (err) {
      if (err instanceof BadArchive) throw err
      throw unreadable()
    }
  }
  if (((crc ^ -1) >>> 0) !== entry.crc) throw bad('damaged_archive', 'A file in the archive is damaged')
  if (!keep) return new Uint8Array(0)
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

export const textOf = (bytes: Uint8Array) => strFromU8(bytes).replace(/^﻿/, '')

export type CsvLimits = { rows: number; columns: number; cellChars: number; lineChars: number }

export function parseCsv(text: string, limits: CsvLimits): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let line = 0
  let quoted = false
  const push = () => {
    row.push(cell)
    cell = ''
    if (row.length > limits.columns) throw bad('too_many_columns', `A table in the archive has more than ${limits.columns} columns`)
  }
  const close = () => {
    push()
    if (row.some((c) => c.trim() !== '')) {
      rows.push(row)
      if (rows.length > limits.rows) throw bad('too_many_pages', `A table in the archive has more than ${limits.rows - 1} rows`)
    }
    row = []
    line = 0
  }
  const add = (c: string) => {
    if (cell.length < limits.cellChars) cell += c
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (++line > limits.lineChars) throw bad('line_too_long', 'A table in the archive has a line that is too long')
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        add('"')
        i++
      } else if (c === '"') quoted = false
      else add(c)
    } else if (c === '"' && cell === '') quoted = true
    else if (c === ',') push()
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      close()
    } else add(c)
  }
  if (cell !== '' || row.length) close()
  return rows
}
