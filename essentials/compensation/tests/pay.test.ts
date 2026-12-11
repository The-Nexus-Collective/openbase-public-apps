import { describe, expect, it } from 'vitest'
import { bandFor, bandIssues, fullTimeYearly, positionIn, scoreIssues, suggestGroups, totalOf, weightIssues, DEFAULT_WEIGHTS, bandFromMid, outOfBand, positionBetween } from '../shared/pay'

const eur = (amount: string) => ({ amount, currency: 'EUR' })

describe('pay arithmetic', () => {
  it('[S3] counts pay as a year at full time: salaries by their FTE, hourly wages at the full-time week', () => {
    expect(fullTimeYearly({ amount: eur('5000'), interval: 'month', paymentsPerYear: 12 })).toEqual(eur('60000.00'))
    expect(fullTimeYearly({ amount: eur('5000'), interval: 'month', paymentsPerYear: 13 }, { weeklyHours: 40, fullTimeHours: 40 })).toEqual(eur('65000.00'))
    expect(fullTimeYearly({ amount: eur('30000'), interval: 'year' }, { weeklyHours: 20, fullTimeHours: 40 })).toEqual(eur('60000.00'))
    expect(fullTimeYearly({ amount: eur('20'), interval: 'hour' }, { weeklyHours: 10, fullTimeHours: 40 })).toEqual(eur('41600.00'))
    expect(fullTimeYearly({ amount: eur('20'), interval: 'hour' }, {})).toBeNull()
  })

  it('[S3] places pay in the band: position from minimum to maximum, compa-ratio against the midpoint', () => {
    const band = { min: eur('52000'), max: eur('68000') }
    expect(positionIn(eur('60000'), band)).toEqual({ position: 50, compaRatio: 100, standing: 'within' })
    expect(positionIn(eur('50000'), band)).toMatchObject({ position: -12.5, standing: 'below' })
    expect(positionIn(eur('57000'), { ...band, mid: eur('60000') })).toMatchObject({ compaRatio: 95 })
    expect(positionIn(eur('70000'), band).standing).toBe('above')
  })

  it('[S1] checks a band: one currency, minimum below maximum, midpoint between them', () => {
    expect(bandIssues({ min: eur('50000'), max: eur('60000') })).toEqual([])
    expect(bandIssues({ min: eur('60000'), max: eur('50000') })).toEqual(['max: above the minimum'])
    expect(bandIssues({ min: eur('50000'), mid: eur('70000'), max: eur('60000') })).toEqual(['mid: between minimum and maximum'])
    expect(bandIssues({ min: eur('50000'), max: { amount: '60000', currency: 'PLN' } })).toEqual(['currency: minimum, midpoint and maximum share one currency'])
  })

  it('[S2] picks the band of a location over a legal entity over everywhere, the latest started', () => {
    const bands = [
      { id: 'all', job: 'j', validFrom: '2026-01-01' },
      { id: 'de', job: 'j', legalEntity: 'de', validFrom: '2026-01-01' },
      { id: 'de-2027', job: 'j', legalEntity: 'de', validFrom: '2027-01-01' },
      { id: 'berlin', job: 'j', location: 'berlin', validFrom: '2026-06-01' },
    ]
    expect(bandFor(bands, 'j', { legalEntity: 'de', location: 'berlin' }, '2026-07-01')?.id).toBe('berlin')
    expect(bandFor(bands, 'j', { legalEntity: 'de', location: 'berlin' }, '2026-05-01')?.id).toBe('de')
    expect(bandFor(bands, 'j', { legalEntity: 'de' }, '2027-02-01')?.id).toBe('de-2027')
    expect(bandFor(bands, 'j', { legalEntity: 'pl' }, '2026-07-01')?.id).toBe('all')
    expect(bandFor(bands, 'other', {}, '2026-07-01')).toBeNull()
  })

  it('[S5] weighs the four criteria into a total of 10 to 100 and groups close totals', () => {
    expect(weightIssues(DEFAULT_WEIGHTS)).toEqual([])
    expect(weightIssues({ skills: 30, effort: 30, responsibility: 30, conditions: 30 })).toEqual(['weights: the four add up to 100'])
    expect(scoreIssues({ skills: 11, effort: 0, responsibility: 5, conditions: 5 })).toHaveLength(2)
    expect(totalOf({ skills: 10, effort: 10, responsibility: 10, conditions: 10 }, DEFAULT_WEIGHTS)).toBe(100)
    expect(totalOf({ skills: 8, effort: 4, responsibility: 6, conditions: 2 }, { skills: 40, effort: 20, responsibility: 30, conditions: 10 })).toBe(60)
    const groups = suggestGroups([{ total: 60 }, { total: 55 }, { total: 61 }, { total: 30 }], 10)
    expect(groups.map((g) => [g.from, g.to, g.jobs.length])).toEqual([[60.1, 70, 1], [50.1, 60, 2], [20.1, 30, 1]])
  })
})

