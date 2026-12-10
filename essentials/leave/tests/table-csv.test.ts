// Tests of the shared CSV file with plain data. Every HR app that exports carries the same module and these tests.
import { describe, expect, it } from 'vitest'
import { csvCell, csvDayName, csvFileName, csvFormat, tableCsv, toCsv, type CsvColumn } from '../shared/table-csv'

const BOM = '\ufeff'

describe('table-csv', () => {
  it('splits on what a spreadsheet in the reader’s language expects', () => {
    expect(csvFormat('en').separator).toBe(',')
    expect(csvFormat('de').separator).toBe(';')
    expect(csvFormat('pl').separator).toBe(';')
    expect(csvFormat('nb').separator).toBe(';')
    expect(csvFormat('de-CH').separator).toBe(',')
  })

  it('starts with a byte order mark and ends lines with CRLF, so umlauts and Polish letters survive', () => {
    const text = toCsv([['Name'], ['Jürgen Łukasz Ærø']], csvFormat('de'))
    expect(text.startsWith(BOM)).toBe(true)
    expect(text).toBe(`${BOM}Name\r\nJürgen Łukasz Ærø\r\n`)
    expect([...new TextEncoder().encode(text).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  })

  it('quotes cells with the separator, quotes or line breaks, and doubles quotes', () => {
    const de = csvFormat('de')
    const en = csvFormat('en')
    expect(csvCell('Müller; Anna', de)).toBe('"Müller; Anna"')
    expect(csvCell('Müller, Anna', de)).toBe('Müller, Anna')
    expect(csvCell('Müller, Anna', en)).toBe('"Müller, Anna"')
    expect(csvCell('Say "hi"', en)).toBe('"Say ""hi"""')
    expect(csvCell('two\nlines', en)).toBe('"two\nlines"')
    expect(csvCell('cr\rhere', en)).toBe('"cr\rhere"')
  })

  it('keeps a text a spreadsheet would run as a formula as text', () => {
    const en = csvFormat('en')
    for (const start of ['=', '+', '-', '@', '\t', '\r']) expect(csvCell(`${start}HYPERLINK("x")`, en).replace(/^"/, '').startsWith(`'${start}`)).toBe(true)
    expect(csvCell('=1+1', en)).toBe("'=1+1")
    expect(csvCell("-2+3+cmd|' /C calc'!A0", en)).toBe("'-2+3+cmd|' /C calc'!A0")
    expect(csvCell('+49 30 1234', en)).toBe("'+49 30 1234")
    expect(csvCell('-1\u00a0234,5', csvFormat('pl'))).toBe('-1\u00a0234,5')
    expect(csvCell('-2,5 %', csvFormat('de'))).toBe('-2,5 %')
    expect(csvCell('+7.1', en)).toBe('+7.1')
    expect(csvCell(-3, en)).toBe('-3')
    expect(csvCell({ day: '=cmd' }, en)).toBe("'=cmd")
    expect(csvCell('Anna', en)).toBe('Anna')
  })

  it('writes numbers as the reader’s language does, without grouping, so a spreadsheet reads them as numbers', () => {
    expect(csvCell(1234.5, csvFormat('de'))).toBe('1234,5')
    expect(csvCell(1234.5, csvFormat('pl'))).toBe('1234,5')
    expect(csvCell(1234.5, csvFormat('en'))).toBe('1234.5')
    expect(csvCell(0.1 + 0.2, csvFormat('en'))).toBe('0.3')
    expect(csvCell(Number.NaN, csvFormat('en'))).toBe('')
  })

  it('writes days as the reader’s language does, and leaves what is not a day alone', () => {
    expect(csvCell({ day: '2026-12-10' }, csvFormat('de'))).toBe('10.12.2026')
    expect(csvCell({ day: '2026-12-10' }, csvFormat('pl'))).toBe('10.12.2026')
    expect(csvCell({ day: '2026-12-10' }, csvFormat('en'))).toBe('12/10/2026')
    expect(csvCell({ day: 'soon' }, csvFormat('en'))).toBe('soon')
    expect(csvCell(null, csvFormat('en'))).toBe('')
  })

  it('keeps numbers and days as programs read them in a documented format', () => {
    const program = { separator: ';', locale: null } as const
    expect(toCsv([[1234.5, { day: '2026-12-10' }, '=x']], program)).toBe(`${BOM}1234.5;2026-12-10;'=x\r\n`)
  })

  it('builds a table from columns with headers in the reader’s language', () => {
    type Row = { name: string; fte: number; start: string }
    const columns: CsvColumn<Row>[] = [
      { header: 'Name', value: (r) => r.name },
      { header: 'Stellenanteil', value: (r) => r.fte },
      { header: 'Eintritt', value: (r) => ({ day: r.start }) },
    ]
    expect(tableCsv(columns, [{ name: 'Zoë', fte: 0.75, start: '2026-01-02' }], 'de')).toBe(`${BOM}Name;Stellenanteil;Eintritt\r\nZoë;0,75;02.01.2026\r\n`)
    expect(tableCsv(columns, [], 'en')).toBe(`${BOM}Name,Stellenanteil,Eintritt\r\n`)
  })

  it('names the file without characters a file system refuses', () => {
    expect(csvFileName('People', csvDayName('2026-12-10', 'de'))).toBe('People, 10.12.2026.csv')
    expect(csvFileName('Leute', csvDayName('2026-12-10', 'en'))).toBe('Leute, 12-10-2026.csv')
    expect(csvFileName('A/B: "C"', null, '')).toBe('A-B- -C-.csv')
    expect(csvFileName()).toBe('-.csv')
  })

  it('does not fail on a language the runtime does not know', () => {
    expect(() => csvFormat('not a language')).not.toThrow()
    expect(csvCell(1.5, csvFormat('not a language'))).toMatch(/^1[.,]5$/)
  })
})
