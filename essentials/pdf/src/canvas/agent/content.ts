/**
 * PDF content streams as operations with the byte ranges they were read
 * from, so an edit rewrites one operation and leaves every other byte of the
 * stream as it was.
 */

export type PdfName = { name: string }
export type PdfString = { bytes: Uint8Array; hex: boolean }
export type PdfDict = { dict: Map<string, Operand> }
export type Operand = number | boolean | null | PdfName | PdfString | PdfDict | Operand[]
export type Op = { op: string; operands: Operand[]; start: number; end: number }

const WHITE = new Set([0, 9, 10, 12, 13, 32])
const DELIMITER = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)))
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/

const isRegular = (b: number) => !WHITE.has(b) && !DELIMITER.has(b)

export const isName = (o: Operand | undefined): o is PdfName => typeof o === 'object' && o !== null && !Array.isArray(o) && 'name' in o
export const isString = (o: Operand | undefined): o is PdfString => typeof o === 'object' && o !== null && !Array.isArray(o) && 'bytes' in o
export const isNumber = (o: Operand | undefined): o is number => typeof o === 'number' && Number.isFinite(o)

/** Reads a content stream; damaged parts are skipped, as viewers do. */
export function parseContent(bytes: Uint8Array): Op[] {
  const ops: Op[] = []
  let i = 0
  const n = bytes.length
  // Containers being read: arrays and dictionaries hold their items until they close.
  const stack: Array<{ kind: 'array' | 'dict'; items: Operand[] }> = []
  let operands: Operand[] = []
  let start = -1

  const push = (value: Operand, at: number) => {
    if (start < 0) start = at
    const top = stack[stack.length - 1]
    if (top) top.items.push(value)
    else operands.push(value)
  }

  while (i < n) {
    const b = bytes[i]!
    if (WHITE.has(b)) {
      i++
      continue
    }
    if (b === 0x25) {
      while (i < n && bytes[i] !== 10 && bytes[i] !== 13) i++
      continue
    }
    const at = i
    if (b === 0x2f) {
      i++
      let name = ''
      while (i < n && isRegular(bytes[i]!)) {
        if (bytes[i] === 0x23 && i + 2 < n) {
          const code = parseInt(String.fromCharCode(bytes[i + 1]!, bytes[i + 2]!), 16)
          if (!Number.isNaN(code)) {
            name += String.fromCharCode(code)
            i += 3
            continue
          }
        }
        name += String.fromCharCode(bytes[i]!)
        i++
      }
      push({ name }, at)
      continue
    }
    if (b === 0x28) {
      const [str, next] = literal(bytes, i)
      i = next
      push({ bytes: str, hex: false }, at)
      continue
    }
    if (b === 0x3c) {
      if (bytes[i + 1] === 0x3c) {
        if (start < 0) start = at
        stack.push({ kind: 'dict', items: [] })
        i += 2
        continue
      }
      const [str, next] = hexString(bytes, i)
      i = next
      push({ bytes: str, hex: true }, at)
      continue
    }
    if (b === 0x3e) {
      i += bytes[i + 1] === 0x3e ? 2 : 1
      const top = stack.pop()
      if (top?.kind === 'dict') {
        const dict = new Map<string, Operand>()
        for (let k = 0; k + 1 < top.items.length; k += 2) {
          const key = top.items[k]
          if (isName(key)) dict.set(key.name, top.items[k + 1]!)
        }
        push({ dict }, at)
      }
      continue
    }
    if (b === 0x5b) {
      if (start < 0) start = at
      stack.push({ kind: 'array', items: [] })
      i++
      continue
    }
    if (b === 0x5d) {
      i++
      const top = stack.pop()
      if (top?.kind === 'array') push(top.items, at)
      continue
    }
    if (b === 0x7b || b === 0x7d || b === 0x29) {
      i++
      continue
    }
    let word = ''
    while (i < n && isRegular(bytes[i]!)) word += String.fromCharCode(bytes[i++]!)
    if (NUMBER.test(word)) {
      push(Number(word), at)
      continue
    }
    if (word === 'true' || word === 'false') {
      push(word === 'true', at)
      continue
    }
    if (word === 'null') {
      push(null, at)
      continue
    }
    stack.length = 0
    if (word === 'BI') {
      i = inlineImageEnd(bytes, i)
      ops.push({ op: 'BI', operands: [], start: start < 0 ? at : start, end: i })
    } else {
      ops.push({ op: word, operands, start: start < 0 ? at : start, end: i })
    }
    operands = []
    start = -1
  }
  return ops
}

