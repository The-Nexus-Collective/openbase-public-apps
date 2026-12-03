import { describe, expect, it } from 'vitest'
import { TEST_EMAILS } from '@openbase/app-sdk/testing'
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
})
