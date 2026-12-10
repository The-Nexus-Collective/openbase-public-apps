import { describe, expect, it } from 'vitest'
import { exportWords } from '../shared/export-words'
import { hrName, namesOf } from '../shared/hr-names'
import { strings } from '../shared/strings'
import { hr } from './helpers'

const employment = namesOf({ relationship: { intern: { en: 'Intern', pl: 'Praktykant' } }, exitType: { resignation: { en: 'Resignation', pl: 'Wypowiedzenie przez pracownika' } } })
const compensation = namesOf({ interval: { month: { en: 'Monthly salary', pl: 'Pensja miesięczna' } } })
const payComponent = namesOf({ kind: { 'company-car': { en: 'Company car', pl: 'Samochód służbowy' } }, recurrence: { once: { en: 'Once', pl: 'Jednorazowo' } } })

describe('HR Core’s names (OPEN-267 #32)', () => {
  it('[S87] pay components, pay intervals, relationships and exit types read HR Core’s words; Payroll data’s own while HR Core names none', async () => {
    expect(hrName(payComponent, 'kind', 'company-car', 'pl', 'Samochód')).toBe('Samochód służbowy')
    expect(hrName(payComponent, 'recurrence', 'monthly', 'pl', 'miesięcznie')).toBe('miesięcznie')
    expect(hrName(employment, 'relationship', 'intern', 'de', 'Praktikant')).toBe('Praktikant')
    const pl = exportWords(strings.for('pl'), { employment, compensation, payComponent })
    expect(pl.component('company-car', 'Audi A4')).toBe('Samochód służbowy: Audi A4')
    expect(pl.base('month')).toContain('(Pensja miesięczna)')
    expect(pl.value('exitType', 'resignation')).toBe('Wypowiedzenie przez pracownika')
    expect(pl.value('relationship', 'intern')).toBe('Praktykant')
    const own = exportWords(strings.for('pl'))
    expect(own.component('company-car', '')).toBe(strings.for('pl')('componentKind_company_car'))
    // The test environment's HR Core is a fake that names nothing: Payroll data's own words stand.
    expect(await hr.action('hrNames', {})).toEqual({ employment: {}, compensation: {}, payComponent: {} })
  })
})
