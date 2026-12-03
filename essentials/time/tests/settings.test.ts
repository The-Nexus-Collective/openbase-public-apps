import { describe, expect, it } from 'vitest'
import { settingsOn, type SettingsRow } from '../shared/settings'
import { as, entities, hr } from './helpers'

type Row = SettingsRow & { id: string }

async function rowsOf(legalEntity: string, persona: Parameters<typeof as>[0] = 'admin'): Promise<Row[]> {
  return (await as(persona).collection('settings').list({ where: { legalEntity }, limit: 50 })) as never
}

describe('settings', () => {
  it('[S1] HR saves a close day and every member reads it', async () => {
    const { de } = await entities()
    await hr.action('saveSettings', { legalEntity: de, validFrom: '2027-01-01', closeDay: 5 })
    const rows = await rowsOf(de, 'employee')
    expect(rows).toEqual([expect.objectContaining({ legalEntity: de, validFrom: '2027-01-01', closeDay: 5, name: 'Acme GmbH' })])
  })

  it('[S2] an employee may not change settings', async () => {
    const { de } = await entities()
    await expect(as('employee').action('saveSettings', { legalEntity: de, validFrom: '2027-02-01', closeDay: 5 })).rejects.toMatchObject({ status: 403 })
  })

  it('[S3] a close day of 31 is refused with its limits', async () => {
    const { de } = await entities()
    await expect(hr.action('saveSettings', { legalEntity: de, validFrom: '2027-03-01', closeDay: 31 })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('1 to 28')] })
  })

  it('[S4] a legal entity HR Core does not share is refused', async () => {
    await entities()
    await expect(hr.action('saveSettings', { legalEntity: 'legal-entity@1:nope', validFrom: '2027-03-01' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S5] saving again for the same day replaces the row', async () => {
    const { pl } = await entities()
    await hr.action('saveSettings', { legalEntity: pl, validFrom: '2028-01-01', editDays: 14 })
    await hr.action('saveSettings', { legalEntity: pl, validFrom: '2028-01-01', editDays: 7 })
    const rows = (await rowsOf(pl)).filter((r) => r.validFrom === '2028-01-01')
    expect(rows).toEqual([expect.objectContaining({ editDays: 7 })])
  })

  it('[S6] a row applies from its day until the next, the defaults before the first', () => {
    const rows: SettingsRow[] = [
      { legalEntity: 'le', validFrom: '2027-01-01', editDays: 10 },
      { legalEntity: 'le', validFrom: '2027-07-01', editDays: 3, livePresence: true },
      { legalEntity: 'other', validFrom: '2026-01-01', editDays: 1 },
    ]
    expect(settingsOn(rows, 'le', '2027-03-15')).toMatchObject({ closeDay: 10, editDays: 10, splitHours: 4, livePresence: false })
    expect(settingsOn(rows, 'le', '2027-08-01')).toMatchObject({ editDays: 3, livePresence: true })
    expect(settingsOn(rows, 'le', '2026-12-31')).toEqual({ closeDay: 10, editDays: 14, splitHours: 4, livePresence: false, countDeficits: true, coveredHours: 0, lowerCap: 0, upperCap: null, timeOffFactor: 1 })
  })

  it('[S7] HR sees the legal entities with their countries and whether their rules are reviewed', async () => {
    const { de, pl } = await entities()
    const { items } = await hr.action<{ items: { ref: string; name: string; country: string }[] }>('legalEntityList', {})
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ref: de, name: 'Acme GmbH', country: 'DE', rules: 'not-reviewed' }),
        expect.objectContaining({ ref: pl, name: 'Acme sp. z o.o.', country: 'PL', rules: 'not-reviewed' }),
      ]),
    )
  })
})
