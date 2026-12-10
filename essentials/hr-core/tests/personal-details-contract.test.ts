import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { missingOf, wholeMonthsIssue } from '../shared/payroll-details'
import { UPKEEP_MS, as, day, hire, hr, people, personOf, settle, unique, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Field = { type: string; sensitive?: string }
type Details = Record<string, unknown> & { id: string }

const contract = CONTRACTS['personal-details@1']
const held = app.contracts!.holds!['personal-details@1']!
const collection = app.collections.personalDetails as unknown as { fields: Record<string, Field>; access: { read: string[]; sensitive: string[] }; guarantees?: { reads?: string } }

/** A record of personal-details@1 as its holder maps it from the collection. */
const shared = (record: Details) => Object.fromEntries(Object.entries(held.fields).map(([name, own]) => [name, record[own as string] ?? null]))

describe('personal-details@1', () => {
  it('[S244] shares what payroll needs, every field sensitive and read only by the person and HR, every read logged', () => {
    expect(Object.keys(contract.fields).sort()).toEqual(Object.keys(held.fields).sort())
    for (const [name, own] of Object.entries(held.fields)) {
      if (name === 'employee') continue
      expect(collection.fields[own as string]?.sensitive, name).toBe(name.startsWith('disability') ? 'health' : 'personal')
    }
    expect(collection.access.read).toEqual(['field:person', 'role:hr', 'app', 'field:privateHr'])
    expect(collection.access.sensitive).toEqual(collection.access.read)
    expect(collection.access.read.some((p) => p.startsWith('field:') && collection.fields[p.slice(6)]?.type === 'apps')).toBe(false)
    expect(collection.guarantees?.reads).toBe('logged')
    expect(contract.fields.disabilityEqualStatus).toEqual({ type: 'boolean' })
    expect(CONTRACTS['employee@1'].fields.title).toEqual({ type: 'string' })
  })

  it('[S244][S245] HR with the personal-details right reads the PESEL and the equal status; an HR team without it reads nothing', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Kadry Sp. z o.o.'), country: 'PL' })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Kadry'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const made = await hr.action<Hired>('hire', { firstName: 'Ola', lastName: unique('Kadrowa'), legalEntity: entity.id, startDate: day(-50) })
      await hr.action('savePersonalDetails', { employee: made.employee, dateOfBirth: '1990-01-01', nationalIdType: 'pesel', nationalId: '90010112318', privateAddress: 'ul. Długa 5', privateCity: 'Kraków', privateCountry: 'PL', disabilityDegree: 50, disabilityEqualStatus: true })
      await settle()
      const [details] = (await hr.collection('personalDetails').list({ where: { employee: made.employee }, limit: 1 })) as Details[]
      expect(shared(details!)).toMatchObject({ employee: made.employee, dateOfBirth: '1990-01-01', nationalIdType: 'pesel', nationalId: '90010112318', street: 'ul. Długa 5', city: 'Kraków', country: 'PL', disabilityDegree: 50, disabilityEqualStatus: true })
      expect(await as('member').collection('personalDetails').get(details!.id)).toBeNull()
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S246] names the fields that are missing, never a value, and never the disability', () => {
    expect(missingOf({ birthName: 'Nowak', privateAddress: ' ', privateCity: 'Kraków', disabilityDegree: 50 }, ['birthName', 'street', 'city', 'nationalId', 'street'])).toEqual(['street', 'nationalId'])
    expect(missingOf(null, ['dateOfBirth'])).toEqual(['dateOfBirth'])
    expect(wholeMonthsIssue('2026-06-01', '2026-06-30')).toBeNull()
    expect(wholeMonthsIssue('2026-01-01', '2026-12-31')).toBeNull()
    expect(wholeMonthsIssue('2026-02-01', '2026-02-28')).toBeNull()
    expect(wholeMonthsIssue('2026-06-02', '2026-06-30')).toContain('first day')
    expect(wholeMonthsIssue('2026-06-01', '2026-06-29')).toContain('last day')
    expect(wholeMonthsIssue('2026-01-01', '2027-01-31')).toContain('at most 12')
    expect(wholeMonthsIssue('2026-06-01', '2026-05-31')).toContain('on or after')
  })

  it('[S246][S247][S248] apps HR lets read people ask which details are missing and whether an age is reached; managers and other apps are refused', async () => {
    const caller = createTestClient(app, { app: 'caller' })
    const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
    const boss = await personOf('manager')
    const [made, unknown] = await Promise.all([
      hireNow({ firstName: 'Jan', lastName: unique('Młody'), manager: boss.employee, startDate: '2025-01-01' }),
      hireNow({ firstName: 'Ewa', lastName: unique('Bezdaty'), startDate: '2025-01-01' }),
    ])
    await settle()
    await hr.action('savePersonalDetails', { employee: made.employee, dateOfBirth: '2000-06-15', privateCity: 'Kraków' })
    await settle()
    const fields = ['dateOfBirth', 'city', 'street', 'nationality']
    expect(await hr.action('missingPersonalDetails', { employment: made.id, fields })).toEqual({ employment: made.id, missing: ['street', 'nationality'] })
    await expect(hr.action('missingPersonalDetails', { employment: made.id, fields: ['disabilityDegree'] })).rejects.toMatchObject({ status: 400 })
    const june = { employment: made.id, age: 26, from: '2026-06-01', to: '2026-06-30' }
    expect(await hr.action('reachesAge', june)).toMatchObject({ reached: false, reaches: true })
    expect(await hr.action('reachesAge', { ...june, from: '2026-07-01', to: '2026-07-31' })).toMatchObject({ reached: true, reaches: false })
    expect(await hr.action('reachesAge', { ...june, from: '2026-01-01', to: '2026-05-31' })).toMatchObject({ reached: false, reaches: false })
    expect(await hr.action('reachesAge', { ...june, employment: unknown.id })).toMatchObject({ reached: null, reaches: null })
    await expect(hr.action('reachesAge', { ...june, from: '2026-06-15' })).rejects.toMatchObject({ status: 400 })
    expect(await status(as('manager').action('reachesAge', june))).toBe(403)
    expect(await status(as('manager').action('missingPersonalDetails', { employment: made.id, fields }))).toBe(403)
    expect(await status(caller.action('reachesAge', june))).toBe(403)
    expect(await status(caller.action('missingPersonalDetails', { employment: made.id, fields }))).toBe(403)
    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      expect(await caller.action('missingPersonalDetails', { employment: made.id, fields })).toEqual({ employment: made.id, missing: ['street', 'nationality'] })
      const answer = await caller.action<Record<string, unknown>>('reachesAge', june)
      expect(answer).toMatchObject({ reached: false, reaches: true })
      expect(JSON.stringify({ ...answer, employment: null })).not.toContain('2000')
    } finally {
      await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
  }, UPKEEP_MS)

  it('[S251] keeps a name prefix and suffix apart, as DATEV asks, and shares them through personal-details@1', async () => {
    expect(contract.fields.namePrefix).toEqual({ type: 'string' })
    expect(contract.fields.nameSuffix).toEqual({ type: 'string' })
    const made = await hire({ firstName: 'Clara', lastName: unique('Stein'), startDate: '2026-01-01' })
    await hr.action('savePersonalDetails', { employee: made.employee, namePrefix: ' von ', nameSuffix: 'Freiin ' })
    const [details] = (await hr.collection('personalDetails').list({ where: { employee: made.employee }, limit: 1 })) as Details[]
    expect(shared(details!)).toMatchObject({ namePrefix: 'von', nameSuffix: 'Freiin' })
    await expect(hr.action('savePersonalDetails', { employee: made.employee, namePrefix: 'x'.repeat(21) })).rejects.toMatchObject({ status: 400 })
    await hr.action('savePersonalDetails', { employee: made.employee, namePrefix: null })
    expect(((await hr.collection('personalDetails').get(details!.id)) as Details | null)?.namePrefix ?? null).toBeNull()
  })
})
