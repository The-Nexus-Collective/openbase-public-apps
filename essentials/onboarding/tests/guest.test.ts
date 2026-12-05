import { describe, expect, it } from 'vitest'
import { fakeHolder, TEST_EMAILS } from '@openbase/app-sdk/testing'
import { all, as, day, hr, hrCore, people, settle, unique } from './helpers'

type StepView = { id: string; run: string; key: string; state: string; people: string[] }
type RunView = { id: string; person: string | null; guest: boolean; invitedAt: string | null; state: string }
type Detail = { run: RunView; steps: StepView[] }
type Call = { action: string; input: Record<string, unknown> }

/** A Dutch hire without an account, HR Core answering the private email and the guest, and a run with a guest invitation, an ID upload by the person, a laptop by HR and a safety instruction by the manager. */
async function guestRun(opts: { email?: string | null; account?: string | null } = {}) {
  const core = await hrCore([{ start: day(30), country: 'NL', account: opts.account === undefined ? null : opts.account }])
  const employee = core.newHires[0]!
  const holder = await fakeHolder('employee@1', {
    records: core.employeeRecords,
    answers: {
      privateEmail: { result: { employee, email: opts.email === undefined ? TEST_EMAILS.guest : opts.email } },
      guestInvited: { result: { employee, status: 'guest' } },
    },
  })
  const step = async (kind: string, name: string, items: unknown[]) => (await hr.action<{ id: string }>('saveStep', { kind, name: all(unique(name)), items })).id
  const invite = await step('guest', 'Invite', [])
  const id = await step('general', 'Your ID', [{ key: 'id', type: 'upload', label: all('ID card') }, { key: 'seen', type: 'checkbox', label: all('Uploaded'), required: true }])
  const laptop = await step('general', 'Laptop', [{ key: 'serial', type: 'textField', label: all('Serial number'), required: true }])
  const safety = await step('general', 'Safety', [{ key: 'given', type: 'date', label: all('Given on'), required: true }])
  const template = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Guest')),
    position: 0,
    rules: [{ legalEntity: core.nl }],
    steps: [
      { key: 'invite', step: invite, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -20, unit: 'days' } },
      { key: 'id', step: id, responsible: [{ role: 'person' }], deadline: { anchor: 'start', offset: -5, unit: 'days' } },
      { key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -3, unit: 'days' } },
      { key: 'safety', step: safety, responsible: [{ role: 'manager' }], deadline: { anchor: 'firstWork', offset: 0, unit: 'days' } },
    ],
  })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: template.id })
  await settle()
  const detail = () => hr.action<Detail>('getRun', { run })
  const stepOf = async (key: string) => (await detail()).steps.find((s) => s.key === key)!
  return { core, employee, holder, run, detail, stepOf }
}

describe('the new hire as a guest before the start (O3, O22)', () => {
  it('[S34] HR invites the new hire as a guest at the private email from HR Core: the guest is the run’s person, HR Core hears who it is, the invitation step is done and no copy of the address stays', async () => {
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
  })

  it('[S35] only HR invites, only someone without an account, and only with a private email in HR Core', async () => {
    const plain = await guestRun()
    await expect(as('manager').action('inviteAsGuest', { run: plain.run })).rejects.toMatchObject({ status: 403 })
    await expect(as('guest').action('inviteAsGuest', { run: plain.run })).rejects.toMatchObject({ status: 403 })
    const member = await guestRun({ account: people.employee.id })
    await expect(hr.action('inviteAsGuest', { run: member.run })).rejects.toMatchObject({ status: 409 })
    const none = await guestRun({ email: null })
    await expect(hr.action('inviteAsGuest', { run: none.run })).rejects.toMatchObject({ status: 409 })
    expect((await none.detail()).run).toMatchObject({ person: null, guest: false })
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
})