function literal(bytes: Uint8Array, from: number): [Uint8Array, number] {
  const out: number[] = []
  let depth = 1
  let i = from + 1
  while (i < bytes.length) {
    const b = bytes[i]!
    if (b === 0x5c) {
      const e = bytes[i + 1]
      i += 2
      if (e === undefined) break
      const simple: Record<number, number> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12, 0x28: 0x28, 0x29: 0x29, 0x5c: 0x5c }
      if (e in simple) out.push(simple[e]!)
      else if (e >= 0x30 && e <= 0x37) {
        let code = e - 0x30
        for (let k = 0; k < 2 && bytes[i]! >= 0x30 && bytes[i]! <= 0x37; k++) code = code * 8 + (bytes[i++]! - 0x30)
        out.push(code & 0xff)
      } else if (e === 13) {
        if (bytes[i] === 10) i++
      } else if (e !== 10) out.push(e)
      continue
    }
    if (b === 0x28) depth++
    if (b === 0x29 && --depth === 0) return [Uint8Array.from(out), i + 1]
    out.push(b)
    i++
  }
  return [Uint8Array.from(out), i]
}

function hexString(bytes: Uint8Array, from: number): [Uint8Array, number] {
  let digits = ''
  let i = from + 1
  while (i < bytes.length && bytes[i] !== 0x3e) {
    const c = String.fromCharCode(bytes[i]!)
    if (/[0-9a-fA-F]/.test(c)) digits += c
    i++
  }
  if (digits.length % 2) digits += '0'
  const out = new Uint8Array(digits.length / 2)
  for (let k = 0; k < out.length; k++) out[k] = parseInt(digits.slice(k * 2, k * 2 + 2), 16)
  return [out, i + 1]
}

/** After `BI`: the end of the inline image, past its `EI`. */
function inlineImageEnd(bytes: Uint8Array, from: number): number {
  let i = from
  while (i + 1 < bytes.length && !(bytes[i] === 0x49 && bytes[i + 1] === 0x44 && WHITE.has(bytes[i - 1] ?? 32) && WHITE.has(bytes[i + 2] ?? 32))) i++
  i += 3
  while (i + 1 < bytes.length) {
    if (WHITE.has(bytes[i - 1] ?? 32) && bytes[i] === 0x45 && bytes[i + 1] === 0x49 && (i + 2 >= bytes.length || WHITE.has(bytes[i + 2]!))) return i + 2
    i++
  }
  return bytes.length
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '0'
  const s = Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
  return s === '-0' ? '0' : s
}

export const hex = (bytes: Uint8Array): string => `<${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}>`

export function serialize(o: Operand): string {
  if (typeof o === 'number') return formatNumber(o)
  if (typeof o === 'boolean') return String(o)
  if (o === null) return 'null'
  if (Array.isArray(o)) return `[${o.map(serialize).join(' ')}]`
  if (isName(o)) return `/${[...o.name].map((c) => (isRegular(c.charCodeAt(0)) && c !== '#' && c.charCodeAt(0) > 32 && c.charCodeAt(0) < 127 ? c : `#${c.charCodeAt(0).toString(16).padStart(2, '0')}`)).join('')}`
  if (isString(o)) return hex(o.bytes)
  return `<<${[...o.dict].map(([k, v]) => `${serialize({ name: k })} ${serialize(v)}`).join(' ')}>>`
}

export const latin1 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return s
}

export const fromLatin1 = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff)

/** The stream with each range replaced, ranges not overlapping. */
export function splice(bytes: Uint8Array, edits: ReadonlyArray<{ start: number; end: number; text: string }>): Uint8Array {
  const sorted = [...edits].sort((a, b) => a.start - b.start)
  const parts: Uint8Array[] = []
  let at = 0
  for (const e of sorted) {
    parts.push(bytes.subarray(at, e.start), fromLatin1(e.text))
    at = e.end
  }
  parts.push(bytes.subarray(at))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
