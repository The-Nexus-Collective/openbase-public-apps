import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { UPKEEP_MS, as, hire, hr, personOf, settle, unique, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

describe('facts for the country packs (O18)', () => {
  it('[S256] a legal entity says whether it is in a § 2a SchwarzArbG sector and has a works council, shared through legal-entity@1', async () => {
    expect(CONTRACTS['legal-entity@1'].fields.undeclaredWorkSector).toEqual({ type: 'boolean' })
    expect(CONTRACTS['legal-entity@1'].fields.worksCouncil).toEqual({ type: 'boolean' })
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Bau GmbH'), country: 'DE', undeclaredWorkSector: true, worksCouncil: true })
    expect(await hr.collection('legalEntities').get(entity.id)).toMatchObject({ undeclaredWorkSector: true, worksCouncil: true })
    await hr.action('saveLegalEntity', { legalEntity: entity.id, worksCouncil: false })
    expect(await hr.collection('legalEntities').get(entity.id)).toMatchObject({ undeclaredWorkSector: true, worksCouncil: false })
    await expect(as('member').action('saveLegalEntity', { legalEntity: entity.id, worksCouncil: true })).rejects.toMatchObject({ status: 403 })
  })

  it('[S256][S257] work permit and severe disability as yes or no: the permit for apps HR lets read people, the disability only for HR', async () => {
    const caller = createTestClient(app, { app: 'caller' })
    const boss = await personOf('manager')
    const [made, plain] = await Promise.all([
      hireNow({ firstName: 'Ali', lastName: unique('Erlaubnis'), manager: boss.employee, startDate: '2026-01-01' }),
      hireNow({ firstName: 'Bea', lastName: unique('Ohne'), startDate: '2026-01-01' }),
    ])
    await settle()
    await hr.action('savePersonalDetails', { employee: made.employee, workPermit: 'Blue Card', workPermitValidUntil: '2026-12-31', disabilityDegree: 40, disabilityEqualStatus: true, disabilityValidUntil: '2027-06-30' })
    await settle()
    expect(await hr.action('workPermitOn', { employment: made.id, on: '2026-12-31' })).toEqual({ employment: made.id, on: '2026-12-31', needed: true, valid: true })
    expect(await hr.action('workPermitOn', { employment: made.id, on: '2027-01-01' })).toMatchObject({ needed: true, valid: false })
    expect(await hr.action('workPermitOn', { employment: plain.id, on: '2027-01-01' })).toMatchObject({ needed: false, valid: null })
    expect(await hr.action('severeDisabilityOn', { employment: made.id, on: '2027-06-30' })).toEqual({ employment: made.id, on: '2027-06-30', severe: true })
    expect(await hr.action('severeDisabilityOn', { employment: made.id, on: '2027-07-01' })).toMatchObject({ severe: false })
    expect(await hr.action('severeDisabilityOn', { employment: plain.id, on: '2027-01-01' })).toMatchObject({ severe: false })
    expect(await status(as('manager').action('workPermitOn', { employment: made.id, on: '2027-01-01' }))).toBe(403)
    expect(await status(as('manager').action('severeDisabilityOn', { employment: made.id, on: '2027-01-01' }))).toBe(403)
    expect(await status(caller.action('workPermitOn', { employment: made.id, on: '2027-01-01' }))).toBe(403)
    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      const answer = await caller.action<Record<string, unknown>>('workPermitOn', { employment: made.id, on: '2026-06-01' })
      expect(answer).toMatchObject({ needed: true, valid: true })
      expect(JSON.stringify(answer)).not.toContain('Blue Card')
      expect(await status(caller.action('severeDisabilityOn', { employment: made.id, on: '2027-01-01' }))).toBe(403)
    } finally {
      await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
  }, UPKEEP_MS)
})

describe('facts of the job and the employer for the legal packs (OD9, OD11, OD14, OP4, OP9)', () => {
  it('[S269] job titles say whether they are food work and which check-ups they have; legal entities say monitoring and postings; open values stay open', async () => {
    expect(CONTRACTS['legal-entity@1'].fields.postings).toEqual({ type: 'list' })
    expect(CONTRACTS['legal-entity@1'].fields.postingsUrl).toEqual({ type: 'url' })
    expect(CONTRACTS['employment@1'].actions.jobFacts).toMatchObject({ optional: true, apps: true, target: 'employment' })
    const caller = createTestClient(app, { app: 'caller' })
    const cook = unique('Koch')
    const clerk = unique('Sachbearbeitung')
    await hr.action('saveJobTitle', { name: cook, foodWork: true, checkups: [' Feuchtarbeit ', 'Lärm', 'lärm', ''] })
    await hr.action('saveJobTitle', { name: clerk, foodWork: false })
    const [kitchen, office, other] = await Promise.all([
      hireNow({ firstName: 'Kai', lastName: unique('Küche'), jobTitle: cook.toUpperCase(), startDate: '2026-03-01' }),
      hireNow({ firstName: 'Olga', lastName: unique('Büro'), jobTitle: clerk, startDate: '2026-03-01' }),
      hireNow({ firstName: 'Uwe', lastName: unique('Frei'), jobTitle: unique('Nicht gelistet'), startDate: '2026-03-01' }),
    ])
    await settle()
    expect(await hr.action('jobFactsFor', { employment: kitchen.id })).toEqual({ employment: kitchen.id, foodWork: true, checkupsSet: true, checkups: ['Feuchtarbeit', 'Lärm'] })
    expect(await hr.action('jobFactsFor', { employment: office.id })).toEqual({ employment: office.id, foodWork: false, checkupsSet: false, checkups: [] })
    expect(await hr.action('jobFactsFor', { employment: other.id })).toEqual({ employment: other.id, foodWork: null, checkupsSet: false, checkups: [] })
    const [listed] = await hr.collection('jobTitles').list({ where: { name: clerk }, limit: 1 })
    await hr.action('saveJobTitle', { jobTitle: listed!.id, name: clerk, checkups: [] })
    expect(await hr.action('jobFactsFor', { employment: office.id })).toMatchObject({ foodWork: false, checkupsSet: true, checkups: [] })
    await hr.action('saveJobTitle', { jobTitle: listed!.id, name: clerk, foodWork: null })
    expect(await hr.action('jobFactsFor', { employment: office.id })).toMatchObject({ foodWork: null, checkupsSet: true })

    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Sp. z o.o.'), country: 'PL', monitoring: true, monitoringTerms: 'Kamery w magazynie, cel: bezpieczeństwo.', postings: ['muschg', 'agg'], postingsUrl: 'https://intranet.example.com/aushang' })
    expect(await hr.collection('legalEntities').get(entity.id)).toMatchObject({ monitoring: true, monitoringTerms: 'Kamery w magazynie, cel: bezpieczeństwo.', postings: ['agg', 'muschg'], postingsUrl: 'https://intranet.example.com/aushang' })
    await hr.action('saveLegalEntity', { legalEntity: entity.id, monitoring: null, postings: null })
    const cleared = await hr.collection('legalEntities').get(entity.id)
    expect([cleared?.monitoring ?? null, cleared?.postings ?? null, cleared?.postingsUrl]).toEqual([null, null, 'https://intranet.example.com/aushang'])

    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      expect(await caller.action('jobFactsFor', { employment: kitchen.id })).toMatchObject({ foodWork: true, checkups: ['Feuchtarbeit', 'Lärm'] })
    } finally {
      await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
  }, UPKEEP_MS)

  it('[S270] too many check-ups, a link that is not https, a member saving a job title and an app HR does not let read people are refused', async () => {
    const caller = createTestClient(app, { app: 'caller' })
    const name = unique('Lager')
    await expect(hr.action('saveJobTitle', { name, checkups: Array.from({ length: 21 }, (_, i) => `Anlass ${i}`) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveJobTitle', { name, checkups: ['x'.repeat(201)] })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveLegalEntity', { name: unique('GmbH'), postingsUrl: 'http://intranet.example.com' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveLegalEntity', { name: unique('GmbH'), postingsUrl: 'javascript:alert(1)' })).rejects.toMatchObject({ status: 400 })
    await expect(as('member').action('saveJobTitle', { name, foodWork: true })).rejects.toMatchObject({ status: 403 })
    const made = await hire({ firstName: 'Lea', lastName: unique('Lager'), jobTitle: name, startDate: '2026-03-01' })
    expect([403, 404]).toContain(await status(caller.action('jobFactsFor', { employment: made.id })))
  })
})
