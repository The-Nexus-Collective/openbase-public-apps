import { beforeAll, describe, expect, it } from 'vitest'
import { as, berlin, daysAgo, hr, hrCore, people, settle, warsaw, type DayRow } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

const dayOf = async (persona: Parameters<typeof as>[0], person: string, date: string): Promise<DayRow | undefined> =>
  ((await as(persona).collection('days').list({ where: { person, date }, limit: 5 })) as unknown as DayRow[])[0]

describe('workdays under the country rules', () => {
  it('[S22] eleven hours without a break in Germany warn twice, and the time still counts', async () => {
    const day = daysAgo(10)
    const made = await as('employee').action<{ state: string }>('saveEntry', { start: berlin(day, '07:00'), end: berlin(day, '18:00') })
    expect(made.state).toBe('confirmed')
    await settle()
    const d = await dayOf('employee', people.employee.id, day)
    expect(d).toMatchObject({ workedMinutes: 660, deductedMinutes: 0 })
    expect(d?.findings.map((f) => f.rule).sort()).toEqual(['de.G1.daily-max', 'de.G2.break'])
  })

  it('[S24] ten hours without a break in Poland: breaks are paid, nothing is deducted or warned', async () => {
    // A weekday: work on a Polish Sunday owes a day off, which turns overdue and warns once its span has passed.
    let back = 10
    while ([0, 6].includes(new Date(`${daysAgo(back)}T12:00:00Z`).getUTCDay())) back += 1
    const day = daysAgo(back)
    await as('colleague').action('saveEntry', { start: warsaw(day, '07:00'), end: warsaw(day, '17:00') })
    await settle()
    const d = await dayOf('colleague', people.colleague.id, day)
    expect(d).toMatchObject({ workedMinutes: 600, deductedMinutes: 0, findings: [] })
  })

  it('[S27] a German night shift shows its hours per tax-free window', async () => {
    const d1 = daysAgo(21)
    await as('employee').action('saveEntry', { start: berlin(d1, '22:00'), end: berlin(daysAgo(20), '06:00'), breakMinutes: 0, reason: 'Night shift for the release' })
    await settle()
    const d = await dayOf('employee', people.employee.id, d1)
    expect(d?.windows).toMatchObject({ night: 8, 'night-high': 4 })
  })

  it('[S30][S31] the manager reads an employee’s workday, a colleague does not', async () => {
    const day = daysAgo(9)
    await as('employee').action('saveEntry', { start: berlin(day, '08:00'), end: berlin(day, '12:00') })
    await settle()
    expect(await dayOf('manager', people.employee.id, day)).toBeDefined()
    expect(await dayOf('colleague', people.employee.id, day)).toBeUndefined()
  })
})

