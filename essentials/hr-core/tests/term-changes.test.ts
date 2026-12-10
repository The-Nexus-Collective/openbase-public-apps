import { describe, expect, it } from 'vitest'
import { gathers, needsChangeStatement, owedHeading, requestDue, termChangeNotice } from '../shared/term-changes'
import { as, day, hire, hr, people, settle, unique, week, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Owed = { id: string; employment: string; kind: string; items: string[]; effectiveOn: string | null; receivedOn: string | null; dueOn: string; dueRestOn: string | null; statedOn: string | null; givenOutside: boolean; closedBy: string | null; closedAt: string | null }
const eur = (amount: string) => ({ amount, currency: 'EUR' })
const owed = async (employee: string) => (await hr.action<{ changes: Owed[] }>('termChangeList', { employee })).changes
const open = async (employee: string) => (await owed(employee)).filter((c) => !c.statedOn && !c.givenOutside)

describe('statements of changed terms (§ 3 and § 5 NachwG, art. 29 § 3² KP)', () => {
  it('[S281] OPEN-235: the heading names a request by its own two days, and a change by its own day, never an older change', () => {
    const today = '2026-12-11'
    const old = { kind: 'change', dueOn: '2023-01-01' }
    const next = { kind: 'change', dueOn: '2027-01-01' }
    const request = { kind: 'request', ...requestDue(today) }
    expect(request).toMatchObject({ dueOn: '2026-12-18', dueRestOn: '2027-01-11' })
    expect(owedHeading([old, request], today)).toEqual({ kind: 'requested', dueOn: '2026-12-18', dueRestOn: '2027-01-11', late: false })
    expect(owedHeading([old, next], today)).toEqual({ kind: 'owed', dueOn: '2027-01-01', lateSince: '2023-01-01' })
    expect(owedHeading([next], today)).toEqual({ kind: 'owed', dueOn: '2027-01-01', lateSince: null })
    expect(owedHeading([old, { kind: 'change', dueOn: '2024-01-01' }], today)).toEqual({ kind: 'overdue', dueOn: '2023-01-01' })
    expect(owedHeading([{ kind: 'request', dueOn: '2026-12-01', dueRestOn: '2026-12-24' }], today)).toMatchObject({ kind: 'requested', late: true })
    expect(owedHeading([], today)).toBeNull()
  })

  it('[S280] a change of pay, working time, leave, job or contract dates after the start asks HR for the statement by the day it takes effect; the agreement’s own pay scale and corrections do not', async () => {
    expect(needsChangeStatement({ startDate: '2026-01-01' }, 'DE', '2026-01-01')).toBe(false)
    expect(needsChangeStatement({ startDate: '2026-01-01' }, 'DE', '2026-03-01')).toBe(true)
    expect(needsChangeStatement({ startDate: '2026-01-01' }, 'PL', '2026-03-01')).toBe(true)
    expect(needsChangeStatement({ startDate: '2026-01-01' }, 'NO', '2026-03-01')).toBe(false)
    expect(needsChangeStatement({ startDate: '2026-01-01', exitDate: '2026-02-28' }, 'DE', '2026-03-01')).toBe(false)
    expect(termChangeNotice({ kind: 'change', dueOn: '2026-03-10' }, '2026-03-02')).toBeNull()
    expect(termChangeNotice({ kind: 'change', dueOn: '2026-03-10' }, '2026-03-03')).toBe('soon')
    expect(termChangeNotice({ kind: 'change', dueOn: '2026-03-10' }, '2026-03-11')).toBe('late')
    expect(termChangeNotice({ kind: 'change', dueOn: '2026-03-10', statedOn: '2026-03-09' }, '2026-03-11')).toBeNull()
    expect(termChangeNotice({ kind: 'request', dueOn: '2026-03-10' }, '2026-03-03')).toBe('soon')

    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Nachweis GmbH'), country: 'DE', currency: 'EUR' })
    const made = await hire({ firstName: 'Nina', lastName: unique('Änderung'), legalEntity: entity.id, startDate: day(-100), collectiveAgreement: 'TV-L' })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-100), ...week(8), leaveEntitlement: 30 })
    await hr.action('setPay', { employment: made.id, validFrom: day(-100), amount: eur('4000'), interval: 'month' })
    await settle()
    // The terms from the first day are the first statement's.
    expect(await open(made.employee)).toEqual([])

    await hr.action('setPay', { employment: made.id, validFrom: day(10), amount: eur('4200'), interval: 'month', reason: 'raise' })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(5), ...week(7), leaveEntitlement: 28 })
    await hr.action('assign', { employment: made.id, validFrom: day(20), jobTitle: 'Teamleitung' })
    const [change] = await open(made.employee)
    expect(change).toMatchObject({ kind: 'change', items: ['leave', 'pay', 'work', 'workingTime'], effectiveOn: day(5), dueOn: day(5) })
    expect(await open(made.employee)).toHaveLength(1)

    expect(await hr.action('markStatementGiven', { employment: made.id })).toEqual({ closed: 1 })
    expect(await open(made.employee)).toEqual([])
    await hr.action('setPay', { employment: made.id, validFrom: day(40), amount: eur('4300'), interval: 'month', reason: 'pay-scale' })
    await hr.action('setPay', { employment: made.id, validFrom: day(-50), amount: eur('4010'), interval: 'month', reason: 'correction' })
    expect(await open(made.employee)).toEqual([])
    await hr.action('updateEmployment', { employment: made.id, contractEndDate: day(400) })
    expect(await open(made.employee)).toMatchObject([{ items: ['fixedTerm'], dueOn: day(0) }])

    const norway = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Vilkår AS'), country: 'NO', currency: 'NOK' })
    const nils = await hire({ firstName: 'Nils', lastName: unique('Endring'), legalEntity: norway.id, startDate: day(-100) })
    await hr.action('setPay', { employment: nils.id, validFrom: day(10), amount: { amount: '50000', currency: 'NOK' }, interval: 'month' })
    expect(await open(nils.employee)).toEqual([])
  })

  it('[S280] a change entered after its day keeps that day as its own, overdue, and never moves another change’s day; a new name of a pay component is no change', async () => {
    expect(gathers('2026-03-10', '2026-03-20', '2026-03-01')).toBe(true)
    expect(gathers('2026-03-10', '2026-03-10', '2026-04-01')).toBe(true)
    expect(gathers('2024-01-01', '2026-01-01', '2026-12-07')).toBe(false)
    expect(gathers('2026-12-20', '2026-01-01', '2026-12-07')).toBe(false)

    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Nachtrag GmbH'), country: 'DE', currency: 'EUR' })
    const made = await hire({ firstName: 'Nora', lastName: unique('Nachtrag'), legalEntity: entity.id, startDate: '2015-04-01' })
    await hr.action('setPay', { employment: made.id, validFrom: '2015-04-01', amount: eur('3000'), interval: 'month' })
    // Entered today, as when a company is set up: a raise of this year and an allowance of an earlier one.
    await hr.action('setPay', { employment: made.id, validFrom: day(-60), amount: eur('3200'), interval: 'month', reason: 'raise' })
    const part = await hr.action<{ id: string }>('savePayComponent', { employment: made.id, kind: 'allowance', name: 'Ticket', amount: eur('49'), recurrence: 'monthly', validFrom: day(-700) })
    expect((await open(made.employee)).map((c) => [c.items, c.effectiveOn, c.dueOn])).toEqual([
      [['pay'], day(-60), day(-60)],
      [['pay'], day(-700), day(-700)],
    ])
    expect(termChangeNotice({ kind: 'change', dueOn: day(-60) }, day(0))).toBe('late')
    // Changes still ahead gather in a change of their own, due on the first of them.
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(30), ...week(7) })
    await hr.action('assign', { employment: made.id, validFrom: day(15), jobTitle: 'Teamleitung' })
    expect((await open(made.employee))[0]).toMatchObject({ items: ['work', 'workingTime'], effectiveOn: day(15), dueOn: day(15) })
    expect(await open(made.employee)).toHaveLength(3)

    await hr.action('markStatementGiven', { employment: made.id })
    await hr.action('savePayComponent', { component: part.id, name: 'Deutschlandticket', note: 'From the works agreement' })
    expect(await open(made.employee)).toEqual([])
    // A new amount for a component that runs changes the terms from now on, not from the day it began.
    await hr.action('savePayComponent', { component: part.id, amount: eur('58') })
    expect(await open(made.employee)).toMatchObject([{ items: ['pay'], dueOn: day(0) }])
  })

  it('[S280] someone employed since before August 2022 asks for the statement: the main terms are due in seven days, the rest in a month; later employments and Poland have it by § 2 already', async () => {
    expect(requestDue('2026-03-02')).toEqual({ dueOn: '2026-03-09', dueRestOn: '2026-04-02' })
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Alt GmbH'), country: 'DE' })
    const [old, recent] = await Promise.all([
      hireNow({ firstName: 'Olga', lastName: unique('Altvertrag'), legalEntity: entity.id, startDate: '2020-01-01' }),
      hireNow({ firstName: 'Rita', lastName: unique('Neu'), legalEntity: entity.id, startDate: '2023-01-01' }),
    ])
    await settle()
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Stara Sp. z o.o.'), country: 'PL' })
    const pawel = await hire({ firstName: 'Paweł', lastName: unique('Stary'), legalEntity: polish.id, startDate: '2020-01-01' })
    const asked = await hr.action<{ change: Owed }>('recordStatementRequest', { employment: old.id, receivedOn: day(-2) })
    expect(asked.change).toMatchObject({ kind: 'request', receivedOn: day(-2), statedOn: null })
    expect(asked.change.dueOn).toBe(requestDue(day(-2)).dueOn)
    await expect(hr.action('recordStatementRequest', { employment: recent.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('recordStatementRequest', { employment: pawel.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('recordStatementRequest', { employment: old.id, receivedOn: day(3) })).rejects.toMatchObject({ status: 400 })
    expect(await hr.action('markStatementGiven', { employment: old.id })).toEqual({ closed: 1 })
  })

  it('[S281] only HR of the person reads, records and closes the statements owed', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Nur HR GmbH'), country: 'DE' })
    const made = await hire({ firstName: 'Ina', lastName: unique('Intern'), legalEntity: entity.id, startDate: '2020-01-01' })
    const asked = await hr.action<{ change: Owed }>('recordStatementRequest', { employment: made.id })
    for (const who of ['member', 'employee', 'colleague', 'manager'] as const) {
      const client = as(who)
      const calls = [
        () => client.action('termChangeList', { employee: made.employee }),
        () => client.action('recordStatementRequest', { employment: made.id }),
        () => client.action('markStatementGiven', { employment: made.id }),
        () => client.action('markStatementGivenOutside', { change: asked.change.id }),
        () => client.action('markStatementsGivenOutside', { employments: [made.id], upTo: day(0) }),
      ]
      for (const call of calls) expect([403, 404]).toContain(await call().then(() => 200, (err: { status?: number }) => err.status))
    }
  })

  it('[S285] HR records statements as given outside Openbase, one at a time or up to a date, apart from those given in Openbase and with who marked them and when', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Papier GmbH'), country: 'DE', currency: 'EUR' })
    const made = await hire({ firstName: 'Pia', lastName: unique('Papier'), legalEntity: entity.id, startDate: '2015-04-01' })
    await hr.action('setPay', { employment: made.id, validFrom: '2015-04-01', amount: eur('3000'), interval: 'month' })
    // History entered while the company is set up, and one change still ahead.
    await hr.action('savePayComponent', { employment: made.id, kind: 'allowance', name: 'Ticket', amount: eur('49'), recurrence: 'monthly', validFrom: day(-400) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-200), amount: eur('3200'), interval: 'month', reason: 'raise' })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-100), ...week(7) })
    await hr.action('assign', { employment: made.id, validFrom: day(20), jobTitle: 'Teamleitung' })
    const before = await open(made.employee)
    expect(before.map((c) => c.effectiveOn)).toEqual([day(20), day(-100), day(-200), day(-400)])
    const byDay = (on: string) => before.find((c) => c.effectiveOn === on)!

    await expect(as('member').action('markStatementGivenOutside', { change: byDay(day(-400)).id })).rejects.toMatchObject({ status: expect.any(Number) })
    const one = await hr.action<{ change: Owed }>('markStatementGivenOutside', { change: byDay(day(-400)).id, on: day(-390) })
    expect(one.change).toMatchObject({ givenOutside: true, statedOn: day(-390), closedBy: people.admin.id })
    expect(Date.parse(one.change.closedAt!)).toBeGreaterThan(Date.now() - 60_000)
    expect(termChangeNotice(one.change, day(0))).toBeNull()
    await expect(hr.action('markStatementGivenOutside', { change: byDay(day(-400)).id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('markStatementGivenOutside', { change: byDay(day(-200)).id, on: day(1) })).rejects.toMatchObject({ status: 400 })

    // Up to a date, for the setup: what took effect later stays owed.
    await expect(hr.action('markStatementsGivenOutside', { employments: [made.id], upTo: day(1) })).rejects.toMatchObject({ status: 400 })
    expect(await hr.action('markStatementsGivenOutside', { employments: [made.id], upTo: day(-150) })).toEqual({ closed: 1 })
    expect((await open(made.employee)).map((c) => c.effectiveOn)).toEqual([day(20), day(-100)])
    const all = await owed(made.employee)
    expect(all.find((c) => c.id === byDay(day(-200)).id)).toMatchObject({ givenOutside: true, statedOn: null, closedBy: people.admin.id })

    // Given in Openbase stays apart from given outside it.
    expect(await hr.action('markStatementGiven', { employment: made.id })).toEqual({ closed: 2 })
    const closed = await owed(made.employee)
    expect(closed.filter((c) => c.givenOutside).map((c) => c.effectiveOn).sort()).toEqual([day(-400), day(-200)])
    for (const c of closed.filter((x) => !x.givenOutside)) expect(c).toMatchObject({ statedOn: day(0), closedBy: people.admin.id })
    expect(await open(made.employee)).toEqual([])
  })
})
