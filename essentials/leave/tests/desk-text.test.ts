import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import type { Finding } from '../rules/core'
import { ruleKey } from '../shared/duties'
import { findingText } from '../shared/findings'
import { strings, type Key } from '../shared/strings'
import { company, hr, people } from './helpers'

const LANGUAGES = ['en', 'de', 'pl', 'nb']

/** Every finding the HR desk shows, with the data its source gives it (`findings` in server/hr-desk.ts and the packs). */
const DESK: Pick<Finding, 'rule' | 'data'>[] = [
  { rule: 'core.rules.no-rules', data: { country: 'FR' } },
  { rule: 'core.rules.not-reviewed', data: { country: 'DE' } },
  { rule: 'core.L10.certificate-missing', data: { absence: 'a1' } },
  { rule: 'core.L17.reduction-open', data: { year: 2027, amount: 2.5, reduction: 'r1' } },
  { rule: 'core.exit.runs-over', data: { from: '2034-02-27', to: '2034-03-02' } },
  { rule: 'de.LD6.not-told', data: { year: 2026, left: 3 } },
  { rule: 'de.LD4.unbroken', data: { year: 2027, days: 10 } },
  { rule: 'de.LD13.continued-pay-end', data: { days: 42 } },
  { rule: 'de.LD13.waiting', data: { until: '2027-03-28' } },
  { rule: 'de.L9.bem', data: { days: 43 } },
  { rule: 'pl.PL9.deadline', data: { year: 2026, left: 4 } },
  { rule: 'pl.PL10.time-barred', data: { year: 2024, left: 4 } },
  { rule: 'pl.PL11.unbroken', data: { year: 2027, days: 14 } },
  { rule: 'pl.PL11.no-plan', data: { year: 2027 } },
  { rule: 'pl.PL27.zus-pays', data: { days: 33 } },
]

describe('HR desk texts', () => {
  it('[S87] an LD6 finding names the person and the year in every language', () => {
    for (const language of LANGUAGES) {
      const text = findingText(strings.for(language), language, { rule: 'de.LD6.not-told', data: { year: 2026, left: 3 } }, 'Anna Becker')
      expect(text, language).toContain('Anna Becker')
      expect(text, language).toContain('2026')
      expect(text, language).not.toMatch(/[{}]/)
    }
    expect(findingText(strings.for('de'), 'de', { rule: 'de.LD6.not-told', data: { year: 2026, left: 3 } }, 'Anna Becker')).toMatch(/^Anna Becker /)
  })

  it('[S88] every finding on the desk fills each placeholder, with days and numbers in the reader language', () => {
    for (const language of LANGUAGES) {
      const t = strings.for(language)
      for (const f of DESK) {
        const text = findingText(t, language, f, 'Anna Becker')
        expect(text, `${language} ${f.rule}`).not.toBe(ruleKey(f.rule))
        expect(text, `${language} ${f.rule}`).not.toMatch(/[{}]/)
      }
    }
    expect(findingText(strings.for('de'), 'de', DESK.find((f) => f.rule === 'core.exit.runs-over')!, '')).toContain('27.02.2034')
    expect(findingText(strings.for('de'), 'de', DESK.find((f) => f.rule === 'core.L17.reduction-open')!, '')).toContain('2,5')
    expect(findingText(strings.for('de'), 'de', DESK.find((f) => f.rule === 'core.L17.reduction-open')!, '')).toContain('2027')
  })

  it('[S89] a ledger entry of a declared reduction reads as its rule', () => {
    expect(ruleKey('pl.PL16.reduction#0b7e8c1a-2f4d-4c55-9a51-3e1f7a6d9c20')).toBe('rule_pl-PL16-reduction')
    expect(strings.for('en')(ruleKey('pl.PL16.reduction#x') as Key)).not.toBe('rule_pl-PL16-reduction')
  })
})

describe('HR desk names', () => {
  let withAccount = ''
  let without = ''
  beforeAll(async () => {
    const c = await company()
    const persons = await fakeHolder('employee@1', {
      records: [
        { firstName: 'Test', lastName: 'Employee', displayName: 'Tess Employee', account: people.employee.id },
        { firstName: 'Nora', lastName: 'Lindqvist' },
      ],
    })
    const [employee, noAccount] = persons.refs as [string, string]
    const jobs = await fakeHolder('employment@1', {
      records: [
        { employee, legalEntity: c.entity, startDate: '2026-01-01', relationship: 'employee' },
        { employee: noAccount, legalEntity: c.entity, startDate: '2026-01-01', relationship: 'employee' },
      ],
    })
    ;[withAccount, without] = jobs.refs as [string, string]
  })
  afterAll(async () => {
    await company()
  })

  it('[S90] a finding names the person as HR Core keeps them, also one without an account', async () => {
    type Found = { findings: { rule: string; person: string | null; name: string }[] }
    const none = await hr.action<Found>('findings', { employment: without })
    expect(none.findings.length).toBeGreaterThan(0)
    for (const f of none.findings) expect(f).toMatchObject({ person: null, name: 'Nora Lindqvist' })
    const one = await hr.action<Found>('findings', { employment: withAccount })
    for (const f of one.findings) expect(f).toMatchObject({ person: people.employee.id, name: 'Tess Employee' })
  })
})
