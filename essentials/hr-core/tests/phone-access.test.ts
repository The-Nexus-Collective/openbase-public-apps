import { describe, expect, it } from 'vitest'
import { as, day, hire, hr, personOf, unique } from './helpers'

describe('people without a mail address sign in with an activation code (ADR 0063)', () => {
  it('[S213] HR gives a person with an account a new one-time code; others may not', async () => {
    const someone = await personOf('colleague')
    const code = await hr.action<{ code: string; expiresAt: string }>('issueActivationCode', { employee: someone.employee, validDays: 3 })
    // Test environments answer a fixed code and never store one.
    expect(code.code).toBe('TEST-0000-0001')
    expect(new Date(code.expiresAt).getTime()).toBeGreaterThan(Date.now())
    await expect(as('member').action('issueActivationCode', { employee: someone.employee })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('issueActivationCode', { employee: someone.employee, validDays: 31 })).rejects.toMatchObject({ status: 400 })
  })

  it('[S214] an account without mail is only for someone without a work email and without an account', async () => {
    const withMail = await hire({ firstName: 'Wil', lastName: unique('Strand'), workEmail: `wil.${Date.now()}@example.org`, startDate: day(-5) })
    await expect(hr.action('createAccountWithoutMail', { employee: withMail.employee, language: 'de' })).rejects.toMatchObject({ status: 409 })
    const linked = await personOf('colleague')
    await expect(hr.action('createAccountWithoutMail', { employee: linked.employee, language: 'de' })).rejects.toMatchObject({ status: 409 })
    const without = await hire({ firstName: 'Xia', lastName: unique('Lind'), startDate: day(-5) })
    await expect(as('member').action('createAccountWithoutMail', { employee: without.employee, language: 'de' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('issueActivationCode', { employee: without.employee })).rejects.toMatchObject({ status: 409 })
  })

  it('[S215] HR signs the phones of a person out; someone without an account has none', async () => {
    const without = await hire({ firstName: 'Yan', lastName: unique('Berg'), startDate: day(-5) })
    expect(await hr.action('signOutPhones', { employee: without.employee })).toEqual({ phones: 0 })
    const someone = await personOf('colleague')
    expect(await hr.action('signOutPhones', { employee: someone.employee })).toEqual({ phones: 0 })
    await expect(as('member').action('signOutPhones', { employee: someone.employee })).rejects.toMatchObject({ status: 403 })
  })
})
