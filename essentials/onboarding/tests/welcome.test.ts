import { describe, expect, it } from 'vitest'
import { fakeHolder, TEST_EMAILS } from '@openbase/app-sdk/testing'
import { all, as, day, hr, hrCore, people, settle, unique } from './helpers'

type StepView = { id: string; key: string; state: string; answers: Record<string, unknown> }
type Detail = { run: { id: string; state: string }; steps: StepView[] }
type Call = { action: string; input: Record<string, unknown> }
type Preview = { subject: string; text: string; html: string }

const welcomeMail = (sections: unknown[]) => ({
  mode: 'onDue',
  subject: all('Welcome, {{firstName}}'),
  body: all('We look forward to {{startDate}}.'),
  to: [{ role: 'manager' }],
  sections,
})

const welcomeStep = async () => (await hr.action<{ id: string }>('saveStep', { kind: 'welcome', name: all(unique('Welcome')), mail: welcomeMail([{ kind: 'location' }, { kind: 'team' }, { kind: 'buddy' }, { kind: 'custom', heading: all('Your first day'), body: all('Come to reception at 9.'), contact: 'buddy' }]) })).id

/**
 * A Dutch hire without an account (or a guest), at a Berlin office in team Product with one peer, HR Core answering
 * the invitation, and a run with the welcome sent by HR and a laptop step.
 */
async function welcomeRun(opts: { account?: string | null } = {}) {
  // HR Core answers the invitation, and for a guest the private email and who the guest is.
  const core = await hrCore([{ start: day(20), country: 'NL', account: opts.account === undefined ? null : opts.account }])
  const employee = core.newHires[0]!
  const [location] = (await fakeHolder('location@1', { records: [{ name: 'Berlin office', street: 'Torstraße 1', postalCode: '10119', city: 'Berlin', country: 'DE' }] })).refs as [string]
  const [team] = (await fakeHolder('team@1', { records: [{ name: 'Product' }] })).refs as [string]
  await fakeHolder('employment@1', { records: [{ ...core.records[0]!, location, team }, { id: crypto.randomUUID(), employee: core.employees.refs[1], legalEntity: core.nl, startDate: day(-400), relationship: 'employee', team }] })
  const holder = await fakeHolder('employee@1', { records: core.employeeRecords, answers: { invite: { result: { employee, status: 'invited' } }, privateEmail: { result: { employee, email: TEST_EMAILS.guest } }, guestInvited: { result: { employee, status: 'guest' } } } })
  const welcome = await welcomeStep()
  const laptop = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Laptop')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok'), required: true }] })).id
  const template = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Welcome')),
    position: 0,
    rules: [{ legalEntity: core.nl }],
    steps: [
      { key: 'welcome', step: welcome, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -7, unit: 'days' } },
      { key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -3, unit: 'days' } },
    ],
  })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: template.id })
  await hr.action('setRunPeople', { run, buddy: people.colleague.id, mentor: null })
  await settle()
  const stepOf = async (key: string) => (await hr.action<Detail>('getRun', { run })).steps.find((s) => s.key === key)!
  return { core, employee, holder, run, stepOf }
}

