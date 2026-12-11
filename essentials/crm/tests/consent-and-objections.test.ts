import { describe, expect, it } from 'vitest'
import { admin, callerApp, domainOf, emailOf, member, TEST_APPS } from './helpers'

describe('consent, direct marketing objections and mayContact', () => {
  it('[S33] records source, legalBasis and append-only consents with one-time withdrawal', async () => {
    const p = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Consent Clara',
      email: emailOf('consent-clara'),
    })

    const edited = await admin.action<{ source: string; legalBasis: string }>('updatePerson', {
      person: p.id,
      source: 'Inbound webinar',
      legalBasis: 'consent',
    })
    expect(edited).toMatchObject({ source: 'Inbound webinar', legalBasis: 'consent' })

    const c1 = await admin.action<{ id: string; channel: string; givenAt: string; sourceText: string; withdrawnAt: string | null }>(
      'recordConsent',
      {
        person: p.id,
        channel: 'email',
        sourceText: 'Double opt-in newsletter signup on 2026-12-01',
        givenAt: '2026-12-01T10:00:00Z',
      },
    )
    expect(c1).toMatchObject({
      channel: 'email',
      givenAt: '2026-12-01T10:00:00Z',
      sourceText: 'Double opt-in newsletter signup on 2026-12-01',
    })
    expect(c1.withdrawnAt ?? null).toBeNull()

    const withdrawn = await admin.action<{ id: string; withdrawnAt: string | null; sourceText: string }>('withdrawConsent', {
      consent: c1.id,
      withdrawnAt: '2026-12-05T12:00:00Z',
    })
    expect(withdrawn.withdrawnAt).toBe('2026-12-05T12:00:00Z')
    expect(withdrawn.sourceText).toBe('Double opt-in newsletter signup on 2026-12-01')

    // New consent creates a separate row without overwriting the withdrawn entry.
    const c2 = await admin.action<{ id: string; withdrawnAt: string | null }>('recordConsent', {
      person: p.id,
      channel: 'email',
      sourceText: 'Re-subscribed via customer portal',
    })
    expect(c2.id).not.toBe(c1.id)
    expect(c2.withdrawnAt ?? null).toBeNull()

    const allRows = await admin.collection('consents').list({ where: { person: p.id } })
    expect(allRows).toHaveLength(2)
    expect(allRows.find((r) => r.id === c1.id)?.withdrawnAt).toBe('2026-12-05T12:00:00Z')
  })

  it('[S34] refuses overwriting a withdrawn consent and refuses unauthorized callers on consent actions', async () => {
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [TEST_APPS.caller.id] })
    const p = await admin.action<{ id: string }>('upsertPerson', { name: 'Immutable Ida', email: emailOf('imm-ida') })
    const c = await admin.action<{ id: string }>('recordConsent', {
      person: p.id,
      channel: 'phone',
      sourceText: 'Recorded phone opt-in per UWG § 7a',
      givenAt: '2026-12-01T09:00:00Z',
    })
    await admin.action('withdrawConsent', { consent: c.id, withdrawnAt: '2026-12-02T09:00:00Z' })

    // Second withdrawal refused with 409 conflict
    await expect(
      admin.action('withdrawConsent', { consent: c.id, withdrawnAt: '2026-12-03T09:00:00Z' }),
    ).rejects.toMatchObject({ status: 409 })

    // Companion app and read-only member refused recordConsent / withdrawConsent
    await expect(
      callerApp.action('recordConsent', { person: p.id, channel: 'email', sourceText: 'App attempt' }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      callerApp.action('withdrawConsent', { consent: c.id }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      member.action('recordConsent', { person: p.id, channel: 'email', sourceText: 'Member attempt' }),
    ).rejects.toMatchObject({ status: 403 })
  })

  it('[S35] records objections via person@1.object without moving earlier dates, logs activities, and lets editors clear with reason', async () => {
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [TEST_APPS.caller.id] })
    const mail = emailOf('obj-otto')
    const p = await admin.action<{ id: string }>('upsertPerson', { name: 'Objecting Otto', email: mail })

    // Companion app objects by email on `email` channel
    const first = await callerApp.action<{
      id: string
      objectedEmailAt: string | null
      objectedPhoneAt: string | null
      objectedPostAt: string | null
    }>('objectPerson', {
      email: mail,
      channel: 'email',
      source: 'Unsubscribe link in Outreach campaign #42',
    })
    expect(first.id).toBe(p.id)
    expect(first.objectedEmailAt).toBeTruthy()
    expect(first.objectedPhoneAt).toBeNull()
    expect(first.objectedPostAt).toBeNull()

    // Second call with `all` sets phone & post, and NEVER moves earlier objectedEmailAt
    const second = await callerApp.action<{
      id: string
      objectedEmailAt: string | null
      objectedPhoneAt: string | null
      objectedPostAt: string | null
    }>('objectPerson', {
      person: p.id,
      channel: 'all',
      source: 'Customer requested full opt-out by phone',
    })
    expect(second.objectedEmailAt).toBe(first.objectedEmailAt)
    expect(second.objectedPhoneAt).toBeTruthy()
    expect(second.objectedPostAt).toBeTruthy()

    // Editor clears ONLY email objection with required reason
    const cleared = await admin.action<{
      id: string
      objectedEmailAt: string | null
      objectedPhoneAt: string | null
      objectedPostAt: string | null
    }>('clearObjection', {
      person: p.id,
      channel: 'email',
      reason: 'Person explicitly requested email updates again in writing',
    })
    expect(cleared.objectedEmailAt).toBeNull()
    expect(cleared.objectedPhoneAt).toBe(second.objectedPhoneAt)
    expect(cleared.objectedPostAt).toBe(second.objectedPostAt)

    const timeline = await admin.action<{ items: Array<{ title: string; summary: string | null }> }>('listTimeline', { person: p.id })
    expect(timeline.items.some((i) => i.summary?.includes('Unsubscribe link'))).toBe(true)
    expect(timeline.items.some((i) => i.summary?.includes('explicitly requested email updates'))).toBe(true)
  })

  it('[S36] refuses apps and read-only members on clearObjection and validates reason and person/email exclusivity', async () => {
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [TEST_APPS.caller.id] })
    const mail = emailOf('obj-guard')
    const p = await admin.action<{ id: string }>('upsertPerson', { name: 'Guarded Greta', email: mail })
    await admin.action('objectPerson', { person: p.id, channel: 'email', source: 'Opt-out email' })

    // Apps CANNOT clear objections (403)
    await expect(
      callerApp.action('clearObjection', { person: p.id, channel: 'email', reason: 'App trying to clear' }),
    ).rejects.toMatchObject({ status: 403 })

    // Read-only member cannot clear objections (403)
    await expect(
      member.action('clearObjection', { person: p.id, channel: 'email', reason: 'Member trying to clear' }),
    ).rejects.toMatchObject({ status: 403 })

    // Missing/blank reason refused (400)
    await expect(
      admin.action('clearObjection', { person: p.id, channel: 'email', reason: '   ' }),
    ).rejects.toMatchObject({ status: 400 })

    // Neither or both of person & email refused (400)
    await expect(
      admin.action('objectPerson', { channel: 'email', source: 'Missing target' }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      admin.action('objectPerson', { person: p.id, email: mail, channel: 'email', source: 'Both targets' }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('[S37] evaluates person@1.mayContact for consumers: UWG § 7(3), consent and objections', async () => {
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [TEST_APPS.caller.id] })

    // 1. Consumer (no current organization)
    const consMail = emailOf('b2c-cons')
    const cons = await admin.action<{ id: string }>('upsertPerson', { name: 'Consumer Carl', email: consMail })

    // Consumer without basis or consent -> email/phone consent_missing, post no_basis
    expect(await callerApp.action('mayContact', { email: consMail, channel: 'email' })).toEqual({
      allowed: false,
      basis: null,
      consumer: true,
      reason: 'consent_missing',
    })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'phone' })).toEqual({
      allowed: false,
      basis: null,
      consumer: true,
      reason: 'consent_missing',
    })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'post' })).toEqual({
      allowed: false,
      basis: null,
      consumer: true,
      reason: 'no_basis',
    })

    // Consumer with legitimate_interest_prospect -> still needs consent for email/phone (UWG § 7), post allowed
    await admin.action('updatePerson', { person: cons.id, legalBasis: 'legitimate_interest_prospect' })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'email' })).toEqual({
      allowed: false,
      basis: 'legitimate_interest_prospect',
      consumer: true,
      reason: 'consent_missing',
    })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'post' })).toEqual({
      allowed: true,
      basis: 'legitimate_interest_prospect',
      consumer: true,
      reason: 'allowed',
    })

    // Consumer with legitimate_interest_customer -> email allowed under UWG § 7(3), phone still consent_missing!
    await admin.action('updatePerson', { person: cons.id, legalBasis: 'legitimate_interest_customer' })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'email' })).toEqual({
      allowed: true,
      basis: 'legitimate_interest_customer',
      consumer: true,
      reason: 'allowed',
    })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'phone' })).toEqual({
      allowed: false,
      basis: 'legitimate_interest_customer',
      consumer: true,
      reason: 'consent_missing',
    })

    // Active phone consent allows phone; withdrawing it returns consent_missing
    const phoneConsent = await admin.action<{ id: string }>('recordConsent', {
      person: cons.id,
      channel: 'phone',
      sourceText: 'Phone opt-in',
    })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'phone' })).toEqual({
      allowed: true,
      basis: 'legitimate_interest_customer',
      consumer: true,
      reason: 'allowed',
    })
    await admin.action('withdrawConsent', { consent: phoneConsent.id })
    expect(await callerApp.action('mayContact', { person: cons.id, channel: 'phone' })).toEqual({
      allowed: false,
      basis: 'legitimate_interest_customer',
      consumer: true,
      reason: 'consent_missing',
    })

    // Objection overrides UWG § 7(3) and consent
    await callerApp.action('objectPerson', { email: consMail, channel: 'email', source: 'Unsubscribed' })
    expect(await callerApp.action('mayContact', { email: consMail, channel: 'email' })).toEqual({
      allowed: false,
      basis: 'legitimate_interest_customer',
      consumer: true,
      reason: 'objected',
    })

  })

  it('[S37] evaluates person@1.mayContact for B2B, unknown addresses and revoked reader grants', async () => {
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [TEST_APPS.caller.id] })

    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'B2B Corp', domain: domainOf('b2b-may') })
    const b2bMail = emailOf('b2b-person')
    const b2b = await admin.action<{ id: string }>('upsertPerson', { name: 'B2B Bianca', email: b2bMail, kind: 'business' })
    await admin.action('linkAffiliation', { person: b2b.id, organization: org.id, title: 'VP', primary: true })

    expect(await callerApp.action('mayContact', { person: b2b.id, channel: 'email' })).toEqual({
      allowed: false,
      basis: null,
      consumer: false,
      reason: 'no_basis',
    })

    await admin.action('updatePerson', { person: b2b.id, legalBasis: 'legitimate_interest_prospect' })
    expect(await callerApp.action('mayContact', { email: b2bMail, channel: 'email' })).toEqual({
      allowed: true,
      basis: 'legitimate_interest_prospect',
      consumer: false,
      reason: 'allowed',
    })

    await admin.action('objectPerson', { person: b2b.id, channel: 'email', source: 'B2B opt-out' })
    expect(await callerApp.action('mayContact', { person: b2b.id, channel: 'email' })).toEqual({
      allowed: false,
      basis: 'legitimate_interest_prospect',
      consumer: false,
      reason: 'objected',
    })

    // 3. Unknown email returns unknown_person with allowed: false
    expect(await callerApp.action('mayContact', { email: emailOf('unknown-nobody'), channel: 'email' })).toEqual({
      allowed: false,
      basis: null,
      consumer: true,
      reason: 'unknown_person',
    })

    // 4. Unreadable record (reader grant revoked) returns forbidden when app has no read grant
    await admin.action('saveReaderGrants', { readers: [], callers: [] })
    await expect(callerApp.action('mayContact', { person: b2b.id, channel: 'post' })).rejects.toMatchObject({ status: 403 })
  })

  it('applies objection by shared email to every live holder and blocks mayContact when any holder objected or is disallowed', async () => {
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [TEST_APPS.caller.id] })

    const shared = emailOf('shared-consent')
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'Employer GmbH', domain: domainOf('emp-consent') })
    // Private customer WITH an affiliation still has consumer: true because kind === 'private'.
    const p1 = await admin.action<{ id: string }>('upsertPerson', { name: 'Clara Shared', email: shared, kind: 'private' })
    await admin.action('linkAffiliation', { person: p1.id, organization: org.id, title: 'Designer', primary: true })
    const p2 = await admin.action<{ id: string }>('upsertPerson', { name: 'David Shared', kind: 'private' })
    await admin.action('addPersonEmail', { person: p2.id, email: shared, primary: true })

    // Give p1 consent, leave p2 without consent -> mayContact by shared email is disallowed (safety first).
    await admin.action('recordConsent', { person: p1.id, channel: 'email', sourceText: 'Opt-in Clara' })
    expect(await callerApp.action('mayContact', { person: p1.id, channel: 'email' })).toEqual({
      allowed: true,
      basis: null,
      consumer: true,
      reason: 'allowed',
    })
    expect(await callerApp.action('mayContact', { email: shared, channel: 'email' })).toEqual({
      allowed: false,
      basis: null,
      consumer: true,
      reason: 'consent_missing',
    })

    // Give p2 consent too -> now both are allowed, so shared email is allowed.
    await admin.action('recordConsent', { person: p2.id, channel: 'email', sourceText: 'Opt-in David' })
    expect(await callerApp.action('mayContact', { email: shared, channel: 'email' })).toEqual({
      allowed: true,
      basis: null,
      consumer: true,
      reason: 'allowed',
    })

    // One holder objecting by person ref immediately stops mail to the shared address.
    await callerApp.action('objectPerson', { person: p1.id, channel: 'email', source: 'Clara clicked unsubscribe' })
    expect(await callerApp.action('mayContact', { email: shared, channel: 'email' })).toMatchObject({
      allowed: false,
      reason: 'objected',
    })

    // Clearing p1's objection, then calling objectPerson by shared email applies objection to BOTH holders.
    await admin.action('clearObjection', { person: p1.id, channel: 'email', reason: 'Reset for shared test' })
    const objected = await callerApp.action<{
      id: string
      objectedEmailAt: string | null
      people: string[]
    }>('objectPerson', {
      email: shared,
      channel: 'email',
      source: 'Reply STOP from shared family inbox',
    })
    expect(objected.objectedEmailAt).toBeTruthy()
    expect(objected.people.sort()).toEqual([p1.id, p2.id].sort())
    expect((await admin.collection('people').get(p1.id))?.objectedEmailAt).toBeTruthy()
    expect((await admin.collection('people').get(p2.id))?.objectedEmailAt).toBeTruthy()
    expect(await callerApp.action('mayContact', { person: p1.id, channel: 'email' })).toMatchObject({ allowed: false, reason: 'objected' })
    expect(await callerApp.action('mayContact', { person: p2.id, channel: 'email' })).toMatchObject({ allowed: false, reason: 'objected' })
  })
})
