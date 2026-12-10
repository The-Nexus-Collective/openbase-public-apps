import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, countryPack, day, hr, hrCore, packTemplate, people } from './helpers'

type StepView = { id: string; key: string; state: string; legal: string | null; people: string[] }
type Detail = { run: { id: string }; steps: StepView[] }

beforeAll(async () => {
  await countryPack('DE')
  await countryPack('PL')
})

async function germanRun(codes: string[], opts: { fixedTerm?: boolean } = {}) {
  const seeded = await packTemplate('DE', [...codes, 'de.OD13.privacy'])
  const core = await hrCore([{ start: day(30) }])
  const records = opts.fixedTerm ? [{ ...core.records[0]!, contractEndDate: day(400) }] : core.records
  await fakeHolder('employment@1', { records })
  const hrFile = await fakeHolder('employee@1', { records: core.employeeRecords, answers: { file: { result: { id: 'hr-core-doc-1' } } } })
  await hr.action('startOnboarding', { employment: core.refs[0]!, template: seeded.template })
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  const d = await hr.action<Detail>('getRun', { run: run!.id })
  return { core, run: run!, d, hrFile, step: (code: string) => d.steps.find((s) => s.legal === code || s.key === code.replace(/\./g, '-'))! }
}

const pdf = () => new Blob(['%PDF-1.4 signed'], { type: 'application/pdf' })

