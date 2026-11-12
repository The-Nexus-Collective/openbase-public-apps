import qr from 'qrcode/lib/core/qrcode.js'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (const x of bytes) {
    a = (a + x) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function u32(n: number): number[] {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const head = new Uint8Array([...type].map((c) => c.charCodeAt(0)))
  const body = new Uint8Array(head.length + data.length)
  body.set(head)
  body.set(data, head.length)
  return new Uint8Array([...u32(data.length), ...body, ...u32(crc32(body))])
}

/** A zlib stream of stored (uncompressed) blocks: no compressor needed, and a QR code is small. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const parts: number[] = [0x78, 0x01]
  for (let i = 0; i < raw.length || i === 0; i += 65_535) {
    const block = raw.subarray(i, Math.min(raw.length, i + 65_535))
    const last = i + 65_535 >= raw.length ? 1 : 0
    parts.push(last, block.length & 255, block.length >>> 8, ~block.length & 255, (~block.length >>> 8) & 255, ...block)
    if (last) break
  }
  parts.push(...u32(adler32(raw)))
  return new Uint8Array(parts)
}

/** The code as a black-on-white QR PNG, `scale` pixels per module with the standard quiet zone. */
export function qrPng(text: string, scale = 8): Uint8Array {
  const { size, data } = qr.create(text, { errorCorrectionLevel: 'M' }).modules
  const quiet = 4
  const px = (size + quiet * 2) * scale
  const rowBytes = Math.ceil(px / 8)
  const raw = new Uint8Array((rowBytes + 1) * px)
  for (let y = 0; y < px; y++) {
    const my = Math.floor(y / scale) - quiet
    const row = y * (rowBytes + 1)
    for (let x = 0; x < px; x++) {
      const mx = Math.floor(x / scale) - quiet
      const dark = my >= 0 && my < size && mx >= 0 && mx < size && data[my * size + mx] === 1
      if (dark) continue
      const i = row + 1 + (x >> 3)
      raw[i] = (raw[i] ?? 0) | (0x80 >> (x & 7))
    }
  }
  const ihdr = new Uint8Array([...u32(px), ...u32(px), 1, 0, 0, 0, 0])
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlibStored(raw)), chunk('IEND', new Uint8Array())]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

function icsText(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

function icsTime(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** Lines of at most 75 octets, continued with a space, as RFC 5545 asks. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line)
  if (bytes.length <= 75) return line
  const out: string[] = []
  let current = ''
  let length = 0
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length
    if (length + n > (out.length ? 74 : 75)) {
      out.push(current)
      current = ''
      length = 0
    }
    current += ch
    length += n
  }
  out.push(current)
  return out.join('\r\n ')
}

export type IcsInput = { uid: string; title: string; startsAt: string; endsAt: string | null; location: string | null; description: string; url: string | null; cancelled?: boolean }

export function ics(e: IcsInput): Uint8Array {
  const end = e.endsAt ?? new Date(new Date(e.startsAt).getTime() + 2 * 3_600_000).toISOString()
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Openbase.one//OpenEvents//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${e.cancelled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${e.uid}`,
    `DTSTAMP:${icsTime(new Date().toISOString())}`,
    `DTSTART:${icsTime(e.startsAt)}`,
    `DTEND:${icsTime(end)}`,
    `SUMMARY:${icsText(e.title)}`,
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    `DESCRIPTION:${icsText(e.description)}`,
    ...(e.url ? [`URL:${e.url}`] : []),
    `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return new TextEncoder().encode(`${lines.map(fold).join('\r\n')}\r\n`)
}
