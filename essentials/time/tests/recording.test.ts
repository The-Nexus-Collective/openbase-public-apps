import { beforeAll, describe, expect, it } from 'vitest'
import { refusalOf } from '../shared/refusal'
import { strings } from '../shared/strings'
import { as, at, daysAgo, hr, hrCore, people, type EntryRow } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

const employee = () => as('employee')
const entriesOn = async (persona: Parameters<typeof as>[0], person: string, workday: string): Promise<EntryRow[]> =>
  (await as(persona).collection('entries').list({ where: { person, workday }, limit: 50 })) as never

describe('clock', () => {
  it('[S8] an employee clocks in and out and the time becomes an entry of their employment', async () => {
    await employee().action('clockIn', {})
    const out = await employee().action<{ id: string; workday: string; state: string }>('clockOut', { note: 'Release day' })
    const entry = (await employee().collection('entries').get(out.id)) as unknown as EntryRow
    expect(entry).toMatchObject({ person: people.employee.id, employment: job.employeeJob, legalEntity: job.de, source: 'clock', state: 'confirmed', timeZone: 'Europe/Berlin' })
    expect(Date.parse(entry.end)).toBeGreaterThanOrEqual(Date.parse(entry.start))
    expect(await employee().collection('clocks').list({ limit: 5 })).toEqual([])
  })

  it('[S10] a second clock-in is refused, also when both arrive at once', async () => {
    const member = as('member')
    await member.action('clockIn', {})
    await expect(member.action('clockIn', {})).rejects.toMatchObject({ code: 'conflict' })
    await member.action('clockOut', {})
    const both = await Promise.allSettled([member.action('clockIn', {}), member.action('clockIn', {})])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'conflict' } })
    await member.action('clockOut', {})
  })

  it('[S19] the manager does not see a running clock by default', async () => {
    await as('colleague').action('clockIn', {})
    expect(await as('manager').collection('clocks').list({ where: { person: people.colleague.id }, limit: 5 })).toEqual([])
    expect(await hr.collection('clocks').list({ where: { person: people.colleague.id }, limit: 5 })).toHaveLength(1)
    await as('colleague').action('clockOut', {})
  })

  it('[S20] with live presence allowed, the manager sees the running clock', async () => {
    await hr.action('saveSettings', { legalEntity: job.de, validFrom: '2020-01-01', livePresence: true, note: 'Works agreement of 2020' })
    await employee().action('clockIn', {})
    expect(await as('manager').collection('clocks').list({ where: { person: people.employee.id }, limit: 5 })).toHaveLength(1)
    await employee().action('clockOut', {})
  })
})

