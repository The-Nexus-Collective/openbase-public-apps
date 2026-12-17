import { describe, expect, it } from 'vitest'
import { inEffect } from '../shared/dates'
import { recordDealHistory } from '../server/deals'
import type { Ctx, Rec } from '../server/model'
import { admin, domainOf, emailOf, isoDay, member, unique } from './helpers'

describe('pipelines, stages, deals, history and organization lifecycle', () => {
  it('[S9] seeds default pipeline with 4-language labels and lets admins create custom pipelines and stages and delete empty stages', async () => {
    const listed = await admin.action<{
      pipelines: Array<{ key: string; isDefault: boolean; labels: Record<string, string> }>
      stages: Array<{ pipeline: string; key: string; kind: string; labels: Record<string, string> }>
    }>('listPipelines', {})
    const sales = listed.pipelines.find((p) => p.key === 'sales')
    expect(sales).toBeDefined()
    expect(sales?.labels).toMatchObject({ en: 'Sales', de: 'Vertrieb', pl: 'Sprzedaż', nb: 'Salg' })
    expect(listed.stages.filter((s) => s.pipeline === 'sales').map((s) => s.key)).toEqual(['new', 'quoted', 'won', 'lost'])

    const pipeKey = `renew_${unique('p').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18)}`
    await admin.action('savePipeline', {
      key: pipeKey,
      labels: { en: 'Renewals', de: 'Verlängerungen', pl: 'Odnowienia', nb: 'Fornyelser' },
    })
    await admin.action('saveStage', {
      pipeline: pipeKey,
      key: 'review',
      sortOrder: 10,
      probability: 60,
      kind: 'open',
      labels: { en: 'Review', de: 'Prüfung', pl: 'Przegląd', nb: 'Gjennomgang' },
    })
    await admin.action('saveStage', {
      pipeline: pipeKey,
      key: 'temp_stage',
      sortOrder: 20,
      probability: 70,
      kind: 'open',
      labels: { en: 'Temp', de: 'Temp', pl: 'Temp', nb: 'Temp' },
    })
    const deleted = await admin.action<{ deleted: boolean }>('deleteStage', { pipeline: pipeKey, key: 'temp_stage' })
    expect(deleted.deleted).toBe(true)
  })

  it('[S10] refuses non-admin pipeline/stage changes and refuses deleting a stage that still holds a deal', async () => {
    const pipeKey = `b2c_${unique('p').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18)}`
    await expect(
      member.action('savePipeline', {
        key: pipeKey,
        labels: { en: 'No', de: 'Nein', pl: 'Nie', nb: 'Nei' },
      }),
    ).rejects.toMatchObject({ status: 403 })

    await admin.action('savePipeline', {
      key: pipeKey,
      labels: { en: 'B2C', de: 'B2C', pl: 'B2C', nb: 'B2C' },
    })
    await expect(
      member.action('saveStage', {
        pipeline: pipeKey,
        key: 'enquiry',
        sortOrder: 10,
        probability: 20,
        kind: 'open',
        labels: { en: 'Enquiry', de: 'Anfrage', pl: 'Zapytanie', nb: 'Forespørsel' },
      }),
    ).rejects.toMatchObject({ status: 403 })

    await admin.action('saveStage', {
      pipeline: pipeKey,
      key: 'enquiry',
      sortOrder: 10,
      probability: 20,
      kind: 'open',
      labels: { en: 'Enquiry', de: 'Anfrage', pl: 'Zapytanie', nb: 'Forespørsel' },
    })
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'B2C Buyer' })
    await admin.action('openDeal', { title: 'B2C Order', person: person.id, pipeline: pipeKey, stage: 'enquiry' })

    await expect(admin.action('deleteStage', { pipeline: pipeKey, key: 'enquiry' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S11] opens, moves, loses with reason, reopens, and wins deals, promoting organization to customer', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'WinCorp', domain: domainOf('wincorp') })
    expect((await admin.collection('organizations').get(org.id))?.state).toBe('prospect')

    const opened = await admin.action<{ id: string; pipeline: string; stage: string }>('openDeal', {
      title: 'Annual Plan',
      organization: org.id,
      amount: 120000,
      currency: 'EUR',
    })
    expect(opened.pipeline).toBe('sales')
    expect(opened.stage).toBe('new')

    const movedQuoted = await admin.action<{ state: string }>('moveDeal', { deal: opened.id, stage: 'quoted' })
    expect(movedQuoted.state).toBe('open')

    // Lose with reason -> state `lost` (transition `lose`)
    const lost = await admin.action<{ state: string }>('moveDeal', {
      deal: opened.id,
      stage: 'lost',
      lostReason: 'Budget frozen for Q1',
    })
    expect(lost.state).toBe('lost')

    // Reopen -> state `open` (transition `reopen`)
    const reopened = await admin.action<{ state: string }>('moveDeal', { deal: opened.id, stage: 'quoted' })
    expect(reopened.state).toBe('open')

    // Win -> state `won` (transition `win`) and org enters `customer` (transition `becomeCustomer`)
    const won = await admin.action<{ state: string }>('moveDeal', { deal: opened.id, stage: 'won' })
    expect(won.state).toBe('won')
    expect((await admin.collection('organizations').get(org.id))?.state).toBe('customer')
  })

  it('[S12] refuses deal without party, unpaired amount/currency, mismatched pipeline+stage, or lost without lostReason', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'CheckCorp', domain: domainOf('checkcorp') })

    await expect(admin.action('openDeal', { title: 'Orphan Deal' })).rejects.toMatchObject({ status: 400 })
    await expect(admin.action('openDeal', { title: 'No Currency', organization: org.id, amount: 5000 })).rejects.toMatchObject({ status: 400 })
    await expect(admin.action('openDeal', { title: 'No Amount', organization: org.id, currency: 'EUR' })).rejects.toMatchObject({ status: 400 })
    await expect(
      admin.action('openDeal', { title: 'Bad Stage', organization: org.id, pipeline: 'sales', stage: 'nonexistent' }),
    ).rejects.toMatchObject({ status: 400 })

    const deal = await admin.action<{ id: string }>('openDeal', { title: 'Valid Deal', organization: org.id })
    await expect(admin.action('moveDeal', { deal: deal.id, stage: 'lost' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S13] CRM admin marks an organization former and returns it to prospect', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'FormerCorp', domain: domainOf('formercorp') })
    const deal = await admin.action<{ id: string }>('openDeal', { title: 'Initial', organization: org.id })
    await admin.action('moveDeal', { deal: deal.id, stage: 'won' })
    expect((await admin.collection('organizations').get(org.id))?.state).toBe('customer')

    // Transition `markFormer`
    const former = await admin.action<{ state: string }>('markOrganizationFormer', { organization: org.id })
    expect(former.state).toBe('former')

    // Transition `reopenProspect`
    const back = await admin.action<{ state: string }>('reactivateOrganization', { organization: org.id })
    expect(back.state).toBe('prospect')
  })

  it('[S14] regular member is refused running deal and organization lifecycle transitions', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'GuardCorp', domain: domainOf('guardcorp') })
    const deal = await admin.action<{ id: string }>('openDeal', { title: 'Guarded Deal', organization: org.id })

    await expect(member.collection('organizations').transition(org.id, 'becomeCustomer')).rejects.toMatchObject({ status: 403 })
    await expect(member.action('markOrganizationFormer', { organization: org.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('organizations').transition(org.id, 'markFormer')).rejects.toMatchObject({ status: 403 })
    await expect(member.action('reactivateOrganization', { organization: org.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('organizations').transition(org.id, 'reopenProspect')).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('deals').transition(deal.id, 'win')).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('deals').transition(deal.id, 'lose')).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('deals').transition(deal.id, 'reopen')).rejects.toMatchObject({ status: 403 })
  })

  it('[S15] dealHistory returns dated stage and amount snapshots on a past day', async () => {
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'History Hannah', email: emailOf('hannah') })
    const today = isoDay(0)
    const deal = await admin.action<{ id: string }>('openDeal', {
      title: 'Multi-day Deal',
      person: person.id,
      amount: 100000,
      currency: 'EUR',
    })

    await admin.action('moveDeal', {
      deal: deal.id,
      stage: 'quoted',
      amount: 250000,
      currency: 'EUR',
    })

    const liveHist = await admin.action<{
      entries: Array<{ stage: string; amount: number | null; validFrom: string; validTo: string | null }>
      asOf?: { stage: string; amount: number | null }
    }>('dealHistory', { deal: deal.id, on: today })
    expect(liveHist.entries.length).toBeGreaterThanOrEqual(1)
    expect(liveHist.asOf).toMatchObject({ stage: 'quoted', amount: 250000 })

    // Verify multi-day history slicing across distinct past dates via recordDealHistory + inEffect.
    const histRows: Array<Rec<'dealHistory'>> = []
    const memCtx = {
      db: {
        collection: () => ({
          list: async (q?: { offset?: number }) => (q?.offset ? [] : [...histRows]),
          insert: async (data: Record<string, unknown>) => {
            const row = { id: `h-${histRows.length + 1}`, ...data } as unknown as Rec<'dealHistory'>
            histRows.push(row)
            return row
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            const row = histRows.find((r) => r.id === id)!
            Object.assign(row, patch)
            return row
          },
        }),
      },
    } as unknown as Ctx

    const d1 = { id: 'd1', pipeline: 'sales', stage: 'new', owner: null, amount: 100000, currency: 'EUR' } as unknown as Rec<'deals'>
    const d5 = { id: 'd1', pipeline: 'sales', stage: 'quoted', owner: null, amount: 250000, currency: 'EUR' } as unknown as Rec<'deals'>
    await recordDealHistory(memCtx, d1, '2026-06-01')
    await recordDealHistory(memCtx, d5, '2026-06-05')

    expect(histRows).toHaveLength(2)
    expect(inEffect(histRows, '2026-06-03')).toMatchObject({ stage: 'new', amount: 100000 })
    expect(inEffect(histRows, '2026-06-05')).toMatchObject({ stage: 'quoted', amount: 250000 })
  })

  it('[S29] drives person and organization lifecycle on won/reopen deals and supports single/bulk former and reactivate', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'ReopenOrg', domain: domainOf('reopenorg') })
    const b2c = await admin.action<{ id: string }>('upsertPerson', { name: 'B2C Buyer One' })
    const b2c2 = await admin.action<{ id: string }>('upsertPerson', { name: 'B2C Buyer Two' })
    const org2 = await admin.action<{ id: string }>('upsertOrganization', { name: 'BulkOrg', domain: domainOf('bulkorg') })

    expect((await admin.collection('people').get(b2c.id))?.state).toBe('prospect')

    // Win deal naming both org and person -> both become `customer` (transition `becomeCustomer`)
    const deal1 = await admin.action<{ id: string }>('openDeal', { title: 'Joint Deal', organization: org.id, person: b2c.id })
    await admin.action('moveDeal', { deal: deal1.id, stage: 'won' })
    const orgAfterWin = await admin.collection('organizations').get(org.id)
    const b2cAfterWin = await admin.collection('people').get(b2c.id)
    expect(orgAfterWin?.state).toBe('customer')
    expect(b2cAfterWin?.state).toBe('customer')
    const orgCn = orgAfterWin?.customerNumber
    const b2cCn = b2cAfterWin?.customerNumber
    expect(orgCn).toMatch(/^\d+$/)
    expect(b2cCn).toMatch(/^\d+$/)

    // Reopening the ONLY won deal does NOT automatically demote org or person: customer stays customer until explicitly changed.
    await admin.action('moveDeal', { deal: deal1.id, stage: 'quoted' })
    expect(await admin.collection('organizations').get(org.id)).toMatchObject({ state: 'customer', customerNumber: orgCn })
    expect(await admin.collection('people').get(b2c.id)).toMatchObject({ state: 'customer', customerNumber: b2cCn })

    // Moving the won deal to lost also does NOT demote parties.
    await admin.action('moveDeal', { deal: deal1.id, stage: 'lost', lostReason: 'Cancelled after delivery' })
    expect(await admin.collection('organizations').get(org.id)).toMatchObject({ state: 'customer', customerNumber: orgCn })
    expect(await admin.collection('people').get(b2c.id)).toMatchObject({ state: 'customer', customerNumber: b2cCn })

    // Manual customer/prospect transitions work without any deal and preserve customerNumber.
    await admin.action('revertOrganizationToProspect', { organization: org.id })
    expect(await admin.collection('organizations').get(org.id)).toMatchObject({ state: 'prospect', customerNumber: orgCn })
    await admin.action('markOrganizationCustomer', { organization: org.id })
    expect(await admin.collection('organizations').get(org.id)).toMatchObject({ state: 'customer', customerNumber: orgCn })

    await admin.action('revertPersonToProspect', { person: b2c.id })
    expect(await admin.collection('people').get(b2c.id)).toMatchObject({ state: 'prospect', customerNumber: b2cCn })
    await admin.action('markPersonCustomer', { person: b2c.id })
    expect(await admin.collection('people').get(b2c.id)).toMatchObject({ state: 'customer', customerNumber: b2cCn })

    // Marking a fresh prospect private person as customer directly without a deal issues a customerNumber.
    const directCustomer = await admin.action<{ id: string }>('upsertPerson', { name: 'Direct Private Customer' })
    const markedDirect = await admin.action<{ state: string; customerNumber: string | null }>('markPersonCustomer', { person: directCustomer.id })
    expect(markedDirect.state).toBe('customer')
    expect(markedDirect.customerNumber).toMatch(/^\d+$/)

    // Single markPersonFormer + reactivatePerson (transitions `markFormer`, `reopenProspect`), customerNumber never cleared
    const formerB2c = await admin.action<{ state: string; customerNumber: string }>('markPersonFormer', { person: b2c.id })
    expect(formerB2c).toMatchObject({ state: 'former', customerNumber: b2cCn })
    const reactivated = await admin.action<{ state: string; customerNumber: string }>('reactivatePerson', { person: b2c.id })
    expect(reactivated).toMatchObject({ state: 'prospect', customerNumber: b2cCn })

    // Bulk markPersonFormer and bulk markOrganizationFormer
    const bulkPeople = await admin.action<{ updated: string[]; skipped: string[] }>('markPersonFormer', { people: [b2c.id, b2c2.id] })
    expect(bulkPeople.updated.sort()).toEqual([b2c.id, b2c2.id].sort())
    expect((await admin.collection('people').get(b2c2.id))?.state).toBe('former')

    const bulkOrgs = await admin.action<{ updated: string[]; skipped: string[] }>('markOrganizationFormer', { organizations: [org.id, org2.id] })
    expect(bulkOrgs.updated.sort()).toEqual([org.id, org2.id].sort())
    expect((await admin.collection('organizations').get(org.id))?.customerNumber).toBe(orgCn)
  })

  it('[S30] refuses non-admin member running person and organization lifecycle transitions and former/reactivate actions', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'GuardOrg2', domain: domainOf('guardorg2') })
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'Guard Person' })

    await expect(member.action('markPersonCustomer', { person: person.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('revertPersonToProspect', { person: person.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('markOrganizationCustomer', { organization: org.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('revertOrganizationToProspect', { organization: org.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('markPersonFormer', { person: person.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('reactivatePerson', { person: person.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('organizations').transition(org.id, 'revertToProspect')).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('people').transition(person.id, 'becomeCustomer')).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('people').transition(person.id, 'revertToProspect')).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('people').transition(person.id, 'markFormer')).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('people').transition(person.id, 'reopenProspect')).rejects.toMatchObject({ status: 403 })
  })

  it('[S31] issues unique sequential workspace-wide customer numbers to orgs and private people (even with an affiliation), never to business contacts', async () => {
    // Raise counter start to a clean high range so sequence assertions are deterministic regardless of earlier tests.
    await admin.action('setCustomerNumberStart', { start: 50000 })

    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'NumOrg', domain: domainOf('numorg') })
    const b2c = await admin.action<{ id: string }>('upsertPerson', { name: 'B2C Numbered' })
    const privateWithAff = await admin.action<{ id: string }>('upsertPerson', { name: 'Private With Employer', kind: 'private' })
    await admin.action('linkAffiliation', { person: privateWithAff.id, organization: org.id, title: 'Engineer', primary: true })
    const b2b = await admin.action<{ id: string }>('upsertPerson', { name: 'B2B Unnumbered', kind: 'business' })
    await admin.action('linkAffiliation', { person: b2b.id, organization: org.id, title: 'Buyer', primary: true })

    // Org wins -> 50000
    await admin.action('openDeal', { title: 'Org Win', organization: org.id, stage: 'won' })
    const orgRec = await admin.collection('organizations').get(org.id)
    expect(orgRec?.customerNumber).toBe('50000')

    // Private person without org wins -> 50001
    await admin.action('openDeal', { title: 'B2C Win', person: b2c.id, stage: 'won' })
    const b2cRec = await admin.collection('people').get(b2c.id)
    expect(b2cRec?.customerNumber).toBe('50001')

    // Private person WITH an active affiliation becomes customer -> STILL gets 50002!
    await admin.action('markPersonCustomer', { person: privateWithAff.id })
    const privAffRec = await admin.collection('people').get(privateWithAff.id)
    expect(privAffRec?.state).toBe('customer')
    expect(privAffRec?.organization).toBe(org.id)
    expect(privAffRec?.customerNumber).toBe('50002')

    // Business person wins -> becomes customer, gets NO customerNumber
    await admin.action('openDeal', { title: 'B2B Person Win', person: b2b.id, stage: 'won' })
    const b2bRec = await admin.collection('people').get(b2b.id)
    expect(b2bRec?.state).toBe('customer')
    expect(b2bRec?.customerNumber ?? null).toBeNull()

    // Second won deal on org does not allocate a new number; former keeps it
    await admin.action('openDeal', { title: 'Org Win 2', organization: org.id, stage: 'won' })
    await admin.action('markOrganizationFormer', { organization: org.id })
    expect((await admin.collection('organizations').get(org.id))?.customerNumber).toBe('50000')

    // Admin edits customerNumber on org -> updated, and old number 50000 stays reserved (never reused)
    await admin.action('updateOrganization', { organization: org.id, customerNumber: '50003' })
    expect((await admin.collection('organizations').get(org.id))?.customerNumber).toBe('50003')

    // Next auto-issued number skips occupied 50003 -> assigns 50004!
    const orgNext = await admin.action<{ id: string }>('upsertOrganization', { name: 'SkipOrg', domain: domainOf('skiporg') })
    await admin.action('openDeal', { title: 'Skip Win', organization: orgNext.id, stage: 'won' })
    expect((await admin.collection('organizations').get(orgNext.id))?.customerNumber).toBe('50004')

    // Admin can also edit customerNumber on a person
    await admin.action('updatePerson', { person: b2c.id, customerNumber: '60001' })
    expect((await admin.collection('people').get(b2c.id))?.customerNumber).toBe('60001')
  })

  it('[S32] enforces customer number uniqueness across orgs and people, digits-only format, and admin-only editing', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'UniqCnOrg', domain: domainOf('uniqcnorg') })
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'UniqCnPerson' })
    const taken = `770${Math.floor(10000 + Math.random() * 80000)}`
    await admin.action('updateOrganization', { organization: org.id, customerNumber: taken })

    // Duplicate across organizations and people -> 409 conflict
    await expect(admin.action('updatePerson', { person: person.id, customerNumber: taken })).rejects.toMatchObject({ status: 409 })

    // Non-digits -> 400 invalid
    await expect(admin.action('updateOrganization', { organization: org.id, customerNumber: 'CUST-123' })).rejects.toMatchObject({ status: 400 })
    await expect(admin.action('updatePerson', { person: person.id, customerNumber: 'abc' })).rejects.toMatchObject({ status: 400 })

    // Non-admin cannot set start or edit customerNumber -> 403 forbidden
    await expect(member.action('setCustomerNumberStart', { start: 90000 })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('updateOrganization', { organization: org.id, customerNumber: '7799999' })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('updatePerson', { person: person.id, customerNumber: '7799998' })).rejects.toMatchObject({ status: 403 })
  })
})