describe('amounts in the reader’s language', () => {
  it('writes and reads amounts in German, Polish, Norwegian and English, and names the currency by its short symbol', async () => {
    const { amountText, currencySymbol, readNumber } = await import('../shared/amounts')
    expect(amountText('3900', 'de')).toBe('3.900,00')
    expect(amountText('3900.5', 'en')).toBe('3,900.50')
    expect(readNumber('3.900,50', 'de')).toBe('3900.50')
    expect(readNumber('3 900,50', 'pl')).toBe('3900.50')
    expect(readNumber('3 900,50', 'nb')).toBe('3900.50')
    expect(readNumber('3,900.50', 'en')).toBe('3900.50')
    expect(readNumber('2,5', 'de')).toBe('2.5')
    expect(readNumber('abc', 'de')).toBeNull()
    expect(readNumber('', 'de')).toBeNull()
    expect(currencySymbol('EUR', 'de')).toBe('€')
    expect(currencySymbol('PLN', 'pl')).toBe('zł')
    expect(currencySymbol('CHF', 'de')).toBeNull()
  })
})

describe('bands from a midpoint, positions after a proposal, out of band', () => {
  it('[S72] a band from a midpoint and a spread; where a new pay sits between minimum and maximum; per job who is outside the band and the cost to lift everyone below to the minimum', () => {
    expect(bandFromMid(10000000, 40)).toEqual({ min: 8333333, max: 11666666 })
    expect(bandFromMid(6000000, 50)).toEqual({ min: 4800000, max: 7200000 })
    expect(positionBetween(6180000, 5000000, 7000000)).toBe(59)
    expect(positionBetween(1, 5, 5)).toBeNull()
    const eur = (amount: string) => ({ amount, currency: 'EUR' })
    const band = { min: eur('50000'), max: eur('70000') }
    const rows = [
      { job: 'dev', pay: eur('45000'), band },
      { job: 'dev', pay: eur('48000'), band },
      { job: 'dev', pay: eur('75000'), band },
      { job: 'dev', pay: eur('60000'), band },
      { job: 'dev', pay: { amount: '40000', currency: 'PLN' }, band },
      { job: 'ops', pay: eur('55000'), band },
      { job: null, pay: eur('1000'), band },
      { job: 'qa', pay: null, band },
    ]
    expect(outOfBand(rows)).toEqual([{ job: 'dev', below: 2, above: 1, within: 1, costToMin: [eur('7000.00')] }])
  })
})

describe('pay attributes for the export', () => {
  it('[S83] a year of pay as paid and at full time, hourly, recurring and one-time pay, bonuses, target, on-target earnings and the total payout', async () => {
    const { payAttributesOf } = await import('../shared/pay-report')
    const eur = (amount: string) => ({ amount, currency: 'EUR' })
    const a = payAttributesOf({
      base: { amount: eur('2500'), interval: 'month', paymentsPerYear: 12 },
      weeklyHours: 20,
      fullTimeHours: 40,
      components: [
        { kind: 'allowance', amount: eur('100'), recurrence: 'monthly', validFrom: '2025-01-01', validTo: null },
        { kind: 'bonus', amount: eur('1000'), recurrence: 'once', validFrom: '2026-03-15', validTo: null },
        { kind: 'bonus', amount: eur('900'), recurrence: 'once', validFrom: '2025-03-15', validTo: null },
        { kind: 'target-bonus', amount: eur('3000'), recurrence: 'yearly', validFrom: '2025-01-01', validTo: null },
        { kind: 'allowance', amount: { amount: '50', currency: 'PLN' }, recurrence: 'monthly', validFrom: '2025-01-01', validTo: null },
      ],
      day: '2026-06-30',
    })
    expect(a).toEqual({
      fte: 50,
      asPaid: eur('30000.00'),
      hourly: eur('28.85'),
      recurring: eur('1200.00'),
      oneTime: eur('1000.00'),
      bonus: eur('1000.00'),
      target: eur('3000.00'),
      onTarget: eur('33000.00'),
      totalPayout: eur('32200.00'),
    })
  })

  it('[S83] HR exports everyone’s pay attributes; nobody else does', async () => {
    const { hr, as, hrCore } = await import('./helpers')
    const core = await hrCore([{ first: 'Erik', last: 'Export', job: 0, pay: { amount: { amount: '5000', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }, hours: { weeklyHours: 40, fullTimeHours: 40 } }])
    const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
    expect(await status(as('member').action('payReport', {}))).toBe(403)
    const out = await hr.action<{ positions: { name: string; attributes: { asPaid: { amount: string } | null; fte: number | null } }[] }>('payReport', { legalEntity: core.entities[0] })
    expect(out.positions.find((p) => p.name.startsWith('Erik'))?.attributes).toMatchObject({ asPaid: { amount: '60000.00' }, fte: 100 })
  })
})
