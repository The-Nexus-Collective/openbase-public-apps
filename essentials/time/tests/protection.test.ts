import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { notice } from '../shared/notice'
import { as, daysAgo, entities, hr, people, settle, warsaw } from './helpers'

/**
 * The law's limits for protected people and on overtime (OPEN-236), for the
 * colleague as an employee of the Polish company with eight target hours on
 * one day. The fakes here are this file's own; every other file sets HR Core again.
 */
const day = daysAgo(3)
/** A second day with target hours, for the HR scope's own notice (OPEN-241). */
const other = daysAgo(4)
const iso = /\d{4}-\d{2}-\d{2}/

type Day = { id: string; hrFindings: { rule: string }[] }
type Balance = { employment: string; yearCap: { used: number; limit: number; year: number } | null }

let job = ''
let polish = ''
let made: { state: string }
beforeAll(async () => {
  const { pl } = await entities()
  polish = pl
  const location = (await fakeHolder('location@1', { records: [{ name: 'Warsaw', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' }] })).refs[0]!
  const employee = (await fakeHolder('employee@1', { records: [{ firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id }] })).refs[0]!
  job = (await fakeHolder('employment@1', { records: [{ employee, legalEntity: pl, location, startDate: '2020-01-01', personnelNumber: '2001' }] })).refs[0]!
  await fakeHolder('working-time@1', {
    records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
    answers: { personDays: { result: { employment: job, from: other, to: day, total: 16, days: [{ date: other, hours: 8, scheduled: 8, reason: 'working' }, { date: day, hours: 8, scheduled: 8, reason: 'working' }] } } },
  })
  // One day only, so no other file's days of the colleague carry the flag.
  await hr.action('setFlag', { person: people.colleague.id, kind: 'pregnant', from: day, to: day })
  made = await hr.action<{ state: string }>('saveEntry', { person: people.colleague.id, start: warsaw(day, '07:00'), end: warsaw(day, '17:00'), reason: 'From the paper sheet' })
  await settle()
})

describe('overtime of a pregnant employee in Poland (art. 178 § 1 KP)', () => {
  it('[S129] ten hours count as worked, warn that overtime is not allowed, and the person and HR are told at once; the manager is not', async () => {
    expect(made.state).toBe('confirmed')
    const [d] = (await as('colleague').collection('days').list({ where: { person: people.colleague.id, date: day }, limit: 5 })) as unknown as Day[]
    expect(d?.hrFindings.map((f) => f.rule)).toContain('pl.PL39.pregnant-overtime')
    const mine = (await as('colleague').notifications.list({ limit: 100 })).items.filter((n) => n.record.id === d!.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.title).toContain('art. 178 § 1 KP')
    expect(mine[0]!.title).not.toMatch(iso)
    const hrs = (await hr.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === d!.id)
    expect(hrs).toHaveLength(1)
    const manager = (await as('manager').notifications.list({ limit: 100 })).items.filter((n) => n.record.id === d!.id)
    expect(manager).toEqual([])
  })

  it('[S130] computing the day again tells nobody a second time', async () => {
    await hr.action('saveEntry', { person: people.colleague.id, start: warsaw(day, '18:00'), end: warsaw(day, '18:30'), reason: 'Forgot the last half hour' })
    await settle()
    const [d] = (await as('colleague').collection('days').list({ where: { person: people.colleague.id, date: day }, limit: 5 })) as unknown as Day[]
    expect((await as('colleague').notifications.list({ limit: 100 })).items.filter((n) => n.record.id === d!.id)).toHaveLength(1)
  })
})

describe('HR of the person’s own legal entity only (OPEN-241, Art. 9 GDPR)', () => {
  it('[S136] a pregnant employee’s finding reaches HR named for her company, not a Time admin for the whole workspace nor the workspace admin', async () => {
    // The employee holds Time's role for everyone, as HR of the German company does through a workspace group.
    await hr.assignRole('timeAdmin', people.employee.id)
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [polish] })
    await settle()
    try {
      await hr.action('setFlag', { person: people.colleague.id, kind: 'pregnant', from: other, to: other })
      await hr.action('saveEntry', { person: people.colleague.id, start: warsaw(other, '07:00'), end: warsaw(other, '17:00'), reason: 'From the paper sheet' })
      await settle()
      const [d] = (await as('colleague').collection('days').list({ where: { person: people.colleague.id, date: other }, limit: 5 })) as unknown as Day[]
      expect(d?.hrFindings.map((f) => f.rule)).toContain('pl.PL39.pregnant-overtime')
      const told = async (persona: Parameters<typeof as>[0]) => (await as(persona).notifications.list({ limit: 100 })).items.filter((n) => n.record.id === d!.id)
      expect(await told('colleague')).toHaveLength(1)
      expect(await told('member')).toHaveLength(1)
      expect(await told('employee')).toEqual([])
      expect((await hr.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === d!.id)).toEqual([])
    } finally {
      await hr.revokeRole('timeAdmin', people.employee.id)
      await hr.action('saveHrScope', { person: people.member.id, legalEntities: [] })
      await settle()
    }
  })
})

describe('the yearly overtime cap in Poland (art. 151 § 3 KP)', () => {
  it('[S131] the balance shows the overtime of this year against the 150-hour cap from the first hour', async () => {
    const b = (await hr.action<{ items: Balance[] }>('myBalances', { people: [people.colleague.id] })).items.find((x) => x.employment === job)
    expect(b?.yearCap).toMatchObject({ limit: 150, year: new Date().getUTCFullYear() })
    if (day.slice(0, 4) === String(new Date().getUTCFullYear())) expect(b!.yearCap!.used).toBeGreaterThanOrEqual(2)
  })
})

describe('days and counts in notifications (OPEN-229)', () => {
  it('[S132] a notification writes its day as each language does, never as 2026-12-08', () => {
    const n = notice('remindMissing', { day: '2026-12-08' })
    expect(n.title).toContain('Dec 8, 2026')
    expect(n.translations.de?.title).toContain('08.12.2026')
    expect(n.translations.pl?.title).toContain('8 gru 2026')
    expect([n.title, ...Object.values(n.translations).map((t) => t.title)].some((t) => iso.test(t))).toBe(false)
  })

  it('[S133] counted texts take the singular for one', () => {
    expect(notice('pendingTitle', { count: 1 }).title).toBe('1 change awaits approval')
    expect(notice('pendingTitle', { count: 3 }).translations.de?.title).toBe('3 Änderungen warten auf Freigabe')
    expect(notice('pendingTitle', { count: 5 }).translations.pl?.title).toBe('5 zmian czeka na zatwierdzenie')
  })
})
