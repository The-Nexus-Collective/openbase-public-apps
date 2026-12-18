import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { FALLBACK_ZONE, localDay } from '../shared/day'
import { as, hr, hrCore, id, people, settle } from './helpers'

type Row = { employment: string; name: string; checks: { rule: string; level: string; passed?: { reason: string } }[]; blocked: boolean; monthlyBase: { amount: number; currency: string } | null; corrections: number }
type Overview = { state: string; people: Row[]; keyFigures: { people: number; blocked: number; starters: number; leavers: number; totals: Record<string, number> }; sources?: Record<string, string>; timeMonth?: string; canReopen: boolean }

let job: Awaited<ReturnType<typeof hrCore>>

/** HR Core's base pay: the employee 3,100 euros a month, raised in a month a test names. */
async function pay(raisedFrom?: string) {
  const row = (employment: string, validFrom: string, validTo: string | null, amount: string, currency: string) => ({ employment, validFrom, ...(validTo ? { validTo } : {}), amount: { amount, currency }, interval: 'month', paymentsPerYear: 12 })
  await fakeHolder('compensation@1', {
    records: [
      ...(raisedFrom ? [row(job.employeeJob, '2020-01-01', '2026-08-31', '3100.00', 'EUR'), row(job.employeeJob, raisedFrom, null, '3300.00', 'EUR')] : [row(job.employeeJob, '2020-01-01', null, '3100.00', 'EUR')]),
      row(job.colleagueJob, '2021-01-01', null, '5200.00', 'PLN'),
    ],
  })
}

beforeAll(async () => {
  job = await hrCore()
  await pay()
  // HR Core's org entry: the employee's costs split across two cost centres.
  await fakeHolder('org-assignment@1', { records: [{ employment: job.employeeJob, validFrom: '2020-01-01', costCenter: '4100', costShares: ['4100=60', '4200=40'] }] })
  // Time's months for payroll: the employee's August and September are closed.
  await fakeHolder('time-month@1', {
    records: [
      { person: people.employee.id, employment: job.employeeJob, legalEntity: job.de, month: '2026-07', state: 'closed', workedHours: 168 },
      { person: people.employee.id, employment: job.employeeJob, legalEntity: job.de, month: '2026-08', state: 'closed', workedHours: 160, overtimeHours: 2 },
      { person: people.employee.id, employment: job.employeeJob, legalEntity: job.de, month: '2026-09', state: 'open' },
    ],
  })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'category', validFrom: '2026-01-01', values: { category: 'de.regular' } })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'tax', validFrom: '2026-01-01', values: { taxId: '86095742719', employer: 'main' } })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'insurance', validFrom: '2026-01-01', values: { insuranceKind: 'private', personGroup: '101', contributionGroup: '0110' } })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'bank', validFrom: '2026-01-01', values: { iban: 'DE89370400440532013000' } })
})

const overview = async (legalEntity: string, month: string) => (await hr.action<{ data: Overview }>('monthOverview', { legalEntity, month })).data
const row = (o: Overview, employment: string) => o.people.find((p) => p.employment === employment)!
const closed = async (legalEntity: string, month: string) => {
  const [close] = await hr.collection('closes').list({ where: { legalEntity, month }, limit: 1 })
  if (close?.state !== 'closed') await hr.action('closeMonth', { legalEntity, month })
}

