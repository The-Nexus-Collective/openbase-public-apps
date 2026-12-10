import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, people, settle, unique } from './helpers'

type Entry = { state: string; mine: boolean; form: { areas: { area: string }[]; fields: { key: string }[] } | null; proposals: { area: string; id: string }[]; problem: string | null }
const labels = (s: string) => ({ en: s, de: `${s} (de)`, pl: `${s} (pl)`, nb: `${s} (nb)` })
const FIELDS = {
  country: 'DE',
  areas: [
    { area: 'tax', labels: labels('Tax') },
    { area: 'bank', labels: labels('Bank') },
    { area: 'family', labels: labels('Family') },
  ],
  fields: [
    { area: 'tax', key: 'taxId', kind: 'text', required: true, check: 'de-tax-id', maxLength: 11, labels: labels('Tax ID'), options: [] },
    { area: 'tax', key: 'taxClass', kind: 'enum', required: true, check: null, maxLength: null, labels: labels('Tax class'), options: [{ value: '1', ...labels('I') }, { value: '3', ...labels('III') }] },
    { area: 'bank', key: 'iban', kind: 'text', required: true, check: 'iban', maxLength: 34, labels: labels('IBAN'), options: [] },
    { area: 'family', key: 'children', kind: 'children', required: false, check: null, maxLength: null, labels: labels('Children'), options: [] },
  ],
}

/** A run with one step that hands payroll data to Payroll data, for a new hire with an account (the employee persona). */
async function payrollRun() {
  const core = await hrCore([{ start: day(20), country: 'DE' }])
  const step = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Payroll details')), items: [{ key: 'entered', type: 'detail', label: all('Entered'), required: true, target: 'payroll-data' }] })).id
  const t = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('With payroll')), steps: [{ key: 'payroll', step, responsible: [{ role: 'person' }], deadline: { anchor: 'start', offset: -7, unit: 'days' } }] })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: t.id })
  await settle()
  const id = (await hr.action<{ steps: { id: string; key: string }[] }>('getRun', { run })).steps.find((s) => s.key === 'payroll')!.id
  return { core, run, step: id }
}

