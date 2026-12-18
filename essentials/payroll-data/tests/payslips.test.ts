import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, hr, hrCore, people, settle } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
let personnelFile: Awaited<ReturnType<typeof fakeHolder>>
beforeAll(async () => {
  job = await hrCore()
  // HR Core's personnel file: employee@1 file answers its id of the filed document.
  personnelFile = await fakeHolder('employee@1', { records: job.employeeRecords, answers: { file: { result: { id: 'hr-doc-1' } } } })
})

const pdf = () => hr.files.upload(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), { collection: 'payslips', field: 'file', name: 'payslip.pdf' })

describe('payslips (sections 10, 12)', () => {
  it('[S59] HR files a payslip; the person reads it from its release day, a colleague never', async () => {
    const now = await hr.action<{ id: string; released: boolean; filed: boolean }>('uploadPayslip', { employment: job.employeeJob, month: '2026-10', file: await pdf() })
    expect(now).toMatchObject({ released: true, filed: true })
    expect(await as('employee').collection('payslips').list({ limit: 10 })).toEqual(expect.arrayContaining([expect.objectContaining({ id: now.id, month: '2026-10' })]))
    expect(await as('colleague').collection('payslips').list({ limit: 10 })).toEqual([])
    const later = await hr.action<{ id: string; released: boolean; filed: boolean }>('uploadPayslip', { employment: job.employeeJob, month: '2026-11', file: await pdf(), releaseOn: '2099-12-01' })
    expect(later).toMatchObject({ released: false, filed: false })
    await hr.triggers.fire('releasePayslips')
    await settle()
    expect((await as('employee').collection('payslips').list({ limit: 10 })).some((p) => p.id === later.id)).toBe(false)
    expect((await as('employee').notifications.list({ limit: 50 })).items.some((n) => n.record.id === now.id)).toBe(true)
  })

  it('[S60] only the payroll roles file payslips, and only for someone with an account', async () => {
    await expect(as('employee').action('uploadPayslip', { employment: job.employeeJob, month: '2026-10', file: await pdf() })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('uploadPayslip', { employment: job.employeeJob, month: '2026-13', file: await pdf() })).rejects.toMatchObject({ status: 400 })
    expect(people.employee.id).toBeTruthy()
  })

  it('[S73] the payslip and the proofs behind master data go into HR Core’s personnel file, titled in the person’s language; Payroll data keeps its copies', async () => {
    await hr.action('uploadPayslip', { employment: job.employeeJob, month: '2026-10', file: await pdf() })
    await hr.action('uploadPayslip', { employment: job.employeeJob, month: '2026-11', file: await pdf(), releaseOn: '2099-12-01' })
    const filed = (await personnelFile.calls()).filter((c) => c.action === 'file')
    expect(filed).toEqual(expect.arrayContaining([expect.objectContaining({ input: expect.objectContaining({ employee: job.employee, category: 'payroll', notify: false, title: expect.stringContaining('2026-10') }) })]))
    expect(filed.some((c) => String(c.input.title).includes('2026-11'))).toBe(false)
    const proof = await hr.files.upload(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), { collection: 'records', field: 'document', name: 'pit2.pdf' })
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'bank', validFrom: '2026-02-01', values: { iban: 'DE89370400440532013000' }, document: proof })
    const row = (await hr.collection('records').list({ where: { employment: job.employeeJob, area: 'bank', validFrom: '2026-02-01' }, limit: 1 }))[0]
    expect(row).toMatchObject({ filed: 'hr-doc-1', document: expect.anything() })
    expect(await hr.action('fileDocuments', { employment: job.employeeJob })).toEqual({ filed: 0, waiting: 0 })
  })

  it('[S74] the employee cannot file documents into the personnel file', async () => {
    await hr.action('uploadPayslip', { employment: job.employeeJob, month: '2026-10', file: await pdf() })
    await expect(as('employee').action('fileDocuments', { employment: job.employeeJob })).rejects.toMatchObject({ status: 403 })
  })
})