describe('the month close (P7, P8)', () => {
  it('[S42] an open month lists everyone on payroll with base pay, the checklist and the sources that do not answer', async () => {
    const o = await overview(job.de, '2026-08')
    expect(o).toMatchObject({ state: 'open', timeMonth: '2026-07', sources: { leave: 'none', time: 'ok', pay: 'ok' } })
    expect(row(o, job.employeeJob)).toMatchObject({ name: 'Emil Employee', blocked: false, monthlyBase: { amount: 3100, currency: 'EUR' } })
    expect(row(o, job.employeeJob).checks.map((c) => c.rule)).toContain('core.leave-missing')
    expect(o.keyFigures).toMatchObject({ people: 1, totals: { EUR: 3100 } })
    await expect(as('employee').action('monthOverview', { legalEntity: job.de, month: '2026-08' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('monthOverview', { legalEntity: job.de, month: '2026-13' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S43] a warning is passed with a reason and taken back; an error is never passed; HR keeps a note', async () => {
    await hr.action('reviewPerson', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob, pass: 'core.leave-missing', reason: 'No absences in August, checked with the team' })
    expect(row(await overview(job.de, '2026-08'), job.employeeJob).checks.find((c) => c.rule === 'core.leave-missing')).toMatchObject({ passed: { reason: 'No absences in August, checked with the team' } })
    await expect(hr.action('reviewPerson', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob, pass: 'core.leave-missing' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('reviewPerson', { legalEntity: job.pl, month: '2026-08', employment: job.colleagueJob, pass: 'core.missing-data', reason: 'Later' })).rejects.toMatchObject({ status: 400 })
    await hr.action('reviewPerson', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob, note: 'Bonus comes in September' })
    // Hours for payroll instead of Time's need a reason; Time stays the record.
    await expect(hr.action('reviewPerson', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob, hours: 170 })).rejects.toMatchObject({ status: 400 })
    await hr.action('reviewPerson', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob, hours: 170, reason: 'Two hours from the paper sheet' })
    expect(row(await overview(job.de, '2026-08'), job.employeeJob).checks.find((c) => c.rule === 'core.hours-set')).toBeTruthy()
    await hr.action('reviewPerson', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob, hours: null })
    expect(row(await overview(job.de, '2026-08'), job.employeeJob).checks.find((c) => c.rule === 'core.hours-set')).toBeUndefined()
    await hr.action('reviewPerson', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob, unpass: 'core.leave-missing' })
    expect(row(await overview(job.de, '2026-08'), job.employeeJob).checks.find((c) => c.rule === 'core.leave-missing')?.passed).toBeUndefined()
  })

  it('[S44] closing freezes the figures; the person then reads what was handed over, a colleague does not', async () => {
    await expect(as('employee').action('closeMonth', { legalEntity: job.de, month: '2026-08' })).rejects.toMatchObject({ status: 403 })
    const closed = await hr.action<{ state: string }>('closeMonth', { legalEntity: job.de, month: '2026-08', note: 'August payroll' })
    expect(closed.state).toBe('closed')
    const o = await overview(job.de, '2026-08')
    expect(o).toMatchObject({ state: 'closed', keyFigures: { people: 1, totals: { EUR: 3100 } }, canReopen: true })
    await expect(hr.action('closeMonth', { legalEntity: job.de, month: '2026-08' })).rejects.toMatchObject({ status: 409 })
    const mine = await as('employee').action<{ data: { figures: { monthlyBase: unknown; time: { workedHours: number } } } }>('personMonth', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob })
    expect(mine.data.figures).toMatchObject({ monthlyBase: { amount: 3100, currency: 'EUR' }, time: { workedHours: 168 } })
    await expect(as('colleague').action('personMonth', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('personMonth', { legalEntity: job.de, month: '2026-09', employment: job.employeeJob })).rejects.toMatchObject({ status: 403 })
  })

  it('[S45] a change dated into a closed month goes into the next close as a correction marked with its month, once', async () => {
    await closed(job.de, '2026-08')
    await pay('2026-08-01')
    const september = await overview(job.de, '2026-09')
    expect(row(september, job.employeeJob)).toMatchObject({ corrections: 1 })
    await hr.action('closeMonth', { legalEntity: job.de, month: '2026-09' })
    const [figures] = (await hr.collection('figures').list({ where: { legalEntity: job.de, month: '2026-09', kind: 'month' }, limit: 5 })) as { corrections: { month: string; part: string; before: string; after: string }[] }[]
    expect(figures?.corrections).toEqual([{ month: '2026-08', part: 'pay', field: 'base', before: '3100 EUR/month', after: '3300 EUR/month' }])
    const october = await overview(job.de, '2026-10')
    expect(row(october, job.employeeJob)).toMatchObject({ corrections: 0, monthlyBase: { amount: 3300 } })
  })

  it('[S46] a month is reopened only with a reason and while the next is open; closing again supersedes what it froze', async () => {
    await closed(job.de, '2026-09')
    await closed(job.de, '2026-08')
    await expect(hr.action('reopenMonth', { legalEntity: job.de, month: '2026-08', reason: 'Wrong bonus' })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('reopenMonth', { legalEntity: job.de, month: '2026-09', reason: ' ' })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('reopenMonth', { legalEntity: job.de, month: '2026-09', reason: 'Mine' })).rejects.toMatchObject({ status: 403 })
    await hr.action('reopenMonth', { legalEntity: job.de, month: '2026-09', reason: 'Bonus was missing' })
    expect((await overview(job.de, '2026-09')).state).toBe('open')
    await hr.action('closeMonth', { legalEntity: job.de, month: '2026-09' })
    const rows = (await hr.collection('figures').list({ where: { legalEntity: job.de, month: '2026-09', kind: 'month' }, limit: 10 })) as { superseded: boolean | null }[]
    expect(rows.filter((r) => r.superseded).length).toBe(1)
    expect(rows.filter((r) => !r.superseded).length).toBe(1)
  })

  it('[S47] with four eyes the month waits for a second person in the Approvals app, and closes once approved', async () => {
    await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2026-01-01', fourEyes: true })
    await expect(hr.action('closeMonth', { legalEntity: job.pl, month: '2026-08' })).rejects.toMatchObject({ status: 409 })
    await hr.assignRole('payroll', people.manager.id)
    try {
      const request = id()
      await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: request, state: 'pending' } } } })
      const asked = await hr.action<{ id: string; state: string }>('closeMonth', { legalEntity: job.pl, month: '2026-08' })
      expect(asked.state).toBe('inApproval')
      await settle()
      expect(await hr.collection('closes').get(asked.id)).toMatchObject({ state: 'inApproval', approval: expect.stringContaining(request), submittedBy: people.admin.id })
      expect((await overview(job.pl, '2026-08')).state).toBe('inApproval')
      const approved = await fakeHolder('approval@1', { records: [{ id: request, subject: people.admin.id, kind: 'payroll-close', title: 'Close', target: `close:${asked.id}`, decidedBy: people.manager.id }] })
      await approved.raise('approved', request)
      await settle()
      expect(await hr.collection('closes').get(asked.id)).toMatchObject({ state: 'closed', closedBy: people.manager.id })
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
  })

  it('[S77] OPEN-230: with four eyes a close never closes by itself; when Approvals refuses, the month waits, HR hears why and takes the close back', async () => {
    await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2026-01-01', fourEyes: true })
    await hr.assignRole('payroll', people.manager.id)
    try {
      // Approvals refuses a request an app does not make as itself; any refusal must leave the month waiting.
      await fakeHolder('approval@1', { records: [], answers: { request: { error: { status: 403, message: 'Apps ask for approvals as themselves' } } } })
      const asked = await hr.action<{ id: string; state: string }>('closeMonth', { legalEntity: job.pl, month: '2026-06' })
      expect(asked.state).toBe('inApproval')
      await settle()
      expect(await hr.collection('closes').get(asked.id)).toMatchObject({ state: 'inApproval', approvalIssue: 'failed' })
      expect((await hr.collection('closes').get(asked.id) as { approval?: string | null }).approval ?? null).toBeNull()
      const o = (await hr.action<{ data: Overview & { close: { approvalIssue: string | null } } }>('monthOverview', { legalEntity: job.pl, month: '2026-06' })).data
      expect(o).toMatchObject({ state: 'inApproval', close: { approvalIssue: 'failed' } })
      const told = (await hr.notifications.list({ limit: 100 })).items as { path?: string; title?: string; body?: string }[]
      expect(told.some((n) => n.path === '/months' && String(n.title).includes('was not asked') && String(n.body).includes('refused'))).toBe(true)
      // Closing again while it waits is refused; nobody closes it but the Approvals app.
      await expect(hr.action('closeMonth', { legalEntity: job.pl, month: '2026-06' })).rejects.toMatchObject({ status: 409 })
      await expect(as('employee').action('withdrawClose', { legalEntity: job.pl, month: '2026-06' })).rejects.toMatchObject({ status: 403 })
      expect(await hr.action('withdrawClose', { legalEntity: job.pl, month: '2026-06' })).toMatchObject({ state: 'open' })
      const frozen = (await hr.collection('figures').list({ where: { close: asked.id }, limit: 10 })) as { superseded: boolean | null }[]
      expect(frozen.length).toBeGreaterThan(0)
      expect(frozen.every((r) => r.superseded)).toBe(true)
      await expect(hr.action('withdrawClose', { legalEntity: job.pl, month: '2026-06' })).rejects.toMatchObject({ status: 409 })
      // Once Approvals takes the request, closing again asks it and clears the issue.
      const request = id()
      await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: request, state: 'pending' } } } })
      const again = await hr.action<{ id: string; state: string }>('closeMonth', { legalEntity: job.pl, month: '2026-06' })
      expect(again.state).toBe('inApproval')
      await settle()
      expect(await hr.collection('closes').get(asked.id)).toMatchObject({ state: 'inApproval', approval: expect.stringContaining(request) })
      expect((await hr.collection('closes').get(asked.id) as { approvalIssue?: string | null }).approvalIssue ?? null).toBeNull()
      // A policy that needs no approval answers the request approved: the month closes then, and only then.
      await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: id(), state: 'approved' } } } })
      const free = await hr.action<{ id: string; state: string }>('closeMonth', { legalEntity: job.pl, month: '2026-05' })
      expect(free.state).toBe('inApproval')
      await settle()
      expect(await hr.collection('closes').get(free.id)).toMatchObject({ state: 'closed' })
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
  })

  it('OPEN-230: without an Approvals app or a second payroll person, a four-eyes month never closes', async () => {
    await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2026-01-01', fourEyes: true })
    // Nobody else holds a payroll role: refused before anything is frozen.
    await expect(hr.action('closeMonth', { legalEntity: job.pl, month: '2026-04' })).rejects.toMatchObject({ status: 409 })
    await hr.assignRole('payroll', people.manager.id)
    try {
      await fakeHolder('approval@1', { records: [], answers: { request: { error: { status: 409, message: 'busy' } } } })
      for (const month of ['2026-04', '2026-03']) {
        const res = await hr.action<{ id: string; state: string }>('closeMonth', { legalEntity: job.pl, month })
        expect(res.state).not.toBe('closed')
        await settle()
        expect(await hr.collection('closes').get(res.id)).toMatchObject({ state: 'inApproval', approvalIssue: 'failed' })
      }
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
  })

  it('[S49] payroll questions are answered only for an absence of the month, and only by the payroll roles', async () => {
    await expect(hr.action('answerAbsence', { legalEntity: job.de, month: '2026-10', employment: job.employeeJob, absence: 'no-such-absence', values: { thirdParty: true } })).rejects.toMatchObject({ status: 404 })
    await expect(as('employee').action('answerAbsence', { legalEntity: job.de, month: '2026-10', employment: job.employeeJob, absence: 'a1', values: { thirdParty: true } })).rejects.toMatchObject({ status: 403 })
  })

  it('[S50] a close rejected in the Approvals app opens the month again; nobody runs a close’s steps directly', async () => {
    await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2026-01-01', fourEyes: true })
    await hr.assignRole('payroll', people.manager.id)
    try {
      const request = id()
      await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: request, state: 'pending' } } } })
      const asked = await hr.action<{ id: string; state: string }>('closeMonth', { legalEntity: job.pl, month: '2026-07' })
      expect(asked.state).toBe('inApproval')
      await settle()
      for (const step of ['close', 'submit', 'approve', 'decline', 'reopen', 'withdraw']) await expect(as('employee').collection('closes').transition(asked.id, step)).rejects.toMatchObject({ status: expect.any(Number) })
      await expect(hr.collection('closes').transition(asked.id, 'decline')).rejects.toMatchObject({ status: expect.any(Number) })
      const rejected = await fakeHolder('approval@1', { records: [{ id: request, subject: people.admin.id, kind: 'payroll-close', title: 'Close', target: `close:${asked.id}`, note: 'Bonus missing' }] })
      await rejected.raise('rejected', request)
      await settle()
      expect(await hr.collection('closes').get(asked.id)).toMatchObject({ state: 'open', note: 'Bonus missing' })
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
  })

  it('[S72] Leave’s absences reach the close: an unreceived sick note, the end of continued pay, the questions to answer and the leave left at the month’s end', async () => {
    const sick = { absence: 'a-sick-1', person: people.employee.id, employment: job.employeeJob, personnelNumber: '1001', startDate: '2026-11-02', endDate: '2026-11-20', half: 'none', type: 'sick', category: 'sick', unit: 'days', from: '2026-11-02', to: '2026-11-20', calendarDays: 19, days: 15, hours: 120, amount: 0, followsIllness: null, certificate: 'expected', certificateKind: 'eau', receivedOn: null, counters: [{ rule: 'de.LD13.continued-pay', used: 42, limit: 42, unit: 'days', per: 'illness', endsOn: '2026-11-13' }] }
    await fakeHolder('absence-payroll@1', { records: [], answers: { month: { result: { sickDetails: true, absences: [sick], next: null } }, exit: { result: { year: 2026, unit: 'days', left: 0, inLieu: 0, figures: {} } }, balance: { result: { unit: 'days', available: 12, lines: [{ year: 2025, part: 'statutory', granted: 5, taken: 5, left: 0, expiresOn: '2026-03-31' }, { year: 2026, part: 'statutory', granted: 30, taken: 18, left: 12, expiresOn: null }] } } } })
    try {
      const o = await overview(job.de, '2026-11')
      expect(o.sources).toMatchObject({ leave: 'ok' })
      const rules = row(o, job.employeeJob).checks.map((c) => c.rule)
      expect(rules).toEqual(expect.arrayContaining(['core.certificate-missing', 'de.LD13.continued-pay-end', 'core.questions-open']))
      await expect(hr.action('answerAbsence', { legalEntity: job.de, month: '2026-11', employment: job.employeeJob, absence: 'a-sick-1', values: { accident: 'sometimes' } })).rejects.toMatchObject({ status: 400 })
      await hr.action('answerAbsence', { legalEntity: job.de, month: '2026-11', employment: job.employeeJob, absence: 'a-sick-1', values: { accident: 'none', thirdParty: false } })
      expect(row(await overview(job.de, '2026-11'), job.employeeJob).checks.map((c) => c.rule)).not.toContain('core.questions-open')
      const detail = await hr.action<{ data: { figures: { absences: { absence: string; days: number }[]; answers: Record<string, unknown> } } }>('personMonth', { legalEntity: job.de, month: '2026-11', employment: job.employeeJob })
      expect(detail.data.figures).toMatchObject({ job: { costCenter: '4100', costShares: ['4100=60', '4200=40'] }, absences: [{ absence: 'a-sick-1', days: 15 }], balance: { unit: 'days', on: '2026-11-30', available: 12, taken: 23, left: 12 }, answers: { 'a-sick-1': { accident: 'none', thirdParty: false } } })
    } finally {
      await fakeHolder('absence-payroll@1', { records: [], answers: { month: { error: { status: 403, message: 'not named' } } } })
    }
  })

  it('HR Core’s personal details and pay components reach the month: names from employee@1, what is missing warned, a quarterly bonus in its month, all frozen by the close', async () => {
    await fakeHolder('personal-details@1', { records: [{ employee: job.employee, namePrefix: 'von', nameSuffix: 'Freiherr', dateOfBirth: '1990-04-02', nationality: 'DE', street: 'Hauptstraße 12a', postalCode: '10115', city: 'Berlin', country: 'DE' }] })
    await fakeHolder('pay-component@1', { records: [{ employment: job.employeeJob, kind: 'bonus', name: 'Quarterly bonus', amount: { amount: '500.00', currency: 'EUR' }, recurrence: 'quarterly', validFrom: '2026-01-01' }] })
    try {
      const o = await overview(job.de, '2026-07')
      expect(o.sources).toMatchObject({ personal: 'ok', pay: 'ok' })
      const check = row(o, job.employeeJob).checks.find((c) => c.rule === 'de.PD30.personal-missing') as { data?: { fields?: string } } | undefined
      expect(check?.data?.fields).toBe('gender,birthName,birthPlace,birthCountry')
      type Detail = { data: { figures: { personal: Record<string, unknown>; components: { kind: string; amount: { amount: number } }[] } } }
      const july = await hr.action<Detail>('personMonth', { legalEntity: job.de, month: '2026-07', employment: job.employeeJob })
      expect(july.data.figures.personal).toMatchObject({ firstName: 'Emil', lastName: 'Employee', namePrefix: 'von', nameSuffix: 'Freiherr', dateOfBirth: '1990-04-02', city: 'Berlin' })
      expect(july.data.figures.personal).not.toHaveProperty('employee')
      expect(july.data.figures.components).toMatchObject([{ kind: 'bonus', amount: { amount: 500 } }])
      const august = await hr.action<Detail>('personMonth', { legalEntity: job.de, month: '2026-08', employment: job.employeeJob })
      expect(august.data.figures.components).toEqual([])
      await hr.action('closeMonth', { legalEntity: job.de, month: '2026-07' })
      await fakeHolder('personal-details@1', { records: [] })
      const frozen = await hr.action<Detail>('personMonth', { legalEntity: job.de, month: '2026-07', employment: job.employeeJob })
      expect(frozen.data.figures.personal).toMatchObject({ namePrefix: 'von', nameSuffix: 'Freiherr', dateOfBirth: '1990-04-02' })
    } finally {
      await fakeHolder('personal-details@1', { records: [] })
      await fakeHolder('pay-component@1', { records: [] })
    }
  })

  it('[S48] the months of a legal entity show their state; the payroll roles are reminded on the day the legal entity set', async () => {
    await closed(job.de, '2026-09')
    const { items } = await hr.action<{ items: { month: string; state: string }[] }>('closeList', { legalEntity: job.de })
    expect(items).toHaveLength(13)
    expect(items.find((m) => m.month === '2026-09')?.state).toBe('closed')
    const today = localDay(FALLBACK_ZONE)
    await hr.action('saveSettings', { legalEntity: job.nl, validFrom: '2026-01-01', reminderDay: Math.min(28, Number(today.slice(8, 10))), notOnPayroll: ['contractor'] })
    await hr.triggers.fire('remindClose')
    await settle()
    const told = await hr.notifications.list({ limit: 50 })
    if (Number(today.slice(8, 10)) <= 28) expect(told.items.some((n) => n.path === '/months')).toBe(true)
  })

  it('on the reminder day HR hears how many people lack personal details and, in Poland, turn 26, through HR Core’s questions and never a value', async () => {
    const today = localDay(FALLBACK_ZONE)
    if (Number(today.slice(8, 10)) > 28) return
    for (const legalEntity of [job.de, job.pl]) await hr.action('saveSettings', { legalEntity, validFrom: `${today.slice(0, 7)}-01`, reminderDay: Number(today.slice(8, 10)) })
    await hr.triggers.fire('remindClose')
    await settle()
    const titles = (await hr.notifications.list({ limit: 100 })).items.map((n) => String((n as { title?: unknown }).title ?? ''))
    expect(titles.some((t) => t.includes('what payroll needs: 1'))).toBe(true)
    expect(titles.some((t) => t.includes('turn 26 this month') && t.endsWith(': 1'))).toBe(true)
  })
})
