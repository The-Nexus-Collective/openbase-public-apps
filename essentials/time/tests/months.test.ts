import { describe, expect, it } from 'vitest'
import { closeDue } from '../server/months'
import { as, at, daysAgo, hr, hrCore, people } from './helpers'

type MonthRow = { id: string; month: string; state: string; totals: { worked: number; trustBased: boolean } | null; reason: string | null; closedBy: string | null }

/** A month of the member long past, which no other test touches. */
const day = daysAgo(400)
const month = day.slice(0, 7)

async function memberMonth(of = month): Promise<MonthRow> {
  const [m] = (await hr.collection('months').list({ where: { person: people.member.id, month: of }, limit: 1 })) as unknown as MonthRow[]
  return m!
}

describe('the month close', () => {
  it('[S55] a month closes by itself on the close day of the next month', () => {
    expect(closeDue('2026-11', 10)).toBe('2026-12-10')
    expect(closeDue('2026-12', 1)).toBe('2027-01-01')
  })

  it('[S56] HR closes a past month by hand; then nobody changes it, not even HR', async () => {
    await hr.action('saveEntry', { person: people.member.id, start: at(day, '08:00'), end: at(day, '12:00'), reason: 'Recorded from the paper sheet' })
    await hr.triggers.settle()
    const open = await memberMonth()
    expect(open.state).toBe('open')
    await expect(as('member').action('closeMonth', { month: open.id })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('closeMonth', { month: open.id, reason: 'Exit at month end' })).toMatchObject({ state: 'closed' })
    const closed = await memberMonth()
    expect(closed).toMatchObject({ state: 'closed', closedBy: people.admin.id, totals: { worked: 4 } })
    await expect(hr.action('saveEntry', { person: people.member.id, start: at(day, '13:00'), end: at(day, '14:00'), reason: 'One more hour' })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('[S57][S62] HR reopens a closed month only with a reason, changes it and closes it again', async () => {
    const day = daysAgo(440)
    await hr.action('saveEntry', { person: people.member.id, start: at(day, '08:00'), end: at(day, '12:00'), reason: 'Recorded from the paper sheet' })
    await hr.triggers.settle()
    const m = await memberMonth(day.slice(0, 7))
    await hr.action('closeMonth', { month: m.id, reason: 'Exit at month end' })
    await expect(hr.action('reopenMonth', { month: m.id, reason: ' ' })).rejects.toMatchObject({ status: 400 })
    await expect(as('member').action('reopenMonth', { month: m.id, reason: 'Mine' })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('reopenMonth', { month: m.id, reason: 'A missing hour' })).toMatchObject({ state: 'open' })
    await hr.action('saveEntry', { person: people.member.id, start: at(day, '13:00'), end: at(day, '14:00'), reason: 'One more hour' })
    await hr.triggers.settle()
    await hr.action('closeMonth', { month: m.id, reason: 'Corrected' })
    expect(await memberMonth(day.slice(0, 7))).toMatchObject({ state: 'closed', totals: { worked: 5 } })
    await expect(hr.collection('months').transition(m.id, 'reopen', { data: { reason: 'by hand' } })).resolves.toMatchObject({ state: 'open' })
    await expect(as('member').collection('months').transition(m.id, 'close')).rejects.toMatchObject({ status: expect.any(Number) })
    await hr.action('closeMonth', { month: m.id, reason: 'Corrected again' })
    await expect(as('member').collection('months').transition(m.id, 'reopen', { data: { reason: 'Mine' } })).rejects.toMatchObject({ status: expect.any(Number) })
  })

  it('[S58][S59] the person and HR read a month; a colleague does not', async () => {
    const day = daysAgo(480)
    const month = day.slice(0, 7)
    await hr.action('saveEntry', { person: people.member.id, start: at(day, '08:00'), end: at(day, '12:00'), reason: 'Recorded from the paper sheet' })
    await hr.triggers.settle()
    expect(((await as('member').collection('months').list({ where: { month }, limit: 5 })) as unknown[]).length).toBe(1)
    expect(await as('colleague').collection('months').list({ where: { person: people.member.id, month }, limit: 5 })).toEqual([])
  })
})

describe('the month export', () => {
  it('[S60][S149] HR exports a legal entity’s month as a CSV file for payroll, in their language', async () => {
    const job = await hrCore()
    const recent = daysAgo(9)
    await as('employee').action('saveEntry', { start: at(recent, '06:00'), end: at(recent, '08:00') })
    await hr.triggers.settle()
    const made = await hr.action<{ id: string; people: number; open: number }>('exportMonth', { legalEntity: job.de, month: recent.slice(0, 7) })
    expect(made.people).toBeGreaterThanOrEqual(1)
    const row = (await hr.collection('exports').get(made.id)) as unknown as { file: { id: string } }
    const csv = await (await hr.files.download(row.file.id)).text()
    expect(csv.replace(/^\uFEFF/, '').split('\r\n')[0]).toMatch(/^Personnel number,Person,/)
    expect(csv).toContain('1001')
    await expect(as('employee').action('exportMonth', { legalEntity: job.de, month: recent.slice(0, 7) })).rejects.toMatchObject({ status: 403 })
    expect(await as('employee').collection('exports').get(made.id)).toBeNull()
  })
})

describe('retention', () => {
  it('[S61][S67] HR holds a person’s records during a dispute', async () => {
    await expect(hr.action('holdRecords', { person: people.employee.id, note: '' })).rejects.toMatchObject({ status: 400 })
    const { id } = await hr.action<{ id: string }>('holdRecords', { person: people.employee.id, note: 'Claim before the labour court' })
    expect(await hr.collection('holds').get(id)).toMatchObject({ person: people.employee.id })
    await expect(as('employee').action('holdRecords', { person: people.employee.id, note: 'Keep mine' })).rejects.toMatchObject({ status: 403 })
    expect(await as('employee').collection('holds').get(id)).toBeNull()
  })
})
