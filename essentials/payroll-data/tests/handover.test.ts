import { createTestClient, fakeHolder, TEST_APPS } from '@openbase/app-sdk/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { as, entities, hr, people, settle } from './helpers'

/** HR Onboarding, or any app, calling as itself (payroll-proposal@1). */
const caller = createTestClient(app, { app: 'caller' })
const CALLER = TEST_APPS.caller

type Area = { area: string; values: Record<string, unknown> }
type Field = { area: string; key: string; kind: string; required: boolean; check: string | null; labels: Record<string, string>; options: ({ value: string } & Record<string, string>)[]; when?: { field: string; is: string[] } }

let hire: string
let polishHire: string
let other: string
let guestHire: string
beforeAll(async () => {
  const { de, pl } = await entities()
  await fakeHolder('working-time@1', { records: [] })
  const [hanna, piotr, sam, greta] = (
    await fakeHolder('employee@1', {
      records: [
        { id: crypto.randomUUID(), firstName: 'Hanna', lastName: 'Hire', account: people.employee.id },
        { id: crypto.randomUUID(), firstName: 'Piotr', lastName: 'Nowy', account: people.member.id },
        { id: crypto.randomUUID(), firstName: 'Sam', lastName: 'Someone', account: people.colleague.id },
        // Before the start a new hire is a guest: HR Core names the guest, the account comes later (OPEN-245).
        { id: crypto.randomUUID(), firstName: 'Greta', lastName: 'Guest', accountGuest: people.guest.id },
      ],
    })
  ).refs as [string, string, string, string]
  ;[hire, polishHire, other, guestHire] = (
    await fakeHolder('employment@1', {
      records: [
        { id: crypto.randomUUID(), employee: hanna, legalEntity: de, startDate: '2027-01-01', personnelNumber: '7001', relationship: 'employee' },
        { id: crypto.randomUUID(), employee: piotr, legalEntity: pl, startDate: '2027-01-01', personnelNumber: '7002', relationship: 'employee' },
        { id: crypto.randomUUID(), employee: sam, legalEntity: de, startDate: '2020-01-01', personnelNumber: '7003', relationship: 'employee' },
        { id: crypto.randomUUID(), employee: greta, legalEntity: de, startDate: '2027-02-01', personnelNumber: '7004', relationship: 'employee' },
      ],
    })
  ).refs as [string, string, string, string]
  // No Approvals app: payroll confirms in Payroll data.
  await (await fakeHolder('approval@1', { records: [] })).remove()
})

afterAll(async () => {
  await hr.action('allowProposer', { app: CALLER.id, allowed: false })
})

const proposal = async (id: string) => (await hr.collection('proposals').get(id)) as { state: string; person: string; changes: Record<string, unknown>; approval?: string | null }
const tax = async (employment: string) => ((await hr.action<{ data: { areas: Area[] } }>('masterData', { employment, on: '2027-01-02' })).data.areas.find((a) => a.area === 'tax')?.values ?? {}) as Record<string, unknown>

