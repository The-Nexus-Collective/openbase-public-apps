/** The little DER (ASN.1) the signing certificate and the CMS signature need: writing and walking. */

export const OID = {
  rsaEncryption: '1.2.840.113549.1.1.1',
  sha256WithRSA: '1.2.840.113549.1.1.11',
  sha256: '2.16.840.1.101.3.4.2.1',
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  organizationalUnit: '2.5.4.11',
  subjectKeyIdentifier: '2.5.29.14',
  keyUsage: '2.5.29.15',
  basicConstraints: '2.5.29.19',
} as const

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function length(n: number): Uint8Array {
  if (n < 0x80) return new Uint8Array([n])
  const bytes: number[] = []
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff)
  return new Uint8Array([0x80 | bytes.length, ...bytes])
}

export function tlv(tag: number, ...content: Uint8Array[]): Uint8Array {
  const body = concat(content)
  return concat([new Uint8Array([tag]), length(body.length), body])
}

export const seq = (...content: Uint8Array[]) => tlv(0x30, ...content)
export const set = (...content: Uint8Array[]) => tlv(0x31, ...content)

function compare(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!
  return a.length - b.length
}

/** A SET OF in DER order: its elements sorted by their encoding. */
export const setOf = (items: Uint8Array[]) => tlv(0x31, ...[...items].sort(compare))
/** A constructed context-specific tag, `[n]`. */
export const ctx = (n: number, ...content: Uint8Array[]) => tlv(0xa0 + n, ...content)
export const nul = () => new Uint8Array([0x05, 0x00])
export const bool = (v: boolean) => new Uint8Array([0x01, 0x01, v ? 0xff : 0x00])
export const octets = (bytes: Uint8Array) => tlv(0x04, bytes)
export const bits = (bytes: Uint8Array, unused = 0) => tlv(0x03, new Uint8Array([unused]), bytes)
export const utf8 = (s: string) => tlv(0x0c, new TextEncoder().encode(s))

/** A non-negative INTEGER from big-endian bytes or a small number. */
export function int(value: Uint8Array | number): Uint8Array {
  let bytes: number[]
  if (typeof value === 'number') {
    bytes = []
    for (let v = value; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff)
    if (!bytes.length) bytes = [0]
  } else {
    bytes = [...value]
    while (bytes.length > 1 && bytes[0] === 0) bytes.shift()
  }
  if (bytes[0]! & 0x80) bytes.unshift(0)
  return tlv(0x02, new Uint8Array(bytes))
}

export function oid(dotted: string): Uint8Array {
  const parts = dotted.split('.').map(Number)
  const out: number[] = [parts[0]! * 40 + parts[1]!]
  for (const p of parts.slice(2)) {
    const chunk: number[] = [p & 0x7f]
    for (let v = Math.floor(p / 128); v > 0; v = Math.floor(v / 128)) chunk.unshift((v & 0x7f) | 0x80)
    out.push(...chunk)
  }
  return tlv(0x06, new Uint8Array(out))
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** UTCTime until 2049, GeneralizedTime after, as X.509 asks. */
export function time(d: Date): Uint8Array {
  const y = d.getUTCFullYear()
  const rest = `${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  return y < 2050 ? tlv(0x17, new TextEncoder().encode(`${pad(y % 100)}${rest}`)) : tlv(0x18, new TextEncoder().encode(`${y}${rest}`))
}

// ---------------------------------------------------------------------------

export type Node = { tag: number; start: number; header: number; end: number }

export class DerError extends Error {}

export function read(buf: Uint8Array, at = 0): Node {
  if (at + 2 > buf.length) throw new DerError('truncated')
  const tag = buf[at]!
  let n = buf[at + 1]!
  let header = 2
  if (n & 0x80) {
    const count = n & 0x7f
    if (count < 1 || count > 4 || at + 2 + count > buf.length) throw new DerError('bad length')
    n = 0
    for (let i = 0; i < count; i++) n = n * 256 + buf[at + 2 + i]!
    header += count
  }
  const end = at + header + n
  if (end > buf.length) throw new DerError('truncated')
  return { tag, start: at, header, end }
}

export function children(buf: Uint8Array, node: Node): Node[] {
  const out: Node[] = []
  for (let at = node.start + node.header; at < node.end; ) {
    const child = read(buf, at)
    out.push(child)
    at = child.end
  }
  return out
}

export const content = (buf: Uint8Array, node: Node) => buf.subarray(node.start + node.header, node.end)
export const whole = (buf: Uint8Array, node: Node) => buf.subarray(node.start, node.end)

export function readOid(buf: Uint8Array, node: Node): string {
  const b = content(buf, node)
  if (!b.length) return ''
  const out = [Math.floor(b[0]! / 40), b[0]! % 40]
  let v = 0
  for (const byte of b.subarray(1)) {
    v = v * 128 + (byte & 0x7f)
    if (!(byte & 0x80)) {
      out.push(v)
      v = 0
    }
  }
  return out.join('.')
}

export function readTime(buf: Uint8Array, node: Node): Date | null {
  const s = new TextDecoder().decode(content(buf, node))
  const m = node.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s) : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s)
  if (!m) return null
  let y = Number(m[1])
  if (node.tag === 0x17) y += y < 50 ? 2000 : 1900
  return new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])))
}
