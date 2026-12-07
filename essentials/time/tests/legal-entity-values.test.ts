import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { as, entities, hr, people } from './helpers'

/**
 * A legal entity's working-time values for other papers (time-settings@1
 * settings): the night window and the settlement period HR Core's statement
 * of terms and Onboarding state. The Polish setting is this file's own and
 * starts in 2032, after every other file's; 2026 is before any of them.
 */

/** HR Core, calling as itself once HR names it. */
const hrCore = createTestClient(app, { app: 'caller' })
const HR_CORE = TEST_APPS.caller

type Answer = { on: string; country: string | null; nightWindow?: Record<string, unknown>; period?: Record<string, unknown>; averagingWeeks?: number }

let de = ''
let pl = ''
beforeAll(async () => {
  const legal = await entities()
  de = legal.de
  pl = legal.pl
})

const values = (legalEntity: string, on?: string, client = hr) => client.action<Answer>('legalEntityValues', { legalEntity, ...(on ? { on } : {}) })

describe('the working-time values of a legal entity (time-settings@1)', () => {
  it('[S117] in Poland, before the company sets any, Time’s defaults: night 22–6 and a one-month settlement period', async () => {
    expect(await values(pl, '2026-06-15')).toEqual({
      on: '2026-06-15',
      country: 'PL',
      nightWindow: { from: '22:00', to: '06:00', basis: 'default', source: expect.stringContaining('151⁷') },
      period: { months: 1, startMonth: 1, from: '2026-06-01', to: '2026-06-30', basis: 'default', source: expect.stringContaining('129') },
    })
  })

  it('[S118] in Poland, the company’s night window and settlement period from the day they apply, with the agreement they rest on', async () => {
    await hr.action('saveSettings', {
      legalEntity: pl,
      validFrom: '2032-05-01',
      values: { 'pl.time.nightWindow': { from: '21:00', to: '05:00' }, 'pl.time.periodMonths': 3, 'pl.time.periodStart': 2 },
      basis: 'work-regulations',
      reference: 'Regulamin pracy, 1 April 2032',
    })
    const after = await values(pl, '2032-08-15')
    expect(after).toMatchObject({
      country: 'PL',
      nightWindow: { from: '21:00', to: '05:00', basis: 'work-regulations', validFrom: '2032-05-01', reference: 'Regulamin pracy, 1 April 2032' },
      period: { months: 3, startMonth: 2, from: '2032-08-01', to: '2032-10-31', basis: 'work-regulations', validFrom: '2032-05-01' },
    })
    expect(after.nightWindow?.source).toBeUndefined()
    expect((await values(pl, '2032-04-30')).nightWindow).toMatchObject({ from: '22:00', to: '06:00', basis: 'default' })
  })

  it('[S119] in Germany, the law’s night time and the 24 weeks hours average over; no settlement period', async () => {
    const answer = await values(de, '2026-06-15')
    expect(answer).toMatchObject({ country: 'DE', nightWindow: { from: '23:00', to: '06:00', basis: 'law', source: expect.stringContaining('ArbZG') }, averagingWeeks: 24 })
    expect(answer.period).toBeUndefined()
    expect((await values(de)).on).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('[S120] only HR asks: not an employee, not a manager; HR for the legal entity only for its own', async () => {
    await expect(values(pl, '2026-06-15', as('employee'))).rejects.toMatchObject({ status: 403 })
    await expect(values(pl, '2026-06-15', as('manager'))).rejects.toMatchObject({ status: 403 })
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [pl] })
    expect(await values(pl, '2026-06-15', as('member'))).toMatchObject({ country: 'PL' })
    await expect(values(de, '2026-06-15', as('member'))).rejects.toMatchObject({ status: 403 })
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [] })
    await expect(values(pl, '2026-06-15', as('member'))).rejects.toMatchObject({ status: 403 })
    await expect(values('legal-entity@1:nope', '2026-06-15')).rejects.toMatchObject({ status: 404 })
  })

  it('[S121] no app asks until HR names it; then HR Core gets the same answer as itself, and loses it when HR takes it back', async () => {
    await expect(values(pl, '2026-06-15', hrCore)).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('allowSettingsReader', { app: HR_CORE.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowSettingsReader', { app: HR_CORE.id, allowed: true })
    expect((await hr.action<{ items: { id: string; allowed: boolean }[] }>('settingsReaderApps', {})).items.find((a) => a.id === HR_CORE.id)).toMatchObject({ allowed: true })
    expect(await values(pl, '2026-06-15', hrCore)).toEqual(await values(pl, '2026-06-15'))
    await hr.action('allowSettingsReader', { app: HR_CORE.id, allowed: false })
    await expect(values(pl, '2026-06-15', hrCore)).rejects.toMatchObject({ status: 403 })
  })

  it('[S122] naming an app to ask the values does not let it read the months for payroll', async () => {
    await hr.action('allowSettingsReader', { app: HR_CORE.id, allowed: true })
    await expect(hrCore.action('closedThrough', { legalEntity: pl })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowSettingsReader', { app: HR_CORE.id, allowed: false })
  })
})
