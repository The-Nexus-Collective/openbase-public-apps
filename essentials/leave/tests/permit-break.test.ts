import { describe, expect, it } from 'vitest'
import { as, company, hr, LAST_YEAR, people, settle } from './helpers'

type Notice = { to: string; due: string; content: { finding: { data: Record<string, unknown> } } }
const noticesOf = async (employment: string) => (await hr.collection('notices').list({ where: { employment, rule: 'pl.OP15.permit-break' }, limit: 5 })) as Notice[]

// HR Core's fake answers the same for every employment; the ref in it only has to be one.
const PERMIT = { workPermit: { result: { employment: 'employment@1:0b6c2a7e-1d3f-4e5a-8b9c-0d1e2f3a4b5c:7d5b1f0e-4c1a-4f7e-9a51-0c2d3e4f5a61', on: `${LAST_YEAR}-04-02`, needed: true, valid: true } } }

describe('a break in work of a person on a work permit (Poland, OP15)', () => {
  it('[S81] HR hears once when the break runs past 2 months, with the day the voivode must be told by', async () => {
    const c = await company('PL', {}, {}, PERMIT)
    await hr.action('requestAbsence', { type: 'pl.parental', startDate: `${LAST_YEAR}-02-02`, endDate: `${LAST_YEAR}-03-13`, person: people.manager.id })
    await hr.action('requestAbsence', { type: 'pl.parental', startDate: `${LAST_YEAR}-03-14`, endDate: `${LAST_YEAR}-04-10`, person: people.manager.id })
    await settle()
    await hr.action('recalculate', { employment: c.eManager })
    await settle()
    const told = await noticesOf(c.eManager)
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ to: 'hr', due: `${LAST_YEAR}-04-02` })
    expect(told[0]!.content.finding.data).toMatchObject({ from: `${LAST_YEAR}-02-02`, months: 2, due: `${LAST_YEAR}-04-09` })
    await hr.action('recalculate', { employment: c.eManager })
    await settle()
    expect(await noticesOf(c.eManager)).toHaveLength(1)
    expect(await as('colleague').collection('notices').list({ where: { rule: 'pl.OP15.permit-break' }, limit: 5 })).toEqual([])
  })
})