describe('another app hands in payroll data for a person (payroll-proposal@1, OPEN-245)', () => {
  it('[S84] only an app a payroll admin named, only for the person the employment belongs to, checked, and nothing applies before payroll confirms', async () => {
    const taxId = { employment: hire, person: people.employee.id, area: 'tax', validFrom: '2027-01-01', changes: { taxId: '86095742719', employer: 'main' }, language: 'de' }
    await expect(caller.action('proposeFor', taxId)).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('allowProposer', { app: CALLER.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('allowProposer', { app: 'no-such-app', allowed: true })).rejects.toMatchObject({ status: 404 })
    expect(await hr.action('allowProposer', { app: CALLER.id, allowed: true })).toEqual({ apps: [CALLER.id] })
    expect((await hr.action<{ items: { id: string; allowed: boolean }[] }>('proposerApps', {})).items).toEqual(expect.arrayContaining([expect.objectContaining({ id: CALLER.id, allowed: true })]))
    // A list of its own: being named here opens neither the exit nor the facts.
    expect((await hr.action<{ items: { id: string; allowed: boolean }[] }>('exitReaderApps', {})).items.find((a) => a.id === CALLER.id)?.allowed ?? false).toBe(false)

    // Never for someone else: the person must be the employment's, whatever the app's caller typed.
    await expect(caller.action('proposeFor', { ...taxId, person: people.colleague.id })).rejects.toMatchObject({ status: 403 })
    await expect(caller.action('proposeFor', { ...taxId, employment: other })).rejects.toMatchObject({ status: 403 })
    // Checked as the country keeps it: the tax ID's check digit, the IBAN, fields only HR enters, the payroll category.
    await expect(caller.action('proposeFor', { ...taxId, changes: { taxId: '86095742718' } })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('taxId')] })
    await expect(caller.action('proposeFor', { ...taxId, area: 'bank', changes: { iban: 'DE00 0000 0000' } })).rejects.toMatchObject({ status: 400 })
    await expect(caller.action('proposeFor', { ...taxId, area: 'insurance', changes: { personGroup: '109' } })).rejects.toMatchObject({ status: 400, issues: ['personGroup: only HR enters it'] })
    await expect(caller.action('proposeFor', { ...taxId, area: 'category', changes: { category: 'de.regular' } })).rejects.toMatchObject({ status: 400 })

    const handed = await caller.action<{ id: string; state: string }>('proposeFor', taxId)
    const bank = await caller.action<{ id: string; state: string }>('proposeFor', { ...taxId, area: 'bank', changes: { iban: 'DE89 3704 0044 0532 0130 00' } })
    await settle()
    expect(handed.state).toBe('open')
    expect(await proposal(handed.id)).toMatchObject({ state: 'open', person: people.employee.id, changes: { taxId: '86095742719', employer: 'main' } })
    // Nothing applied yet: it waits as the person's own proposal.
    expect(await tax(hire)).toEqual({})
    const mine = (await as('employee').action<{ items: { proposals: { id: string }[] }[] }>('myPayrollData', {})).items.flatMap((i) => i.proposals.map((p) => p.id))
    expect(mine).toEqual(expect.arrayContaining([handed.id, bank.id]))
    // Nobody confirms their own change; payroll does.
    await expect(as('employee').action('decideProposal', { proposal: handed.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('decideProposal', { proposal: handed.id, decision: 'approve' })).toMatchObject({ state: 'applied' })
    expect(await tax(hire)).toMatchObject({ taxId: '86095742719', employer: 'main' })
    expect(await hr.action('decideProposal', { proposal: bank.id, decision: 'decline', note: 'Not the person’s account' })).toMatchObject({ state: 'declined' })

    // Poland: the bank account and family members with a PESEL whose check digit fits.
    const pl = { employment: polishHire, person: people.member.id, validFrom: '2027-01-01', language: 'pl' }
    await expect(caller.action('proposeFor', { ...pl, area: 'family', changes: { members: [{ relation: 'child', name: 'Ola', birthDate: '2019-02-03', nationalId: '19220312345' }] } })).rejects.toMatchObject({ status: 400 })
    expect(await caller.action('proposeFor', { ...pl, area: 'family', changes: { members: [{ relation: 'child', name: 'Ola', birthDate: '2019-02-03', nationalId: '19220312341' }] } })).toMatchObject({ state: 'open' })
    expect(await caller.action('proposeFor', { ...pl, area: 'bank', changes: { iban: 'PL61109010140000071219812874' } })).toMatchObject({ state: 'open' })
    await settle()

    // A new hire who is still a guest: the guest HR Core names stands for the person until the account is linked.
    const guest = { employment: guestHire, person: people.guest.id, area: 'bank', validFrom: '2027-02-01', changes: { iban: 'DE89 3704 0044 0532 0130 00' }, language: 'de' }
    const fromGuest = await caller.action<{ id: string; state: string }>('proposeFor', guest)
    expect(await proposal(fromGuest.id)).toMatchObject({ state: 'open', person: people.guest.id })
    await expect(caller.action('proposeFor', { ...guest, person: people.employee.id })).rejects.toMatchObject({ status: 403 })
    // A guest's id does not open someone else's employment either.
    await expect(caller.action('proposeFor', { ...taxId, person: people.guest.id })).rejects.toMatchObject({ status: 403 })
    await settle()

    // Taken back, the app may hand in nothing more.
    await hr.action('allowProposer', { app: CALLER.id, allowed: false })
    await expect(caller.action('proposeFor', taxId)).rejects.toMatchObject({ status: 403 })
  })

  it('[S85] the app reads which fields the person may hand in, with labels and options in every language, never a value', async () => {
    await hr.action('allowProposer', { app: CALLER.id, allowed: false })
    await expect(caller.action('proposalFields', { employment: hire })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowProposer', { app: CALLER.id, allowed: true })
    const de = await caller.action<{ country: string; areas: { area: string; labels: Record<string, string> }[]; fields: Field[] }>('proposalFields', { employment: hire })
    expect(de.country).toBe('DE')
    expect(de.areas.map((a) => a.area)).toEqual(['tax', 'insurance', 'bank', 'family'])
    expect(Object.keys(de.areas[0]!.labels).sort()).toEqual(['de', 'en', 'nb', 'pl'])
    expect(de.fields.find((f) => f.key === 'taxId')).toMatchObject({ area: 'tax', kind: 'text', required: true, check: 'de-tax-id' })
    expect(de.fields.find((f) => f.key === 'iban')).toMatchObject({ area: 'bank', check: 'iban' })
    // Only what the person may propose: the person group is HR's.
    expect(de.fields.some((f) => f.key === 'personGroup')).toBe(false)
    const insurer = de.fields.find((f) => f.key === 'insurerName')!
    expect(insurer.when).toEqual({ field: 'insuranceKind', is: ['statutory'] })
    const kind = de.fields.find((f) => f.key === 'insuranceKind')!
    expect(kind.options.map((o) => o.value)).toEqual(['statutory', 'private', 'other'])
    // Every label is a word in each language, never a string key.
    for (const f of de.fields) for (const l of ['en', 'de', 'pl', 'nb']) expect(f.labels[l]).toMatch(/^(?!field_)./)
    for (const o of kind.options) for (const l of ['en', 'de', 'pl', 'nb']) expect(o[l]).toMatch(/^(?!option_)./)
    expect(JSON.stringify(de)).not.toContain('86095742719')
    const pl = await caller.action<{ country: string; fields: Field[] }>('proposalFields', { employment: polishHire })
    expect(pl.country).toBe('PL')
    expect(pl.fields.find((f) => f.key === 'taxOffice')).toMatchObject({ check: 'pl-tax-office' })
    expect(pl.fields.find((f) => f.key === 'members')?.options.map((o) => o.value)).toEqual(expect.arrayContaining(['child', 'spouse']))
    // The person reads their own; someone else's not.
    expect((await as('employee').action<{ country: string }>('proposalFields', { employment: hire })).country).toBe('DE')
    await expect(as('employee').action('proposalFields', { employment: other })).rejects.toMatchObject({ status: expect.any(Number) })
  })
})
