import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, day, hr, people, settle, YEAR, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
  await as('employee').action('requestAbsence', { type: 'sick', startDate: day(371), endDate: day(371) })
  await settle()
})

const employee = () => as('employee')

describe('HR desk', () => {
  it('[S20] a sick note marked received gives back the days of approved leave the sickness covers; HR can undo it (L8)', async () => {
    const leave = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: day(364), endDate: day(368), person: people.employee.id })
    await settle()
    expect((await hr.collection('absences').get(leave.id))?.state).toBe('approved')
    const ill = await employee().action<Made>('requestAbsence', { type: 'sick', startDate: day(367), endDate: day(368) })
    await settle()
    expect((await hr.collection('absences').get(ill.id))?.state).toBe('approved')
    await expect(employee().action('requestAbsence', { type: 'vacation', startDate: day(368), endDate: day(368) })).rejects.toMatchObject({ status: 409 })
    await expect(employee().action('markCertificate', { absence: ill.id, state: 'received' })).rejects.toMatchObject({ status: 403 })
    const marked = await hr.action<{ givenBack: string[] }>('markCertificate', { absence: ill.id, state: 'received', reference: 'eAU 123' })
    expect(marked.givenBack).toEqual([leave.id])
    await settle()
    expect((await hr.collection('absences').get(leave.id))?.amount).toBe(3)
    const net = async () => ((await hr.collection('ledger').list({ where: { absence: leave.id }, limit: 50 })) as { amount: number }[]).reduce((s, e) => s + e.amount, 0)
    expect(await net()).toBe(-3)
    const told = await employee().notifications.list({ limit: 100 })
    expect(told.items.some((n) => n.record.id === leave.id)).toBe(true)
    await hr.action('undoGiveBack', { absence: leave.id })
    await settle()
    expect(await net()).toBe(-5)
  })

  it('[S21] HR exports a month, reads the findings and the figures at exit; an employee may not', async () => {
    await expect(employee().action('monthExport', { month: `${YEAR + 1}-03` })).rejects.toMatchObject({ status: 403 })
    await expect(employee().action('findings', {})).rejects.toMatchObject({ status: 403 })
    await expect(employee().action('exitFigures', { employment: c.eEmployee })).rejects.toMatchObject({ status: 403 })
    await hr.action('requestAbsence', { type: 'vacation', startDate: `${YEAR + 1}-10-30`, endDate: `${YEAR + 1}-11-03`, person: people.employee.id })
    await settle()
    const rows = await hr.action<{ rows: { category: string; amount: number; from: string; to: string }[] }>('monthExport', { month: `${YEAR + 1}-11` })
    expect(rows.rows.some((r) => r.category === 'paid-vacation' && r.from === `${YEAR + 1}-11-01` && r.to === `${YEAR + 1}-11-03` && r.amount === 3)).toBe(true)
    await expect(hr.action('monthExport', { month: `${YEAR}-13` })).rejects.toMatchObject({ status: 400 })
    const found = await hr.action<{ findings: { rule: string }[] }>('findings', { employment: c.eEmployee })
    expect(found.findings.map((f) => f.rule)).toContain('core.rules.no-rules')
    const exit = await hr.action<{ unit: string; inLieu: number }>('exitFigures', { employment: c.eEmployee })
    expect(exit.unit).toBe('days')
    expect(exit.inLieu).toBeGreaterThan(0)
  })

  it('[S22] HR keeps a record past its retention, and decides reductions; others may not', async () => {
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(385), endDate: day(385) })
    await expect(employee().action('keepRecord', { collection: 'absences', id: made.id, kept: true })).rejects.toMatchObject({ status: 403 })
    await hr.action('keepRecord', { collection: 'absences', id: made.id, kept: true })
    expect((await hr.collection('absences').get(made.id))?.kept).toBe(true)
    await expect(employee().action('decideReduction', { reduction: made.id, decision: 'declare' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('decideReduction', { reduction: made.id, decision: 'declare' })).rejects.toMatchObject({ status: 404 })
    await expect(hr.action('decideReduction', { reduction: made.id, decision: 'dismiss' })).rejects.toMatchObject({ status: 404 })
    await expect(employee().action('undoGiveBack', { absence: made.id })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('undoGiveBack', { absence: made.id })).rejects.toMatchObject({ status: 409 })
  })
  it('[S23] colleagues and the manager read no sick notes', async () => {
    const notes = await hr.collection('certificates').list({ limit: 5 })
    expect(notes.length).toBeGreaterThan(0)
    expect(await as('colleague').collection('certificates').list({ limit: 5 })).toEqual([])
    expect(await as('manager').collection('certificates').list({ limit: 5 })).toEqual([])
  })
  it('[S24] only HR declares or dismisses a reduction', async () => {
    const reductions = as('employee').collection('reductions')
    await expect(reductions.transition('00000000-0000-4000-8000-000000000001', 'declare')).rejects.toBeTruthy()
    await expect(reductions.transition('00000000-0000-4000-8000-000000000001', 'dismiss')).rejects.toBeTruthy()
    await expect(as('employee').action('decideReduction', { reduction: '00000000-0000-4000-8000-000000000001', decision: 'dismiss' })).rejects.toMatchObject({ status: 403 })
  })
})
