import { describe, expect, it } from 'vitest'
import { SGB9_REPORT_VALUES, disabilityListYear, reportingEntities, sgb9ReportDue } from '../shared/sgb9'
import type { Ctx } from '../server/model'
import { reportRecipients, sendDisabilityReportReminder } from '../server/sgb9-report'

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

  it('[S282] the reminder reaches the HR team of the legal entity that may open the list; HR of the whole company only where it has none (OPEN-261)', () => {
    const team = (people: string[], rest: Partial<{ everywhere: boolean; legalEntities: string[]; personalDetails: boolean; export: boolean }>) => ({ people, everywhere: false, legalEntities: [], personalDetails: true, export: true, ...rest })
    const teams = [
      team(['d02'], { legalEntities: ['gmbh'] }),
      team(['p02'], { legalEntities: ['spzoo'] }),
      team(['d09'], { legalEntities: ['gmbh'], export: false }),
      team(['d11'], { legalEntities: ['gmbh'], personalDetails: false }),
    ]
    expect(reportRecipients(teams, 'gmbh', ['greta'])).toEqual(['d02'])
    expect(reportRecipients([...teams, team(['all'], { everywhere: true })], 'gmbh', ['greta'])).toEqual(['d02', 'all'])
    expect(reportRecipients(teams, 'ag', ['greta'])).toEqual(['greta'])
    expect(reportRecipients([], 'gmbh', [])).toEqual([])
  })

  it('[S282] on 1 March the GmbH’s HR team hears of the GmbH, company HR of an entity without a team, the Polish company nobody (OPEN-261)', async () => {
    const employments = (entity: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${entity}${i}`, legalEntity: entity, startDate: '2020-01-01', exitDate: null }))
    const rows: Record<string, unknown[]> = {
      legalEntities: [
        { id: 'gmbh', name: 'Lindenhof Demo GmbH', country: 'DE' },
        { id: 'ag', name: 'Ohne Team AG', country: 'DE' },
        { id: 'spzoo', name: 'Bursztyn sp. z o.o.', country: 'PL' },
      ],
      employments: [...employments('gmbh', 20), ...employments('ag', 25), ...employments('spzoo', 30)],
      hrTeams: [{ id: 't1', people: ['d02'], everywhere: false, legalEntities: ['gmbh'], personalDetails: true, export: true }],
    }
    const sent: { to: string[]; record: { id: string }; title: string }[] = []
    const ctx = {
      db: { collection: (name: string) => ({ list: async ({ offset = 0 }: { offset?: number }) => (offset ? [] : (rows[name] ?? [])) }) },
      access: { members: async () => [{ userId: 'hr-role' }] },
      people: { list: async () => [{ id: 'greta', role: 'admin' }] },
      notify: async (n: { to: string[]; record: { id: string }; title: string }) => void sent.push(n),
    } as unknown as Ctx
    expect(await sendDisabilityReportReminder(ctx, '2027-03-01')).toBe(2)
    expect(sent.map((n) => [n.record.id, [...n.to].sort()])).toEqual([
      ['gmbh', ['d02']],
      ['ag', ['greta', 'hr-role']],
    ])
    expect(sent[0]!.title).toContain('Lindenhof Demo GmbH: report severely disabled employees for 2026 by')
  })
})
