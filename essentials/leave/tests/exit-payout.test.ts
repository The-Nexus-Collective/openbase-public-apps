import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, LAST_YEAR, people, plannedDayByDay, plannedEveryDay, settle, type Company, type Made } from './helpers'

type Entry = { id: string; year: number; part: string; kind: string; amount: number; rule: string | null; on: string | null; reverses?: string | null }
type Line = { year: number; part: string; granted: number; taken: number; paidOut: number; left: number }

const entriesOf = async (employment: string) => (await hr.collection('ledger').list({ where: { employment }, limit: 200 })) as Entry[]
const standing = (list: Entry[]) => list.filter((e) => !e.reverses && !list.some((x) => x.reverses === e.id))
const sum = (list: { amount: number }[]) => Math.round(list.reduce((s, e) => s + e.amount, 0) * 1e4) / 1e4

let c: Company
beforeAll(async () => {
  // The employee left on 30 June of last year: what is left is paid out (§ 7 (4) BUrlG).
  c = await company('DE', { exitDate: `${LAST_YEAR}-06-30` })
})

describe('payout at the exit (OPEN-232)', () => {
  it('[S103] Leave books what is left at the last day as paid out, once; the account shows it, and Payroll data reads it as paid in lieu', async () => {
    await hr.action('requestAbsence', { type: 'vacation', startDate: `${LAST_YEAR}-02-16`, endDate: `${LAST_YEAR}-02-18`, person: people.employee.id, employment: c.eEmployee })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const paid = standing(await entriesOf(c.eEmployee)).filter((e) => e.kind === 'payout')
    expect(paid.length).toBeGreaterThan(0)
    expect(paid.every((e) => e.rule === 'core.L11.payout' && e.on === `${LAST_YEAR}-06-30`)).toBe(true)
    const total = -sum(paid)
    expect(total).toBeGreaterThan(0)

    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(-sum(standing(await entriesOf(c.eEmployee)).filter((e) => e.kind === 'payout'))).toBe(total)

    const account = await hr.action<{ lines: Line[] }>('account', { person: people.employee.id, employment: c.eEmployee })
    const ofYear = account.lines.filter((l) => l.year === LAST_YEAR)
    expect(sum(ofYear.map((l) => ({ amount: l.paidOut })))).toBe(total)
    expect(sum(ofYear.map((l) => ({ amount: l.taken })))).toBe(3)
    expect(sum(ofYear.map((l) => ({ amount: l.left })))).toBe(0)

    // absence-payroll@1: `exit` answers what was paid in lieu; `balance` at the last day counts it as paid out, not taken.
    const exit = await hr.action<{ left: number; inLieu: number }>('payrollExit', { employment: c.eEmployee })
    expect(exit).toMatchObject({ left: total, inLieu: total })
    const balance = await hr.action<{ available: number; lines: Line[] }>('payrollBalance', { employment: c.eEmployee, on: `${LAST_YEAR}-06-30` })
    expect(balance.available).toBe(0)
    expect(sum(balance.lines.map((l) => ({ amount: l.taken })))).toBe(3)
    expect(sum(balance.lines.map((l) => ({ amount: l.paidOut })))).toBe(total)
  })
})

describe('sickness during leave, night by night (OPEN-232)', () => {
  it('[S104] a certified sickness whose last day moves into approved leave gives those days back in the next run', async () => {
    const c2 = await company('DE')
    await plannedEveryDay(c2, '2041-01-01', '2041-12-31')
    const leave = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2041-05-20', endDate: '2041-05-24', person: people.employee.id })
    await settle()
    const ill = await as('employee').action<Made>('requestAbsence', { type: 'sick', startDate: '2041-05-13', openEnd: true })
    await settle()
    expect((await hr.collection('absences').get(ill.id))?.endDate).toBe('2041-05-19')
    expect((await hr.action<{ givenBack: string[] }>('markCertificate', { absence: ill.id, state: 'received', reference: 'eAU 42' })).givenBack).toEqual([])
    await as('employee').action('endAbsence', { absence: ill.id, endDate: '2041-05-21' })
    await settle()
    const after = await hr.collection('absences').get(leave.id)
    expect(after?.amount).toBe(3)
    expect((after?.givenBack as { date: string }[]).map((b) => b.date)).toEqual(['2041-05-20', '2041-05-21'])
    // Another night changes nothing.
    await hr.action('recalculate', { employment: c2.eEmployee })
    await settle()
    expect((await hr.collection('absences').get(leave.id))?.amount).toBe(3)
    await plannedDayByDay(c2)
  })
})
