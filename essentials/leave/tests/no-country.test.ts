import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, people, settle, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  // HR Core gives the legal entity no country: it has none, or Leave may not read it as itself (OPEN-225).
  c = await company('')
})

describe('no country, no counting (OPEN-225)', () => {
  it('[S100] the daily run counts nothing for a legal entity without a country and tells HR once; the screens say why instead of showing numbers', async () => {
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(await hr.collection('ledger').list({ where: { employment: c.eEmployee }, limit: 10 })).toEqual([])
    const notices = await hr.collection('notices').list({ where: { employment: c.eEmployee, rule: 'core.rules.no-country' }, limit: 10 })
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ person: people.employee.id, to: 'hr' })
    expect(notices[0]!.recipients).toContain(people.admin.id)

    const account = await as('employee').action<{ rules: string; lines: unknown[]; available: number }>('account', {})
    expect(account).toMatchObject({ rules: 'no-country', lines: [], available: 0 })
    const found = await hr.action<{ findings: { rule: string; employment: string }[] }>('findings', { employment: c.eEmployee })
    expect(found.findings.map((f) => f.rule)).toContain('core.rules.no-country')
    // A request cannot be counted either: it is refused rather than counted with no country's rules.
    await expect(as('employee').action('requestAbsence', { type: 'vacation', startDate: '2043-03-02', endDate: '2043-03-03' })).rejects.toMatchObject({ status: 409 })
  })
})
