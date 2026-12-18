import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, hr, hrCore, id, people, settle } from './helpers'

type View = { areas: { area: string; validFrom: string | null; source: string | null; values: Record<string, unknown>; planned: { validFrom: string }[]; history: { validFrom: string; source: string }[] }[]; missing: string[]; proposals: { id: string }[] }
type Proposal = { id: string; state: string; approval: string | null; record: string | null; decidedBy: string | null; note: string | null }

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

const view = async (employment: string, persona: Parameters<typeof as>[0] = 'admin', on?: string) => (await as(persona).action<{ data: View }>('masterData', { employment, ...(on ? { on } : {}) })).data
const area = (v: View, name: string) => v.areas.find((a) => a.area === name)!
const proposal = async (pid: string) => (await hr.collection('proposals').get(pid)) as unknown as Proposal

/** No Approvals app: asking for an approval is refused, so the payroll roles confirm here. */
const noApprovals = () => fakeHolder('approval@1', { records: [], answers: { request: { error: { status: 403, message: 'not installed' } } } })

describe('master data entered by HR', () => {
  it('[S16] HR enters German tax data; the values are kept checked and what is still missing is listed', async () => {
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'tax', validFrom: '2026-01-01', values: { taxId: '86 095 742 719', employer: 'main', taxClass: '1' } })
    const v = await view(job.employeeJob, 'admin', '2026-06-01')
    expect(area(v, 'tax')).toMatchObject({ validFrom: '2026-01-01', source: 'hr', values: { taxId: '86095742719', employer: 'main', taxClass: '1' } })
    expect(v.missing).toEqual(expect.arrayContaining(['category.category', 'insurance.insuranceKind', 'bank.iban']))
    expect(v.missing).not.toContain('tax.taxId')
  })

  it('[S17] the person reads their own payroll data; a colleague and a manager do not', async () => {
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'tax', validFrom: '2026-01-01', values: { taxId: '86095742719', employer: 'main' } })
    const own = await view(job.employeeJob, 'employee', '2026-06-01')
    expect(area(own, 'tax').values).toMatchObject({ taxId: '86095742719' })
    expect(own.areas.every((a) => a.history.length === 0)).toBe(true)
    await expect(view(job.employeeJob, 'colleague')).rejects.toMatchObject({ status: 403 })
    await expect(view(job.employeeJob, 'manager')).rejects.toMatchObject({ status: 403 })
  })

  it('[S18] only the payroll roles save master data directly', async () => {
    await expect(as('employee').action('saveMasterData', { employment: job.employeeJob, area: 'bank', validFrom: '2026-01-01', values: { iban: 'DE89370400440532013000' } })).rejects.toMatchObject({ status: 403 })
    await hr.assignRole('payroll', people.manager.id)
    try {
      await as('manager').action('saveMasterData', { employment: job.employeeJob, area: 'bank', validFrom: '2026-01-01', values: { iban: 'DE89370400440532013000' } })
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
    await expect(as('manager').action('saveMasterData', { employment: job.employeeJob, area: 'bank', validFrom: '2026-01-01', values: { bic: 'COBADEFFXXX' } })).rejects.toMatchObject({ status: 403 })
  })

  it('[S19] a wrong check digit and a field of another country are refused', async () => {
    await expect(hr.action('saveMasterData', { employment: job.employeeJob, area: 'tax', validFrom: '2026-02-01', values: { taxId: '86095742718' } })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('taxId')] })
    await expect(hr.action('saveMasterData', { employment: job.employeeJob, area: 'insurance', validFrom: '2026-02-01', values: { zusTitle: '011000' } })).rejects.toMatchObject({ status: 400, issues: ['zusTitle: not a field here'] })
    await expect(hr.action('saveMasterData', { employment: job.colleagueJob, area: 'insurance', validFrom: '2026-02-01', values: { zusTitle: '011000' } })).resolves.toMatchObject({ id: expect.any(String) })
  })

  it('[S20] a change is dated: the same day replaces its row, a later day plans one, and the history keeps every row', async () => {
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'insurance', validFrom: '2026-01-01', values: { insuranceKind: 'statutory', insurerName: 'AOK Nordost', personGroup: '101', contributionGroup: '1111' } })
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'insurance', validFrom: '2026-01-01', values: { insurerName: 'TK' } })
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'insurance', validFrom: '2026-09-01', values: { insuranceKind: 'private', privateHealth: 520 } })
    const june = await view(job.employeeJob, 'admin', '2026-06-01')
    expect(area(june, 'insurance')).toMatchObject({ values: { insuranceKind: 'statutory', insurerName: 'TK', personGroup: '101' }, planned: [{ validFrom: '2026-09-01' }] })
    expect(area(june, 'insurance').history.map((h) => h.validFrom)).toEqual(['2026-09-01', '2026-01-01'])
    const october = await view(job.employeeJob, 'admin', '2026-10-01')
    // The insurer belongs to statutory insurance only: it goes with the switch to private.
    expect(area(october, 'insurance').values).toEqual({ insuranceKind: 'private', privateHealth: 520, personGroup: '101', contributionGroup: '1111' })
  })

  it('[S21] the payroll list shows each person’s category, a masked IBAN and what is missing; relationships kept off payroll are marked', async () => {
    await hr.action('saveSettings', { legalEntity: job.nl, validFrom: '2026-01-01', notOnPayroll: ['contractor'] })
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'category', validFrom: '2026-01-01', values: { category: 'de.regular' } })
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'tax', validFrom: '2026-01-01', values: { taxId: '86095742719', employer: 'main' } })
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'insurance', validFrom: '2026-01-01', values: { insuranceKind: 'statutory', insurerName: 'TK', personGroup: '101', contributionGroup: '1111' } })
    await hr.action('saveMasterData', { employment: job.employeeJob, area: 'bank', validFrom: '2026-01-01', values: { iban: 'DE89370400440532013000' } })
    const de = await hr.action<{ items: { employment: string; category: string; iban: string; missing: string[]; onPayroll: boolean }[] }>('payrollPeople', { legalEntity: job.de, on: '2026-06-01' })
    expect(de.items).toEqual([expect.objectContaining({ employment: job.employeeJob, name: 'Emil Employee', category: 'de.regular', iban: 'DE•• •••• 3000', onPayroll: true, missing: [] })])
    // The DEÜV keys the category and insurance suggest stand next to the form; HR confirms them (PD30).
    expect((area(await view(job.employeeJob, 'admin', '2026-06-01'), 'insurance') as unknown as { suggested: unknown }).suggested).toEqual({ personGroup: '101', contributionGroup: '1111' })
    const nl = await hr.action<{ items: { onPayroll: boolean }[] }>('payrollPeople', { legalEntity: job.nl, on: '2026-06-01' })
    expect(nl.items).toEqual([expect.objectContaining({ onPayroll: false })])
    await expect(as('employee').action('payrollPeople', { legalEntity: job.de })).rejects.toMatchObject({ status: 403 })
  })
})

