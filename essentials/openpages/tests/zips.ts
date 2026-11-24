import { zipSync } from 'fflate'

export function lyingZip(files: Record<string, Uint8Array>, claimed = 100): Uint8Array {
  const zip = zipSync(files, { level: 9 })
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  for (let at = 0; at + 4 <= zip.length; at++) {
    const sig = dv.getUint32(at, true)
    if (sig === 0x04034b50) dv.setUint32(at + 22, claimed, true)
    if (sig === 0x02014b50) dv.setUint32(at + 24, claimed, true)
  }
  return zip
}

export type HandEntry = { name: string; method: number; blob: number; flags?: number; crc?: number }

export function handZip(blobs: Uint8Array[], entries: HandEntry[], comment = new Uint8Array(0)): Uint8Array {
  const parts: Uint8Array[] = []
  const locals: number[] = []
  let off = 0
  for (const b of blobs) {
    const h = new Uint8Array(30)
    const dv = new DataView(h.buffer)
    dv.setUint32(0, 0x04034b50, true)
    dv.setUint16(8, 8, true)
    dv.setUint32(18, b.length, true)
    locals.push(off)
    parts.push(h, b)
    off += 30 + b.length
  }
  const dirAt = off
  for (const e of entries) {
    const n = new TextEncoder().encode(e.name)
    const h = new Uint8Array(46)
    const dv = new DataView(h.buffer)
    dv.setUint32(0, 0x02014b50, true)
    dv.setUint16(8, e.flags ?? 0, true)
    dv.setUint16(10, e.method, true)
    dv.setUint32(16, e.crc ?? 0, true)
    dv.setUint32(20, blobs[e.blob]!.length, true)
    dv.setUint16(28, n.length, true)
    dv.setUint32(42, locals[e.blob]!, true)
    parts.push(h, n)
    off += 46 + n.length
  }
  const end = new Uint8Array(22)
  const dv = new DataView(end.buffer)
  dv.setUint32(0, 0x06054b50, true)
  dv.setUint16(8, entries.length, true)
  dv.setUint16(10, entries.length, true)
  dv.setUint32(12, off - dirAt, true)
  dv.setUint32(16, dirAt, true)
  dv.setUint16(20, comment.length, true)
  parts.push(end, comment)
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function emptyStoredBlocks(bytes: number): Uint8Array {
  const n = Math.floor(bytes / 5)
  const blob = new Uint8Array(n * 5 + 5)
  for (let i = 0; i <= n; i++) {
    blob[i * 5] = i === n ? 1 : 0
    blob[i * 5 + 3] = 0xff
    blob[i * 5 + 4] = 0xff
  }
  return blob
}
