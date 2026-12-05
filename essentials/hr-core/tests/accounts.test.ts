import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_EMAILS } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, day, hire, hr, people, settle, unique } from './helpers'

type Invited = { results: { employee: string; status: string }[]; notChosen: boolean }

describe('Openbase accounts HR invites (ADR 0063)', () => {
  it('[S207] a hire with an invite links the account once the person signs in', async () => {
    // Test environments act the sign-in out: a test person's address joins at once.
    const made = await hr.action<{ id: string; employee: string; invite?: string }>('hire', {
      firstName: 'Mia', lastName: unique('Moss'), workEmail: TEST_EMAILS.admin, startDate: day(-10), relationship: 'employee', inviteLanguage: 'de',
    })
    expect(made.invite).toBe('invited')
    await settle()
    const person = await hr.collection('employees').get(made.employee)
    expect(person?.account).toBe(people.admin.id)
    expect(person?.accountInvite ?? null).toBeNull()
  })

  it('[S208] inviting several people skips those with an account, without a work email or gone, and asks once', async () => {
    const plain = await hire({ firstName: 'Ola', lastName: unique('Nord'), workEmail: `ola.${Date.now()}@example.org`, startDate: day(-5) })
    const noMail = await hire({ firstName: 'Per', lastName: unique('Sand'), startDate: day(-5) })
    const left = await hire({ firstName: 'Rut', lastName: unique('Berg'), workEmail: `rut.${Date.now()}@example.org`, startDate: day(-300), exitDate: day(-30) })
    const linked = await hire({ firstName: 'Sam', lastName: unique('Lund'), workEmail: `sam.${Date.now()}@example.org`, account: people.guest.id, startDate: day(-5) }).catch(() => null)
    const ids = [plain.employee, noMail.employee, left.employee, ...(linked ? [linked.employee] : [])]
    const first = await hr.action<Invited>('inviteAccounts', { employees: ids, language: 'nb' })
    expect(first.notChosen).toBe(false)
    const status = Object.fromEntries(first.results.map((r) => [r.employee, r.status]))
    expect(status[plain.employee]).toBe('invited')
    expect(status[noMail.employee]).toBe('no_email')
    expect(status[left.employee]).toBe('left')
    if (linked) expect(status[linked.employee]).toBe('has_account')
    const invite = (await hr.collection('employees').get(plain.employee))!.accountInvite
    expect(invite).toMatch(/^[0-9a-f-]{36}$/)
    const again = await hr.action<Invited>('inviteAccounts', { employees: [plain.employee], language: 'nb' })
    expect(again.results).toEqual([{ employee: plain.employee, status: 'invited' }])
    expect((await hr.collection('employees').get(plain.employee))!.accountInvite).toBe(invite)
  })

  it('[S209] only HR of the person invites', async () => {
    const someone = await hire({ firstName: 'Tor', lastName: unique('Vik'), workEmail: `tor.${Date.now()}@example.org`, startDate: day(-5) })
    await expect(as('member').action('inviteAccounts', { employees: [someone.employee], language: 'en' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('inviteAccounts', { employees: [someone.employee], language: 'fr' })).rejects.toMatchObject({ status: 400 })
    expect((await hr.collection('employees').get(someone.employee))!.accountInvite ?? null).toBeNull()
  })

  it('[S255] another app invites one person as HR of the person, never as itself; the private email goes only to HR with the personal-details right', async () => {
    const caller = createTestClient(app, { app: 'caller' })
    const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
    const made = await hire({ firstName: 'Nia', lastName: unique('Neu'), workEmail: `nia.${Date.now()}@example.org`, startDate: day(10) })
    await hr.action('savePersonalDetails', { employee: made.employee, privateEmail: 'nia.private@example.net' })
    expect(await hr.action('privateEmailOf', { employee: made.employee })).toEqual({ employee: made.employee, email: 'nia.private@example.net' })
    // A member does not even find the person.
    expect(await status(as('member').action('privateEmailOf', { employee: made.employee }))).toBe(404)
    expect(await status(caller.action('privateEmailOf', { employee: made.employee }))).toBe(403)
    expect(await status(caller.action('inviteFromApp', { employee: made.employee, language: 'de' }))).toBe(403)
    expect(await status(as('member').action('inviteFromApp', { employee: made.employee, language: 'de' }))).toBe(404)
    expect(await hr.action('inviteFromApp', { employee: made.employee, language: 'de' })).toEqual({ employee: made.employee, status: 'invited' })
    expect((await hr.collection('employees').get(made.employee))!.accountInvite).toMatch(/^[0-9a-f-]{36}$/)
    const noMail = await hire({ firstName: 'Ole', lastName: unique('Ohne'), startDate: day(10) })
    expect(await hr.action('inviteFromApp', { employee: noMail.employee, language: 'nb' })).toEqual({ employee: noMail.employee, status: 'no_email' })
  })

  it('[S265] another app tells HR Core the guest it invited before the start; the list shows guest, and only HR of the person may say so', async () => {
    const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
    const made = await hire({ firstName: 'Gabi', lastName: unique('Gastweise'), workEmail: `gabi.${Date.now()}@example.org`, startDate: day(14) })
    expect(await status(hr.action('guestInvitedFor', { employee: made.employee, guest: people.member.id }))).toBe(400)
    expect(await status(createTestClient(app, { app: 'caller' }).action('guestInvitedFor', { employee: made.employee, guest: people.guest.id }))).toBe(403)
    // A member does not even find the person.
    expect(await status(as('member').action('guestInvitedFor', { employee: made.employee, guest: people.guest.id }))).toBe(404)
    expect(await hr.action('guestInvitedFor', { employee: made.employee, guest: people.guest.id })).toEqual({ employee: made.employee, status: 'guest' })
    const listed = await hr.action<{ people: { id: string; accountStatus: string }[] }>('listPeople', { query: 'Gastweise' })
    expect(listed.people.find((p) => p.id === made.employee)?.accountStatus).toBe('guest')
    const linked = (await hr.collection('employees').list({ where: { account: people.admin.id }, limit: 1 }))[0]
    if (linked) expect(await status(hr.action('guestInvitedFor', { employee: linked.id, guest: people.guest.id }))).toBe(409)
  })
})
