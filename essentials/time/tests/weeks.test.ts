import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { exceptionLines } from '../server/weeks'
import { strings } from '../shared/strings'
import { as, berlin, daysAgo, hr, hrCore, people, settle, warsaw, type EntryRow } from './helpers'

type WeekRow = { id: string; person: string; week: string; state: string; approval: string | null; reasons: { kind: string; date: string }[]; decidedBy: string | null }

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

const monday = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}
const weekOf = async (persona: Parameters<typeof as>[0], person: string, day: string): Promise<WeekRow | undefined> =>
  ((await as(persona).collection('weeks').list({ where: { person, week: monday(day) }, limit: 5 })) as unknown as WeekRow[])[0]

const daysAfter = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

let n = 0
const id = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`

/** A late change of the employee on a day, waiting for approval; answers its entry and week. */
async function lateChange(day: string): Promise<{ entry: string; week: WeekRow }> {
  const made = await as('employee').action<{ id: string; state: string }>('saveEntry', { start: berlin(day, '09:00'), end: berlin(day, '12:00'), breakMinutes: 0, reason: 'Visit at a customer' })
  expect(made.state).toBe('pending')
  await settle()
  const week = await weekOf('admin', people.employee.id, day)
  expect(week).toMatchObject({ state: 'open', reasons: expect.arrayContaining([{ kind: 'late-change', date: day, entry: made.id }]) })
  return { entry: made.id, week: week! }
}

/** Approvals as a fake holder that answers a pending request about `week`. */
async function approvals(week: string) {
  const request = id()
  const fake = await fakeHolder('approval@1', {
    records: [{ id: request, subject: people.employee.id, kind: 'time-week', title: 'Week', target: week }],
    answers: { request: { result: { id: request, state: 'pending', approvers: [people.manager.id] } } },
  })
  return { fake, request }
}

async function ask(): Promise<void> {
  await hr.triggers.fire('askApprovals')
  await settle()
}

describe('approvals of exceptions', () => {
  it('[S34][S35] a late change is asked about in Approvals once and counts when approved', async () => {
    const day = daysAgo(33)
    const { entry, week } = await lateChange(day)
    const { fake, request } = await approvals(week.id)
    await ask()
    const asked = await weekOf('admin', people.employee.id, day)
    expect(asked).toMatchObject({ state: 'asked', approval: expect.stringContaining(request) })
    const calls = (await fake.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.find((c) => (c.input as { target?: string }).target === week.id)).toMatchObject({
      action: 'request',
      input: { kind: 'time-week', subject: people.employee.id, attributes: { lateChanges: 1, earliestStart: 9, latestEnd: 12, manualEntries: 1, editedEntries: 0 }, records: [job.employeeJob] },
    })
    await fake.raise('approved', request)
    await settle()
    expect(await weekOf('admin', people.employee.id, day)).toMatchObject({ state: 'approved' })
    expect(((await hr.collection('entries').get(entry)) as unknown as EntryRow).state).toBe('confirmed')
  })

  it('[S148] the request carries Time’s words in every language and the week, so each approver reads it in their own', async () => {
    const day = daysAgo(135)
    const { week } = await lateChange(day)
    const { fake } = await approvals(week.id)
    await ask()
    type Asked = { title: string; titles?: Record<string, string>; period?: { from: string; to: string }; summary?: { label: string; labels?: Record<string, string>; value: string; format?: string }[]; target?: string }
    const asked = (await fake.calls()).filter((c) => c.action === 'request').map((c) => c.input as Asked).find((c) => c.target === week.id)
    expect(asked).toBeDefined()
    const name = asked!.title.replace(/^Working time of /, '')
    expect(name).not.toBe('')
    expect(asked!.titles).toEqual(strings.byLanguage('approvalTitle', { name }))
    expect(Object.keys(asked!.titles!).sort()).toEqual([...strings.languages].sort())
    expect(asked!.titles!.pl).toBe(strings.for('pl')('approvalTitle', { name }))
    expect(asked!.period).toEqual({ from: monday(day), to: daysAfter(monday(day), 6) })
    expect(asked!.summary).toContainEqual({ label: strings.for('en')('exception_late_change'), labels: strings.byLanguage('exception_late_change'), value: day, format: 'date' })
    for (const line of asked!.summary!) expect(Object.keys(line.labels ?? {}).sort()).toEqual([...strings.languages].sort())
  })

  it('[S148] a week with more exception days than Approvals takes sends one line per kind with its number of days', () => {
    const mon = '2026-11-02'
    const reasons = ['late-change', 'rule', 'free-day', 'absence-day'].flatMap((kind) => [0, 1, 2, 3, 4, 5, 6].map((i) => ({ kind, date: daysAfter(mon, i) })))
    const lines = exceptionLines(reasons)
    expect(lines).toHaveLength(4)
    expect(lines.every((l) => l.format === 'number' && l.value === '7')).toBe(true)
    expect(exceptionLines(reasons.slice(0, 9))).toHaveLength(9)
  })

  it('[S36] a rejected week’s late change counts for nothing', async () => {
    const day = daysAgo(44)
    const { entry, week } = await lateChange(day)
    const { fake, request } = await approvals(week.id)
    await ask()
    await fake.raise('rejected', request)
    await settle()
    expect(await weekOf('admin', people.employee.id, day)).toMatchObject({ state: 'rejected' })
    expect(((await hr.collection('entries').get(entry)) as unknown as EntryRow).state).toBe('rejected')
  })

  it('[S37] a request withdrawn in Approvals leaves the week for HR', async () => {
    const day = daysAgo(58)
    const { week } = await lateChange(day)
    const { fake, request } = await approvals(week.id)
    await ask()
    await fake.raise('withdrawn', request)
    await settle()
    expect(await weekOf('admin', people.employee.id, day)).toMatchObject({ state: 'withdrawn' })
  })

  it('[S38][S44] without Approvals the manager decides in Time; the person and a colleague cannot', async () => {
    const day = daysAgo(72)
    const { entry, week } = await lateChange(day)
    await fakeHolder('approval@1', { records: [], answers: { request: { error: { status: 403, message: 'Time is not allowed to ask for approvals' } } } })
    await ask()
    const w = await weekOf('admin', people.employee.id, day)
    expect(w?.state).toBe('asked')
    expect(w?.approval ?? null).toBeNull()
    await expect(as('employee').action('decideWeek', { week: week.id, approve: true })).rejects.toMatchObject({ status: 403 })
    await expect(as('colleague').action('decideWeek', { week: week.id, approve: true })).rejects.toMatchObject({ status: 404 })
    await expect(as('manager').action('decideWeek', { week: week.id, approve: false })).rejects.toMatchObject({ status: 400 })
    expect(await as('manager').action('decideWeek', { week: week.id, approve: true })).toMatchObject({ state: 'approved' })
    await settle()
    expect(((await hr.collection('entries').get(entry)) as unknown as EntryRow).state).toBe('confirmed')
    const decided = await weekOf('admin', people.employee.id, day)
    expect(decided?.decidedBy).toBe(people.manager.id)
  })

  it('[S39] a new late change after the decision opens the week again, also on a day already decided', async () => {
    const day = daysAgo(72)
    await as('employee').action('saveEntry', { start: berlin(day, '14:00'), end: berlin(day, '15:00'), reason: 'Call with the supplier' })
    await settle()
    expect(await weekOf('admin', people.employee.id, day)).toMatchObject({ state: 'open' })
  })

  it('[S40] a late change withdrawn before anyone was asked leaves nothing to approve', async () => {
    const day = daysAgo(86)
    const { entry } = await lateChange(day)
    await hr.action('withdrawEntry', { id: entry, reason: 'Recorded on the wrong day' })
    await settle()
    expect(await weekOf('admin', people.employee.id, day)).toMatchObject({ state: 'none' })
  })

  it('[S41][S42] the manager reads an employee’s week, a colleague does not', async () => {
    const day = daysAgo(149)
    await lateChange(day)
    expect(await weekOf('manager', people.employee.id, day)).toBeDefined()
    expect(await weekOf('colleague', people.employee.id, day)).toBeUndefined()
  })

  it('[S43] trust-based time is recorded but never approved', async () => {
    await fakeHolder('working-time@1', { records: [{ employment: job.colleagueJob, validFrom: '2020-01-01', kind: 'trust-based', weeklyHours: 40, daysPerWeek: 5, fte: 1 }] })
    const day = daysAgo(31)
    const made = await as('colleague').action<{ state: string }>('saveEntry', { start: warsaw(day, '09:00'), end: warsaw(day, '12:00'), reason: 'Forgot to record' })
    expect(made.state).toBe('confirmed')
    await settle()
    expect(await weekOf('admin', people.colleague.id, day)).toBeUndefined()
  })

  it('[S45] nobody runs Time’s own steps of a week by hand, and a colleague never decides', async () => {
    const day = daysAgo(100)
    const { week } = await lateChange(day)
    for (const name of ['ask', 'clear']) await expect(hr.collection('weeks').transition(week.id, name)).rejects.toMatchObject({ status: 403 })
    await fakeHolder('approval@1', { records: [], answers: { request: { error: { status: 403, message: 'Time is not allowed to ask for approvals' } } } })
    await ask()
    for (const name of ['withdraw', 'reopen']) await expect(hr.collection('weeks').transition(week.id, name)).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(as('colleague').collection('weeks').transition(week.id, 'reject', { data: { note: 'No' } })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(as('employee').collection('weeks').transition(week.id, 'approve')).rejects.toMatchObject({ status: 403 })
  })

  it('[S138] a week of the GmbH escalates to HR named for the GmbH, never to Approvals’ admins of the whole workspace (OPEN-241)', async () => {
    const day = daysAgo(114)
    const { week } = await lateChange(day)
    await hr.action('saveHrScope', { person: people.colleague.id, legalEntities: [job.de] })
    await settle()
    try {
      const { fake, request } = await approvals(week.id)
      await ask()
      expect(await weekOf('admin', people.employee.id, day)).toMatchObject({ state: 'asked', approval: expect.stringContaining(request) })
      const calls = ((await fake.calls()) as { action: string; input: { target?: string; fallback?: { sources: unknown[]; escalation?: unknown[] }[] } }[]).filter((c) => c.input.target === week.id)
      expect(calls[0]?.input.fallback).toEqual([{ mode: 'any', sources: [{ type: 'manager' }], escalation: [{ type: 'person', person: people.colleague.id }] }])
    } finally {
      await hr.action('saveHrScope', { person: people.colleague.id, legalEntities: [] })
    }
  })
})
