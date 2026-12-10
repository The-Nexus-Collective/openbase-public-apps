import { describe, expect, it, vi } from 'vitest'
import { changesCsv, genderCsv, trendCsv, type ChangesResult, type GenderResult, type TrendResult } from '../src/csv'
import { csvFileName } from '../shared/table-csv'
import { onlySelf, type Dataset } from '../shared/analytics'
import { textFor } from '../src/i18n'

vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => ({ locale: 'de-DE' }) }))

const lines = (text: string) => text.replace(/^\uFEFF/, '').trimEnd().split('\r\n')

const trendResult = {
  from: '2026-11-01',
  until: '2026-12-31',
  months: [
    { month: '2026-11', headcount: 1200, fte: 1100.5, hires: 3, exits: 1 },
    { month: '2026-12', headcount: 1202, fte: 1101.25, hires: 2, exits: 0 },
  ],
} as unknown as TrendResult

describe('exports read in the reader’s language', () => {
  it('[S38] a month is written in words, numbers and separator as the reader’s spreadsheet reads them, never as 2026-11', () => {
    expect(lines(trendCsv(trendResult, textFor('de'), 'de-DE'))).toEqual(['Monat;Personen;VZÄ;Eintritte;Austritte', 'November 2026;1200;1100,5;3;1', 'Dezember 2026;1202;1101,25;2;0'])
    expect(lines(trendCsv(trendResult, textFor('pl'), 'pl'))[1]).toBe('listopad 2026;1200;1100,5;3;1')
    expect(lines(trendCsv(trendResult, textFor('en'), 'en-GB'))[1]).toBe('November 2026,1200,1100.5,3,1')
  })

  it('pay by gender shows amounts with their currency and the gap in percent', () => {
    const gender = {
      day: '2026-12-01',
      minimum: 5,
      groupBy: null,
      company: { key: 'all', label: null, headcount: 40, female: 18, male: 20, diverse: null, notStated: null },
      groups: [],
      pay: [{ key: 'all', label: null, currency: 'EUR', paidFemale: 18, paidMale: 20, meanFemale: { amount: '52000', currency: 'EUR' }, medianFemale: { amount: '50000', currency: 'EUR' }, meanMale: { amount: '56000', currency: 'EUR' }, medianMale: { amount: '55000', currency: 'EUR' }, meanGap: 7.1, medianGap: 9.1 }],
    } as unknown as GenderResult
    const rows = lines(genderCsv(gender, textFor('de'), 'de-DE'))
    expect(rows[1]).toBe('Ganzes Unternehmen;40;18;20;;')
    expect(rows[4]).toBe('Ganzes Unternehmen;EUR;52.000\u00a0€;56.000\u00a0€;+7,1\u00a0%;50.000\u00a0€;55.000\u00a0€;+9,1\u00a0%')
  })

  it('the exit type column comes only with exits', () => {
    const change = (kind: string) => ({ employment: 'e1', employee: 'p1', name: 'Ada', kind, date: '2026-11-03', from: { key: 'a', label: 'A' }, to: { key: 'b', label: 'B' }, exitType: kind === 'left' ? 'resignation' : null, percent: null, reason: null })
    const t = textFor('en')
    const describe = () => ''
    const moves = { changes: [change('team')], total: 1, more: false } as unknown as ChangesResult
    expect(lines(changesCsv(moves, t, 'en-GB', describe))[0]).toBe('Date,Name,Change,Before,After')
    const left = { changes: [change('team'), change('left')], total: 2, more: false } as unknown as ChangesResult
    const rows = lines(changesCsv(left, t, 'en-GB', describe))
    expect(rows[0]).toBe('Date,Name,Change,Before,After,Exit type')
    expect(rows[2]).toBe('03/11/2026,Ada,Left,,,Resignation')
    // A name that starts like a formula still never runs as one; a signed number keeps its sign.
    const formula = { changes: [{ ...change('team'), name: '=HYPERLINK("x")' }], total: 1, more: false } as unknown as ChangesResult
    expect(lines(changesCsv(formula, t, 'en-GB', describe))[1]).toBe('03/11/2026,"\'=HYPERLINK(""x"")",Team,,')
  })

  it('the file is named after the report and the day it counts, in the reader’s words', () => {
    expect(csvFileName('Fluktuation', '07.12.2026')).toBe('Fluktuation, 07.12.2026.csv')
    expect(csvFileName('Sales: Berlin/Hamburg', '7 Dec 2026')).toBe('Sales- Berlin-Hamburg, 7 Dec 2026.csv')
  })
})

describe('someone who may read only themself', () => {
  const people = [
    { ref: 'p1', name: 'Ada', account: 'acc-1' },
    { ref: 'p2', name: 'Bo', account: 'acc-2' },
  ]
  const job = (ref: string, employee: string) => ({ ref, employee }) as unknown as Dataset['employments'][number]

  it('[S33] gets no dashboard of a company of one: only their own employments means onlySelf', () => {
    expect(onlySelf({ people, employments: [job('e1', 'p1'), job('e1b', 'p1')] }, 'acc-1')).toBe(true)
    expect(onlySelf({ people, employments: [job('e1', 'p1'), job('e2', 'p2')] }, 'acc-1')).toBe(false)
    expect(onlySelf({ people, employments: [job('e2', 'p2')] }, 'acc-1')).toBe(false)
    expect(onlySelf({ people, employments: [] }, 'acc-1')).toBe(false)
  })
})
