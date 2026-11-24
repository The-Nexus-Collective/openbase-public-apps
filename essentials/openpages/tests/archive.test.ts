import { describe, expect, it } from 'vitest'
import { deflateSync, strToU8, zipSync } from 'fflate'
import { ARCHIVE_LIMITS, cleanPath, entriesOf, inflate, parseCsv, textOf, type Budget } from '../server/archive'
import { emptyStoredBlocks, handZip, lyingZip } from './zips'

const unpackAll = (zip: Uint8Array, limits = ARCHIVE_LIMITS) => {
  const budget: Budget = { bytes: 0, input: 0 }
  return entriesOf(zip, limits).entries.map((e) => ({ path: e.path, bytes: inflate(zip, e, budget, limits) }))
}

const csvLimits = { rows: 10, columns: 77, cellChars: 10_000, lineChars: 200_000 }

describe('reading an archive', () => {
  it('reads files and leaves folders and system files out', () => {
    const zip = zipSync({ 'A/b.md': strToU8('# B'), 'A/': new Uint8Array(0), '__MACOSX/._b.md': strToU8('x'), 'A/.DS_Store': strToU8('x'), 'stored.txt': [strToU8('plain'), { level: 0 }] })
    expect(unpackAll(zip).map((e) => [e.path, textOf(e.bytes)])).toEqual([
      ['A/b.md', '# B'],
      ['stored.txt', 'plain'],
    ])
  })

  it('stops a file that unpacks past its cap however small its header says it is', () => {
    const zip = lyingZip({ 'Big.md': new Uint8Array(30_000_000) })
    expect(() => unpackAll(zip)).toThrow(/far more than it takes up|more than can be brought in/)
    expect(() => unpackAll(zip, { ...ARCHIVE_LIMITS, ratio: 1e9 })).toThrow(/unpacks to more than can be brought in$/)
  })

  it('stops an archive whose files together unpack past the total cap', () => {
    const zip = lyingZip({ 'a.md': new Uint8Array(400_000), 'b.md': new Uint8Array(400_000), 'c.md': new Uint8Array(400_000) })
    expect(() => unpackAll(zip, { ...ARCHIVE_LIMITS, ratio: 1e9, totalBytes: 1_000_000 })).toThrow(/at once/)
  })

  it('refuses entries that share their bytes, before reading any of them', () => {
    const stream = emptyStoredBlocks(2_000_000)
    const many = handZip([stream], Array.from({ length: 3_000 }, (_, i) => ({ name: `f${i}.png`, method: 8, blob: 0 })))
    const started = Date.now()
    expect(() => entriesOf(many)).toThrow(/share their bytes/)
    expect(Date.now() - started).toBeLessThan(2_000)
    const full = deflateSync(strToU8('hello'))
    expect(() => entriesOf(handZip([full], [{ name: 'a.md', method: 8, blob: 0 }, { name: 'b.md', method: 8, blob: 0 }]))).toThrow(/share their bytes/)
  })

  it('charges the input it reads, so reading the same bytes again is capped too', () => {
    const zip = handZip([emptyStoredBlocks(400_000)], [{ name: 'x.png', method: 8, blob: 0 }])
    const [entry] = entriesOf(zip).entries
    const budget: Budget = { bytes: 0, input: 0 }
    const limits = { ...ARCHIVE_LIMITS, packedBytes: 1_000_000 }
    expect(() => {
      for (let i = 0; i < 5; i++) inflate(zip, entry!, budget, limits, false)
    }).toThrow(/reading/)
    expect(budget.bytes).toBe(0)
  })

  it('refuses damaged and broken files, and a fake end record in the comment', () => {
    const text = strToU8('hello world '.repeat(2000))
    const full = deflateSync(text)
    const truncated = handZip([full.subarray(0, full.length >> 1)], [{ name: 'a.md', method: 8, blob: 0 }])
    expect(() => unpackAll(truncated)).toThrow(/cannot be read|damaged/)
    const wrongCrc = handZip([full], [{ name: 'a.md', method: 8, blob: 0, crc: 12345 }])
    expect(() => unpackAll(wrongCrc)).toThrow(/damaged/)
    const good = zipSync({ 'a.md': strToU8('x') })
    const fake = new Uint8Array(22)
    new DataView(fake.buffer).setUint32(0, 0x06054b50, true)
    new DataView(fake.buffer).setUint16(10, 5, true)
    const commented = new Uint8Array([...good.subarray(0, good.length - 2), 22, 0, ...fake])
    expect(unpackAll(commented).map((e) => e.path)).toEqual(['a.md'])
    const outside = handZip([full], [{ name: 'a.md', method: 8, blob: 0 }])
    new DataView(outside.buffer).setUint32(outside.length - 22 - 46 - 4 + 20, 0xffffff, true)
    expect(() => entriesOf(outside)).toThrow(/cannot be read/)
  })

  it('refuses paths outside the archive, too many files, locked files and archives that are not zips', () => {
    expect(() => unpackAll(zipSync({ '../evil.md': strToU8('x') }))).toThrow(/outside/)
    expect(() => unpackAll(zipSync({ 'a/../../evil.md': strToU8('x') }))).toThrow(/outside/)
    expect(() => unpackAll(zipSync({ 'C:/evil.md': strToU8('x') }))).toThrow(/outside/)
    expect(() => cleanPath('．．/x')).toThrow(/outside/)
    expect(() => cleanPath('\\\\server\\share')).toThrow(/outside/)
    expect(cleanPath('a/\u202egnp.md')).toBe('a/gnp.md')
    expect(cleanPath('No\u200bte.md')).toBe('Note.md')
    expect(() => unpackAll(zipSync({ 'a.md': strToU8('a'), 'b.md': strToU8('b') }), { ...ARCHIVE_LIMITS, entries: 1 })).toThrow(/more than 1 files/)
    expect(() => unpackAll(strToU8('not a zip at all'))).toThrow(/cannot be read/)
    const locked = zipSync({ 'a.md': strToU8('a') })
    const dv = new DataView(locked.buffer)
    for (let at = 0; at + 4 <= locked.length; at++) if (dv.getUint32(at, true) === 0x02014b50) dv.setUint16(at + 8, 1, true)
    expect(() => unpackAll(locked)).toThrow(/password/)
  })

  it('takes the first of two paths that clean to the same name and reports the other', () => {
    const zip = zipSync({ 'Note.md': strToU8('first'), 'No\u200bte.md': strToU8('second') })
    const listed = entriesOf(zip)
    expect(listed.entries.map((e) => e.path)).toEqual(['Note.md'])
    expect(listed.skipped).toEqual(['Note.md'])
    expect(textOf(unpackAll(zip)[0]!.bytes)).toBe('first')
  })

  it('stops tables with too many rows, too many columns or too long lines, and cuts long cells', () => {
    expect(parseCsv('a,b\n1,2\n"x, y",3\n', csvLimits)).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['x, y', '3'],
    ])
    expect(() => parseCsv('a\n1\n2\n3\n', { ...csvLimits, rows: 3 })).toThrow(/rows/)
    const wide = Array.from({ length: 1_000_000 }, (_, i) => String(i % 10)).join(',') + '\nx\n'
    const started = Date.now()
    expect(() => parseCsv(wide, { ...csvLimits, lineChars: 10_000_000 })).toThrow(/77 columns/)
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(() => parseCsv(`a\n${'x'.repeat(300_000)}\n`, csvLimits)).toThrow(/too long/)
    expect(parseCsv(`a\n${'y'.repeat(20_000)}\n`, csvLimits)[1]![0]!.length).toBe(10_000)
  })
})