describe('self-service proposals (P10)', () => {
  it('[S22] the person proposes a new bank account; without an Approvals app the payroll roles confirm it here', async () => {
    await noApprovals()
    const p = await as('employee').action<{ id: string; state: string }>('proposeChange', { employment: job.employeeJob, area: 'bank', validFrom: '2026-07-01', changes: { iban: 'DE02 1203 0000 0000 2020 51' }, language: 'de' })
    await settle()
    expect(p.state).toBe('open')
    const open = await hr.action<{ items: { id: string; approval: string | null }[] }>('openProposals', {})
    expect(open.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: p.id, approval: null })]))
    await expect(as('employee').action('openProposals', {})).rejects.toMatchObject({ status: 403 })
    await hr.action('decideProposal', { proposal: p.id, decision: 'approve', note: 'Checked against the bank letter' })
    expect(await proposal(p.id)).toMatchObject({ state: 'applied', record: expect.any(String), decidedBy: people.admin.id })
    const july = await view(job.employeeJob, 'employee', '2026-07-15')
    expect(area(july, 'bank')).toMatchObject({ validFrom: '2026-07-01', source: 'person', values: { iban: 'DE02120300000000202051' } })
  })

  it('[S23] the person proposes only fields open to them, and only for their own employment', async () => {
    await expect(as('employee').action('proposeChange', { employment: job.employeeJob, area: 'insurance', changes: { personGroup: '109' } })).rejects.toMatchObject({ status: 400, issues: ['personGroup: only HR enters it'] })
    await expect(as('employee').action('proposeChange', { employment: job.colleagueJob, area: 'bank', changes: { iban: 'DE89370400440532013000' } })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(as('employee').action('proposeChange', { employment: job.employeeJob, area: 'bank', changes: { iban: 'DE00 0000 0000' } })).rejects.toMatchObject({ status: 400 })
  })

  it('[S24] with the Approvals app the request waits there: decided there, it applies; a decision here is refused meanwhile', async () => {
    const request = id()
    const fake = await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: request, state: 'pending' } } } })
    const p = await as('colleague').action<{ id: string }>('proposeChange', { employment: job.colleagueJob, area: 'tax', validFrom: '2026-03-01', changes: { taxOffice: '1435', pit2: true, pit2On: '2026-02-20' }, language: 'pl' })
    await settle()
    expect(await proposal(p.id)).toMatchObject({ state: 'open', approval: expect.stringContaining(request) })
    const asked = (await fake.calls()).find((c) => c.action === 'request')
    expect(asked?.input).toMatchObject({ subject: people.colleague.id, kind: 'payroll-master-data', target: p.id, title: 'HR Dane płacowe: Podatek' })
    await fakeHolder('approval@1', { records: [{ id: request, subject: people.colleague.id, kind: 'payroll-master-data', title: 'Payroll data', target: p.id }], answers: { request: { result: { id: request, state: 'pending' } } } })
    await expect(hr.action('decideProposal', { proposal: p.id, decision: 'approve' })).rejects.toMatchObject({ status: 409 })
    const decided = await fakeHolder('approval@1', { records: [{ id: request, subject: people.colleague.id, kind: 'payroll-master-data', title: 'Payroll data', target: p.id, decidedBy: people.admin.id }] })
    await decided.raise('approved', request)
    await settle()
    expect(await proposal(p.id)).toMatchObject({ state: 'applied', decidedBy: people.admin.id })
    expect(area(await view(job.colleagueJob, 'colleague', '2026-03-02'), 'tax').values).toMatchObject({ taxOffice: '1435', pit2: true })
  })

  it('[S25] a request rejected in the Approvals app declines the change with its reason', async () => {
    const request = id()
    await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: request, state: 'pending' } } } })
    const p = await as('colleague').action<{ id: string }>('proposeChange', { employment: job.colleagueJob, area: 'bank', changes: { iban: 'PL61109010140000071219812874' } })
    await settle()
    const fake = await fakeHolder('approval@1', { records: [{ id: request, subject: people.colleague.id, kind: 'payroll-master-data', title: 'Payroll data', target: p.id, note: 'Account not in your name' }] })
    await fake.raise('rejected', request)
    await settle()
    expect(await proposal(p.id)).toMatchObject({ state: 'declined', note: 'Account not in your name' })
    // A request withdrawn in the Approvals app leaves the change to the payroll roles here.
    const again = id()
    await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: again, state: 'pending' } } } })
    const q = await as('colleague').action<{ id: string }>('proposeChange', { employment: job.colleagueJob, area: 'bank', changes: { holder: 'Cora Colleague' } })
    await settle()
    const withdrawn = await fakeHolder('approval@1', { records: [{ id: again, subject: people.colleague.id, kind: 'payroll-master-data', title: 'Payroll data', target: q.id }] })
    await withdrawn.raise('withdrawn', again)
    await settle()
    const waiting = await proposal(q.id)
    expect(waiting.state).toBe('open')
    expect(waiting.approval ?? null).toBeNull()
    await hr.action('decideProposal', { proposal: q.id, decision: 'approve' })
    expect(await proposal(q.id)).toMatchObject({ state: 'applied' })
  })

  it('[S26] the person withdraws a change; its request in the Approvals app is withdrawn too', async () => {
    const request = id()
    const fake = await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: request, state: 'pending' } }, withdraw: { result: { id: request, state: 'withdrawn' } } } })
    const p = await as('employee').action<{ id: string }>('proposeChange', { employment: job.employeeJob, area: 'family', changes: { children: [{ birthDate: '2024-05-01' }] } })
    await settle()
    await expect(as('colleague').action('withdrawProposal', { proposal: p.id })).rejects.toMatchObject({ status: expect.any(Number) })
    await as('employee').action('withdrawProposal', { proposal: p.id })
    await settle()
    expect(await proposal(p.id)).toMatchObject({ state: 'withdrawn' })
    expect((await fake.calls()).some((c) => c.action === 'withdraw')).toBe(true)
  })

  it('[S27] nobody confirms their own change, and a change that no longer fits fails with the reason', async () => {
    await noApprovals()
    await hr.assignRole('payroll', people.employee.id)
    try {
      const own = await as('employee').action<{ id: string }>('proposeChange', { employment: job.employeeJob, area: 'tax', changes: { childAllowances: 1 } })
      await settle()
      await expect(as('employee').action('decideProposal', { proposal: own.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
      await hr.action('decideProposal', { proposal: own.id, decision: 'decline', note: 'Please send the ELStAM printout' })
      expect(await proposal(own.id)).toMatchObject({ state: 'declined' })
    } finally {
      await hr.revokeRole('payroll', people.employee.id)
    }
    const p = await as('member').action<{ id: string }>('proposeChange', { employment: job.memberJob, area: 'tax', changes: { taxId: 'NL123' } })
    await settle()
    // HR Core no longer shares the employment: the change cannot be applied.
    await fakeHolder('employment@1', { records: [] })
    try {
      await hr.action('decideProposal', { proposal: p.id, decision: 'approve' })
      expect(await proposal(p.id)).toMatchObject({ state: 'failed', note: expect.stringContaining('not found') })
    } finally {
      await fakeHolder('employment@1', { records: job.employmentRecords })
    }
  })

  it('[S31] the person cannot decide their own change by its steps, and a colleague cannot withdraw it', async () => {
    await noApprovals()
    const p = await as('employee').action<{ id: string }>('proposeChange', { employment: job.employeeJob, area: 'bank', changes: { holder: 'E. Employee' } })
    await settle()
    for (const step of ['apply', 'decline', 'fail']) await expect(as('employee').collection('proposals').transition(p.id, step)).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(as('colleague').collection('proposals').transition(p.id, 'withdraw')).rejects.toMatchObject({ status: expect.any(Number) })
    expect(await proposal(p.id)).toMatchObject({ state: 'open' })
    await as('employee').action('withdrawProposal', { proposal: p.id })
  })

  it('[S28] the person sees their own employments, what they may propose and what is missing', async () => {
    const mine = await as('employee').action<{ items: (View & { legalEntity: { country: string } })[] }>('myPayrollData', {})
    expect(mine.items).toHaveLength(1)
    expect(mine.items[0]).toMatchObject({ legalEntity: { country: 'DE' } })
    const tax = area(mine.items[0]!, 'tax') as unknown as { fields: { key: string; self?: boolean }[] }
    expect(tax.fields.find((f) => f.key === 'taxId')).toMatchObject({ self: true })
    expect(tax.fields.find((f) => f.key === 'allowanceYear')?.self).toBeUndefined()
    const none = await as('manager').action<{ items: unknown[] }>('myPayrollData', {})
    expect(none.items).toEqual([])
  })
})

describe('employer numbers', () => {
  it('[S29] a payroll admin keeps the company and DATEV numbers of a German legal entity, checked', async () => {
    await expect(hr.action('saveEmployer', { legalEntity: job.de, validFrom: '2026-01-01', values: { companyNumber: '1234' } })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveEmployer', { legalEntity: job.de, validFrom: '2026-01-01', values: { companyNumber: '12345678', taxNumber: '27/123/45678', advisorNumber: '1234567', clientNumber: '12345', sector: 'none', establishments: [{ location: 'location-hamburg', companyNumber: '8765 4321' }] } })
    await hr.action('saveEmployer', { legalEntity: job.de, validFrom: '2026-01-01', values: { lastAuditOn: '2025-11-03' } })
    const [row] = (await hr.collection('employers').list({ where: { legalEntity: job.de }, limit: 5 })) as { values: Record<string, unknown> }[]
    expect(row?.values).toMatchObject({ companyNumber: '12345678', advisorNumber: '1234567', lastAuditOn: '2025-11-03', establishments: [{ location: 'location-hamburg', companyNumber: '87654321' }] })
  })

  it('[S30] a Polish legal entity keeps NIP and REGON by their check digits; only payroll admins change them', async () => {
    await expect(hr.action('saveEmployer', { legalEntity: job.pl, validFrom: '2026-01-01', values: { nip: '5260250994' } })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveEmployer', { legalEntity: job.pl, validFrom: '2026-01-01', values: { nip: 'PL 526-025-09-95', regon: '123456785', payerKind: 'legal-person' } })
    await hr.assignRole('payroll', people.manager.id)
    try {
      await expect(as('manager').action('saveEmployer', { legalEntity: job.pl, validFrom: '2026-02-01', values: { accidentRate: 1.67 } })).rejects.toMatchObject({ status: 403 })
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
    const [row] = (await hr.collection('employers').list({ where: { legalEntity: job.pl }, limit: 5 })) as { values: Record<string, unknown> }[]
    expect(row?.values).toEqual({ nip: '5260250995', regon: '123456785', payerKind: 'legal-person' })
  })
})
