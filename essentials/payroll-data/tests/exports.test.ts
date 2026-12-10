import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, hr, hrCore, people } from './helpers'

type Made = { id: string; status: string; people: number; held: number }
let job: Awaited<ReturnType<typeof hrCore>>

beforeAll(async () => {
  job = await hrCore()
  await fakeHolder('compensation@1', { records: [{ employment: job.employeeJob, validFrom: '2020-01-01', amount: { amount: '3100.00', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }, { employment: job.colleagueJob, validFrom: '2021-01-01', amount: { amount: '5200.00', currency: 'PLN' }, interval: 'month', paymentsPerYear: 12 }] })
  await fakeHolder('time-month@1', { records: [{ person: people.employee.id, employment: job.employeeJob, legalEntity: job.de, month: '2026-04', state: 'closed', workedHours: 160 }] })
})

describe('exports (P9, section 10)', () => {
  it('[S55] before the close an export is a draft from the sources now; only the payroll roles make one', async () => {
    const made = await hr.action<Made>('makeExport', { legalEntity: job.de, month: '2026-05', kind: 'readable', language: 'de' })
    expect(made).toMatchObject({ status: 'draft', people: 1 })
    expect(await hr.collection('exports').get(made.id)).toMatchObject({ kind: 'readable', status: 'draft', file: expect.objectContaining({ id: expect.any(String) }) })
    await expect(as('employee').action('makeExport', { legalEntity: job.de, month: '2026-05', kind: 'readable' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('makeExport', { legalEntity: job.pl, month: '2026-05', kind: 'datev-lodas' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S56] after the close the frozen figures go out, final the first time and updated after; LODAS needs the advisor’s numbers and reports what it left out', async () => {
    await hr.action('closeMonth', { legalEntity: job.de, month: '2026-05' })
    await expect(hr.action('makeExport', { legalEntity: job.de, month: '2026-05', kind: 'datev-lodas' })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveEmployer', { legalEntity: job.de, validFrom: '2026-01-01', values: { companyNumber: '12345678', taxNumber: '27/123/45678', advisorNumber: '1234567', clientNumber: '12345' } })
    await hr.action('saveMapping', { legalEntity: job.de, table: 'wage-type', source: 'base', target: '2000' })
    const first = await hr.action<Made>('makeExport', { legalEntity: job.de, month: '2026-05', kind: 'datev-lodas' })
    expect(first.status).toBe('final')
    const row = (await hr.collection('exports').get(first.id)) as { reportLines: { code: string }[]; report: unknown }
    // The employee's master data is incomplete here: held back from the file and named in the report.
    expect(row.reportLines.map((r) => r.code)).toContain('export.held-back')
    expect(row.report).toBeTruthy()
    const again = await hr.action<Made>('makeExport', { legalEntity: job.de, month: '2026-05', kind: 'datev-lodas' })
    expect(again.status).toBe('updated')
    const drafts = await Promise.all(['month-file', 'people', 'absences', 'hours', 'pay'].map((kind) => hr.action<Made>('makeExport', { legalEntity: job.pl, month: '2026-05', kind })))
    for (const draft of drafts) expect(draft).toMatchObject({ status: 'draft' })
  })

  it('[S57] the advisor’s numbers are mapped per legal entity, checked, and removed with an empty number; only the payroll roles map', async () => {
    await expect(hr.action('saveMapping', { legalEntity: job.de, table: 'wage-type', source: 'salary', target: '2000' })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('saveMapping', { legalEntity: job.de, table: 'absence-key', source: 'absence:sick', target: 'K' })).rejects.toMatchObject({ status: 403 })
    await hr.action('saveMapping', { legalEntity: job.de, table: 'absence-key', source: 'absence:sick', target: 'K' })
    await hr.action('saveMapping', { legalEntity: job.pl, table: 'wage-type', source: 'component:bonus', target: '310', options: { inBase: true, countsMinimum: false } })
    expect(await hr.collection('mappings').list({ where: { legalEntity: job.de, table: 'absence-key' }, limit: 5 })).toEqual([expect.objectContaining({ source: 'absence:sick', target: 'K' })])
    await hr.action('saveMapping', { legalEntity: job.de, table: 'absence-key', source: 'absence:sick', target: '' })
    expect(await hr.collection('mappings').list({ where: { legalEntity: job.de, table: 'absence-key' }, limit: 5 })).toEqual([])
  })

  it('[S58] a payroll admin chooses the parts of the readable file and their order', async () => {
    await expect(hr.action('exportColumns', { legalEntity: job.de, validFrom: '2026-01-01', parts: ['pay', 'bogus'] })).rejects.toMatchObject({ status: 400 })
    await hr.assignRole('payroll', people.manager.id)
    try {
      await expect(as('manager').action('exportColumns', { legalEntity: job.de, validFrom: '2026-01-01', parts: ['pay'] })).rejects.toMatchObject({ status: 403 })
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
    await hr.action('exportColumns', { legalEntity: job.de, validFrom: '2026-01-01', parts: ['pay', 'master'] })
    const [row] = (await hr.collection('settings').list({ where: { legalEntity: job.de, validFrom: '2026-01-01' }, limit: 1 })) as { exportColumns: string[] }[]
    expect(row?.exportColumns).toEqual(['pay', 'master'])
  })
})