describe('the new hire’s payroll data goes to HR Payroll data (OPEN-245)', () => {
  it('[S90] without HR Payroll data the step stays a checkbox with a hint; once it takes them, the new hire enters tax and bank data, Onboarding hands them in as their proposal and the step is done; only the new hire hands them in', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const holder = await fakeHolder('payroll-proposal@1', { records: [] })
    await holder.remove()
    const first = await payrollRun()
    expect(await as('employee').action<Entry>('payrollForm', { step: first.step })).toMatchObject({ state: 'unavailable', mine: true, form: null })
    await expect(as('employee').action('handInPayrollData', { step: first.step, values: { tax: { taxId: '86095742719' } } })).rejects.toMatchObject({ status: 409 })

    // A payroll admin lets Onboarding in; HR asks again, as the app.
    const payroll = await fakeHolder('payroll-proposal@1', { records: [], answers: { fields: { result: FIELDS }, propose: { result: { id: 'proposal-1', state: 'open' } } } })
    await expect(as('employee').action('refreshPayrollForm', { step: first.step })).rejects.toMatchObject({ status: 403 })
    await hr.action('refreshPayrollForm', { step: first.step })
    await settle()
    const form = await as('employee').action<Entry>('payrollForm', { step: first.step })
    expect(form).toMatchObject({ state: 'form', mine: true })
    // The lists of children are entered in Payroll data, not in the step.
    expect(form.form?.fields.map((f) => f.key)).toEqual(['taxId', 'taxClass', 'iban'])
    expect(form.form?.areas.map((a) => a.area)).toEqual(['tax', 'bank'])
    expect(await hr.action<Entry>('payrollForm', { step: first.step })).toMatchObject({ state: 'form', mine: false })

    await expect(as('colleague').action('handInPayrollData', { step: first.step, values: { tax: { taxId: '86095742719', taxClass: '1' } } })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(hr.action('handInPayrollData', { step: first.step, values: { tax: { taxId: '86095742719', taxClass: '1' } } })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('handInPayrollData', { step: first.step, values: { tax: { taxId: '86095742719' } } })).rejects.toMatchObject({ status: 400, issues: ['values.tax.taxClass: required'] })
    await expect(as('employee').action('handInPayrollData', { step: first.step, values: { tax: { taxId: '86095742719', taxClass: '9' } } })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('handInPayrollData', { step: first.step, values: { pay: { salary: 1 } } })).rejects.toMatchObject({ status: 400 })

    await as('employee').action('handInPayrollData', { step: first.step, values: { tax: { taxId: '86095742719', taxClass: '1' }, bank: { iban: 'DE89 3704 0044 0532 0130 00' } } })
    await settle()
    expect(await as('employee').action<Entry>('payrollForm', { step: first.step })).toMatchObject({ state: 'sent', proposals: [{ area: 'tax', id: 'proposal-1' }, { area: 'bank', id: 'proposal-1' }], problem: null })
    const proposed = (await payroll.calls()).filter((c) => c.action === 'propose')
    expect(proposed.map((c) => c.input)).toEqual([
      expect.objectContaining({ person: people.employee.id, area: 'tax', changes: { taxId: '86095742719', taxClass: '1' } }),
      expect.objectContaining({ person: people.employee.id, area: 'bank', changes: { iban: 'DE89 3704 0044 0532 0130 00' } }),
    ])
    expect(await hr.collection('steps').get(first.step)).toMatchObject({ state: 'done', doneBy: people.employee.id, answers: { entered: true } })
    // The values are gone once handed in.
    const [kept] = await hr.collection('payrollEntries').list({ where: { step: first.step }, limit: 1 })
    expect(kept?.pending ?? null).toBeNull()
    await payroll.remove()
  })

  it('[S90] Payroll data refusing the data: the step stays open and says why', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const payroll = await fakeHolder('payroll-proposal@1', { records: [], answers: { fields: { result: FIELDS }, propose: { error: { status: 400, message: 'The tax ID’s check digit is wrong' } } } })
    const second = await payrollRun()
    await as('employee').action('handInPayrollData', { step: second.step, values: { tax: { taxId: '86095742718', taxClass: '1' } } })
    await settle()
    expect(await as('employee').action<Entry>('payrollForm', { step: second.step })).toMatchObject({ state: 'refused', problem: expect.stringContaining('check digit') })
    expect(await hr.collection('steps').get(second.step)).toMatchObject({ state: 'open' })
    await payroll.remove()
  })

  it('[S91] a guest before the start enters the data and Onboarding hands it in for the guest, the run’s person; whether Payroll data takes a guest is Payroll data’s check', async () => {
    const { fakeHolder, TEST_EMAILS } = await import('@openbase/app-sdk/testing')
    const core = await hrCore([{ start: day(30), country: 'DE', account: null }])
    const employee = core.newHires[0]!
    await fakeHolder('employee@1', { records: core.employeeRecords, answers: { privateEmail: { result: { employee, email: TEST_EMAILS.guest } }, guestInvited: { result: { employee, status: 'guest' } } } })
    const payroll = await fakeHolder('payroll-proposal@1', { records: [], answers: { fields: { result: FIELDS }, propose: { result: { id: 'proposal-guest', state: 'open' } } } })
    const [invite, details] = (
      await Promise.all([
        hr.action<{ id: string }>('saveStep', { kind: 'guest', name: all(unique('Invite')), items: [] }),
        hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Payroll details')), items: [{ key: 'entered', type: 'detail', label: all('Entered'), required: true, target: 'payroll-data' }] }),
      ])
    ).map((r) => r.id)
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Guest with payroll')),
      steps: [
        { key: 'invite', step: invite, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -20, unit: 'days' } },
        { key: 'payroll', step: details, responsible: [{ role: 'person' }], deadline: { anchor: 'start', offset: -7, unit: 'days' } },
      ],
    })
    const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: t.id })
    await settle()
    await hr.action('inviteAsGuest', { run })
    await settle()
    const step = (await hr.action<{ steps: { id: string; key: string; people: string[] }[] }>('getRun', { run })).steps.find((s) => s.key === 'payroll')!
    expect(step.people).toEqual([people.guest.id])
    expect(await as('guest').action<Entry>('payrollForm', { step: step.id })).toMatchObject({ state: 'form', mine: true })
    await as('guest').action('handInPayrollData', { step: step.id, values: { bank: { iban: 'DE89 3704 0044 0532 0130 00' } } })
    await settle()
    // The last open step done closes the run, and the guest's access with it: HR sees what went.
    expect(await hr.action<Entry>('payrollForm', { step: step.id })).toMatchObject({ state: 'sent', proposals: [{ area: 'bank', id: 'proposal-guest' }] })
    expect((await payroll.calls()).filter((c) => c.action === 'propose').map((c) => c.input)).toEqual([expect.objectContaining({ employment: core.refs[0], person: people.guest.id, area: 'bank' })])
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ state: 'done', doneBy: people.guest.id })
    await payroll.remove()
  })

  it('[S92] [S93] the new hire and HR read the step’s payroll record; a colleague and the manager read nothing of it, and the entered values are the new hire’s and the app’s alone', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const payroll = await fakeHolder('payroll-proposal@1', { records: [], answers: { fields: { result: FIELDS }, propose: { result: { id: 'proposal-2', state: 'open' } } } })
    const { step } = await payrollRun()
    const read = (who: 'employee' | 'colleague' | 'manager') => as(who).collection('payrollEntries').list({ where: { step }, limit: 5 })
    expect(await read('employee')).toHaveLength(1)
    expect(await hr.collection('payrollEntries').list({ where: { step }, limit: 5 })).toHaveLength(1)
    expect(await read('colleague')).toEqual([])
    expect(await read('manager')).toEqual([])
    await expect(as('colleague').action('payrollForm', { step })).rejects.toMatchObject({ status: 404 })
    await payroll.remove()
  })
})

