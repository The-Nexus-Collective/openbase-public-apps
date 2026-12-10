export type ZipParts = { parts: Uint8Array[]; left: string[] }
export type PartLimits = { partBytes: number; entryBytes: number; entries: number }

export const PART_LIMITS: PartLimits = { partBytes: 24_000_000, entryBytes: 20_000_000, entries: 3_000 }

type Listed = { record: Uint8Array; local: number; end: number; size: number; name: string }

const END_RECORD = 0x06054b50
const DIRECTORY_RECORD = 0x02014b50

function listed(zip: Uint8Array): Listed[] | null {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let end = -1
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === END_RECORD) {
      end = at
      break
    }
  }
  if (end < 0) return null
  const count = view.getUint16(end + 10, true)
  const dirAt = view.getUint32(end + 16, true)
  if (count === 0xffff || dirAt === 0xffffffff) return null
  const out: Listed[] = []
  let at = dirAt
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || view.getUint32(at, true) !== DIRECTORY_RECORD) return null
    const next = at + 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + view.getUint16(at + 28, true)))
    out.push({ record: zip.slice(at, next), local: view.getUint32(at + 42, true), end: 0, size: view.getUint32(at + 24, true), name })
    at = next
  }
  const starts = [...out].sort((a, b) => a.local - b.local)
  starts.forEach((e, i) => (e.end = starts[i + 1]?.local ?? dirAt))
  return out
}

function packed(zip: Uint8Array, entries: Listed[]): Uint8Array {
  const body = entries.reduce((n, e) => n + e.end - e.local, 0)
  const directory = entries.reduce((n, e) => n + e.record.length, 0)
  const out = new Uint8Array(body + directory + 22)
  const view = new DataView(out.buffer)
  let at = 0
  const offsets = entries.map((e) => {
    out.set(zip.subarray(e.local, e.end), at)
    at += e.end - e.local
    return at - (e.end - e.local)
  })
  entries.forEach((e, i) => {
    out.set(e.record, at)
    view.setUint32(at + 42, offsets[i]!, true)
    at += e.record.length
  })
  view.setUint32(at, END_RECORD, true)
  view.setUint16(at + 8, entries.length, true)
  view.setUint16(at + 10, entries.length, true)
  view.setUint32(at + 12, directory, true)
  view.setUint32(at + 16, body, true)
  return out
}

export function zipParts(zip: Uint8Array, limits: PartLimits): ZipParts | null {
  const entries = listed(zip)
  if (!entries) return null
  const tooLarge = (e: Listed) => e.size > limits.entryBytes || e.end - e.local + e.record.length + 22 > limits.partBytes
  const groups: Listed[][] = []
  let bytes = 0
  for (const e of entries) {
    if (tooLarge(e)) continue
    const size = e.end - e.local + e.record.length
    const group = groups.at(-1)
    if (!group || bytes + size + 22 > limits.partBytes || group.length >= limits.entries) {
      groups.push([e])
      bytes = size
    } else {
      group.push(e)
      bytes += size
    }
  }
  return { parts: groups.map((g) => packed(zip, g)), left: entries.filter(tooLarge).map((e) => e.name) }
}
