import { beforeAll, describe, expect, it } from 'vitest'
import { strings, type Key } from '../shared/strings'
import { as, berlin, daysAgo, hr, hrCore, people, settle } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
const day = daysAgo(11)
beforeAll(async () => {
  job = await hrCore()
  await as('employee').action('saveEntry', { start: berlin(day, '08:00'), end: berlin(day, '12:00'), note: 'Workshop' })
  await settle()
})

describe('the API and exports', () => {
  it('[S63] programs read a person’s entries through the API as the key’s person; a colleague’s key reads nothing of theirs', async () => {
    const own = await as('employee').action<{ items: { workday: string; note: string | null }[] }>('listEntries', { from: day, to: day })
    expect(own.items).toEqual([expect.objectContaining({ workday: day, note: 'Workshop' })])
    expect((await as('manager').action<{ items: unknown[] }>('listEntries', { person: people.employee.id, from: day, to: day })).items).toHaveLength(1)
    await expect(as('colleague').action('listEntries', { person: people.employee.id, from: day, to: day })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('listEntries', { from: day, to: '2099-01-01' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S64][S65][S149] the person exports their timesheet and reads the file in their language; a colleague neither exports nor reads it', async () => {
    const made = await as('employee').action<{ id: string; entries: number }>('exportTimesheet', { from: day, to: day })
    expect(made.entries).toBe(1)
    const row = (await as('employee').collection('exports').get(made.id)) as unknown as { file: { id: string } }
    const csv = await (await as('employee').files.download(row.file.id)).text()
    expect(csv).toContain('Workshop')
    // The employee reads Polish: their headers, semicolons, and the workday as Polish writes dates, not as 2026-12-10.
    const pl = strings.for('pl')
    const [head, first] = csv.replace(/^\uFEFF/, '').split('\r\n')
    expect(head).toBe(['csv_person', 'day', 'start', 'end', 'breakMinutes', 'csv_worked', 'state', 'note', 'reason'].map((k) => pl(k as Key)).join(';'))
    expect(first).toMatch(/^[^;]+;\d{2}\.\d{2}\.\d{4};08:00;12:00;/)
    // Start and end as people read them on the workday, not as an instant.
    expect(csv).toContain(';08:00;12:00;')
    expect(csv).not.toContain('T08:00')
    expect(await as('colleague').collection('exports').get(made.id)).toBeNull()
    await expect(as('colleague').action('exportTimesheet', { person: people.employee.id, from: day, to: day })).rejects.toMatchObject({ status: 403 })
    expect((await hr.action<{ entries: number }>('exportTimesheet', { person: people.employee.id, from: day, to: day })).entries).toBe(1)
  })

  it('[S66] the written terms get the working-time rules of the employment’s country', async () => {
    const de = await hr.action<{ rules: Record<string, unknown> }>('workingTimeRules', { person: people.employee.id, employment: job.employeeJob, on: '2026-03-02' })
    expect(de.rules).toMatchObject({ country: 'DE', breaksPaid: false, dailyMax: 10, dailyRest: 11, overtime: 'running-account', breaks: [{ afterMinutes: 360, minutes: 30 }, { afterMinutes: 540, minutes: 45 }] })
    const pl = await hr.action<{ rules: Record<string, unknown> }>('workingTimeRules', { person: people.colleague.id, employment: job.colleagueJob, on: '2026-03-02' })
    expect(pl.rules).toMatchObject({ country: 'PL', breaksPaid: true, dailyNorm: 8, overtime: 'settlement-period' })
    await expect(as('colleague').action('workingTimeRules', { person: people.employee.id, employment: job.employeeJob })).rejects.toMatchObject({ status: 403 })
  })

  it('[S92] the timesheet shows each day with hours worked, and the PDF is collected once drawn', async () => {
    const { days } = await as('employee').action<{ days: { date: string; worked: number }[] }>('timesheetDays', { from: day, to: day })
    expect(days).toEqual([expect.objectContaining({ date: day, worked: 4 })])
    await expect(as('colleague').action('timesheetDays', { person: people.employee.id, from: day, to: day })).rejects.toMatchObject({ status: 403 })
    const made = await as('employee').action<{ id: string }>('exportTimesheet', { from: day, to: day, pdf: true })
    await settle()
    const { status } = await as('employee').action<{ status: string }>('collectPdf', { id: made.id })
    expect(status).toBe('done')
    expect(((await as('employee').collection('exports').get(made.id)) as unknown as { pdf: { id: string } | null }).pdf).toBeTruthy()
  })
})
