import { describe, expect, it } from 'vitest'
import { runDaily } from '../server/sync'
import type { Ctx } from '../server/model'
import { admin, callerApp, domainOf, emailOf, isoDay, member, settle, TEST_APPS, TEST_PEOPLE, unique } from './helpers'

describe('organizations, people, identity protocol and affiliations', () => {
  it('[S1] creates an organization atomically with normalized domains, matches by primary or secondary domain, and adds/removes domains', async () => {
    const primary = domainOf('acme')
    const secondary = domainOf('acme-eu')
    const created = await admin.action<{ id: string; created: boolean }>('upsertOrganization', {
      name: 'Acme GmbH',
      domain: `https://WWW.${primary.toUpperCase()}/about`,
      domains: [secondary],
      industry: 'Manufacturing',
      country: 'de',
    })
    expect(created.created).toBe(true)

    const org = await admin.collection('organizations').get(created.id)
    expect(org).toMatchObject({
      name: 'Acme GmbH',
      primaryDomain: primary,
      industry: 'Manufacturing',
      country: 'DE',
      state: 'prospect',
    })

    const matchPrimary = await admin.action<{ id: string | null; matchedBy: string | null }>('matchOrganization', { domain: primary })
    expect(matchPrimary).toEqual({ id: created.id, matchedBy: 'domain' })

    const matchSecondary = await admin.action<{ id: string | null; matchedBy: string | null }>('matchOrganization', { domain: secondary })
    expect(matchSecondary).toEqual({ id: created.id, matchedBy: 'domain' })

    const extra = domainOf('acme-extra')
    await admin.action('addOrganizationDomain', { organization: created.id, domain: extra, primary: true })
    const afterPromote = await admin.collection('organizations').get(created.id)
    expect(afterPromote?.primaryDomain).toBe(extra)

    await admin.action('removeOrganizationDomain', { organization: created.id, domain: extra })
    const afterRemove = await admin.collection('organizations').get(created.id)
    expect([primary, secondary]).toContain(afterRemove?.primaryDomain)
  })

  it('[S2] refuses ambiguous domains pointing to two different organizations and duplicate domain assignments', async () => {
    const d1 = domainOf('alpha')
    const d2 = domainOf('beta')
    const o1 = await admin.action<{ id: string; created: boolean }>('upsertOrganization', { name: 'Alpha AG', domain: d1 })
    const o2 = await admin.action<{ id: string; created: boolean }>('upsertOrganization', { name: 'Beta AG', domain: d2 })

    await expect(
      admin.action('upsertOrganization', { name: 'Merged?', domain: d1, domains: [d2] }),
    ).rejects.toMatchObject({ status: 409 })

    await expect(
      admin.action('matchOrganization', { domains: [d1, d2] }),
    ).rejects.toMatchObject({ status: 409 })

    await expect(
      admin.action('addOrganizationDomain', { organization: o1.id, domain: d2 }),
    ).rejects.toMatchObject({ status: 409 })
    expect(o2.id).not.toBe(o1.id)
  })

  it('[S3] supports B2C person without email or organization, and manages emails and phone numbers', async () => {
    const b2cName = `Clara ${unique('b2c')}`
    const created = await admin.action<{ id: string; created: boolean }>('upsertPerson', {
      name: b2cName,
    })
    expect(created.created).toBe(true)
    const person = await admin.collection('people').get(created.id)
    expect(person).toMatchObject({ name: b2cName, state: 'prospect' })
    expect(person?.primaryEmail ?? null).toBeNull()
    expect(person?.organization ?? null).toBeNull()

    const matchByName = await admin.action<{ id: string | null; matchedBy: string | null }>('matchPerson', { name: b2cName })
    expect(matchByName).toEqual({ id: created.id, matchedBy: 'name' })

    const e1 = emailOf('clara1')
    const e2 = emailOf('clara2')
    await admin.action('addPersonEmail', { person: created.id, email: e1, primary: true })
    await admin.action('addPersonEmail', { person: created.id, email: e2 })
    expect(await admin.action('matchPerson', { email: e2.toUpperCase() })).toEqual({ id: created.id, matchedBy: 'email' })
    await admin.action('removePersonEmail', { person: created.id, email: e1 })
    expect((await admin.collection('people').get(created.id))?.primaryEmail).toBe(e2)

    const phoneRow = await admin.action<{ id: string }>('addPersonPhone', {
      person: created.id,
      number: '+49 30 5551234',
      label: 'Mobile',
      primary: true,
    })
    expect(await admin.action('matchPerson', { phone: '+49-30-5551234' })).toEqual({ id: created.id, matchedBy: 'phone' })
    await admin.action('removePersonPhone', { person: created.id, phone: phoneRow.id })
    expect((await admin.collection('people').get(created.id))?.primaryPhone ?? null).toBeNull()
  })

  it('[S4] supports shared emails across people, returns candidates on ambiguous match, refuses ambiguous upsert with candidates, disambiguates by name and honors explicit person', async () => {
    const shared = emailOf('couple-shared')
    const p1 = await admin.action<{ id: string }>('upsertPerson', { name: 'Anna Weber', email: shared })
    const p2 = await admin.action<{ id: string }>('upsertPerson', { name: 'Bernd Weber' })
    await admin.action('addPersonEmail', { person: p2.id, email: shared, primary: true })

    // Both people hold the same address.
    const emailRows = await admin.collection('personEmails').list({ where: { address: shared } })
    expect(emailRows.map((r) => r.person).sort()).toEqual([p1.id, p2.id].sort())

    // Match by shared email alone is ambiguous and returns both candidates.
    const ambMatch = await admin.action<{ id: string | null; matchedBy: string | null; candidates?: string[] }>('matchPerson', {
      email: shared,
    })
    expect(ambMatch.id).toBeNull()
    expect(ambMatch.matchedBy).toBeNull()
    expect(ambMatch.candidates?.sort()).toEqual([p1.id, p2.id].sort())

    // Upsert by shared email without disambiguating name is refused with 409, reason: 'ambiguous' and candidates.
    try {
      await admin.action('upsertPerson', { name: 'Unrelated Caller', email: shared })
      expect.unreachable('expected 409 ambiguous conflict')
    } catch (err: unknown) {
      const e = err as { status?: number; code?: string; issues?: string[]; details?: { reason?: string; candidates?: string[] } }
      expect(e.status).toBe(409)
      expect(e.code).toBe('conflict')
      expect(e.details?.reason).toBe('ambiguous')
      expect(e.details?.candidates?.sort()).toEqual([p1.id, p2.id].sort())
      expect(e.issues?.some((issue) => issue.includes('person'))).toBe(true)
    }

    // Disambiguating by normalized name resolves both match and upsert cleanly.
    const disambMatch = await admin.action<{ id: string | null; matchedBy: string | null; candidates?: string[] }>('matchPerson', {
      email: shared,
      name: '  bernd   weber ',
    })
    expect(disambMatch).toEqual({ id: p2.id, matchedBy: 'email' })

    const disambUpsert = await admin.action<{ id: string; created: boolean }>('upsertPerson', {
      name: 'Bernd Weber',
      email: shared,
      phone: '+49 30 5550011',
    })
    expect(disambUpsert).toEqual({ id: p2.id, created: false })
    expect((await admin.collection('people').get(p2.id))?.primaryPhone).toBe('+49 30 5550011')

    // Explicit `person` (plain id or contract ref) wins even when email is shared and name differs.
    const explicitById = await admin.action<{ id: string; created: boolean }>('upsertPerson', {
      person: p1.id,
      name: 'Ignored Name In FillEmpty',
      email: shared,
      salutation: 'Frau',
    })
    expect(explicitById).toEqual({ id: p1.id, created: false })
    expect((await admin.collection('people').get(p1.id))?.salutation).toBe('Frau')

    const explicitByRef = await admin.action<{ id: string; created: boolean }>('upsertPerson', {
      person: `person@1:0e5a7000-0000-4000-8000-0000000000c1:${p2.id}`,
      salutation: 'Herr',
    })
    expect(explicitByRef).toEqual({ id: p2.id, created: false })
    expect((await admin.collection('people').get(p2.id))?.salutation).toBe('Herr')

    // matchPerson with explicit person resolves directly.
    expect(await admin.action('matchPerson', { person: p1.id, email: shared })).toEqual({ id: p1.id, matchedBy: 'person' })
  })

  it('[S5] upsert fills only empty non-locked fields and respects fields explicitly cleared by a person', async () => {
    await admin.action('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [TEST_APPS.caller.id],
    })

    const dom = domainOf('lockorg')
    const org = await admin.action<{ id: string }>('upsertOrganization', {
      name: 'LockOrg',
      domain: dom,
      industry: 'Software',
    })
    // Fill-empty adds missing country without overwriting existing industry.
    await callerApp.action('upsertOrganization', {
      name: 'Renamed By App',
      domain: dom,
      industry: 'Banking',
      country: 'DE',
    })
    let loadedOrg = await admin.collection('organizations').get(org.id)
    expect(loadedOrg).toMatchObject({ name: 'LockOrg', industry: 'Software', country: 'DE' })

    // Person clears `industry` -> locked so companion app cannot refill it.
    await admin.action('updateOrganization', { organization: org.id, industry: '' })
    await callerApp.action('upsertOrganization', { name: 'LockOrg', domain: dom, industry: 'Finance' })
    loadedOrg = await admin.collection('organizations').get(org.id)
    expect(loadedOrg?.industry ?? null).toBeNull()
    expect(loadedOrg?.locked).toContain('industry')

    // Same lock behavior on people.
    const mail = emailOf('lockperson')
    const person = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Linus Lock',
      email: mail,
      linkedinUrl: 'https://linkedin.com/in/linus-lock',
    })
    await admin.action('updatePerson', { person: person.id, linkedinUrl: '' })
    await callerApp.action('upsertPerson', {
      name: 'Linus Lock',
      email: mail,
      linkedinUrl: 'https://linkedin.com/in/refilled',
      phone: '+49 40 999888',
    })
    const loadedPerson = await admin.collection('people').get(person.id)
    expect(loadedPerson?.linkedinUrl ?? null).toBeNull()
    expect(loadedPerson?.primaryPhone).toBe('+49 40 999888')
  })

  it('[S6] CRM admin writes and reads sensitive person fields (privatePhone, birthday)', async () => {
    const p = await admin.action<{ id: string }>('upsertPerson', { name: 'Sensitive Sam', email: emailOf('sam') })
    await admin.action('updatePerson', {
      person: p.id,
      privatePhone: '+49 170 1112223',
      birthday: '1988-05-14',
    })
    const loaded = await admin.collection('people').get(p.id)
    expect(loaded?.privatePhone).toBe('+49 170 1112223')
    expect(loaded?.birthday).toBe('1988-05-14')
  })

  it('[S7] regular member sees sensitive person fields masked and is refused updating them', async () => {
    const p = await admin.action<{ id: string }>('upsertPerson', { name: 'Private Petra', email: emailOf('petra') })
    await admin.action('updatePerson', {
      person: p.id,
      privatePhone: '+49 170 9998887',
      birthday: '1990-02-20',
    })

    const asMember = await member.collection('people').get(p.id)
    expect(asMember?.name).toBe('Private Petra')
    expect(asMember?.privatePhone ?? null).toBeNull()
    expect(asMember?.birthday ?? null).toBeNull()

    await expect(
      member.action('updatePerson', { person: p.id, privatePhone: '+49 170 0000000' }),
    ).rejects.toMatchObject({ status: 403 })
  })

  it('[S8] job change preserves affiliation history, derives person.organization, and daily schedule ends expired affiliations', async () => {
    const orgA = await admin.action<{ id: string }>('upsertOrganization', { name: 'OldCorp', domain: domainOf('oldcorp') })
    const orgB = await admin.action<{ id: string }>('upsertOrganization', { name: 'NewCorp', domain: domainOf('newcorp') })
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'Elena Mover', email: emailOf('elena') })

    const affA = await admin.action<{ id: string; created: boolean }>('linkAffiliation', {
      person: person.id,
      organization: orgA.id,
      title: 'VP Sales',
      primary: true,
      validFrom: isoDay(-300),
    })
    expect(affA.created).toBe(true)
    expect((await admin.collection('people').get(person.id))?.organization).toBe(orgA.id)

    await admin.action('updateAffiliation', { affiliation: affA.id, title: 'SVP Sales' })
    await admin.action('endAffiliation', { affiliation: affA.id, validTo: isoDay(-10) })
    expect((await admin.collection('people').get(person.id))?.organization ?? null).toBeNull()

    const affB = await admin.action<{ id: string; created: boolean }>('linkAffiliation', {
      person: person.id,
      organization: orgB.id,
      title: 'CRO',
      primary: true,
      validFrom: isoDay(-5),
      validTo: isoDay(2),
    })
    expect((await admin.collection('people').get(person.id))?.organization).toBe(orgB.id)

    const allAffs = await admin.collection('affiliations').list({ where: { person: person.id } })
    expect(allAffs).toHaveLength(2)

    // Fire daily schedule on platform (no-op before validTo), then verify runDaily past validTo ends the affiliation and clears person.organization.
    await admin.triggers.fire('daily')
    await settle()
    expect((await admin.collection('affiliations').get(affB.id))?.ended).toBe(false)

    // Verify runDaily behavior when the calendar passes validTo (HR Core schedule.test.ts pattern).
    const rows: Record<string, Record<string, unknown>[]> = {
      affiliations: [{ id: 'a1', person: 'p1', organization: 'o2', primary: true, validFrom: '2026-01-01', validTo: '2026-06-10', ended: false }],
      people: [{ id: 'p1', name: 'Elena Mover', organization: 'o2', state: 'prospect', activitiesPendingForget: false }],
    }
    const memCtx = {
      db: {
        collection: (name: string) => ({
          list: async (q?: { where?: Record<string, unknown>; offset?: number }) => {
            if (q?.offset && q.offset > 0) return []
            return (rows[name] ?? []).filter((r) => !q?.where || Object.entries(q.where).every(([k, v]) => r[k] === v))
          },
          get: async (id: string) => {
            const rec = (rows[name] ?? []).find((r) => r.id === id)
            return rec ? { ...rec } : null
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            const rec = (rows[name] ?? []).find((r) => r.id === id)!
            Object.assign(rec, patch)
            return rec
          },
        }),
      },
    } as unknown as Ctx

    const dailyRes = await runDaily(memCtx, '2026-06-15')
    expect(dailyRes).toMatchObject({ endedAffiliations: 1, updatedPeople: 1 })
    expect(rows.affiliations![0]).toMatchObject({ ended: true, primary: false })
    expect(rows.people![0]).toMatchObject({ organization: null })
    expect(TEST_PEOPLE.admin.id).toBeTruthy()
  })

  it('[S38] matches uniquely via normalized name/LinkedIn keys and returns null when ambiguous (never guesses)', async () => {
    const uniqOrgName = `Nordic   Systems  ${unique('nm')}`
    const o1 = await admin.action<{ id: string }>('upsertOrganization', { name: uniqOrgName })
    // Unique match normalizes whitespace and casing.
    expect(await admin.action('matchOrganization', { name: `  ${uniqOrgName.replace(/\s+/g, ' ').toUpperCase()}  ` })).toEqual({
      id: o1.id,
      matchedBy: 'name',
    })

    // Second live organization with same normalized name -> ambiguous, returns null instead of guessing.
    const o2 = await admin.action<{ id: string }>('upsertOrganization', { name: uniqOrgName.replace(/\s+/g, ' ').toLowerCase() })
    expect(await admin.action('matchOrganization', { name: uniqOrgName })).toEqual({ id: null, matchedBy: null })

    // After merging one away, only one live organization remains -> unique match works again.
    await admin.action('mergeOrganizations', { source: o2.id, target: o1.id })
    expect(await admin.action('matchOrganization', { name: uniqOrgName })).toEqual({ id: o1.id, matchedBy: 'name' })

    // People: unique LinkedIn URL match (ignoring www., trailing slash, casing) and ambiguous LinkedIn/name return null.
    const slug = unique('li').toLowerCase()
    const dupPersonName = `Alex   Meyer  ${unique('pn')}`
    const p1 = await admin.action<{ id: string }>('upsertPerson', {
      name: dupPersonName,
      linkedinUrl: `https://www.linkedin.com/in/${slug}/`,
    })
    expect(await admin.action('matchPerson', { linkedinUrl: `https://linkedin.com/in/${slug.toUpperCase()}` })).toEqual({
      id: p1.id,
      matchedBy: 'linkedinUrl',
    })
    expect(await admin.action('matchPerson', { name: dupPersonName.replace(/\s+/g, ' ').toLowerCase() })).toEqual({
      id: p1.id,
      matchedBy: 'name',
    })

    const p2 = await admin.action<{ id: string }>('upsertPerson', {
      name: dupPersonName.replace(/\s+/g, ' '),
    })
    await admin.action('updatePerson', {
      person: p2.id,
      linkedinUrl: `https://linkedin.com/in/${slug}`,
    })
    const ambLinkedin = await admin.action<{ id: string | null; matchedBy: string | null; candidates?: string[] }>('matchPerson', {
      linkedinUrl: `https://linkedin.com/in/${slug}`,
    })
    expect(ambLinkedin.id).toBeNull()
    expect(ambLinkedin.matchedBy).toBeNull()
    expect(ambLinkedin.candidates?.sort()).toEqual([p1.id, p2.id].sort())

    const ambName = await admin.action<{ id: string | null; matchedBy: string | null; candidates?: string[] }>('matchPerson', {
      name: dupPersonName,
    })
    expect(ambName.id).toBeNull()
    expect(ambName.matchedBy).toBeNull()
    expect(ambName.candidates?.sort()).toEqual([p1.id, p2.id].sort())
  })

  it('[S41] stores normalized external IDs atomically, matches on them before domain/email, and manages add/remove', async () => {
    const orgExt1 = `hubspot:${unique('org1')}`
    const orgExt2 = `product:${unique('org2')}`
    const orgDom = domainOf('extorg')
    const org = await admin.action<{ id: string; created: boolean }>('upsertOrganization', {
      name: 'ExtOrg GmbH',
      domain: orgDom,
      externalIds: [`  HubSpot:${orgExt1.split(':')[1]}  `],
    })
    expect(org.created).toBe(true)
    expect((await admin.collection('organizations').get(org.id))?.externalIds).toEqual([orgExt1])

    // Upsert matches by externalId first and attaches new externalId + fills missing country.
    const upsertedOrg = await admin.action<{ id: string; created: boolean }>('upsertOrganization', {
      name: 'ExtOrg Renamed',
      externalIds: [orgExt1, orgExt2],
      country: 'de',
    })
    expect(upsertedOrg).toEqual({ id: org.id, created: false })
    expect((await admin.collection('organizations').get(org.id))?.externalIds).toEqual([orgExt1, orgExt2].sort())
    expect((await admin.collection('organizations').get(org.id))?.country).toBe('DE')

    // Match resolves externalId before domain.
    expect(await admin.action('matchOrganization', { externalId: orgExt1, domain: orgDom })).toEqual({
      id: org.id,
      matchedBy: 'externalId',
    })

    const orgExt3 = `stripe:${unique('org3')}`
    await admin.action('addOrganizationExternalId', { organization: org.id, externalId: orgExt3 })
    expect(await admin.action('matchOrganization', { externalId: orgExt3 })).toEqual({ id: org.id, matchedBy: 'externalId' })
    await admin.action('removeOrganizationExternalId', { organization: org.id, externalId: orgExt3 })
    expect(await admin.action('matchOrganization', { externalId: orgExt3 })).toEqual({ id: null, matchedBy: null })
    expect((await admin.collection('organizations').get(org.id))?.externalIds).not.toContain(orgExt3)

    // Same for people.
    const pExt1 = `hubspot:${unique('p1')}`
    const pExt2 = `zendesk:${unique('p2')}`
    const pEmail = emailOf('extperson')
    const person = await admin.action<{ id: string; created: boolean }>('upsertPerson', {
      name: 'Ext Person',
      email: pEmail,
      externalIds: [`HUBSPOT:${pExt1.split(':')[1]}`],
    })
    expect(person.created).toBe(true)
    expect((await admin.collection('people').get(person.id))?.externalIds).toEqual([pExt1])

    expect(await admin.action('matchPerson', { externalId: pExt1, email: pEmail })).toEqual({
      id: person.id,
      matchedBy: 'externalId',
    })
    await admin.action('addPersonExternalId', { person: person.id, externalId: pExt2 })
    expect((await admin.collection('people').get(person.id))?.externalIds).toEqual([pExt1, pExt2].sort())
    await admin.action('removePersonExternalId', { person: person.id, externalId: pExt2 })
    expect((await admin.collection('people').get(person.id))?.externalIds).toEqual([pExt1])
  })

  it('[S42] refuses external ID conflicts across records, duplicate assignments and malformed external IDs', async () => {
    const oExt1 = `hubspot:${unique('co1')}`
    const oExt2 = `hubspot:${unique('co2')}`
    const oDom2 = domainOf('conflict-co2')
    const o1 = await admin.action<{ id: string }>('upsertOrganization', { name: 'Conflict Org 1', externalIds: [oExt1] })
    await admin.action('upsertOrganization', { name: 'Conflict Org 2', domain: oDom2, externalIds: [oExt2] })

    await expect(
      admin.action('upsertOrganization', { name: 'Both', externalIds: [oExt1, oExt2] }),
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      admin.action('upsertOrganization', { name: 'Cross', externalIds: [oExt1], domain: oDom2 }),
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      admin.action('matchOrganization', { externalId: oExt1, domain: oDom2 }),
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      admin.action('addOrganizationExternalId', { organization: o1.id, externalId: oExt2 }),
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      admin.action('upsertOrganization', { name: 'Bad Ext', externalIds: ['no-colon'] }),
    ).rejects.toMatchObject({ status: 400 })

    const pExt1 = `hubspot:${unique('cp1')}`
    const pExt2 = `hubspot:${unique('cp2')}`
    const pEmail2 = emailOf('conflict-p2')
    const p1 = await admin.action<{ id: string }>('upsertPerson', { name: 'Conflict P1', externalIds: [pExt1] })
    await admin.action('upsertPerson', { name: 'Conflict P2', email: pEmail2, externalIds: [pExt2] })

    await expect(
      admin.action('upsertPerson', { name: 'Both', externalIds: [pExt1, pExt2] }),
    ).rejects.toMatchObject({ status: 409 })
    // externalId takes precedence over a shared email; matchPerson resolves by externalId.
    expect(await admin.action('matchPerson', { externalId: pExt1, email: pEmail2 })).toEqual({
      id: p1.id,
      matchedBy: 'externalId',
    })
    await expect(
      admin.action('addPersonExternalId', { person: p1.id, externalId: pExt2 }),
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      admin.action('addPersonExternalId', { person: p1.id, externalId: 'bad source:123' }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('[S43] manages organization phone and parent hierarchy with fill-empty/locks and cycle-safe merge forwarding', async () => {
    await admin.action('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [TEST_APPS.caller.id],
    })

    const grand = await admin.action<{ id: string }>('upsertOrganization', { name: 'Grand Holding', phone: '+49 30 100200' })
    const parentDom = domainOf('parent-co')
    const parent = await admin.action<{ id: string }>('upsertOrganization', {
      name: 'Parent Co',
      domain: parentDom,
      parent: grand.id,
      phone: '+49 30 300400',
    })
    const childDom = domainOf('child-co')
    const child = await admin.action<{ id: string }>('upsertOrganization', {
      name: 'Child Co',
      domain: childDom,
      parent: parent.id,
    })

    expect(await admin.collection('organizations').get(parent.id)).toMatchObject({
      phone: '+49 30 300400',
      parent: grand.id,
    })

    // Clearing phone locks it so companion apps do not refill it.
    await admin.action('updateOrganization', { organization: parent.id, phone: '' })
    await callerApp.action('upsertOrganization', { name: 'Parent Co', domain: parentDom, phone: '+49 30 999999' })
    expect((await admin.collection('organizations').get(parent.id))?.phone ?? null).toBeNull()

    // Merging parent into a survivor forwards child.parent to the survivor.
    const parentSurvivor = await admin.action<{ id: string }>('upsertOrganization', { name: 'Parent Survivor' })
    await admin.action('mergeOrganizations', { source: parent.id, target: parentSurvivor.id })
    expect((await admin.collection('organizations').get(child.id))?.parent).toBe(parentSurvivor.id)
    expect((await admin.collection('organizations').get(parentSurvivor.id))?.parent).toBe(grand.id)
    expect((await admin.collection('organizations').get(parent.id))?.parent ?? null).toBeNull()

    // Merging parentSurvivor into its own child forwards child's parent to grand (no self-cycle).
    await admin.action('mergeOrganizations', { source: parentSurvivor.id, target: child.id })
    expect((await admin.collection('organizations').get(child.id))?.parent).toBe(grand.id)
  })

  it('[S44] refuses self-parent, ancestor parent cycles and invalid organization phone numbers', async () => {
    const domA = domainOf('cyc-a')
    const orgA = await admin.action<{ id: string }>('upsertOrganization', { name: 'Cycle A', domain: domA })
    const orgB = await admin.action<{ id: string }>('upsertOrganization', { name: 'Cycle B', parent: orgA.id })
    const orgC = await admin.action<{ id: string }>('upsertOrganization', { name: 'Cycle C', parent: orgB.id })

    // Self-parent
    await expect(admin.action('updateOrganization', { organization: orgA.id, parent: orgA.id })).rejects.toMatchObject({ status: 400 })
    // Direct 2-node cycle A -> B -> A
    await expect(admin.action('updateOrganization', { organization: orgA.id, parent: orgB.id })).rejects.toMatchObject({ status: 400 })
    // Indirect 3-node cycle A -> B -> C -> A (both update and upsert)
    await expect(admin.action('updateOrganization', { organization: orgA.id, parent: orgC.id })).rejects.toMatchObject({ status: 400 })
    await expect(admin.action('upsertOrganization', { name: 'Cycle A', domain: domA, parent: orgC.id })).rejects.toMatchObject({ status: 400 })
    // Invalid phone
    await expect(admin.action('updateOrganization', { organization: orgA.id, phone: '123' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S45] derives person name from given/family name, normalizes language, handles salutation/formOfAddress and activity author defaults', async () => {
    await admin.action('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [TEST_APPS.caller.id],
    })

    const mail = emailOf('dr-anna')
    const created = await admin.action<{ id: string; created: boolean }>('upsertPerson', {
      givenName: 'Anna',
      familyName: 'Kowalska',
      salutation: 'Dr.',
      formOfAddress: 'formal',
      language: 'pl-pl',
      email: mail,
    })
    expect(created.created).toBe(true)

    const loaded = await admin.collection('people').get(created.id)
    expect(loaded).toMatchObject({
      name: 'Anna Kowalska',
      givenName: 'Anna',
      familyName: 'Kowalska',
      salutation: 'Dr.',
      formOfAddress: 'formal',
      language: 'pl-PL',
    })

    // Normalize script + region and verify lock behavior on clear.
    await admin.action('updatePerson', { person: created.id, language: 'zh-hans-cn', salutation: '' })
    await callerApp.action('upsertPerson', { givenName: 'Anna', email: mail, salutation: 'Prof.', language: 'de' })
    const afterApp = await admin.collection('people').get(created.id)
    expect(afterApp?.language).toBe('zh-Hans-CN')
    expect(afterApp?.salutation ?? null).toBeNull()

    // Activity author: defaults to calling human, null for app, or explicit author when provided.
    const byHuman = await admin.action<{ id: string }>('recordActivity', {
      kind: 'note',
      title: 'Human activity',
      person: created.id,
    })
    expect((await admin.collection('activities').get(byHuman.id))?.author).toBe(TEST_PEOPLE.admin.id)

    const byAppDefault = await callerApp.action<{ id: string }>('recordActivity', {
      kind: 'touch',
      title: 'App activity without author',
      person: created.id,
    })
    expect((await admin.collection('activities').get(byAppDefault.id))?.author ?? null).toBeNull()

    const byAppExplicit = await callerApp.action<{ id: string }>('recordActivity', {
      kind: 'email',
      title: 'App activity on behalf of member',
      person: created.id,
      author: TEST_PEOPLE.member.id,
    })
    expect((await admin.collection('activities').get(byAppExplicit.id))?.author).toBe(TEST_PEOPLE.member.id)
  })

  it('[S46] refuses person upsert without name/givenName/familyName and rejects invalid language or formOfAddress', async () => {
    await expect(admin.action('upsertPerson', { email: emailOf('noname') })).rejects.toMatchObject({ status: 400 })
    await expect(
      admin.action('upsertPerson', { name: 'Bad Lang', language: 'not-a-language-tag-123' }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      admin.action('upsertPerson', { name: 'Bad Form', formOfAddress: 'casual' }),
    ).rejects.toMatchObject({ status: 400 })

    const ok = await admin.action<{ id: string }>('upsertPerson', { name: 'Valid Person' })
    await expect(admin.action('updatePerson', { person: ok.id, language: 'english' })).rejects.toMatchObject({ status: 400 })
  })

  it('removing the last email or phone locks primaryEmail / primaryPhone so upserts do not refill them', async () => {
    await admin.action('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [TEST_APPS.caller.id],
    })

    const ext = `hubspot:${unique('lock-ep')}`
    const e1 = emailOf('lock-ep1')
    const e2 = emailOf('lock-ep2')
    const person = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Locked Contact',
      externalIds: [ext],
      email: e1,
      phone: '+49 30 4445551',
    })

    // Removing one of two emails promotes the remaining one without locking primaryEmail.
    await admin.action('addPersonEmail', { person: person.id, email: e2 })
    await admin.action('removePersonEmail', { person: person.id, email: e1 })
    let loaded = await admin.collection('people').get(person.id)
    expect(loaded?.primaryEmail).toBe(e2)
    expect(loaded?.locked ?? []).not.toContain('primaryEmail')

    // Removing the last email clears primaryEmail and locks it.
    await admin.action('removePersonEmail', { person: person.id, email: e2 })
    loaded = await admin.collection('people').get(person.id)
    expect(loaded?.primaryEmail ?? null).toBeNull()
    expect(loaded?.locked).toContain('primaryEmail')

    // Removing the last phone clears primaryPhone and locks it.
    const phones = await admin.collection('personPhones').list({ where: { person: person.id } })
    expect(phones).toHaveLength(1)
    await admin.action('removePersonPhone', { person: person.id, phone: phones[0]!.id })
    loaded = await admin.collection('people').get(person.id)
    expect(loaded?.primaryPhone ?? null).toBeNull()
    expect(loaded?.locked).toContain('primaryPhone')

    // Companion app upsert matched by externalId must NOT refill locked primaryEmail or primaryPhone.
    await callerApp.action('upsertPerson', {
      name: 'Locked Contact',
      externalIds: [ext],
      email: emailOf('refill-blocked'),
      phone: '+49 30 9990001',
    })
    loaded = await admin.collection('people').get(person.id)
    expect(loaded?.primaryEmail ?? null).toBeNull()
    expect(loaded?.primaryPhone ?? null).toBeNull()
    expect(await admin.collection('personEmails').list({ where: { person: person.id } })).toEqual([])
    expect(await admin.collection('personPhones').list({ where: { person: person.id } })).toEqual([])

    // Manually adding a new email or phone clears its lock.
    const e3 = emailOf('manual-unlock')
    await admin.action('addPersonEmail', { person: person.id, email: e3 })
    await admin.action('addPersonPhone', { person: person.id, number: '+49 30 7770001' })
    loaded = await admin.collection('people').get(person.id)
    expect(loaded?.primaryEmail).toBe(e3)
    expect(loaded?.primaryPhone).toBe('+49 30 7770001')
    expect(loaded?.locked ?? []).not.toContain('primaryEmail')
    expect(loaded?.locked ?? []).not.toContain('primaryPhone')
  })

  it('editing primaryPhone via updatePerson syncs personPhones, enforces uniqueness and removes replaced phone rows', async () => {
    const numA1 = '+49 30 6010001'
    const numA2 = '+49 30 6010002'
    const numB1 = '+49 30 6010003'
    const pA = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Phone Edit Alice',
      email: emailOf('phone-a'),
      phone: numA1,
    })
    const pB = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Phone Edit Bob',
      email: emailOf('phone-b'),
      phone: numB1,
    })

    // Replacing primaryPhone upserts the new normalized phone into personPhones and removes the old row.
    await admin.action('updatePerson', { person: pA.id, primaryPhone: numA2 })
    const aPhones = await admin.collection('personPhones').list({ where: { person: pA.id } })
    expect(aPhones).toHaveLength(1)
    expect(aPhones[0]).toMatchObject({ number: numA2, normalized: '+49306010002', primary: true })
    expect(await admin.action('matchPerson', { phone: '+49-30-6010002' })).toEqual({ id: pA.id, matchedBy: 'phone' })
    expect(await admin.action('matchPerson', { phone: numA1 })).toEqual({ id: null, matchedBy: null })

    // Colleagues may share a switchboard number: phones are unique per person only.
    await admin.action('updatePerson', { person: pB.id, primaryPhone: '+49-30-6010002' })
    const bPhones = await admin.collection('personPhones').list({ where: { person: pB.id } })
    expect(bPhones.map((p) => p.normalized)).toEqual(['+49306010002'])

    // Reformatting the person's own primaryPhone updates the existing row in place.
    await admin.action('updatePerson', { person: pA.id, primaryPhone: '+49-30-6010002' })
    const aReformatted = await admin.collection('personPhones').list({ where: { person: pA.id } })
    expect(aReformatted).toHaveLength(1)
    expect(aReformatted[0]).toMatchObject({ number: '+49-30-6010002', normalized: '+49306010002', primary: true })

    // Clearing primaryPhone via updatePerson locks it and removes the primary row from personPhones.
    await admin.action('updatePerson', { person: pA.id, primaryPhone: '' })
    const aCleared = await admin.collection('people').get(pA.id)
    expect(aCleared?.primaryPhone ?? null).toBeNull()
    expect(aCleared?.locked).toContain('primaryPhone')
    expect(await admin.collection('personPhones').list({ where: { person: pA.id } })).toEqual([])
    // pB shares the number, so it still matches pB, never the cleared pA.
    expect(await admin.action('matchPerson', { phone: numA2 })).toEqual({ id: pB.id, matchedBy: 'phone' })
  })

  it('defaults person kind by organization presence, edits kind, and fills/locks person postal address', async () => {
    await admin.action('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [TEST_APPS.caller.id],
    })

    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'KindOrg', domain: domainOf('kindorg') })

    // No organization -> defaults to private.
    const priv = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Private Paul',
      email: emailOf('kind-priv'),
    })
    expect((await admin.collection('people').get(priv.id))?.kind).toBe('private')

    // Organization given -> defaults to business and links affiliation.
    const biz = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Business Berta',
      email: emailOf('kind-biz'),
      organization: org.id,
    })
    const loadedBiz = await admin.collection('people').get(biz.id)
    expect(loadedBiz?.kind).toBe('business')
    expect(loadedBiz?.organization).toBe(org.id)

    // Explicit kind overrides default even when organization is given.
    const explicitPriv = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Explicit Private Eva',
      email: emailOf('kind-exp-priv'),
      organization: org.id,
      kind: 'private',
    })
    expect((await admin.collection('people').get(explicitPriv.id))?.kind).toBe('private')

    // Upsert does not overwrite existing kind; updatePerson edits it.
    await callerApp.action('upsertPerson', { person: priv.id, kind: 'business', address: 'Hauptstraße 12, 10115 Berlin' })
    let loadedPriv = await admin.collection('people').get(priv.id)
    expect(loadedPriv?.kind).toBe('private')
    expect(loadedPriv?.address).toBe('Hauptstraße 12, 10115 Berlin')

    await admin.action('updatePerson', { person: priv.id, kind: 'business', address: '' })
    loadedPriv = await admin.collection('people').get(priv.id)
    expect(loadedPriv?.kind).toBe('business')
    expect(loadedPriv?.address ?? null).toBeNull()
    expect(loadedPriv?.locked).toContain('address')

    // Locked address is not refilled by companion app upsert.
    await callerApp.action('upsertPerson', { person: priv.id, address: 'Should Not Refill 99' })
    expect((await admin.collection('people').get(priv.id))?.address ?? null).toBeNull()
  })

  it('reads and configures OpenCRM setup for start-simple grow-on-demand (member read, admin write, deals still accepted when inquiries is off)', async () => {
    // Member can read setup; defaults start simple.
    const initial = await member.action<{
      customers: string
      inquiries: boolean
      dealTerm: string
      hasDeals: boolean
      pipelines: Array<{ key: string; stages: Array<{ key: string }> }>
      options: { customers: { description: string }; inquiries: { description: string }; dealTerm: { description: string } }
    }>('crmSetup', {})
    expect(initial.customers).toBe('both')
    expect(initial.inquiries).toBe(false)
    expect(initial.dealTerm).toBe('inquiries')
    expect(initial.options.customers.description.length).toBeGreaterThan(10)
    expect(initial.options.inquiries.description.length).toBeGreaterThan(10)
    expect(initial.options.dealTerm.description.length).toBeGreaterThan(10)
    const defaultPipe = initial.pipelines.find((p) => p.key === 'sales')
    expect(defaultPipe?.stages.map((s) => s.key)).toEqual(['new', 'quoted', 'won', 'lost'])

    // Regular member is refused configuring OpenCRM (403).
    await expect(member.action('configureCrm', { inquiries: true })).rejects.toMatchObject({ status: 403 })

    // Deals are still accepted when inquiries is false, and crmSetup reports hasDeals: true.
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'Off Setting Customer' })
    await admin.action('openDeal', { title: 'Quote while inquiries off', person: person.id })
    const afterDeal = await member.action<{ inquiries: boolean; hasDeals: boolean }>('crmSetup', {})
    expect(afterDeal.inquiries).toBe(false)
    expect(afterDeal.hasDeals).toBe(true)

    // Admin updates settings and receives the updated setup shape.
    const configured = await admin.action<{ customers: string; inquiries: boolean; dealTerm: string; hasDeals: boolean }>('configureCrm', {
      customers: 'private',
      inquiries: true,
      dealTerm: 'deals',
    })
    expect(configured).toMatchObject({
      customers: 'private',
      inquiries: true,
      dealTerm: 'deals',
      hasDeals: true,
    })

    // Restore defaults so later tests see a clean state.
    const restored = await admin.action<{ customers: string; inquiries: boolean; dealTerm: string }>('configureCrm', {
      customers: 'both',
      inquiries: false,
      dealTerm: 'inquiries',
    })
    expect(restored).toMatchObject({ customers: 'both', inquiries: false, dealTerm: 'inquiries' })
  })

  it('a shared switchboard number never files a different person under the colleague who holds it', async () => {
    const switchboard = `+49 30 ${Math.floor(1_000_000 + Math.random() * 8_000_000)}`
    const alice = await admin.action<{ id: string }>('upsertPerson', { name: unique('Alice Board'), phone: switchboard })
    const bobEmail = emailOf('bob-board')
    const bob = await admin.action<{ id: string; created: boolean }>('upsertPerson', { name: unique('Bob Board'), email: bobEmail, phone: switchboard })
    expect(bob.created).toBe(true)
    expect(bob.id).not.toBe(alice.id)
    const aliceEmails = await admin.collection('personEmails').list({ where: { person: alice.id }, limit: 10 })
    expect(aliceEmails.map((e) => e.address)).not.toContain(bobEmail)
  })

  it('two callers creating the same new person by email at once end with one person', async () => {
    const email = emailOf('race-person')
    const name = unique('Race Person')
    const [a, b] = await Promise.all([
      admin.action<{ id: string; created: boolean }>('upsertPerson', { name, email }),
      admin.action<{ id: string; created: boolean }>('upsertPerson', { name, email }),
    ])
    expect(a.id).toBe(b.id)
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1)
    const holders = await admin.collection('personEmails').list({ where: { address: email }, limit: 10 })
    expect(holders).toHaveLength(1)
  })
})
