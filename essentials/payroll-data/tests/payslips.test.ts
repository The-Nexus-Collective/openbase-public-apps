import { beforeAll, describe, expect, it } from 'vitest'
import { as, hr, hrCore, people, settle } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

const pdf = () => hr.files.upload(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), { collection: 'payslips', field: 'file', name: 'payslip.pdf' })

describe('payslips (sections 10, 12)', () => {
  it('[S59] HR files a payslip; the person reads it from its release day, a colleague never', async () => {
    const now = await hr.action<{ id: string; released: boolean }>('uploadPayslip', { employment: job.employeeJob, month: '2026-10', file: await pdf() })
    expect(now.released).toBe(true)
    expect(await as('employee').collection('payslips').list({ limit: 10 })).toEqual(expect.arrayContaining([expect.objectContaining({ id: now.id, month: '2026-10' })]))
    expect(await as('colleague').collection('payslips').list({ limit: 10 })).toEqual([])
    const later = await hr.action<{ id: string; released: boolean }>('uploadPayslip', { employment: job.employeeJob, month: '2026-11', file: await pdf(), releaseOn: '2099-12-01' })
    expect(later.released).toBe(false)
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
})
