import { describe, expect, it } from 'vitest'
import { DEFAULTS, settingsOn, type SettingsRow } from '../shared/settings'
import { as, entities, hr, people } from './helpers'

type Row = SettingsRow & { id: string; name: string }

const rowsOf = async (legalEntity: string, persona: Parameters<typeof as>[0] = 'admin'): Promise<Row[]> =>
  (await as(persona).collection('settings').list({ where: { legalEntity }, limit: 50 })) as never

describe('settings per legal entity', () => {
  it('[S1] a payroll admin saves a legal entity’s settings and the payroll role reads them', async () => {
    const { de } = await entities()
    await hr.action('saveSettings', { legalEntity: de, validFrom: '2027-01-01', payDay: 28, variableItems: 'same-month', notOnPayroll: ['contractor'] })
    await hr.assignRole('payroll', people.colleague.id)
    try {
      expect(await rowsOf(de, 'colleague')).toEqual([expect.objectContaining({ legalEntity: de, validFrom: '2027-01-01', payDay: 28, variableItems: 'same-month', notOnPayroll: ['contractor'], name: 'Acme GmbH' })])
      await expect(as('colleague').action('saveSettings', { legalEntity: de, validFrom: '2027-02-01', payDay: 1 })).rejects.toMatchObject({ status: 403 })
    } finally {
      await hr.revokeRole('payroll', people.colleague.id)
    }
  })

  it('[S2] an employee neither changes nor reads payroll settings', async () => {
    const { de } = await entities()
    await expect(as('employee').action('saveSettings', { legalEntity: de, validFrom: '2027-02-01', payDay: 1 })).rejects.toMatchObject({ status: 403 })
    expect(await rowsOf(de, 'employee')).toEqual([])
  })

  it('[S3] a payday of 32 and an unknown relationship are refused with their limits', async () => {
    const { pl } = await entities()
    await expect(hr.action('saveSettings', { legalEntity: pl, validFrom: '2027-03-01', payDay: 32, notOnPayroll: ['freelancer'] })).rejects.toMatchObject({
      status: 400,
      issues: [expect.stringContaining('1 to 31'), expect.stringContaining('notOnPayroll')],
    })
  })

  it('[S4] a legal entity HR Core does not share is refused', async () => {
    await entities()
    await expect(hr.action('saveSettings', { legalEntity: 'legal-entity@1:nope', validFrom: '2027-03-01' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S5] saving again for the same day replaces the row', async () => {
    const { pl } = await entities()
    await hr.action('saveSettings', { legalEntity: pl, validFrom: '2028-01-01', payDay: 10 })
    await hr.action('saveSettings', { legalEntity: pl, validFrom: '2028-01-01', payDay: 5, proration: 'working-days' })
    expect((await rowsOf(pl)).filter((r) => r.validFrom === '2028-01-01')).toEqual([expect.objectContaining({ payDay: 5, proration: 'working-days' })])
  })

  it('[S6] a row applies from its day until the next, the defaults before the first', () => {
    const rows: SettingsRow[] = [
      { legalEntity: 'le', validFrom: '2027-01-01', payDay: 28 },
      { legalEntity: 'le', validFrom: '2027-07-01', variableItems: 'same-month' },
      { legalEntity: 'other', validFrom: '2026-01-01', payDay: 1 },
    ]
    expect(settingsOn(rows, 'le', '2027-03-15')).toMatchObject({ payDay: 28, variableItems: 'previous-month', proration: 'calendar-days' })
    expect(settingsOn(rows, 'le', '2027-08-01')).toMatchObject({ payDay: null, variableItems: 'same-month' })
    expect(settingsOn(rows, 'le', '2026-12-31')).toEqual(DEFAULTS)
  })
})

describe('legal entities and country rules', () => {
  it('[S7] HR sees each legal entity with its country, rules not yet reviewed and its payroll categories', async () => {
    const { de, pl, nl } = await entities()
    const { items } = await hr.action<{ items: { ref: string; country: string; rules: string; categories: string[] }[] }>('legalEntityList', {})
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ref: de, country: 'DE', rules: 'not-reviewed', categories: expect.arrayContaining(['de.mini-job', 'de.midijob']) }),
        expect.objectContaining({ ref: pl, country: 'PL', rules: 'not-reviewed', categories: ['pl.employment', 'pl.mandate', 'pl.specific-task'] }),
        expect.objectContaining({ ref: nl, country: 'NL', rules: 'no-rules', categories: [] }),
      ]),
    )
  })

  it('[S8] someone without a payroll role does not list the legal entities or the law values', async () => {
    await entities()
    await expect(as('employee').action('legalEntityList', {})).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('lawValues', { country: 'DE' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S9] the law values are read by day: the minimum wage of 2026 and of 2027, each with its source', async () => {
    type Out = { items: { key: string; value: unknown; source: string; checked: string }[]; reviewed: boolean; unverified: number }
    const y2026 = await hr.action<Out>('lawValues', { country: 'DE', on: '2026-06-01' })
    const y2027 = await hr.action<Out>('lawValues', { country: 'DE', on: '2027-06-01' })
    const wage = (o: Out) => o.items.find((i) => i.key === 'de.pay.minimumWage')
    expect(wage(y2026)).toMatchObject({ value: { amount: 13.9, currency: 'EUR' }, source: expect.stringContaining('MiLoV5'), checked: 'primary' })
    expect(wage(y2027)).toMatchObject({ value: { amount: 14.6, currency: 'EUR' } })
    expect(y2026).toMatchObject({ reviewed: false, unverified: 1 })
    const pl = await hr.action<Out>('lawValues', { country: 'PL', on: '2027-01-01' })
    expect(pl.items.find((i) => i.key === 'pl.pay.minimumWage')).toMatchObject({ value: { amount: 4950, currency: 'PLN' } })
  })

  it('[S10] a country without rules has no law values', async () => {
    const out = await hr.action<{ items: unknown[] }>('lawValues', { country: 'NL', on: '2026-06-01' })
    expect(out.items).toEqual([])
  })

  it('[S86] a payroll admin marks the setup done for everyone and shows it again; the role Payroll may not', async () => {
    await hr.assignRole('payroll', people.colleague.id)
    try {
      expect(await hr.action('finishSetup', { done: true })).toEqual({ done: true })
      expect((await as('employee').collection('setup').list({ limit: 1 }))[0]).toMatchObject({ doneAt: expect.any(String) })
      await expect(as('colleague').action('finishSetup', { done: false })).rejects.toMatchObject({ status: 403 })
      expect(await hr.action('finishSetup', { done: false })).toEqual({ done: false })
      expect((await hr.collection('setup').list({ limit: 1 }))[0]?.doneAt ?? null).toBeNull()
    } finally {
      await hr.revokeRole('payroll', people.colleague.id)
    }
  })
})
