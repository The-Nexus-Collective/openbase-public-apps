import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { addDays } from '../rules/core'
import { perWeek } from '../shared/account'
import { as, berlin, daysAgo, hr, hrCore, people, settle, type EntryRow } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

describe('the remaining rows', () => {
  it('[S93][S100] a week asked about and not decided within its days expires: the request is withdrawn and its change counts for nothing', async () => {
    const day = daysAgo(51)
    const made = await as('employee').action<{ id: string; state: string }>('saveEntry', { start: berlin(day, '18:00'), end: berlin(day, '19:00'), breakMinutes: 0, reason: 'Late customer call' })
    expect(made.state).toBe('pending')
    await settle()
    const [week] = (await hr.collection('weeks').list({ where: { person: people.employee.id, state: 'open' }, limit: 50 })).filter((w) => w.week <= day && day < addDays(w.week, 7))
    expect(week).toBeTruthy()
    const request = '00000000-0000-4000-9000-000000009301'
    const fake = await fakeHolder('approval@1', {
      records: [{ id: request, subject: people.employee.id, kind: 'time-week', title: 'Week', target: week!.id }],
      answers: { request: { result: { id: request, state: 'pending', approvers: [people.manager.id] } }, withdraw: { result: { id: request, state: 'withdrawn' } } },
    })
    await hr.triggers.fire('askApprovals')
    await settle()
    expect(await hr.collection('weeks').get(week!.id)).toMatchObject({ state: 'asked' })
    for (const persona of ['admin', 'manager', 'employee'] as const) await expect(as(persona).collection('weeks').transition(week!.id, 'expire', { data: { note: 'by hand' } })).rejects.toMatchObject({ status: expect.any(Number) })
    await hr.triggers.fire('expireWeek', `expire:${week!.id}`)
    await settle()
    expect(await hr.collection('weeks').get(week!.id)).toMatchObject({ state: 'expired', note: 'expired' })
    expect(((await hr.collection('entries').get(made.id)) as unknown as EntryRow).state).toBe('expired')
    const calls = (await fake.calls()) as { action: string; input: { approval?: string } }[]
    expect(calls.some((c) => c.action === 'withdraw' && String(c.input.approval).includes(request))).toBe(true)
    await hr.triggers.fire('expireWeek', `expire:${week!.id}`)
    await settle()
    expect(await hr.collection('weeks').get(week!.id)).toMatchObject({ state: 'expired' })
  })

  it('[S94] counted per week, the days of a week offset each other and land on its Sunday', () => {
    const lines = [
      { date: '2026-03-02', hours: 2 },
      { date: '2026-03-03', hours: -2 },
      { date: '2026-03-10', hours: 1.5 },
      { date: '2026-03-31', hours: 1 },
    ]
    expect(perWeek(lines, '2026-03-31')).toEqual([
      { date: '2026-03-15', hours: 1.5, kind: 'week', supplement: 0 },
      { date: '2026-03-31', hours: 1, kind: 'week', supplement: 0 },
    ])
  })

  it('[S95] programs list only the entries of one state', async () => {
    const day = daysAgo(12)
    await as('employee').action('saveEntry', { start: berlin(day, '20:00'), end: berlin(day, '20:30') })
    const all = (await as('employee').action<{ items: { state: string }[] }>('listEntries', { from: day, to: day })).items
    const confirmed = (await as('employee').action<{ items: { state: string }[] }>('listEntries', { from: day, to: day, state: 'confirmed' })).items
    expect(confirmed.length).toBeGreaterThan(0)
    expect(confirmed.every((e) => e.state === 'confirmed')).toBe(true)
    expect(all.length).toBeGreaterThanOrEqual(confirmed.length)
  })

  it('[S96] in Poland live presence starts two weeks after it was announced at the earliest', async () => {
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2030-03-01', livePresence: true })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('liveAnnouncedOn')] })
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2030-03-01', livePresence: true, liveAnnouncedOn: '2030-02-20' })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2030-03-01', livePresence: true, liveAnnouncedOn: '2030-02-10' })
    await hr.action('saveSettings', { legalEntity: job.de, validFrom: '2030-03-01', livePresence: true })
    expect(people.employee.id).toBeTruthy()
  })
})
