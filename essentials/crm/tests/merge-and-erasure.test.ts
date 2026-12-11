import { describe, expect, it } from 'vitest'
import type { Ctx } from '../server/model'
import { runDaily } from '../server/sync'
import { admin, domainOf, emailOf, member, settle, unique } from './helpers'

describe('merge provenance and GDPR erasure', () => {
  it('[S16] merges organizations and people, moves identities and refs, preserves activity provenance on survivor timeline', async () => {
    const d1 = domainOf('surv-org')
    const d2 = domainOf('lose-org')
    const oExt1 = `hubspot:${unique('so1')}`
    const oExt2 = `hubspot:${unique('lo2')}`
    const orgTarget = await admin.action<{ id: string }>('upsertOrganization', { name: 'Survivor Org', domain: d1, externalIds: [oExt1] })
    const orgSource = await admin.action<{ id: string }>('upsertOrganization', {
      name: 'Duplicate Org',
      domain: d2,
      externalIds: [oExt2],
      industry: 'Logistics',
    })

    const e1 = emailOf('surv-person')
    const e2 = emailOf('lose-person')
    const pExt1 = `hubspot:${unique('sp1')}`
    const pExt2 = `hubspot:${unique('lp2')}`
    const personTarget = await admin.action<{ id: string }>('upsertPerson', { name: 'Survivor Sara', email: e1, externalIds: [pExt1] })
    const personSource = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Duplicate Sara',
      email: e2,
      externalIds: [pExt2],
      phone: '+49 89 123456',
    })

    await admin.action('linkAffiliation', { person: personSource.id, organization: orgSource.id, title: 'Buyer' })
    const deal = await admin.action<{ id: string }>('openDeal', {
      title: 'Merge Deal',
      organization: orgSource.id,
      person: personSource.id,
    })
    const note = await admin.action<{ id: string }>('saveNote', {
      body: 'Note on duplicate',
      organization: orgSource.id,
      person: personSource.id,
    })
    const task = await admin.action<{ id: string }>('saveTask', {
      title: 'Follow up duplicate',
      organization: orgSource.id,
      person: personSource.id,
    })
    const act = await admin.action<{ id: string }>('addActivity', {
      kind: 'call',
      title: 'Pre-merge call',
      organization: orgSource.id,
      person: personSource.id,
    })

    // Merge organizations (transition `merge`)
    await admin.action('mergeOrganizations', { source: orgSource.id, target: orgTarget.id })
    const mergedOrg = await admin.collection('organizations').get(orgSource.id)
    expect(mergedOrg).toMatchObject({ state: 'merged', mergedInto: orgTarget.id, externalIds: [] })
    expect(mergedOrg?.primaryDomain ?? null).toBeNull()
    const survivorOrgAfter = await admin.collection('organizations').get(orgTarget.id)
    expect(survivorOrgAfter?.industry).toBe('Logistics')
    expect(survivorOrgAfter?.externalIds).toEqual([oExt1, oExt2].sort())
    expect(await admin.action('matchOrganization', { domain: d2 })).toEqual({ id: orgTarget.id, matchedBy: 'domain' })
    expect(await admin.action('matchOrganization', { externalId: oExt2 })).toEqual({ id: orgTarget.id, matchedBy: 'externalId' })

    // Merge people (transition `merge`)
    await admin.action('mergePeople', { source: personSource.id, target: personTarget.id })
    const mergedPerson = await admin.collection('people').get(personSource.id)
    expect(mergedPerson).toMatchObject({ state: 'merged', mergedInto: personTarget.id, externalIds: [] })
    expect(mergedPerson?.primaryEmail ?? null).toBeNull()
    expect((await admin.collection('people').get(personTarget.id))?.externalIds).toEqual([pExt1, pExt2].sort())
    expect(await admin.action('matchPerson', { email: e2 })).toEqual({ id: personTarget.id, matchedBy: 'email' })
    expect(await admin.action('matchPerson', { externalId: pExt2 })).toEqual({ id: personTarget.id, matchedBy: 'externalId' })

    // Re-pointed refs
    expect(await admin.collection('deals').get(deal.id)).toMatchObject({ organization: orgTarget.id, person: personTarget.id })
    expect(await admin.collection('notes').get(note.id)).toMatchObject({ organization: orgTarget.id, person: personTarget.id })
    expect(await admin.collection('tasks').get(task.id)).toMatchObject({ organization: orgTarget.id, person: personTarget.id })

    // Activity untouched (provenance) yet visible on survivor timeline!
    const rawAct = await admin.collection('activities').get(act.id)
    expect(rawAct).toMatchObject({ organization: orgSource.id, person: personSource.id })

    const orgTimeline = await admin.action<{ items: Array<{ id: string }> }>('listTimeline', { organization: orgTarget.id })
    expect(orgTimeline.items.map((i) => i.id)).toContain(act.id)

    const personTimeline = await admin.action<{ items: Array<{ id: string }> }>('listTimeline', { person: personTarget.id })
    expect(personTimeline.items.map((i) => i.id)).toContain(act.id)
  })

  it('[S17] refuses merging by regular members, self-merge, or merging an already-merged record', async () => {
    const o1 = await admin.action<{ id: string }>('upsertOrganization', { name: 'M1', domain: domainOf('m1') })
    const o2 = await admin.action<{ id: string }>('upsertOrganization', { name: 'M2', domain: domainOf('m2') })
    const p1 = await admin.action<{ id: string }>('upsertPerson', { name: 'P1', email: emailOf('p1') })
    const p2 = await admin.action<{ id: string }>('upsertPerson', { name: 'P2', email: emailOf('p2') })

    await expect(member.action('mergeOrganizations', { source: o1.id, target: o2.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('organizations').transition(o1.id, 'merge')).rejects.toMatchObject({ status: 403 })
    await expect(member.action('mergePeople', { source: p1.id, target: p2.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('people').transition(p1.id, 'merge')).rejects.toMatchObject({ status: 403 })

    await expect(admin.action('mergeOrganizations', { source: o1.id, target: o1.id })).rejects.toMatchObject({ status: 400 })
    await expect(admin.action('mergePeople', { source: p1.id, target: p1.id })).rejects.toMatchObject({ status: 400 })

    await admin.action('mergePeople', { source: p1.id, target: p2.id })
    await expect(admin.action('mergePeople', { source: p1.id, target: p2.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S18] erasePerson purges data for survivor and merged records, keeps deal amounts, transitions to erased and forgets activities', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'EraseOrg', domain: domainOf('eraseorg') })
    const survExt = `hubspot:${unique('er-surv')}`
    const mergedExt = `hubspot:${unique('er-merged')}`
    const surv = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Erase Survivor',
      givenName: 'Erase',
      familyName: 'Survivor',
      salutation: 'Herr',
      formOfAddress: 'formal',
      language: 'de',
      kind: 'private',
      address: 'Musterweg 7, 20095 Hamburg',
      email: emailOf('er-surv'),
      externalIds: [survExt],
      phone: '+49 30 777111',
    })
    const merged = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Erase Merged',
      email: emailOf('er-merged'),
      externalIds: [mergedExt],
    })
    await admin.action('updatePerson', { person: surv.id, privatePhone: '+49 170 444555', birthday: '1985-03-03' })
    await admin.action('linkAffiliation', { person: surv.id, organization: org.id, title: 'CTO' })
    const deal = await admin.action<{ id: string }>('openDeal', {
      title: 'B2C Retained Amount Deal',
      person: surv.id,
      amount: 50000,
      currency: 'EUR',
    })
    await admin.action('saveNote', { body: 'Personal note', person: surv.id })
    await admin.action('recordConsent', { person: surv.id, channel: 'email', sourceText: 'Consent before erasure' })
    await admin.action('addActivity', { kind: 'call', title: 'Merged call', person: merged.id })
    await admin.action('addActivity', { kind: 'meeting', title: 'Survivor meeting', person: surv.id })

    await admin.action('mergePeople', { source: merged.id, target: surv.id })

    // Transition `erase`
    const result = await admin.action<{ erased: string[]; activitiesForgotten: number; more: boolean }>('erasePerson', {
      person: surv.id,
    })
    await settle()

    expect(result.erased).toContain(surv.id)
    expect(result.erased).toContain(merged.id)
    expect(result.activitiesForgotten).toBeGreaterThanOrEqual(2)

    const erasedSurv = await admin.collection('people').get(surv.id)
    const erasedMerged = await admin.collection('people').get(merged.id)
    expect(erasedSurv?.state).toBe('erased')
    expect(erasedSurv?.givenName ?? null).toBeNull()
    expect(erasedSurv?.familyName ?? null).toBeNull()
    expect(erasedSurv?.salutation ?? null).toBeNull()
    expect(erasedSurv?.formOfAddress ?? null).toBeNull()
    expect(erasedSurv?.language ?? null).toBeNull()
    expect(erasedSurv?.kind ?? null).toBeNull()
    expect(erasedSurv?.address ?? null).toBeNull()
    expect(erasedSurv?.externalIds).toEqual([])
    expect(erasedSurv?.primaryEmail ?? null).toBeNull()
    expect(erasedSurv?.primaryPhone ?? null).toBeNull()
    expect(erasedSurv?.privatePhone ?? null).toBeNull()
    expect(erasedSurv?.birthday ?? null).toBeNull()
    expect(erasedSurv?.organization ?? null).toBeNull()
    expect(erasedMerged?.state).toBe('erased')
    expect(erasedMerged?.primaryEmail ?? null).toBeNull()
    expect(erasedMerged?.externalIds).toEqual([])

    expect(await admin.collection('personEmails').list({ where: { person: surv.id } })).toEqual([])
    expect(await admin.collection('personExternalIds').list({ where: { person: surv.id } })).toEqual([])
    expect(await admin.collection('personExternalIds').list({ where: { externalId: { in: [survExt, mergedExt] } } })).toEqual([])
    expect(await admin.action('matchPerson', { externalId: survExt })).toEqual({ id: null, matchedBy: null })
    expect(await admin.collection('personPhones').list({ where: { person: surv.id } })).toEqual([])
    expect(await admin.collection('notes').list({ where: { person: surv.id } })).toEqual([])
    expect(await admin.collection('consents').list({ where: { person: surv.id } })).toEqual([])
    expect(await admin.collection('affiliations').list({ where: { person: surv.id } })).toEqual([])
    expect(await admin.collection('activities').list({ where: { person: surv.id } })).toEqual([])
    expect(await admin.collection('activities').list({ where: { person: merged.id } })).toEqual([])

    // Deal keeps its amount and loses the erased party (ADR 0095 §4).
    const afterDeal = await admin.collection('deals').get(deal.id)
    expect(afterDeal).toMatchObject({ amount: 50000, currency: 'EUR' })
    expect(afterDeal?.person ?? null).toBeNull()
  })

  it('[S19] regular member is refused erasing a person', async () => {
    const p = await admin.action<{ id: string }>('upsertPerson', { name: 'Protected Person', email: emailOf('prot') })
    await expect(member.action('erasePerson', { person: p.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('people').transition(p.id, 'erase')).rejects.toMatchObject({ status: 403 })
  })

  it('erasePerson purges already-deleted dependents and is idempotent when rerun on an erased person', async () => {
    const p = await admin.action<{ id: string }>('upsertPerson', {
      name: 'Deleted Dep Dana',
      email: emailOf('dana-del'),
      phone: '+49 30 888999',
    })
    const liveNote = await admin.action<{ id: string }>('saveNote', { body: 'Live note on Dana', person: p.id })
    const trashedNote = await admin.action<{ id: string }>('saveNote', { body: 'Secret trashed note on Dana', person: p.id })
    await admin.action('deleteNote', { note: trashedNote.id })

    // Before erasure, the soft-deleted note still lives in trash with its body and history.
    const trashedBefore = await admin.collection('notes').list({ where: { person: p.id }, deleted: true })
    expect(trashedBefore.map((n) => n.id)).toContain(trashedNote.id)

    await admin.action('erasePerson', { person: p.id })
    await settle()

    // Both live and previously deleted notes are purged along with their history.
    expect(await admin.collection('notes').list({ where: { person: p.id } })).toEqual([])
    expect(await admin.collection('notes').list({ where: { person: p.id }, deleted: true })).toEqual([])
    expect(await admin.collection('notes').history(liveNote.id)).toEqual([])
    expect(await admin.collection('notes').history(trashedNote.id)).toEqual([])

    const afterFirst = await admin.collection('people').get(p.id)
    expect(afterFirst?.state).toBe('erased')
    expect(afterFirst?.erasedAt).toBeTruthy()
    expect(afterFirst?.activitiesPendingForget).toBe(false)

    // Same-day daily run keeps the stripped record so person@1 erased listeners can still read it.
    await admin.triggers.fire('daily')
    await settle()
    expect((await admin.collection('people').get(p.id))?.state).toBe('erased')

    // Rerunning erasePerson on an already-erased person succeeds idempotently and preserves erasedAt.
    const rerun = await admin.action<{ erased: string[]; activitiesForgotten: number; more: boolean }>('erasePerson', { person: p.id })
    expect(rerun.erased).toContain(p.id)
    expect(rerun.more).toBe(false)
    const afterSecond = await admin.collection('people').get(p.id)
    expect(afterSecond?.erasedAt).toBe(afterFirst?.erasedAt)
  })

  it('daily run finishes dependent purges, clears mergedInto refs, and purges erased people and their history on the following day', async () => {
    type Row = Record<string, unknown> & { id: string }
    const live: Record<string, Row[]> = {
      affiliations: [],
      people: [
        {
          id: 'p-surv',
          name: '[Erased]',
          state: 'erased',
          erasedAt: '2026-06-10T10:00:00.000Z',
          activitiesPendingForget: true,
          mergedInto: null,
        },
        {
          id: 'p-merged',
          name: '[Erased]',
          state: 'erased',
          erasedAt: '2026-06-10T10:00:00.000Z',
          activitiesPendingForget: false,
          mergedInto: 'p-surv',
        },
        {
          id: 'p-live',
          name: 'Active Alice',
          state: 'prospect',
          activitiesPendingForget: false,
          mergedInto: null,
        },
      ],
      personEmails: [{ id: 'e-stray', person: 'p-surv', address: 'secret@example.com' }],
      personPhones: [],
      personExternalIds: [],
      notes: [],
      consents: [],
      customerNumbers: [],
      deals: [],
      tasks: [],
      activities: [{ id: 'a-pending', person: 'p-surv', title: 'Pending call' }],
      organizations: [],
      readerGrants: [],
    }
    const deleted: Record<string, Row[]> = {
      notes: [{ id: 'n-trashed', person: 'p-surv', body: 'Trashed secret note' }],
      activities: [{ id: 'a-trashed', person: 'p-surv', title: 'Trashed call' }],
      people: [
        {
          id: 'p-half-dropped',
          name: '[Erased]',
          state: 'erased',
          erasedAt: '2026-06-09T09:00:00.000Z',
          activitiesPendingForget: false,
          mergedInto: null,
        },
      ],
    }
    const historyByRecord = new Map<string, Array<{ op: string; before?: Record<string, unknown>; after?: Record<string, unknown> }>>([
      [
        'people:p-surv',
        [
          { op: 'insert', after: { name: 'Secret Ada', primaryEmail: 'ada@secret.example', primaryPhone: '+49 30 111222' } },
          { op: 'update', before: { name: 'Secret Ada' }, after: { name: '[Erased]' } },
        ],
      ],
      [
        'people:p-merged',
        [{ op: 'insert', after: { name: 'Secret Ada Dup', primaryEmail: 'dup@secret.example' } }],
      ],
      ['people:p-half-dropped', [{ op: 'insert', after: { name: 'Half Dropped' } }]],
      ['notes:n-trashed', [{ op: 'insert', after: { body: 'Trashed secret note' } }]],
    ])

    const matches = (row: Row, where?: Record<string, unknown>) =>
      !where || Object.entries(where).every(([k, v]) => row[k] === v)

    const memCtx = {
      timers: { set: async () => undefined },
      db: {
        collection: (name: string) => ({
          list: async (q?: { where?: Record<string, unknown>; deleted?: boolean; offset?: number; limit?: number }) => {
            const source = q?.deleted ? (deleted[name] ?? []) : (live[name] ?? [])
            const filtered = source.filter((r) => matches(r, q?.where))
            const start = q?.offset ?? 0
            const end = q?.limit !== undefined ? start + q.limit : undefined
            return filtered.slice(start, end)
          },
          get: async (id: string) => {
            const rec = (live[name] ?? []).find((r) => r.id === id)
            return rec ? { ...rec } : null
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            const rec = (live[name] ?? []).find((r) => r.id === id)
            if (!rec) throw new Error(`${name}:${id} not found`)
            Object.assign(rec, patch)
            const key = `${name}:${id}`
            historyByRecord.set(key, [...(historyByRecord.get(key) ?? []), { op: 'update', after: patch }])
            return { ...rec }
          },
          delete: async (id: string) => {
            const list = live[name] ?? []
            const idx = list.findIndex((r) => r.id === id)
            if (idx < 0) return false
            if (name === 'people') {
              const restrictCols = ['personEmails', 'personPhones', 'personExternalIds', 'affiliations', 'consents']
              for (const c of restrictCols) {
                if ((live[c] ?? []).some((r) => r.person === id)) {
                  throw new Error(`restrict violation: ${c} still references ${id}`)
                }
              }
            }
            const [removed] = list.splice(idx, 1)
            deleted[name] = [...(deleted[name] ?? []), removed!]
            return true
          },
          purge: async (id: string) => {
            const list = deleted[name] ?? []
            const idx = list.findIndex((r) => r.id === id)
            if (idx < 0) throw new Error(`No deleted record ${name}:${id}`)
            if (name === 'people' && (live.people ?? []).some((p) => p.mergedInto === id)) {
              throw new Error(`mergedInto still references ${id}`)
            }
            list.splice(idx, 1)
            historyByRecord.delete(`${name}:${id}`)
            return 1
          },
          history: async (id: string) => historyByRecord.get(`${name}:${id}`) ?? [],
        }),
      },
    } as unknown as Ctx

    // Same day as erasure: safety net purges stray live/deleted dependents and pending activities,
    // purges the older half-dropped record from yesterday, but keeps today's erased people for 1 day.
    const sameDay = await runDaily(memCtx, '2026-06-10')
    expect(sameDay.forgottenActivities).toBe(2)
    expect(sameDay.purgedPeople).toBe(1)
    expect(live.personEmails).toEqual([])
    expect(deleted.notes).toEqual([])
    expect(deleted.activities).toEqual([])
    expect(live.people!.map((p) => p.id)).toEqual(['p-surv', 'p-merged', 'p-live'])
    expect(live.people!.find((p) => p.id === 'p-surv')?.activitiesPendingForget).toBe(false)

    // If activities are still pending on the next day, do NOT purge the person yet.
    const survRow = live.people!.find((p) => p.id === 'p-surv')!
    survRow.activitiesPendingForget = true
    live.activities = Array.from({ length: 55 }, (_, i) => ({ id: `a-batch-${i}`, person: 'p-surv', title: `Call ${i}` }))
    const stillPending = await runDaily(memCtx, '2026-06-11')
    expect(stillPending.forgottenActivities).toBe(50)
    // p-merged has no pending activities so it drops; p-surv stays until its remaining 5 activities finish.
    expect(live.people!.map((p) => p.id)).toEqual(['p-surv', 'p-live'])
    expect(survRow.activitiesPendingForget).toBe(true)

    // Next run finishes the last 5 activities and purges p-surv along with its entire history.
    const nextDay = await runDaily(memCtx, '2026-06-11')
    expect(nextDay.forgottenActivities).toBe(5)
    expect(nextDay.purgedPeople).toBe(1)
    expect(live.people!.map((p) => p.id)).toEqual(['p-live'])
    expect(deleted.people).toEqual([])

    const survHistory = await memCtx.db.collection('people').history('p-surv')
    const mergedHistory = await memCtx.db.collection('people').history('p-merged')
    expect(survHistory).toEqual([])
    expect(mergedHistory).toEqual([])
    expect(JSON.stringify(survHistory)).not.toContain('Secret Ada')
    expect(JSON.stringify(mergedHistory)).not.toContain('Secret Ada')
  })

  it('deduplicates shared emails cleanly when merging two people who hold the same address', async () => {
    const shared = emailOf('merge-shared')
    const pTarget = await admin.action<{ id: string }>('upsertPerson', { name: 'Merge Target', email: shared })
    const pSource = await admin.action<{ id: string }>('upsertPerson', { name: 'Merge Source', address: 'Bergstr. 5, 80331 München' })
    await admin.action('addPersonEmail', { person: pSource.id, email: shared, primary: true })

    await admin.action('mergePeople', { source: pSource.id, target: pTarget.id })

    const targetEmails = await admin.collection('personEmails').list({ where: { person: pTarget.id } })
    expect(targetEmails.map((e) => e.address)).toEqual([shared])
    expect(await admin.collection('personEmails').list({ where: { person: pSource.id } })).toEqual([])
    expect((await admin.collection('people').get(pTarget.id))?.address).toBe('Bergstr. 5, 80331 München')
    expect(await admin.action('matchPerson', { email: shared })).toEqual({ id: pTarget.id, matchedBy: 'email' })
  })
})