describe('timesheet', () => {
  it('[S9] an entry without a proper end is refused', async () => {
    const day = daysAgo(8)
    await expect(employee().action('saveEntry', { start: at(day, '09:00'), end: at(day, '08:00') })).rejects.toMatchObject({ status: 400, issues: ['end: after the start'] })
    await expect(employee().action('saveEntry', { start: at(day, '09:00') })).rejects.toMatchObject({ status: 400 })
  })

  it('[S11] an employee adds yesterday’s time and it counts at once', async () => {
    const day = daysAgo(1)
    const made = await employee().action<{ workday: string; state: string }>('saveEntry', { start: at(day, '07:00'), end: at(day, '15:30'), breakMinutes: 30 })
    expect(made).toMatchObject({ workday: day, state: 'confirmed' })
  })

  it('[S12] a day outside the edit window needs a reason and waits for approval', async () => {
    const day = daysAgo(30)
    await expect(employee().action('saveEntry', { start: at(day, '07:00'), end: at(day, '15:00') })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('reason')] })
    const made = await employee().action('saveEntry', { start: at(day, '07:00'), end: at(day, '15:00'), reason: 'Forgot to record the trade fair' })
    expect(made).toMatchObject({ workday: day, state: 'pending' })
  })

  it('[S13] HR changes someone’s entry only with a reason, and it shows who changed it', async () => {
    const day = daysAgo(2)
    const made = await employee().action<{ id: string }>('saveEntry', { start: at(day, '08:00'), end: at(day, '16:00') })
    await expect(hr.action('saveEntry', { id: made.id, start: at(day, '08:00'), end: at(day, '17:00') })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveEntry', { id: made.id, start: at(day, '08:00'), end: at(day, '17:00'), reason: 'Clock-out missing, confirmed by the team lead' })
    const entry = (await employee().collection('entries').get(made.id)) as unknown as EntryRow
    expect(entry).toMatchObject({ end: at(day, '17:00'), state: 'confirmed', changedBy: people.admin.id })
    const history = await employee().collection('entries').history(made.id)
    expect(history.length).toBeGreaterThanOrEqual(2)
  })

  it('[S14] the person withdraws a mistaken entry; outside the edit window only HR does', async () => {
    const recent = daysAgo(3)
    const made = await employee().action<{ id: string }>('saveEntry', { start: at(recent, '08:00'), end: at(recent, '12:00') })
    expect(await employee().action('withdrawEntry', { id: made.id })).toMatchObject({ state: 'withdrawn' })
    expect(await entriesOn('employee', people.employee.id, recent)).toEqual([expect.objectContaining({ id: made.id, state: 'withdrawn' })])
    const old = daysAgo(40)
    const late = await employee().action<{ id: string }>('saveEntry', { start: at(old, '08:00'), end: at(old, '12:00'), reason: 'Customer visit' })
    await expect(employee().action('withdrawEntry', { id: late.id })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('withdrawEntry', { id: late.id, reason: 'Recorded twice' })).toMatchObject({ state: 'withdrawn' })
  })

  it('[S15] a night shift counts for the day it starts, until a break of four hours', async () => {
    const d1 = daysAgo(6)
    const d2 = daysAgo(5)
    const night = await employee().action('saveEntry', { start: at(d1, '20:00'), end: at(d2, '04:00') })
    const after = await employee().action('saveEntry', { start: at(d2, '05:00'), end: at(d2, '06:00') })
    const next = await employee().action('saveEntry', { start: at(d2, '11:00'), end: at(d2, '13:00') })
    expect([night, after, next].map((e) => (e as { workday: string }).workday)).toEqual([d1, d1, d2])
  })

  it('[S16] time that overlaps another entry is refused, naming that entry in the person’s language (OPEN-291)', async () => {
    const day = daysAgo(4)
    const first = await employee().action<{ id: string }>('saveEntry', { start: at(day, '08:00'), end: at(day, '12:00') })
    const refused = await employee()
      .action('saveEntry', { start: at(day, '11:00'), end: at(day, '13:00') })
      .then(() => null, (e: unknown) => e)
    expect(refused).toMatchObject({ status: 409, code: 'overlap', details: { entry: { id: first.id } } })
    for (const [language, locale, words] of [['pl', 'pl-PL', 'nakłada się'], ['de', 'de-DE', 'überschneidet sich'], ['en', 'en-GB', 'overlaps'], ['nb', 'nb-NO', 'overlapper']] as const) {
      const t = strings.for(language)
      const { key, values } = refusalOf(refused, locale, 'UTC')
      const text = t(key, values)
      expect(text, language).toContain(words)
      expect(text, language).toContain(new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(at(day, '08:00'))))
      expect(text, language).toContain(new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(at(day, '12:00'))))
      expect(text, language).not.toBe(t('errorConflict'))
    }
  })
})

describe('who reads time', () => {
  it('[S17][S18] the manager and HR read an employee’s entries, a colleague does not', async () => {
    const day = daysAgo(7)
    await employee().action('saveEntry', { start: at(day, '08:00'), end: at(day, '16:00') })
    expect(await entriesOn('manager', people.employee.id, day)).toHaveLength(1)
    expect(await entriesOn('admin', people.employee.id, day)).toHaveLength(1)
    expect(await entriesOn('colleague', people.employee.id, day)).toEqual([])
  })

  it('[S21] a person sees their running employments with the legal entity', async () => {
    const { items } = await employee().action<{ items: unknown[] }>('myEmployments', {})
    expect(items).toEqual([{ ref: job.employeeJob, legalEntity: job.de, name: 'Acme GmbH', clock: true }])
    expect((await as('member').action<{ items: unknown[] }>('myEmployments', {})).items).toEqual([])
  })
})
