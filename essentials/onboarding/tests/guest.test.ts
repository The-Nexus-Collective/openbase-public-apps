import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder, TEST_EMAILS } from '@openbase/app-sdk/testing'
import { guestLanguageOf } from '../server/guest'
import { all, as, day, hr, hrCore, people, settle, unique } from './helpers'

type StepView = { id: string; run: string; key: string; state: string; people: string[] }
type RunView = { id: string; person: string | null; guest: boolean; invitedAt: string | null; state: string }
type Detail = { run: RunView; steps: StepView[] }
type Call = { action: string; input: Record<string, unknown> }

let template: string

async function guestTemplate(nl: string): Promise<string> {
  const step = async (kind: string, name: string, items: unknown[]) => (await hr.action<{ id: string }>('saveStep', { kind, name: all(unique(name)), items })).id
  const [invite, id, laptop, safety, note] = await Promise.all([
    step('guest', 'Invite', []),
    step('general', 'Your ID', [{ key: 'id', type: 'upload', label: all('ID card') }, { key: 'seen', type: 'checkbox', label: all('Uploaded'), required: true }]),
    step('general', 'Laptop', [{ key: 'serial', type: 'textField', label: all('Serial number'), required: true }]),
    step('general', 'Safety', [{ key: 'given', type: 'date', label: all('Given on'), required: true }]),
    hr.action<{ id: string }>('saveStep', { kind: 'mail', name: all(unique('Note')), mail: { mode: 'manual', subject: all('Your first day'), body: all('See you on {{startDate}}'), to: [{ role: 'person' }] } }).then((r) => r.id),
  ])
  const template = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Guest')),
    position: 0,
    rules: [{ legalEntity: nl }],
    steps: [
      { key: 'invite', step: invite, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -20, unit: 'days' } },
      { key: 'id', step: id, responsible: [{ role: 'person' }], deadline: { anchor: 'start', offset: -5, unit: 'days' } },
      { key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -3, unit: 'days' } },
      { key: 'safety', step: safety, responsible: [{ role: 'manager' }], deadline: { anchor: 'firstWork', offset: 0, unit: 'days' } },
      { key: 'note', step: note, responsible: [{ role: 'manager' }], deadline: { anchor: 'start', offset: -2, unit: 'days' } },
    ],
  })
  return template.id
}

/** A Dutch hire without an account, HR Core answering the private email and the guest, and a run with a guest invitation, an ID upload by the person, a laptop by HR and a safety instruction by the manager. */
async function guestRun(opts: { email?: string | null; account?: string | null; workEmail?: string | null; refused?: boolean } = {}) {
  const core = await hrCore([{ start: day(30), country: 'NL', account: opts.account === undefined ? null : opts.account, workEmail: opts.workEmail }])
  const employee = core.newHires[0]!
  const holder = await fakeHolder('employee@1', {
    records: core.employeeRecords,
    answers: {
      privateEmail: opts.refused ? { error: { status: 403, message: 'Not HR of the person with the personal-details right' } } : { result: { employee, email: opts.email === undefined ? TEST_EMAILS.guest : opts.email } },
      guestInvited: { result: { employee, status: 'guest' } },
    },
  })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template })
  await settle()
  const detail = () => hr.action<Detail>('getRun', { run })
  const stepOf = async (key: string) => (await detail()).steps.find((s) => s.key === key)!
  return { core, employee, holder, run, detail, stepOf }
}

describe('the language a guest is invited in (OPEN-244)', () => {
  it('is the language of the legal entity’s country, and none where the platform does not speak it', () => {
    expect(guestLanguageOf('PL')).toBe('pl')
    expect(guestLanguageOf('de')).toBe('de')
    expect(guestLanguageOf('NO')).toBe('nb')
    expect(guestLanguageOf('NL')).toBeUndefined()
    expect(guestLanguageOf(null)).toBeUndefined()
  })
})

