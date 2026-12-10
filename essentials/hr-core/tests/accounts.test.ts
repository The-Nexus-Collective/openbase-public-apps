import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_EMAILS } from '@openbase/app-sdk/testing'
import { employeeContract } from '../contract'
import app from '../openbase.app'
import { namedForAccount, type Ctx, type Rec } from '../server/model'
import { as, day, hire, hr, people, settle, unique, type Hired } from './helpers'

type Invited = { results: { employee: string; status: string }[]; notChosen: boolean }

describe('Openbase accounts HR invites (ADR 0063)', () => {
  it('[S207] a hire with an invite links the account once the person signs in', async () => {
    // Test environments act the sign-in out: a test person's address joins at once.
    const made = await hr.action<{ id: string; employee: string; invite?: string }>('hire', {
      firstName: 'Mia', lastName: unique('Moss'), workEmail: TEST_EMAILS.admin, startDate: day(-10), relationship: 'employee', inviteLanguage: 'de',
    })
    expect(made.invite).toBe('invited')
    // OPEN-223: details HR enters before the person signs in name nobody yet; the join gives them to the person.
    await hr.action('savePersonalDetails', { employee: made.employee, privateCity: 'Kraków' })
    await hr.action('savePersonalDetails', { employee: made.employee, privateCity: 'Gdańsk', validFrom: day(30) })
    await settle()
    const person = await hr.collection('employees').get(made.employee)
    expect(person?.account).toBe(people.admin.id)
    expect(person?.accountInvite ?? null).toBeNull()
    expect((await hr.collection('personalDetails').list({ where: { employee: made.employee }, limit: 1 }))[0]?.person).toBe(people.admin.id)
    const waiting = (await hr.collection('personalChanges').list({ where: { employee: made.employee } })).filter((c) => !c.applied)
    expect(waiting.map((c) => c.person)).toEqual([people.admin.id])
  })

  it('[S207] a change HR saves while the account is being linked names the account, whichever write comes first (OPEN-223)', async () => {
    const rows = new Map<string, Record<string, unknown>>([['p1', { id: 'p1', account: 'acc-1' }]])
    const updates: unknown[] = []
    const ctx = {
      db: {
        collection: (name: string) => ({
          get: async (id: string) => (name === 'employees' ? (rows.get(id) ?? null) : null),
          update: async (id: string, patch: Record<string, unknown>) => (updates.push([name, id, patch]), { id, employee: 'p1', ...patch }),
        }),
      },
    } as unknown as Ctx
    // The action read the person before the link: the change names nobody, the link had already moved the rest.
    const late = { id: 'c1', employee: 'p1', person: null, applied: false } as unknown as Rec<'personalChanges'>
    expect((await namedForAccount(ctx, 'personalChanges', late)).person).toBe('acc-1')
    expect(updates).toEqual([['personalChanges', 'c1', { person: 'acc-1' }]])
    // Already right, or applied: nothing is written.
    await namedForAccount(ctx, 'personalChanges', { ...late, person: 'acc-1' } as Rec<'personalChanges'>)
    await namedForAccount(ctx, 'personalChanges', { ...late, applied: true } as Rec<'personalChanges'>)
    expect(updates.length).toBe(1)
  })

  it('[S207] OPEN-223: HR linking or unlinking an account by hand moves the person’s details and waiting changes with it', async () => {
    const made = await hire({ firstName: 'Lena', lastName: unique('Link'), startDate: day(5) })
    await hr.action('savePersonalDetails', { employee: made.employee, privateCity: 'Leipzig' })
    await hr.action('updatePerson', { employee: made.employee, lastName: unique('Neu'), validFrom: day(40) })
    const own = async () => ({
      details: (await hr.collection('personalDetails').list({ where: { employee: made.employee }, limit: 1 }))[0]?.person ?? null,
      waiting: (await hr.collection('personalChanges').list({ where: { employee: made.employee } })).filter((c) => !c.applied).map((c) => c.person ?? null),
    })
    expect(await own()).toEqual({ details: null, waiting: [null] })
    await hr.action('updatePerson', { employee: made.employee, account: people.guest.id })
    expect(await own()).toEqual({ details: people.guest.id, waiting: [people.guest.id] })
    await hr.action('updatePerson', { employee: made.employee, account: null })
    expect(await own()).toEqual({ details: null, waiting: [null] })
    await hr.action('removeHire', { employee: made.employee })
    await settle()
  })

  it('[S208] inviting several people skips those with an account, without a work email or gone, and asks once', async () => {
    const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })
    const [plain, noMail, left, linked] = await Promise.all([
      hireNow({ firstName: 'Ola', lastName: unique('Nord'), workEmail: `ola.${Date.now()}@example.org`, startDate: day(-5) }),
      hireNow({ firstName: 'Per', lastName: unique('Sand'), startDate: day(-5) }),
      hireNow({ firstName: 'Rut', lastName: unique('Berg'), workEmail: `rut.${Date.now()}@example.org`, startDate: day(-300), exitDate: day(-30) }),
      // Starts ahead, so it can be removed at the end and the shared test guest's account is free again (S259).
      hireNow({ firstName: 'Sam', lastName: unique('Lund'), workEmail: `sam.${Date.now()}@example.org`, account: people.guest.id, startDate: day(5) }).catch(() => null),
    ])
    await settle()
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
    if (linked) await hr.action('removeHire', { employee: linked.employee })
    await settle()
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
    // OPEN-245: employee@1 shares the guest, so an app matching the person before the start (Payroll data's proposals) finds them.
    const guestOnly = await hr.collection('employees').get(made.employee)
    expect(guestOnly?.account ?? null).toBeNull()
    expect(guestOnly?.accountGuest).toBe(people.guest.id)
    const listed = await hr.action<{ people: { id: string; accountStatus: string }[] }>('listPeople', { query: 'Gastweise' })
    expect(listed.people.find((p) => p.id === made.employee)?.accountStatus).toBe('guest')
    const linked = (await hr.collection('employees').list({ where: { account: people.admin.id }, limit: 1 }))[0]
    if (linked) expect(await status(hr.action('guestInvitedFor', { employee: linked.id, guest: people.guest.id }))).toBe(409)
  })

  it('[S265] employee@1 shares the guest before the start as an optional person field, read like the account (OPEN-245)', () => {
    expect(employeeContract.fields.accountGuest).toEqual({ type: 'person' })
    expect(employeeContract.fields.account).toEqual({ type: 'person' })
    const held = app.contracts!.holds!['employee@1']!
    expect(held.fields).toMatchObject({ account: 'account', accountGuest: 'accountGuest' })
    const employees = app.collections[held.collection as 'employees']
    // Readers come from the record, as for the account: the guest is neither narrowed nor sensitive.
    expect(employees.fields.accountGuest.type).toBe(employees.fields.account.type)
    expect(JSON.stringify(employees.access)).not.toMatch(/accountGuest/)
  })

  it('[S259][S260] HR turns the guest a future employee was into a member at the work email and gets the first code once; nobody else can', async () => {
    const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
    const [made, named] = await Promise.all([
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Gina', lastName: unique('Gast'), workEmail: `gina.${Date.now()}@example.org`, startDate: day(3) }),
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Nele', lastName: unique('Genannt'), workEmail: `nele.${Date.now()}@example.org`, startDate: day(4) }),
    ])
    await settle()
    expect(await status(hr.action('turnIntoEmployee', { employee: made.employee, code: 'return' }))).toBe(400)
    // A guest the inviting app named (guestInvited) goes by their person id, with no private email in HR Core; removed after, so the guest is free again.
    await hr.action('guestInvitedFor', { employee: named.employee, guest: people.guest.id })
    expect(await hr.action('turnIntoEmployee', { employee: named.employee, code: 'return' })).toMatchObject({ status: 'changed', person: people.guest.id })
    await settle()
    expect(await hr.collection('employees').get(named.employee)).toMatchObject({ account: people.guest.id })
    expect((await hr.collection('employees').get(named.employee))?.accountGuest ?? null).toBeNull()
    await hr.action('removeHire', { employee: named.employee })
    await settle()
    await hr.action('savePersonalDetails', { employee: made.employee, privateEmail: TEST_EMAILS.guest })
    expect(await status(createTestClient(app, { app: 'caller' }).action('turnIntoEmployee', { employee: made.employee, code: 'return' }))).toBe(403)
    expect(await status(as('member').action('turnIntoEmployee', { employee: made.employee, code: 'return' }))).toBe(404)
    const turned = await hr.action<{ status: string; code?: string; person: string }>('turnIntoEmployee', { employee: made.employee, code: 'return' })
    expect(turned).toMatchObject({ status: 'changed', code: 'TEST-0000-0001', person: people.guest.id })
    await settle()
    expect(await hr.collection('employees').get(made.employee)).toMatchObject({ account: people.guest.id })
    // OPEN-223: the details HR entered before the start follow the account.
    expect((await hr.collection('personalDetails').list({ where: { employee: made.employee }, limit: 1 }))[0]?.person).toBe(people.guest.id)
    expect(await status(hr.action('turnIntoEmployee', { employee: made.employee, code: 'mail' }))).toBe(409)
  })
})
