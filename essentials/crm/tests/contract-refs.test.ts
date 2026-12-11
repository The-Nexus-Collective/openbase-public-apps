import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk'
import { ownId } from '../shared/normalize'
import { admin, callerApp, domainOf, emailOf, TEST_APPS } from './helpers'

const HOLDER_APP_ID = '0e5a7000-0000-4000-8000-0000000000c1'
const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000099'

const ref = (contract: string, id: string) => `${contract}:${HOLDER_APP_ID}:${id}`

async function expectInvalidRef(promise: Promise<unknown>, field: string): Promise<void> {
  try {
    await promise
    expect.unreachable(`expected invalid error for field "${field}"`)
  } catch (err) {
    expect(err).toBeInstanceOf(OpenBaseError)
    const e = err as OpenBaseError
    expect(e.status).toBe(400)
    expect(e.code).toBe('invalid')
    expect(e.issues?.some((issue) => issue.startsWith(`${field}:`))).toBe(true)
  }
}

describe('contract ref inputs across held contract actions', () => {
  it('parses plain UUIDs and standard or namespaced contract refs in ownId', () => {
    const id = '11111111-2222-4333-8444-555555555555'
    expect(ownId(id)).toBe(id)
    expect(ownId(id.toUpperCase())).toBe(id)
    expect(ownId(`person@1:${HOLDER_APP_ID}:${id}`)).toBe(id)
    expect(ownId(`acme/organization@1:${HOLDER_APP_ID}:${id}`)).toBe(id)
    expect(ownId(`deal@2:${HOLDER_APP_ID}:${id.toUpperCase()}`)).toBe(id)
    expect(ownId('person@1:nonsense')).toBeNull()
    expect(ownId('not-a-ref')).toBeNull()
    expect(ownId('')).toBeNull()
    expect(ownId(null)).toBeNull()
    expect(ownId(undefined)).toBeNull()
  })

  it('resolves contract refs (including namespaced refs) for every mapped contract action', async () => {
    await admin.action('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [TEST_APPS.caller.id],
    })

    // Seed parent org, child org via namespaced ref, and a person via callerApp
    const parentOrg = await callerApp.action<{ id: string; created: boolean }>('upsertOrganization', {
      name: 'Ref Parent Corp',
      domain: domainOf('ref-parent'),
    })
    const childOrg = await callerApp.action<{ id: string; created: boolean }>('upsertOrganization', {
      name: 'Ref Child Corp',
      domain: domainOf('ref-child'),
      parent: ref('acme/organization@1', parentOrg.id),
    })
    const storedChild = await admin.collection('organizations').get(childOrg.id)
    expect(storedChild?.parent).toBe(parentOrg.id)

    const person = await callerApp.action<{ id: string; created: boolean }>('upsertPerson', {
      name: 'Ref Ada',
      kind: 'business',
      email: emailOf('ref-ada'),
    })

    // affiliation@1.link with person & organization refs
    const aff = await callerApp.action<{ id: string; created: boolean }>('linkAffiliation', {
      person: ref('person@1', person.id),
      organization: ref('organization@1', childOrg.id),
      title: 'VP Sales',
      primary: true,
    })
    expect(aff.created).toBe(true)
    const storedAff = await admin.collection('affiliations').get(aff.id)
    expect(storedAff).toMatchObject({ person: person.id, organization: childOrg.id, title: 'VP Sales' })
    const updatedPerson = await admin.collection('people').get(person.id)
    expect(updatedPerson?.organization).toBe(childOrg.id)

    // deal@2.open with namespaced organization ref & person ref
    const deal = await callerApp.action<{ id: string; pipeline: string; stage: string }>('openDeal', {
      title: 'Ref Contract Deal',
      organization: ref('acme/organization@1', childOrg.id),
      person: ref('person@1', person.id),
      amount: 50000,
      currency: 'EUR',
    })
    const storedDeal = await admin.collection('deals').get(deal.id)
    expect(storedDeal).toMatchObject({ organization: childOrg.id, person: person.id })

    // deal@2.move with deal ref
    const moved = await callerApp.action<{ id: string; stage: string; state: string }>('moveDeal', {
      deal: ref('deal@2', deal.id),
      stage: 'quoted',
    })
    expect(moved).toMatchObject({ id: deal.id, stage: 'quoted', state: 'open' })

    // deal@2.history with deal ref
    const history = await callerApp.action<{ deal: string; entries: Array<{ stage: string }> }>('dealHistory', {
      deal: ref('deal@2', deal.id),
    })
    expect(history.deal).toBe(deal.id)
    expect(history.entries.length).toBeGreaterThanOrEqual(1)
    expect(history.entries.at(-1)?.stage).toBe('quoted')

    // activity@1.record with person, organization & deal refs
    const activity = await callerApp.action<{ id: string; created: boolean }>('recordActivity', {
      kind: 'email',
      title: 'Sent proposal',
      direction: 'outbound',
      person: ref('person@1', person.id),
      organization: ref('organization@1', childOrg.id),
      deal: ref('deal@2', deal.id),
    })
    expect(activity.created).toBe(true)
    const storedActivity = await admin.collection('activities').get(activity.id)
    expect(storedActivity).toMatchObject({
      person: person.id,
      organization: childOrg.id,
      deal: deal.id,
    })

    // person@1.mayContact with person ref (existing & unknown valid ref)
    await admin.action('updatePerson', { person: person.id, legalBasis: 'legitimate_interest_prospect' })
    const beforeObj = await callerApp.action<{ allowed: boolean; consumer: boolean; reason: string }>('mayContact', {
      person: ref('person@1', person.id),
      channel: 'email',
    })
    expect(beforeObj).toMatchObject({ allowed: true, consumer: false, reason: 'allowed' })

    const unknownRefCheck = await callerApp.action<{ allowed: boolean; reason: string }>('mayContact', {
      person: ref('person@1', UNKNOWN_UUID),
      channel: 'email',
    })
    expect(unknownRefCheck).toMatchObject({ allowed: false, reason: 'unknown_person' })

    // person@1.object with person ref
    const objected = await callerApp.action<{ id: string; objectedEmailAt: string | null }>('objectPerson', {
      person: ref('person@1', person.id),
      channel: 'email',
      source: 'Clicked unsubscribe in Outreach',
    })
    expect(objected.id).toBe(person.id)
    expect(objected.objectedEmailAt).toBeTruthy()

    const afterObj = await callerApp.action<{ allowed: boolean; reason: string }>('mayContact', {
      person: ref('person@1', person.id),
      channel: 'email',
    })
    expect(afterObj).toMatchObject({ allowed: false, reason: 'objected' })
  })

  it('refuses malformed ref values with 400 invalid naming the offending field', async () => {
    await admin.action('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [TEST_APPS.caller.id],
    })

    const org = await callerApp.action<{ id: string }>('upsertOrganization', {
      name: 'Ref Reject Corp',
      domain: domainOf('ref-reject'),
    })
    const person = await callerApp.action<{ id: string }>('upsertPerson', {
      name: 'Ref Reject Person',
      email: emailOf('ref-reject'),
    })
    const deal = await callerApp.action<{ id: string }>('openDeal', {
      title: 'Ref Reject Deal',
      organization: org.id,
    })

    await expectInvalidRef(
      callerApp.action('upsertOrganization', {
        name: 'Bad Parent',
        domain: domainOf('bad-parent'),
        parent: 'organization@1:not-a-uuid',
      }),
      'parent',
    )

    await expectInvalidRef(
      callerApp.action('linkAffiliation', {
        person: 'not-a-ref',
        organization: org.id,
      }),
      'person',
    )
    await expectInvalidRef(
      callerApp.action('linkAffiliation', {
        person: person.id,
        organization: 'organization@1:garbage',
      }),
      'organization',
    )

    await expectInvalidRef(
      callerApp.action('openDeal', {
        title: 'Bad Org Ref',
        organization: 'not-a-ref',
      }),
      'organization',
    )
    await expectInvalidRef(
      callerApp.action('openDeal', {
        title: 'Bad Person Ref',
        organization: org.id,
        person: 'person@1:garbage',
      }),
      'person',
    )

    await expectInvalidRef(
      callerApp.action('moveDeal', {
        deal: 'deal@2:garbage',
        stage: 'quoted',
      }),
      'deal',
    )

    await expectInvalidRef(
      callerApp.action('dealHistory', {
        deal: 'not-a-deal-ref',
      }),
      'deal',
    )

    await expectInvalidRef(
      callerApp.action('recordActivity', {
        kind: 'note',
        title: 'Bad person',
        person: 'not-a-ref',
        deal: deal.id,
      }),
      'person',
    )
    await expectInvalidRef(
      callerApp.action('recordActivity', {
        kind: 'note',
        title: 'Bad org',
        organization: 'organization@1:bad',
      }),
      'organization',
    )
    await expectInvalidRef(
      callerApp.action('recordActivity', {
        kind: 'note',
        title: 'Bad deal',
        deal: 'deal@2:bad',
      }),
      'deal',
    )

    await expectInvalidRef(
      callerApp.action('objectPerson', {
        person: 'person@1:bad',
        channel: 'email',
        source: 'Test',
      }),
      'person',
    )
    await expectInvalidRef(
      callerApp.action('mayContact', {
        person: 'not-a-person-ref',
        channel: 'email',
      }),
      'person',
    )
  })
})