describe('flags', () => {
  it('[S25] HR flags someone as under 18 and the person reads it', async () => {
    const { id } = await hr.action<{ id: string }>('setFlag', { person: people.member.id, kind: 'under-18', from: '2026-01-01' })
    expect(await as('member').collection('flags').get(id)).toMatchObject({ kind: 'under-18' })
    await hr.action('endFlag', { id, to: '2026-06-30' })
    expect(await hr.collection('flags').get(id)).toMatchObject({ to: '2026-06-30' })
  })

  it('[S26] a manager never reads flags, and an employee never sets one', async () => {
    const { id } = await hr.action<{ id: string }>('setFlag', { person: people.colleague.id, kind: 'pregnant', from: '2026-01-01', to: '2026-01-31' })
    expect(await as('manager').collection('flags').get(id)).toBeNull()
    await expect(as('employee').action('setFlag', { person: people.employee.id, kind: 'under-18', from: '2026-01-01' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('setFlag', { person: people.employee.id, kind: 'on-strike', from: '2026-01-01' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S28][S29] a warning that follows from a flag reaches the person and HR, never the manager', async () => {
    // A weekday: on a weekend the minors' rules add their Sunday or Saturday warning to the daily one.
    // HR records it with a reason, which counts at once wherever the edit window is: the person's own
    // entry would depend on the clock (the window counts Berlin days, daysAgo UTC days). Days 24–28 are
    // used by no other test of the employee.
    let back = 24
    while ([0, 6].includes(new Date(`${daysAgo(back)}T12:00:00Z`).getUTCDay())) back += 1
    const day = daysAgo(back)
    await hr.action('setFlag', { person: people.employee.id, kind: 'under-18', from: day, to: day })
    await hr.action('saveEntry', { person: people.employee.id, start: berlin(day, '07:00'), end: berlin(day, '16:30'), breakMinutes: 60, reason: 'From the paper sheet' })
    await settle()
    const own = await dayOf('employee', people.employee.id, day)
    expect(own?.hrFindings?.map((f) => f.rule)).toEqual(['de.G13.minor-daily'])
    const seen = await dayOf('manager', people.employee.id, day)
    expect(seen?.hrFindings ?? null).toBeNull()
    expect(seen?.masked).toContain('hrFindings')
  })

  it('[S137] someone under 18 with 30 minutes of break in 8.5 hours: HR and the person learn of the 60 minutes § 11 JArbSchG asks, the manager sees no break warning', async () => {
    // A weekday two or more days after S28's, still inside the days 24–28 no other test of the employee uses.
    let back = 24
    while ([0, 6].includes(new Date(`${daysAgo(back)}T12:00:00Z`).getUTCDay())) back += 1
    back += 2
    while ([0, 6].includes(new Date(`${daysAgo(back)}T12:00:00Z`).getUTCDay())) back += 1
    const day = daysAgo(back)
    await hr.action('setFlag', { person: people.employee.id, kind: 'under-18', from: day, to: day })
    await hr.action('saveEntry', { person: people.employee.id, start: berlin(day, '08:00'), end: berlin(day, '17:00'), breakMinutes: 30, reason: 'From the paper sheet' })
    await settle()
    const own = await dayOf('employee', people.employee.id, day)
    const minorBreak = own?.hrFindings?.find((f) => f.rule === 'de.G13.minor-break') as { rule: string; data?: Record<string, number> } | undefined
    expect(minorBreak?.data).toMatchObject({ needed: 60, taken: 30 })
    const seen = await dayOf('manager', people.employee.id, day)
    expect(seen?.findings.map((f) => f.rule)).not.toContain('de.G2.break')
    expect(seen?.hrFindings ?? null).toBeNull()
    const told = (await as('employee').notifications.list({ limit: 100 })).items.filter((n) => n.record.id === own!.id)
    expect(told.map((n) => n.title).join(' ')).toContain('§ 11 JArbSchG')
  })
})

describe('values within the law', () => {
  it('[S23] with automatic breaks on in Germany, a missing break is deducted and marked', async () => {
    await hr.action('saveSettings', { legalEntity: job.de, validFrom: '2020-01-01', livePresence: true, values: { 'de.time.autoBreaks': true } })
    const day = daysAgo(13)
    await as('employee').action('saveEntry', { start: berlin(day, '08:00'), end: berlin(day, '15:30') })
    await settle()
    const d = await dayOf('employee', people.employee.id, day)
    expect(d).toMatchObject({ workedMinutes: 420, deductedMinutes: 30 })
    // Other warnings may count this day too (the night shift of S27 lies in the same month); the break is not one of them.
    expect(d?.findings.map((f) => f.rule)).not.toContain('de.G2.break')
  })

  it('[S32] a Polish settlement period of six months needs an agreement', async () => {
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2027-01-01', values: { 'pl.time.periodMonths': 6 } })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('pl.time.periodMonths')] })
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2027-01-01', values: { 'pl.time.periodMonths': 6 }, basis: 'collective-agreement' })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('reference')] })
    await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2027-01-01', values: { 'pl.time.periodMonths': 6 }, basis: 'collective-agreement', reference: 'Układ zbiorowy, 1 December 2026' })
  })

  it('[S33] values the law does not let a company set are refused', async () => {
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2027-02-01', values: { 'de.time.autoBreaks': true } })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveSettings', { legalEntity: job.de, validFrom: '2027-02-01', values: { 'de.time.dailyMax': 12 } })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('at most 10')] })
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2027-02-01', values: { 'pl.time.nightWindow': { from: '20:00', to: '04:00' } } })).rejects.toMatchObject({ status: 400 })
  })
})