describe('the welcome mail with the account invitation (§12.2, O2)', () => {
  it('[S52] HR builds a welcome from sections: the account section is always first and cannot be left out; a welcome is always sent by hand or on a picked day', async () => {
    const saved = await hr.collection('library').get(await welcomeStep())
    const mail = saved!.mail as { mode: string; to: unknown[]; sections: { kind: string; contact?: string }[] }
    expect(mail.mode).toBe('manual')
    expect(mail.sections.map((s) => s.kind)).toEqual(['account', 'location', 'team', 'buddy', 'custom'])
    expect(mail.sections[4]).toMatchObject({ contact: 'buddy' })
    await expect(hr.action('saveStep', { kind: 'welcome', name: all('W'), mail: welcomeMail([{ kind: 'team' }, { kind: 'team' }]) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveStep', { kind: 'welcome', name: all('W'), mail: welcomeMail([{ kind: 'custom', heading: all('H'), body: all('B'), contact: 'ceo' }]) })).rejects.toMatchObject({ status: 400 })
    await expect(as('manager').action('saveStep', { kind: 'welcome', name: all('W'), mail: welcomeMail([]) })).rejects.toMatchObject({ status: 403 })
  })

  it('[S53] the preview shows the welcome as the new hire gets it: the workplace with a map link, the manager, team and peers, the buddy and the own section with its contact; a draft previews with example values', async () => {
    const { stepOf } = await welcomeRun()
    const step = await stepOf('welcome')
    const p = await hr.action<Preview>('previewWelcome', { step: step.id, language: 'de' })
    expect(p.subject).toBe('Welcome, New0 (de)')
    expect(p.text).toContain('Ihr Openbase-Konto')
    expect(p.text).toContain('new0@acme.test')
    expect(p.text).toContain('Berlin office')
    expect(p.text).toContain('Torstraße 1, 10119 Berlin, DE')
    expect(p.html).toContain('https://www.openstreetmap.org/search?query=')
    expect(p.text).toContain('Ihre Führungskraft: Mara Manager')
    expect(p.text).toContain('Team: Product')
    expect(p.text).toContain('Sie arbeiten mit: Cora Colleague')
    expect(p.text).toContain(`${people.colleague.name}`)
    expect(p.text).toContain('Your first day (de)')
    expect(p.text).toContain(`Ihr Kontakt: ${people.colleague.name}`)
    const draft = await hr.action<Preview>('previewWelcome', { mail: welcomeMail([{ kind: 'location' }]), language: 'en' })
    expect(draft.subject).toBe('Welcome, Alex')
    expect(draft.text).toContain('Head office')
    await expect(as('manager').action('previewWelcome', { mail: welcomeMail([]), language: 'en' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S54] HR sends the welcome now: HR Core invites the account in the language HR picked, the mail goes out, the step is done with what the invite answered; nobody else sends it', async () => {
    const { employee, holder, stepOf } = await welcomeRun()
    const step = await stepOf('welcome')
    await expect(as('manager').action('sendWelcome', { step: step.id, language: 'de' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('sendMail', { step: step.id })).rejects.toMatchObject({ status: 409 })
    const out = await hr.action<{ mailed: number; invite: string; problem: string | null }>('sendWelcome', { step: step.id, language: 'de' })
    expect(out).toMatchObject({ mailed: 1, invite: 'invited', problem: null })
    const calls = (await holder.calls()) as Call[]
    expect(calls.find((c) => c.action === 'invite')?.input).toEqual({ employee, language: 'de' })
    expect(await stepOf('welcome')).toMatchObject({ state: 'done', answers: { invite: 'invited' } })
    await expect(hr.action('sendWelcome', { step: step.id, language: 'de' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S55] HR schedules the welcome for a day and time: it goes out then, as that HR person', async () => {
    const { holder, stepOf } = await welcomeRun()
    const step = await stepOf('welcome')
    const at = new Date(Date.now() + 5 * 86_400_000).toISOString()
    expect(await hr.action('sendWelcome', { step: step.id, language: 'en', at })).toMatchObject({ scheduled: at, mailed: 0 })
    expect(await stepOf('welcome')).toMatchObject({ state: 'open', answers: { scheduledAt: at } })
    await hr.triggers.fire('welcomeTimer', `welcome:${step.id}`)
    await settle()
    expect(await stepOf('welcome')).toMatchObject({ state: 'done', answers: { invite: 'invited' } })
    expect(((await holder.calls()) as Call[]).filter((c) => c.action === 'invite').map((c) => c.input.language)).toEqual(['en'])
  })

  it('[S55] skipping a scheduled welcome step stops it', async () => {
    const at = new Date(Date.now() + 5 * 86_400_000).toISOString()
    const other = await welcomeRun()
    const next = await other.stepOf('welcome')
    await hr.action('sendWelcome', { step: next.id, language: 'en', at })
    await hr.action('skipStep', { step: next.id, reason: 'Welcomed in person' })
    await expect(hr.triggers.fire('welcomeTimer', `welcome:${next.id}`)).resolves.toMatchObject({ runId: null })
  })

  it('[S56] a guest gets the welcome at the private email without an invitation: Turn into employee gives the account', async () => {
    const { run, holder, stepOf } = await welcomeRun()
    await hr.action('inviteAsGuest', { run })
    await settle()
    const step = await stepOf('welcome')
    expect((await hr.action<Preview>('previewWelcome', { step: step.id, language: 'en' })).text).toContain('guest access')
    expect(await hr.action('sendWelcome', { step: step.id, language: 'en' })).toMatchObject({ mailed: 1, invite: 'guest', problem: null })
    expect(((await holder.calls()) as Call[]).some((c) => c.action === 'invite')).toBe(false)
  })
})