describe('hand-offs to HR Core, Leave and Payroll data (O4, O11, OD16)', () => {
  it('[S31] when HR completes a step its uploads land in the personnel file in their category; uploads of others wait until HR files them', async () => {
    const { step, hrFile } = await germanRun(['de.OD4.fixedTerm'], { fixedTerm: true })
    const contract = step('de.OD4.fixedTerm')
    const file = await hr.files.upload(pdf(), { collection: 'uploads', field: 'file', name: 'contract.pdf' })
    await hr.action('attachUpload', { step: contract.id, item: 'scan', file })
    await hr.action('completeStep', { step: contract.id, answers: { signedOnPaper: true } })
    const calls = (await hrFile.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.filter((c) => c.action === 'file').map((c) => c.input.category)).toEqual(['contract'])
    const [upload] = await hr.collection('uploads').list({ where: { step: contract.id }, limit: 1 })
    expect(upload).toMatchObject({ filed: 'hr-core-doc-1' })
    expect(await hr.action('fileUploads', { step: contract.id })).toEqual({ filed: 0, waiting: 0 })
    await expect(as('manager').action('fileUploads', { step: contract.id })).rejects.toMatchObject({ status: 403 })
  })

  it('[S40] a Polish BHP card goes into part B of the personnel file; other uploads take their category’s default part', async () => {
    const seeded = await packTemplate('PL', ['pl.OP5.bhp', 'pl.OP1.contract', 'pl.OP14.language'])
    const core = await hrCore([{ start: day(20), country: 'PL' }])
    const hrFile = await fakeHolder('employee@1', { records: core.employeeRecords, answers: { file: { result: { id: 'hr-core-doc-pl' } } } })
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: seeded.template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const d = await hr.action<Detail & { steps: (StepView & { legal: string | null })[] }>('getRun', { run: run!.id })
    const bhp = d.steps.find((s) => s.legal === 'pl.OP5.bhp')!
    const contract = d.steps.find((s) => s.legal === 'pl.OP1.contract')!
    for (const [step, item] of [[bhp, 'card'], [contract, 'scan']] as const) {
      const file = await hr.files.upload(pdf(), { collection: 'uploads', field: 'file', name: `${item}.pdf` })
      await hr.action('attachUpload', { step: step.id, item, file })
    }
    await hr.action('completeStep', { step: bhp.id, answers: { generalOn: day(18) } })
    await hr.action('completeStep', { step: contract.id, answers: { signed: true } })
    const calls = (await hrFile.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.filter((c) => c.action === 'file').map((c) => [c.input.category, c.input.part])).toEqual([['qualification', 'b'], ['contract', undefined]])
  })

  it('[S32] the previous employer’s leave goes to Leave: by itself when HR completes the German certificate step, or by hand; only HR', async () => {
    const { step, run } = await germanRun(['de.OD16.leaveCertificate'])
    const leave = await fakeHolder('absence-payroll@1', { records: [], answers: { previousEmployer: { result: { year: 2027, leaveGranted: 12 } } } })
    const certificate = step('de.OD16.leaveCertificate')
    await hr.action('completeStep', { step: certificate.id, answers: { received: true, days: '12' } })
    const calls = (await leave.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.map((c) => [c.action, c.input.leaveGranted])).toEqual([['previousEmployer', 12]])
    expect(await hr.action('recordPreviousLeave', { run: run.id, onDemandUsed: 2 })).toEqual({ recorded: { year: 2027, leaveGranted: 12 } })
    await expect(hr.action('recordPreviousLeave', { run: run.id })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('recordPreviousLeave', { run: run.id, leaveGranted: 1 })).rejects.toMatchObject({ status: 403 })
    await fakeHolder('absence-payroll@1', { records: [], answers: { previousEmployer: { error: { status: 403, message: 'no' } } } })
    await expect(hr.action('recordPreviousLeave', { run: run.id, leaveGranted: 3 })).rejects.toMatchObject({ status: 403, code: 'leave_not_hr' })
  })

  it('[S84] when HR Leave refuses the previous employer’s days, HR hears Leave’s reason and what to do, never that someone changed it', async () => {
    const { step, run } = await germanRun(['de.OD16.leaveCertificate'])
    // Leave keeps leave per account: before the person has one it refuses with its own words.
    await fakeHolder('absence-payroll@1', { records: [], answers: { previousEmployer: { error: { status: 409, message: 'This person has no Openbase account yet' } } } })
    const refused = hr.action('recordPreviousLeave', { run: run.id, leaveGranted: 22 })
    await expect(refused).rejects.toMatchObject({ status: 409, code: 'leave_no_account' })
    await expect(refused).rejects.toMatchObject({ issues: [expect.stringContaining('no Openbase account')] })
    // Completing the certificate step keeps the step done and says why the days did not go.
    const done = await hr.action<{ id: string; handover: string | null }>('completeStep', { step: step('de.OD16.leaveCertificate').id, answers: { received: true, days: '22' } })
    expect(done.handover).toBe('leave_no_account')
    expect(await hr.collection('steps').get(done.id)).toMatchObject({ state: 'done', answers: { days: '22' } })
    await fakeHolder('absence-payroll@1', { records: [], answers: {} })
    await expect(hr.action('recordPreviousLeave', { run: run.id, leaveGranted: 22 })).rejects.toMatchObject({ status: 409, code: 'leave_unavailable' })
  })

  it('[S79] the previous employer’s Polish work certificate goes into part B, and its leave, on-demand and art. 188 days go to Leave', async () => {
    const seeded = await packTemplate('PL', ['pl.OP35.previousCertificate', 'pl.OP14.language'])
    const core = await hrCore([{ start: day(20), country: 'PL' }])
    const hrFile = await fakeHolder('employee@1', { records: core.employeeRecords, answers: { file: { result: { id: 'hr-core-doc-sp' } } } })
    const leave = await fakeHolder('absence-payroll@1', { records: [], answers: { previousEmployer: { result: { year: 2027, leaveGranted: 10.5, onDemandUsed: 2 } } } })
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: seeded.template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const d = await hr.action<Detail>('getRun', { run: run!.id })
    const certificate = d.steps.find((s) => s.legal === 'pl.OP35.previousCertificate')!
    const file = await hr.files.upload(pdf(), { collection: 'uploads', field: 'file', name: 'swiadectwo.pdf' })
    await hr.action('attachUpload', { step: certificate.id, item: 'certificate', file })
    await hr.action('completeStep', { step: certificate.id, answers: { received: true, leaveDays: '10,5', onDemandDays: '2', childcareDays: '' } })
    const filed = (await hrFile.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(filed.filter((c) => c.action === 'file').map((c) => [c.input.category, c.input.part])).toEqual([['other', 'b']])
    const sent = (await leave.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(sent.map((c) => c.action)).toEqual(['previousEmployer'])
    expect(sent[0]!.input).toMatchObject({ employment: core.refs[0], leaveGranted: 10.5, onDemandUsed: 2 })
    expect(sent[0]!.input).not.toHaveProperty('childcare188Used')
  })

  it('[S33] the payroll hand-over: the new hire enters their payroll data in Payroll data and confirms it; HR confirms the registrations', async () => {
    const { step } = await germanRun(['de.payroll.details', 'de.payroll.registrations'])
    const details = step('de.payroll.details')
    expect(details.people).toEqual([people.employee.id])
    const lib = await hr.collection('library').list({ where: { seed: 'de.payroll.details' }, limit: 1 })
    expect(lib[0]).toMatchObject({ kind: 'general', items: [{ key: 'entered', type: 'detail', required: true, target: 'payroll-data' }] })
    await as('employee').action('completeStep', { step: details.id, answers: { entered: true } })
    await hr.action('completeStep', { step: step('de.payroll.registrations').id, answers: { confirmed: true } })
    expect(await hr.collection('steps').get(details.id)).toMatchObject({ state: 'done', doneBy: people.employee.id })
  })
})
