import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { extraLeaveOf } from '../shared/disability'
import { UPKEEP_MS, as, hire, hr, settle, unique, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Extra = { employment: string; entitled: boolean; since: string | null }
const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

describe('extra leave for a disability, for Leave (LD20, PL17)', () => {
  it('[S278] employment@1 extraLeave says yes or no and from when: Germany a degree of 50 or more, never equal status alone; Poland moderate or severe one year after recognition; never the degree or the class', async () => {
    expect(CONTRACTS['employment@1'].actions.extraLeave).toMatchObject({ optional: true, apps: true, target: 'employment' })
    expect(extraLeaveOf('DE', { disabilityDegree: 50, disabilitySince: '2025-03-01' }, '2026-01-01')).toEqual({ entitled: true, since: '2025-03-01' })
    expect(extraLeaveOf('DE', { disabilityDegree: 40, disabilityEqualStatus: true }, '2026-01-01')).toEqual({ entitled: false, since: null })
    expect(extraLeaveOf('DE', { disabilityDegree: 60, disabilityValidUntil: '2025-12-31' }, '2026-01-01')).toEqual({ entitled: false, since: null })
    expect(extraLeaveOf('DE', { disabilityDegree: 60, disabilitySince: '2026-02-01' }, '2026-01-01')).toEqual({ entitled: false, since: null })
    expect(extraLeaveOf('PL', { disabilityClassPl: 'moderate', disabilitySince: '2025-06-01' }, '2026-05-31')).toEqual({ entitled: false, since: null })
    expect(extraLeaveOf('PL', { disabilityClassPl: 'severe', disabilitySince: '2025-06-01' }, '2026-06-01')).toEqual({ entitled: true, since: '2026-06-01' })
    expect(extraLeaveOf('PL', { disabilityClassPl: 'mild', disabilitySince: '2020-01-01' }, '2026-06-01')).toEqual({ entitled: false, since: null })
    expect(extraLeaveOf('PL', { disabilityClassPl: 'moderate' }, '2026-06-01')).toEqual({ entitled: false, since: null })
    expect(extraLeaveOf('NO', { disabilityDegree: 100 }, '2026-06-01')).toEqual({ entitled: false, since: null })

    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Urlop Sp. z o.o.'), country: 'PL' })
    const german = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Urlaub GmbH'), country: 'DE' })
    const [ola, gerd] = await Promise.all([
      hireNow({ firstName: 'Ola', lastName: unique('Urlop'), legalEntity: polish.id, startDate: '2024-01-01' }),
      hireNow({ firstName: 'Gerd', lastName: unique('Urlaub'), legalEntity: german.id, startDate: '2024-01-01' }),
    ])
    await settle()
    await settle()
    await hr.action('savePersonalDetails', { employee: ola.employee, disabilityClassPl: 'moderate', disabilitySince: '2025-06-01' })
    await hr.action('savePersonalDetails', { employee: gerd.employee, disabilityDegree: 30, disabilityEqualStatus: true, disabilitySince: '2025-03-01' })
    expect(await hr.action<Extra>('extraLeaveFor', { employment: ola.id, on: '2026-07-01' })).toEqual({ employment: ola.id, entitled: true, since: '2026-06-01' })
    expect(await hr.action<Extra>('extraLeaveFor', { employment: gerd.id, on: '2026-07-01' })).toEqual({ employment: gerd.id, entitled: false, since: null })
    await hr.action('savePersonalDetails', { employee: gerd.employee, disabilityDegree: 50 })
    expect(await hr.action<Extra>('extraLeaveFor', { employment: gerd.id, on: '2026-07-01' })).toEqual({ employment: gerd.id, entitled: true, since: '2025-03-01' })
    await expect(hr.action('savePersonalDetails', { employee: ola.employee, disabilityClassPl: 'large' })).rejects.toMatchObject({ status: 400 })

    // An app asks only once HR lets it read people and names it for facts from health data.
    const caller = createTestClient(app, { app: 'caller' })
    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      expect([403, 404]).toContain(await status(caller.action('extraLeaveFor', { employment: ola.id, on: '2026-07-01' })))
      await hr.action('saveHealthApps', { apps: [TEST_APPS.caller.id] })
      expect(await caller.action<Extra>('extraLeaveFor', { employment: ola.id, on: '2026-07-01' })).toEqual({ employment: ola.id, entitled: true, since: '2026-06-01' })
    } finally {
      await hr.action('saveHealthApps', { apps: [] })
      await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
    expect([403, 404]).toContain(await status(caller.action('extraLeaveFor', { employment: ola.id, on: '2026-07-01' })))
  }, UPKEEP_MS)

  it('[S279] only HR with the personal-details right asks it among people, and only HR of the workspace names the apps', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Tajne Sp. z o.o.'), country: 'PL' })
    const made = await hire({ firstName: 'Ewa', lastName: unique('Tajna'), legalEntity: entity.id, startDate: '2024-01-01' })
    await settle()
    for (const who of ['member', 'employee', 'colleague', 'manager'] as const) {
      expect([403, 404]).toContain(await status(as(who).action('extraLeaveFor', { employment: made.id, on: '2026-07-01' })))
    }
    await expect(as('member').action('saveHealthApps', { apps: [TEST_APPS.caller.id] })).rejects.toMatchObject({ status: 403 })
  })
})
