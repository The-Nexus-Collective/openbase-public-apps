import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, LAST_YEAR, people, plannedEveryDay, settle, YEAR, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('DE')
  await plannedEveryDay(c, `${YEAR}-01-01`, `${YEAR}-12-31`)
})

describe('Germany', () => {
  it('[S26] the account has the statutory and contractual part; days left of a past notice date bring the notice, kept as evidence (LD1, LD6)', async () => {
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const acc = await as('employee').action<{ rules: string; lines: { year: number; part: string; granted: number }[] }>('account', {})
    expect(acc.rules).toBe('active')
    expect(acc.lines.find((l) => l.year === YEAR && l.part === 'statutory')?.granted).toBe(20)
    expect(acc.lines.find((l) => l.year === YEAR && l.part === 'contractual')?.granted).toBe(10)
    const notices = (await hr.collection('notices').list({ where: { employment: c.eEmployee, rule: 'de.LD6.notice', year: LAST_YEAR }, limit: 5 })) as { to: string; content: { parts: unknown[] } }[]
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ to: 'person' })
    expect(notices[0]!.content.parts.length).toBeGreaterThan(0)
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(await hr.collection('notices').list({ where: { employment: c.eEmployee, rule: 'de.LD6.notice', year: LAST_YEAR }, limit: 5 })).toHaveLength(1)
    // The colleague cannot read the employee's notice. Only the employee's: the test files share one workspace and its
    // people, and a notice another file left about the colleague (no-country's to HR, say) is theirs to read.
    expect(await as('colleague').collection('notices').list({ where: { employment: c.eEmployee }, limit: 5 })).toEqual([])
    const found = await hr.action<{ findings: { rule: string }[] }>('findings', { employment: c.eEmployee })
    expect(found.findings.map((f) => f.rule).filter((r) => r.startsWith('core.rules.'))).toEqual([])
  })

  it('[S27] a setting outside the law’s room is refused; inside it is taken (§ 5 (1) EFZG)', async () => {
    await expect(hr.action('saveSetting', { legalEntity: c.entity, key: 'de.sick.certificateFromDay', value: 5, validFrom: `${YEAR}-01-01` })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveSetting', { legalEntity: c.entity, key: 'de.sick.certificateFromDay', value: 1, validFrom: `${YEAR}-01-01` })
    await expect(hr.action('saveSetting', { legalEntity: c.entity, key: 'de.unknown', value: 1, validFrom: `${YEAR}-01-01` })).rejects.toMatchObject({ status: 400 })
  })

  it('[S28] declared reductions for parental leave are proposed per full month; HR declares one and the account follows (L17)', async () => {
    await hr.action('saveSetting', { legalEntity: c.entity, key: 'de.leave.reductions', value: true, validFrom: '2023-01-01' })
    await expect(as('employee').action('requestAbsence', { type: 'de.parental', startDate: `${YEAR}-09-01`, endDate: `${YEAR}-10-31` })).rejects.toMatchObject({ status: 403 })
    const parental = await hr.action<Made>('requestAbsence', { type: 'de.parental', startDate: `${YEAR}-09-01`, endDate: `${YEAR}-10-31`, person: people.employee.id })
    await settle()
    expect((await hr.collection('absences').get(parental.id))?.state).toBe('approved')
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const open = (await hr.collection('reductions').list({ where: { employment: c.eEmployee, state: 'open' }, limit: 5 })) as { id: string; amount: number; rule: string }[]
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ rule: 'de.LD18.reduction' })
    expect(open[0]!.amount).toBeCloseTo(20 * 2 / 12, 3)
    await hr.action('decideReduction', { reduction: open[0]!.id, decision: 'declare' })
    await settle()
    const entries = (await hr.collection('ledger').list({ where: { employment: c.eEmployee, kind: 'reduction' }, limit: 5 })) as { amount: number; year: number }[]
    expect(entries).toHaveLength(1)
    expect(entries[0]!.amount).toBeCloseTo(-(20 * 2) / 12, 3)
  })
})
