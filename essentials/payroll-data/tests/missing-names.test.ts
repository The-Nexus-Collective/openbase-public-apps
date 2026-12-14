import { describe, expect, it } from 'vitest'
import { checklist, type CloseInput, type Figures, type PersonMonth } from '../shared/close'
import { exportWords } from '../shared/export-words'
import { monthHtml, readableCsv, type ExportPerson } from '../shared/exports'
import { areaKey, fieldKey, fieldsText, personalKey, ruleKey, strings } from '../shared/strings'
import { scenarioFacts } from '../rules/core'
import { PACKS } from '../rules/registry'

const pack = PACKS.DE!
const input: CloseInput = {
  month: '2026-11',
  timeMonth: '2026-10',
  pack,
  fields: pack.fields,
  facts: scenarioFacts({ id: 'x', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, 'DE'),
  proration: 'calendar-days',
  employer: {},
  sources: { leave: 'ok', time: 'ok', pay: 'ok', personal: 'ok' },
}

// Fenja's tax ID and IBAN are not entered yet; everything else payroll needs is.
const fenja: PersonMonth = {
  employment: 'e1',
  employee: 'emp1',
  person: null,
  name: 'Fenja Goedicke',
  personnelNumber: '1001',
  relationship: 'employee',
  startDate: '2020-01-01',
  exitDate: null,
  master: { category: { category: 'de.regular' }, tax: { employer: 'main' }, insurance: { insuranceKind: 'private', personGroup: '101', contributionGroup: '0110' } },
  basePay: [{ validFrom: '2020-01-01', validTo: null, amount: { amount: 3100, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }],
  components: [],
  absences: [],
  time: { month: '2026-10', state: 'closed', workedHours: 168 },
  exit: null,
  personal: null,
  answers: {},
  changes: [],
}

const figures: Figures = {
  job: { startDate: '2020-01-01', exitDate: null, relationship: 'employee', costCenter: null },
  master: fenja.master,
  base: fenja.basePay[0]!,
  monthlyBase: { amount: 3100, currency: 'EUR' },
  components: [],
  prorated: null,
  absences: [],
  time: { month: '2026-10', state: 'closed', workedHours: 168 },
  timeMonth: '2026-10',
  exit: null,
  personal: null,
  answers: {},
  holidayHours: null,
  hoursOverride: null,
}

const KEYS = /tax\.taxId|bank\.iban|taxId|dateOfBirth|personal_|field_|area_/

describe('missing data named in the reader’s words (OPEN-292)', () => {
  it('[S110] the checklist, the readable file and the month file name missing master data and personal details by their names in every language, never by a key', () => {
    const missing = checklist(fenja, input).find((c) => c.rule === 'core.missing-data')
    expect(missing).toBeTruthy()
    const personal = { rule: 'de.PD30.personal-missing', level: 'warning' as const, data: { fields: 'dateOfBirth,street' } }
    const held: ExportPerson = { employment: 'e1', name: 'Fenja Goedicke', personnelNumber: '1001', figures, checks: [missing!, personal], blocked: true, corrections: [] }
    for (const language of strings.languages) {
      const t = strings.for(language)
      const tax = `${t(areaKey('tax'))}: ${t(fieldKey('taxId'))}`
      const bank = `${t(areaKey('bank'))}: ${t(fieldKey('iban'))}`
      // What the Months page and the People page show.
      const named = fieldsText(t, String(missing!.data.fields))
      expect(named).toBe(`${tax}; ${bank}`)
      expect(fieldsText(t, ['tax.taxId', 'bank.iban'])).toBe(named)
      expect(fieldsText(t, 'dateOfBirth,street')).toBe(`${t(personalKey('dateOfBirth'))}; ${t(personalKey('street'))}`)
      // The files people read.
      const words = exportWords(t)
      const csv = readableCsv([held], '2026-11', ['no', 'name', 'part', 'field', 'value', 'currency', 'month', 'source'], words, ['checks'])
      const html = monthHtml([held], '2026-11', { title: 'T', status: 'S', labels: { person: 'P', number: 'N', master: 'M', pay: 'Pa', absences: 'A', hours: 'H', corrections: 'C', heldBack: 'B', notes: 'Notes', leaveBalance: 'L' }, money: (a, c) => `${a} ${c}`, words }, language)
      for (const file of [csv, html]) {
        expect(file).toContain(t(ruleKey('core.missing-data'), { fields: named }))
        expect(file).toContain(t(personalKey('dateOfBirth')))
        expect(file).not.toMatch(KEYS)
      }
    }
    expect(fieldsText(strings.for('de'), String(missing!.data.fields))).toBe('Steuer: Steuer-ID; Bankverbindung: IBAN')
  })
})
