import { beforeAll, describe, expect, it } from 'vitest'
import { as, day, hire, hr, personOf, settle, unique } from './helpers'

type Row = { id: string; custom: { person: Record<string, unknown>; employment: Record<string, unknown> } }
type Seen = { person: Record<string, unknown>; employments: Record<string, unknown>[]; details: Record<string, unknown> | null }

const colleague = as('colleague')

// Set up as a workspace admin would on HR Core's manage page; the file's tests share them.
beforeAll(async () => {
  await hr.defineCustomField({ collection: 'employees', key: 'forkliftLicence', type: 'enum', label: 'Forklift licence', values: ['A', 'B'], place: 'qualifications' })
  await hr.defineCustomField({ collection: 'employees', key: 'allergies', type: 'string', label: 'Allergies', sensitive: 'health' })
  await hr.defineCustomField({ collection: 'employments', key: 'payGroup', type: 'string', label: 'Pay scale group', access: { read: ['role:hr'] } })
  await hr.defineCustomField({ collection: 'personalDetails', key: 'shirtSize', type: 'enum', label: 'T-shirt size', values: ['S', 'M', 'L'] })
})

describe('fields the workspace adds to HR Core', () => {
  it('[S72] HR keeps added fields on a person, an employment and personal details, and finds people by them', async () => {
    const dev = await hire({ firstName: 'Kai', lastName: unique('Stapler'), startDate: day(-30) })
    await hr.collection('employees').update(dev.employee, { $forkliftLicence: 'B' })
    await hr.collection('employments').update(dev.id, { $payGroup: 'E9' })
    await hr.action('savePersonalDetails', { employee: dev.employee })
    const [details] = await hr.collection('personalDetails').list({ where: { employee: dev.employee }, limit: 1 })
    await hr.collection('personalDetails').update(details!.id, { $shirtSize: 'L' })
    const seen = await hr.action<Seen>('personOverview', { employee: dev.employee })
    expect(seen.person.$forkliftLicence).toBe('B')
    expect(seen.employments[0]?.$payGroup).toBe('E9')
    expect(seen.details?.$shirtSize).toBe('L')
    expect((await hr.collection('employees').list({ where: { $forkliftLicence: 'B' } })).map((p) => p.id)).toContain(dev.employee)
    const row = (await hr.action<{ people: Row[] }>('listPeople', {})).people.find((p) => p.id === dev.employee)
    expect(row?.custom).toEqual({ person: { $forkliftLicence: 'B' }, employment: { $payGroup: 'E9' } })
    await expect(hr.collection('employees').update(dev.employee, { $forkliftLicence: 'C' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S73] an added field keeps its own readers; the person fills in their own details, not HR’s fields', async () => {
    const me = await personOf('colleague')
    await hr.collection('employments').update(me.id, { $payGroup: 'E11' })
    const own = await colleague.collection('employments').get(me.id)
    expect(own?.$payGroup).toBeUndefined()
    expect(own?.masked).toContain('$payGroup')
    await colleague.action('savePersonalDetails', { employee: me.employee, privatePhone: '+49 30 1234567' })
    const [details] = await colleague.collection('personalDetails').list({ where: { employee: me.employee }, limit: 1 })
    await colleague.collection('personalDetails').update(details!.id, { $shirtSize: 'M' })
    expect((await hr.collection('personalDetails').get(details!.id))?.$shirtSize).toBe('M')
    await expect(colleague.collection('employees').update(me.employee, { $forkliftLicence: 'A' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S74] added fields are in the copy of a person’s data and gone once the record is reduced, health values from the history too', async () => {
    const old = await hire({ firstName: 'Ole', lastName: unique('Altfall'), startDate: day(-2600) })
    await hr.collection('employees').update(old.employee, { $forkliftLicence: 'A', $allergies: 'Nuts' })
    await hr.collection('employments').update(old.id, { $payGroup: 'E5' })
    const copy = await hr.action<Seen>('personData', { employee: old.employee })
    expect(copy.person).toMatchObject({ $forkliftLicence: 'A', $allergies: 'Nuts' })
    expect(copy.employments[0]).toMatchObject({ $payGroup: 'E5' })
    await hr.action('endEmployment', { employment: old.id, exitDate: day(-1900), exitType: 'resignation' })
    await settle()
    await hr.action('reducePerson', { employee: old.employee })
    const person = await hr.collection('employees').get(old.employee)
    expect(person?.$forkliftLicence ?? null).toBeNull()
    expect(person?.$allergies ?? null).toBeNull()
    expect((await hr.collection('employments').get(old.id))?.$payGroup ?? null).toBeNull()
    expect(JSON.stringify(await hr.collection('employees').history(old.employee))).not.toContain('Nuts')
  })
})
