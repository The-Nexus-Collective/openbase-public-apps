import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { UPKEEP_MS, hr, settle, unique, type Hired } from './helpers'

type Retention = { employment: string; years: number | null; deleteFrom: string | null }
const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

describe('how long a Polish employment’s documentation is kept, for other apps (PL32)', () => {
  it('[S277] employment@1 polishRetention gives 10 or 50 years and the first day after the collection month, null outside Poland; apps HR lets read people ask it', async () => {
    expect(CONTRACTS['employment@1'].actions.polishRetention).toMatchObject({ optional: true, apps: true, target: 'employment' })
    const [polish, germany] = await Promise.all([
      hr.action<{ id: string }>('saveLegalEntity', { name: unique('Archiwum Sp. z o.o.'), country: 'PL' }),
      hr.action<{ id: string }>('saveLegalEntity', { name: unique('Akte GmbH'), country: 'DE' }),
    ])
    const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })
    const [old, recent, german] = await Promise.all([
      hireNow({ firstName: 'Jan', lastName: unique('Dawny'), legalEntity: polish.id, startDate: '2010-05-01', exitDate: '2026-03-31' }),
      hireNow({ firstName: 'Ola', lastName: unique('Nowa'), legalEntity: polish.id, startDate: '2020-01-01' }),
      hireNow({ firstName: 'Gerd', lastName: unique('Akte'), legalEntity: germany.id, startDate: '2020-01-01' }),
    ])
    await settle()
    expect(await hr.action<Retention>('polishRetentionFor', { employment: old.id })).toEqual({ employment: old.id, years: 50, deleteFrom: '2076-05-01' })
    await hr.action('updateEmployment', { employment: old.id, zusReported: true })
    expect(await hr.action<Retention>('polishRetentionFor', { employment: old.id })).toEqual({ employment: old.id, years: 10, deleteFrom: '2037-02-01' })
    expect(await hr.action<Retention>('polishRetentionFor', { employment: recent.id })).toEqual({ employment: recent.id, years: 10, deleteFrom: null })
    expect(await hr.action<Retention>('polishRetentionFor', { employment: german.id })).toEqual({ employment: german.id, years: null, deleteFrom: null })

    const caller = createTestClient(app, { app: 'caller' })
    expect([403, 404]).toContain(await status(caller.action('polishRetentionFor', { employment: recent.id })))
    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      expect(await caller.action<Retention>('polishRetentionFor', { employment: recent.id })).toMatchObject({ years: 10 })
    } finally {
      await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
  }, UPKEEP_MS)

  it('[S314] after the exit HR enters the day the ZUS RIA report was filed: the file is kept 10 years from the end of that year', async () => {
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Raport Sp. z o.o.'), country: 'PL' })
    const made = await hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Ewa', lastName: unique('Raport'), legalEntity: polish.id, startDate: '2012-02-01', exitDate: '2026-04-30' })
    await settle()
    await hr.action('updateEmployment', { employment: made.id, zusReportedOn: '2028-03-15' })
    expect(await hr.action<Retention>('polishRetentionFor', { employment: made.id })).toEqual({ employment: made.id, years: 10, deleteFrom: '2039-02-01' })
    await hr.action('updateEmployment', { employment: made.id, zusReported: false })
    expect(await hr.action<Retention>('polishRetentionFor', { employment: made.id })).toEqual({ employment: made.id, years: 50, deleteFrom: '2076-05-31' })
  }, UPKEEP_MS)
})
