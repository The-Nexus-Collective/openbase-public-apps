import { describe, expect, it } from 'vitest'
import { SGB9_REPORT_VALUES, disabilityListYear, reportingEntities, sgb9ReportDue } from '../shared/sgb9'

describe('the yearly report of severely disabled employees (§ 163 SGB IX)', () => {
  it('[S282] HR hears from 1 March until 31 March which German legal entities with 20 or more employments in the past year may have to report, and the list then covers that year', () => {
    expect(SGB9_REPORT_VALUES[0]).toMatchObject({ dueMonthDay: '03-31', minWorkplaces: 20 })
    expect(sgb9ReportDue('2027-02-28')).toBeNull()
    expect(sgb9ReportDue('2027-03-01')).toEqual({ year: 2026, dueOn: '2027-03-31', minWorkplaces: 20 })
    expect(sgb9ReportDue('2027-03-31')).toMatchObject({ year: 2026 })
    expect(sgb9ReportDue('2027-04-01')).toBeNull()
    expect(sgb9ReportDue('2017-03-15')).toBeNull()

    const entities = [
      { id: 'big', country: 'DE' },
      { id: 'small', country: 'DE' },
      { id: 'pl', country: 'PL' },
    ]
    const many = (legalEntity: string, n: number, startDate = '2020-01-01', exitDate: string | null = null) => Array.from({ length: n }, () => ({ legalEntity, startDate, exitDate }))
    const employments = [...many('big', 15), ...many('big', 5, '2026-11-01'), ...many('big', 3, '2020-01-01', '2025-12-31'), ...many('small', 19), ...many('pl', 30)]
    expect(reportingEntities(entities, employments, 2026, 20)).toEqual(['big'])
    expect(reportingEntities(entities, employments, 2025, 20)).toEqual([])

    expect(disabilityListYear('2027-03-31')).toBe(2026)
    expect(disabilityListYear('2027-04-01')).toBe(2027)
  })
})
