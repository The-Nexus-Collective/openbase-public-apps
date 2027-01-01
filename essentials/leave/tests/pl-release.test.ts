import { beforeAll, describe, expect, it } from 'vitest'
import { createSettings, type Facts } from '../rules/core'
import { plPack } from '../rules/pl/pack'
import { typesFor } from '../shared/catalog'
import { chosenLimit } from '../server/absences'
import { as, company, hr, YEAR, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('PL')
})

const ask = (input: Record<string, unknown>) => as('employee').action('requestAbsence', { type: 'pl.childcare-188', ...input })

describe('art. 188 and force majeure in days or hours (PL18, PL19)', () => {
  it('[S43] HR confirms art. 188 first; the first request of the year chooses hours, kept for the year, 16 hours in all', async () => {
    await expect(ask({ startDate: `${YEAR}-02-01`, endDate: `${YEAR}-02-01`, hours: 2 })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'flag', key: 'childcare-188', from: `${YEAR}-01-01`, to: `${YEAR}-12-31` })
    await ask({ startDate: `${YEAR}-02-01`, endDate: `${YEAR}-02-01`, hours: 2 })
    await expect(ask({ startDate: `${YEAR}-02-02`, endDate: `${YEAR}-02-02` })).rejects.toMatchObject({ status: 409 })
    await ask({ startDate: `${YEAR}-02-03`, endDate: `${YEAR}-02-03`, hours: 8 })
    await ask({ startDate: `${YEAR}-02-04`, endDate: `${YEAR}-02-04`, hours: 6 })
    await expect(ask({ startDate: `${YEAR}-02-05`, endDate: `${YEAR}-02-05`, hours: 1 })).rejects.toMatchObject({ status: 409 })
    await expect(ask({ startDate: `${YEAR}-02-08`, endDate: `${YEAR}-02-09`, hours: 1 })).rejects.toMatchObject({ status: 400 })
  })

  it('a part-timer gets the hours pro rata, rounded up to a full hour; in days the previous employer’s days count', () => {
    const type = typesFor(plPack.types, []).find((t) => t.key === 'pl.childcare-188')!
    const facts: Facts = {
      employment: 'e', legalEntity: 'le', country: 'PL', start: '2020-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null,
      workingTime: [{ from: '2020-01-01', to: null, kind: 'fixed', weeklyHours: 30, daysPerWeek: 5, fte: 0.75, contractualLeave: null }],
      leaveSeniority: null, flags: [], previous: { childcare188Used: 1 }, settings: createSettings([]),
    }
    const day = (hours: number) => [{ date: '2027-02-01', share: hours / 6, hours, amount: hours }]
    expect(chosenLimit({ type, country: 'PL', facts, mine: [], inHours: true, days: day(12), on: '2027-02-01' }).over).toBe(false)
    expect(chosenLimit({ type, country: 'PL', facts, mine: [], inHours: true, days: day(12.5), on: '2027-02-01' }).over).toBe(true)
    expect(chosenLimit({ type, country: 'PL', facts, mine: [], inHours: false, days: [{ date: '2027-02-01', share: 1, hours: 6, amount: 6 }, { date: '2027-02-02', share: 1, hours: 6, amount: 6 }], on: '2027-02-01' }).over).toBe(true)
  })
})