describe('member-initiated deal integrations', () => {
  it('creates a secondary pipeline once and refuses conflicting stage definitions', async () => {
    const labels = { en: 'Intake', de: 'Eingang', pl: 'Zgłoszenia', nb: 'Inntak' }
    const input = { key: 'intake', labels, stages: [{ key: 'received', kind: 'open', labels }] }
    await expect(member.action('ensurePipeline', input)).rejects.toBeTruthy()
    await admin.action('ensurePipeline', input)
    await admin.action('ensurePipeline', input)
    await expect(admin.action('ensurePipeline', { ...input, stages: [{ ...input.stages[0], kind: 'won' }] })).rejects.toBeTruthy()
    const rows = await admin.collection('pipelines').list({ where: { key: input.key } })
    expect(rows).toMatchObject([{ isDefault: false }])
  })

  it('assigns the follow-up to the editor of the linked deal', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: unique('Example') })
    const deal = await admin.action<{ id: string }>('openDeal', { title: 'Call', organization: org.id })
    const input = { title: 'Call back', deal: deal.id, dueDate: isoDay() }
    await expect(member.action('dealFollowUp', input)).rejects.toBeTruthy()
    expect(await admin.action('dealFollowUp', input)).toEqual({ created: true })
    expect(await admin.collection('tasks').list({ where: { deal: deal.id } })).toMatchObject([{ organization: org.id, title: input.title }])
  })
})
