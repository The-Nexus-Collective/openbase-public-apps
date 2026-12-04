import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { UPKEEP_MS, as, hire, hr, personOf, settle, unique } from './helpers'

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
    const made = await hire({ firstName: 'Ali', lastName: unique('Erlaubnis'), manager: boss.employee, startDate: '2026-01-01' })
    const plain = await hire({ firstName: 'Bea', lastName: unique('Ohne'), startDate: '2026-01-01' })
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