describe('the new hire as a guest before the start (O3, O22)', () => {
  beforeAll(async () => {
    template = await guestTemplate((await hrCore([])).nl)
  })

  it('[S34] HR invites the new hire as a guest at the private email from HR Core: the guest is the run’s person, HR Core hears who it is, the invitation step is done and the address is kept only in the HR-only guest copy', async () => {
    const { run, employee, holder, detail, stepOf } = await guestRun()
    expect((await detail()).run).toMatchObject({ person: null, guest: false })
    const out = await hr.action<{ guest: string; status: string }>('inviteAsGuest', { run })
    expect(out).toEqual({ guest: people.guest.id, status: 'guest' })
    await settle()
    const d = await detail()
    expect(d.run).toMatchObject({ person: people.guest.id, guest: true })
    expect(d.run.invitedAt).toBeTruthy()
    expect((await stepOf('invite')).state).toBe('done')
    expect((await stepOf('id')).people).toEqual([people.guest.id])
    const calls = (await holder.calls()) as Call[]
    expect(calls.find((c) => c.action === 'privateEmail')?.input).toEqual({ employee })
    expect(calls.find((c) => c.action === 'guestInvited')?.input).toEqual({ employee, guest: people.guest.id })
    const stored = JSON.stringify([await hr.collection('runs').get(run), await hr.collection('steps').list({ where: { run }, limit: 50 })])
    expect(stored).not.toContain(TEST_EMAILS.guest)
    expect(await hr.collection('guestAddresses').list({ where: { run }, limit: 5 })).toHaveLength(1)
  })

  it('[S35] only HR invites, only someone without an account', async () => {
    const plain = await guestRun()
    await expect(as('manager').action('inviteAsGuest', { run: plain.run })).rejects.toMatchObject({ status: 403 })
    await expect(as('guest').action('inviteAsGuest', { run: plain.run })).rejects.toMatchObject({ status: 403 })
    const member = await guestRun({ account: people.employee.id })
    await expect(hr.action('inviteAsGuest', { run: member.run })).rejects.toMatchObject({ status: 409 })
  })

  it('[S35] HR invites only with a private email in HR Core', async () => {
    const none = await guestRun({ email: null })
    await expect(hr.action('inviteAsGuest', { run: none.run })).rejects.toMatchObject({ status: 409, code: 'private_email_missing' })
    expect((await none.detail()).run).toMatchObject({ person: null, guest: false })
    // HR Core refuses the private email to HR without its personal-details right: the screen says so and whom to ask.
    const refused = await guestRun({ refused: true })
    await expect(hr.action('inviteAsGuest', { run: refused.run })).rejects.toMatchObject({ status: 409, code: 'private_email_unavailable' })
    expect((await refused.detail()).run).toMatchObject({ person: null, guest: false })
  })

  it('[S36] the guest sees their own run and does their own steps, never HR’s or the manager’s', async () => {
    const { run, stepOf } = await guestRun()
    await hr.action('inviteAsGuest', { run })
    await settle()
    const guest = as('guest')
    expect((await guest.action<Detail>('getRun', { run })).run.id).toBe(run)
    const mine = await guest.action<{ steps: StepView[]; own: RunView[] }>('myTasks', {})
    expect(mine.own.map((r) => r.id)).toContain(run)
    expect(mine.steps.filter((s) => s.run === run).map((s) => s.key)).toEqual(['id'])
    const id = await stepOf('id')
    await guest.action('completeStep', { step: id.id, answers: { seen: true } })
    expect((await stepOf('id')).state).toBe('done')
    await expect(guest.action('getStep', { step: (await stepOf('laptop')).id })).rejects.toMatchObject({ status: 404 })
    await expect(guest.action('completeStep', { step: (await stepOf('safety')).id, answers: { given: day(30) } })).rejects.toMatchObject({ status: 404 })
  })

  it('[S37] once HR Core names the person’s account, the account is the person and the guest no longer sees the run', async () => {
    const { run, core, detail } = await guestRun()
    await hr.action('inviteAsGuest', { run })
    await settle()
    const records = core.employeeRecords.map((r, i) => (i === core.employeeRecords.length - 1 ? { ...r, account: people.employee.id } : r))
    const holder = await fakeHolder('employee@1', { records })
    await holder.raise('changed', core.newHires[0]!)
    await settle()
    expect((await detail()).run).toMatchObject({ person: people.employee.id, guest: false })
    await expect(as('guest').action('getRun', { run })).rejects.toMatchObject({ status: 404 })
    expect((await as('employee').action<Detail>('getRun', { run })).run.id).toBe(run)
  })

  it('[S38] when a run closes, the access it gave ends: the guest, the buddy and the people of its steps lose it; the manager keeps their report’s run', async () => {
    const { run, stepOf } = await guestRun()
    await hr.action('inviteAsGuest', { run })
    await hr.action('setRunPeople', { run, buddy: people.colleague.id, mentor: null })
    await settle()
    expect((await as('colleague').action<Detail>('getRun', { run })).run.id).toBe(run)
    const safety = await stepOf('safety')
    await hr.action('closeRun', { run, reason: 'Started elsewhere' })
    await settle()
    await expect(as('guest').action('getRun', { run })).rejects.toMatchObject({ status: 404 })
    await expect(as('colleague').action('getRun', { run })).rejects.toMatchObject({ status: 404 })
    expect((await as('manager').action<Detail>('getRun', { run })).run.state).toBe('closed')
    const after = await hr.collection('steps').get(safety.id)
    expect(after).toMatchObject({ people: [], teams: [], readers: [people.manager.id] })
    await expect(hr.action('inviteAsGuest', { run })).rejects.toMatchObject({ status: 409 })
  })

  it('[S41] while the person is a guest, a copy of the private email lets mails reach them; only HR reads it', async () => {
    const { run, stepOf } = await guestRun({ workEmail: null })
    const before = await hr.action<{ mailed: number; problem: string | null }>('sendMail', { step: (await stepOf('note')).id })
    expect(before).toMatchObject({ mailed: 0, problem: 'no-address' })
    await hr.action('inviteAsGuest', { run })
    await settle()
    expect((await hr.collection('guestAddresses').list({ where: { run }, limit: 5 })).map((r) => r.email)).toEqual([TEST_EMAILS.guest])
    expect(await as('manager').collection('guestAddresses').list({ where: { run }, limit: 5 })).toEqual([])
    expect(await as('guest').collection('guestAddresses').list({ where: { run }, limit: 5 })).toEqual([])
    expect(await as('manager').action('sendMail', { step: (await stepOf('note')).id })).toMatchObject({ mailed: 0, problem: 'queued' })
    await settle()
    expect(await hr.collection('steps').get((await stepOf('note')).id)).toMatchObject({ state: 'done' })
    expect((await stepOf('note')).state).toBe('done')
    await hr.action('editRunStep', { step: (await stepOf('id')).id, deadline: { fixed: day(3) } })
    await hr.triggers.fire('daily')
    await settle()
    expect(await hr.collection('steps').get((await stepOf('id')).id)).toMatchObject({ remindedOn: expect.any(String) })
  })

  it('[S42] the copy is erased when HR Core names the person’s account', async () => {
    const { run, core } = await guestRun()
    await hr.action('inviteAsGuest', { run })
    await settle()
    expect(await hr.collection('guestAddresses').list({ where: { run }, limit: 5 })).toHaveLength(1)
    const records = core.employeeRecords.map((r, i) => (i === core.employeeRecords.length - 1 ? { ...r, account: people.employee.id } : r))
    const holder = await fakeHolder('employee@1', { records })
    await holder.raise('changed', core.newHires[0]!)
    await settle()
    expect(await hr.collection('guestAddresses').list({ where: { run }, limit: 5 })).toEqual([])
  })

  it('[S43] the copy is erased when the run closes', async () => {
    const closed = await guestRun()
    await hr.action('inviteAsGuest', { run: closed.run })
    await hr.action('closeRun', { run: closed.run, reason: 'Started elsewhere' })
    await settle()
    expect(await hr.collection('guestAddresses').list({ where: { run: closed.run }, limit: 5 })).toEqual([])
  })

  it('[S43] the copy is erased when the run is cancelled', async () => {
    const cancelled = await guestRun()
    await hr.action('inviteAsGuest', { run: cancelled.run })
    await cancelled.core.employments.raise('left', cancelled.core.refs[0]!)
    await settle()
    expect(await hr.collection('runs').get(cancelled.run)).toMatchObject({ state: 'cancelled' })
    expect(await hr.collection('guestAddresses').list({ where: { run: cancelled.run }, limit: 5 })).toEqual([])
  })

  it('[S74] the Monday digest reaches a guest by mail at the private email, never as a notification; members get theirs as before', async () => {
    const { run, stepOf } = await guestRun()
    await hr.action('inviteAsGuest', { run })
    await settle()
    await hr.action('editRunStep', { step: (await stepOf('id')).id, deadline: { fixed: day(3) } })
    await hr.action('editRunStep', { step: (await stepOf('safety')).id, deadline: { fixed: day(2) } })
    const { runId } = await hr.triggers.fire('digest')
    await settle()
    const fired = (await hr.triggers.runs({ limit: 50 })).find((r) => r.id === runId)
    expect(fired).toMatchObject({ status: 'done', error: null })
    expect((await as('guest').notifications.list()).items.filter((n) => /Onboarding this week/.test((n as { title: string }).title))).toEqual([])
    expect((await as('manager').notifications.list()).items.some((n) => /Onboarding/.test((n as { title: string }).title))).toBe(true)
  })
})
