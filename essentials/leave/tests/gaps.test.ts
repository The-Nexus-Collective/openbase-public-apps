import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, company, hr, LAST_YEAR, memberAsHr, people, settle, YEAR, type Company, type Made } from './helpers'

const TEAM = 'team@1:00000000-0000-4000-8000-0000000000a1:00000000-0000-4000-8000-0000000000b1'
const idOf = (ref: string) => ref.split(':').pop()!

let c: Company
/** HR Core's employments again, with the same records: the employee's exit and the team as given. */
async function employments(exit: string | null): Promise<void> {
  await fakeHolder('employment@1', {
    records: [
      { id: idOf(c.eEmployee), employee: c.employee, legalEntity: c.entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee', manager: c.manager, personnelNumber: 'P-1', team: TEAM, ...(exit ? { exitDate: exit } : {}) },
      { id: idOf(c.eManager), employee: c.manager, legalEntity: c.entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee' },
      { id: idOf(c.eColleague), employee: c.colleague, legalEntity: c.entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee', manager: c.manager, personnelNumber: 'P-3', team: TEAM },
    ],
  })
}

beforeAll(async () => {
  c = await company('DE')
  await employments(null)
  await as('employee').action('requestAbsence', { type: 'sick', startDate: `${LAST_YEAR}-10-05`, endDate: `${LAST_YEAR}-10-13` })
  await settle()
})

// A fake Approvals app stays for the whole run unless removed: later files test leave without one.
afterAll(async () => {
  await hr.fakeHolders.remove('approval@1')
})

describe('sick notes from the person (L10)', () => {
  it('[S48] the person is asked once for a due sick note, sends it, and HR (leave, health) is told; nobody else may', async () => {
    const sick = await as('employee').action<Made>('requestAbsence', { type: 'sick', startDate: `${LAST_YEAR}-11-02`, endDate: `${LAST_YEAR}-11-10` })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const [note] = (await hr.collection('certificates').list({ where: { absence: sick.id }, limit: 1 })) as { id: string; state: string; remindedOn: string | null }[]
    expect(note).toMatchObject({ state: 'expected' })
    expect(note!.remindedOn).toBeTruthy()
    const asked = await as('employee').notifications.list({ limit: 100 })
    expect(asked.items.filter((n) => n.record.id === sick.id).length).toBe(1)
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect((await as('employee').notifications.list({ limit: 100 })).items.filter((n) => n.record.id === sick.id).length).toBe(1)
    const notices = new Set((await hr.collection('notices').list({ where: { employment: c.eEmployee }, limit: 50 })).map((n) => n.id))
    const told = (await as('employee').notifications.list({ limit: 100 })).items.filter((n) => notices.has(n.record.id))
    expect(told.length).toBeGreaterThan(0)
    expect(told.every((n) => !/ days /.test(n.title))).toBe(true)

    const file = await as('employee').files.upload(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), { collection: 'certificates', field: 'file', name: 'note.pdf' })
    await expect(as('manager').action('sendCertificate', { absence: sick.id, file })).rejects.toMatchObject({ status: 403 })
    await as('employee').action('sendCertificate', { absence: sick.id, file })
    const [sent] = (await as('employee').collection('certificates').list({ where: { absence: sick.id }, limit: 1 })) as { file: { id: string } | null; sentOn: string | null; state: string }[]
    expect(sent!.file?.id).toBe(file.id)
    expect(sent!.sentOn).toBeTruthy()
    expect(sent!.state).toBe('expected')
    await expect(as('employee').collection('certificates').update(note!.id, { state: 'received' })).rejects.toMatchObject({ status: 403 })
    expect(await as('manager').collection('certificates').list({ limit: 5 })).toEqual([])
    expect((await hr.notifications.list({ limit: 100 })).items.some((n) => n.record.id === note!.id)).toBe(true)
  })
})

describe('the account for HR (L20)', () => {
  it('[S49] HR is told once a year when a balance goes further below zero than the policy allows', async () => {
    await hr.action('adjustAccount', { employment: c.eEmployee, year: YEAR, part: 'statutory', amount: -100, note: 'Test: far below zero' })
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const sent = await hr.collection('notices').list({ where: { employment: c.eEmployee, rule: 'core.L20.below-allowed' }, limit: 5 })
    expect(sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ to: 'hr', year: YEAR })
    await hr.action('adjustAccount', { employment: c.eEmployee, year: YEAR, part: 'statutory', amount: 100, note: 'Test: back' })
  })

  it('[S50] HR exports the balances and the month with the sick note’s state; HR (leave) alone gets no sick note state', async () => {
    const balances = await hr.action<{ rows: { personnelNumber: string; year: number; part: string; left: number; unit: string }[] }>('balanceExport', { legalEntity: c.entity, year: LAST_YEAR })
    expect(balances.rows.some((r) => r.personnelNumber === 'P-1' && r.year === LAST_YEAR && r.part === 'statutory' && r.unit === 'days')).toBe(true)
    await expect(as('employee').action('balanceExport', {})).rejects.toMatchObject({ status: 403 })
    const month = await hr.action<{ rows: { personnelNumber: string; category: string; certificate: string }[] }>('monthExport', { month: `${LAST_YEAR}-10` })
    expect(month.rows.find((r) => r.personnelNumber === 'P-1' && r.category === 'sick')?.certificate).toBe('expected')
    await memberAsHr(false)
    const plain = await as('member').action<{ rows: { personnelNumber: string; category: string; certificate: string }[] }>('monthExport', { month: `${LAST_YEAR}-10` })
    expect(plain.rows.find((r) => r.personnelNumber === 'P-1' && r.category === 'sick')?.certificate).toBe('')
    const entities = await hr.action<{ entities: { ref: string; name: string }[] }>('legalEntities', {})
    expect(entities.entities).toContainEqual(expect.objectContaining({ ref: c.entity, name: 'Acme SAS' }))
    await expect(as('employee').action('legalEntities', {})).rejects.toMatchObject({ status: 403 })
  })
})

describe('Approvals and the API', () => {
  it('[S51] Approvals shows the days left after a request and how many of the team are away then', async () => {
    const dummy = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }] })
    const approvals = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }], answers: { request: { result: { id: dummy.refs[0], state: 'pending' } } } })
    await hr.action('requestAbsence', { type: 'vacation', startDate: `${YEAR + 8}-03-05`, endDate: `${YEAR + 8}-03-07`, person: people.colleague.id })
    const made = await as('employee').action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR + 8}-03-06`, endDate: `${YEAR + 8}-03-06` })
    await settle()
    const call = (await approvals.calls()).find((x) => x.action === 'request' && x.input.target === made.id)
    const summary = (call?.input.summary ?? []) as { label: string; value: string }[]
    expect(summary.find((l) => l.label === 'Team away then')?.value).toBe('1 / 1')
    expect(Number(summary.find((l) => l.label === 'Days left after')?.value)).toBeGreaterThan(0)
    await hr.fakeHolders.remove('approval@1')
  })

  it('[S52] the API lists and gets absences as the caller may read them', async () => {
    const list = await as('manager').action<{ absences: { id: string; type: string | null; healthType: string | null; person: string }[] }>('listAbsences', { from: `${LAST_YEAR}-10-01`, to: `${LAST_YEAR}-10-31`, person: people.employee.id })
    const sick = list.absences.find((a) => a.type === 'sick')
    expect(sick).toBeTruthy()
    expect(sick!.healthType).toBeNull()
    const one = await as('employee').action<{ absence: { id: string; startDate: string } }>('getAbsence', { id: sick!.id })
    expect(one.absence.startDate).toBe(`${LAST_YEAR}-10-05`)
    await expect(hr.action('listAbsences', { from: `${LAST_YEAR}-11-30`, to: `${LAST_YEAR}-11-01` })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('getAbsence', { id: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('the end of an employment', () => {
  it('[S53] absences after the exit HR Core records are withdrawn or cancelled; one running over it is a finding', async () => {
    const over = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2034-02-27', endDate: '2034-03-02', person: people.employee.id })
    const after = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2034-03-06', endDate: '2034-03-08', person: people.employee.id })
    const asked = await as('employee').action<Made>('requestAbsence', { type: 'vacation', startDate: '2034-03-13', endDate: '2034-03-13' })
    await settle()
    expect((await hr.collection('absences').get(after.id))?.state).toBe('approved')
    await employments('2034-03-01')
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect((await hr.collection('absences').get(after.id))?.state).toBe('cancelled')
    expect((await hr.collection('absences').get(asked.id))?.state).toBe('withdrawn')
    expect((await hr.collection('absences').get(over.id))?.state).toBe('approved')
    const found = await hr.action<{ findings: { rule: string; data: Record<string, unknown> }[] }>('findings', { employment: c.eEmployee })
    expect(found.findings).toContainEqual(expect.objectContaining({ rule: 'core.exit.runs-over', data: { from: '2034-02-27', to: '2034-03-02' } }))
    await employments(null)
  })
})
