import { describe, expect, it } from 'vitest'
import { TEST_APPS } from '@openbase/app-sdk/testing'
import { as, day, hire, hr, people, personOf, settle, unique, week, type Hired } from './helpers'

const member = as('member')
const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

describe('HR teams for their own place, and team leads', () => {
  it('[S101] an HR team may cover each member’s own location, and follows the member when they move', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Filialen GmbH') })
    const [north, south, me] = await Promise.all([
      hr.action<{ id: string }>('saveLocation', { name: unique('Nord'), country: 'DE', legalEntity: entity.id }),
      hr.action<{ id: string }>('saveLocation', { name: unique('Süd'), country: 'DE', legalEntity: entity.id }),
      personOf('member'),
    ])
    await hr.action('assign', { employment: me.id, validFrom: day(0), location: north.id })
    await expect(hr.action('saveHrTeam', { name: 'Wrong', own: ['planet'] })).rejects.toMatchObject({ status: 400 })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR vor Ort'), people: [people.member.id], own: ['location'] })
    try {
      const [here, there] = await Promise.all([
        hireNow({ firstName: 'Nele', lastName: unique('Nord'), location: north.id, startDate: day(-20) }),
        hireNow({ firstName: 'Sven', lastName: unique('Süd'), location: south.id, startDate: day(-20) }),
      ])
      await settle()
      expect(await member.collection('employees').get(here.employee)).not.toBeNull()
      expect(await member.collection('employees').get(there.employee)).toBeNull()
      await member.action('updateEmployment', { employment: here.id, jobDescription: 'Runs the branch' })
      await expect(member.action('hire', { firstName: 'Nia', lastName: unique('Nope'), location: south.id, startDate: day(5) })).rejects.toMatchObject({ status: 403 })

      await hr.action('assign', { employment: me.id, validFrom: day(0), location: south.id })
      await settle()
      expect(await member.collection('employees').get(there.employee)).not.toBeNull()
      expect(await member.collection('employees').get(here.employee)).toBeNull()
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S102] a team has up to three leads: lead, co-lead and deputy', async () => {
    const [a, b, c] = await Promise.all([
      hireNow({ firstName: 'Lea', lastName: unique('Lead'), startDate: day(-10) }),
      hireNow({ firstName: 'Cora', lastName: unique('Co'), startDate: day(-10) }),
      hireNow({ firstName: 'Dirk', lastName: unique('Deputy'), startDate: day(-10) }),
    ])
    await settle()
    const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Drei Köpfe'), lead: a.employee, coLead: b.employee, deputyLead: c.employee })
    const org = await member.action<{ teams: { id: string; lead: string; coLead: string; deputyLead: string }[] }>('orgData', {})
    expect(org.teams.find((x) => x.id === team.id)).toMatchObject({ lead: a.employee, coLead: b.employee, deputyLead: c.employee })
  })

  it('[S103] a second change on a day already planned is refused; a day today or before is corrected', async () => {
    const made = await hire({ firstName: 'Quin', lastName: unique('Q30'), startDate: day(-30) })
    const first = await hr.action<{ id: string }>('assign', { employment: made.id, validFrom: day(-5), jobTitle: 'Analyst' })
    const fixed = await hr.action<{ id: string; jobTitle: string }>('assign', { employment: made.id, validFrom: day(-5), jobTitle: 'Senior Analyst' })
    expect(fixed).toMatchObject({ id: first.id, jobTitle: 'Senior Analyst' })
    await hr.action('assign', { employment: made.id, validFrom: day(10), jobTitle: 'Lead' })
    await expect(hr.action('assign', { employment: made.id, validFrom: day(10), jobTitle: 'Head' })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('bulkAssign', { employments: [made.id], validFrom: day(10), jobTitle: 'Head' })).rejects.toMatchObject({ status: 400 })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(10), ...week(6) })
    await expect(hr.action('setWorkingTime', { employment: made.id, validFrom: day(10), ...week(5) })).rejects.toMatchObject({ status: 409 })
  })

  it('[S104][S206] HR lets another app read people, employments, teams, legal entities and locations; the list reaches every record, and taking the app away while upkeep runs leaves it on none', async () => {
    await expect(member.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveReaderApps', { apps: ['0e5a7000-0000-4000-8000-0000000000ff'] })).rejects.toMatchObject({ status: 400 })
    let revoked = false
    try {
      // OPEN-224/225: a legal entity and a location made before the grant get it too, so an app reading an employment as itself resolves their country.
      const before = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Spółka sp. z o.o.'), country: 'PL' })
      const office = await hr.action<{ id: string }>('saveLocation', { name: unique('Kraków'), country: 'PL', legalEntity: before.id })
      expect((await hr.collection('legalEntities').get(before.id))?.readerApps ?? []).toEqual([])
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      const [made, team, entity] = await Promise.all([
        hireNow({ firstName: 'Ria', lastName: unique('Reader'), startDate: day(-5) }),
        hr.action<{ id: string }>('saveTeam', { name: unique('Gelesen') }),
        hr.action<{ id: string; readerApps: string[] }>('saveLegalEntity', { name: unique('Leser GmbH'), country: 'DE' }),
      ])
      const site = await hr.action<{ id: string; readerApps: string[] }>('saveLocation', { name: unique('Leipzig'), country: 'DE', legalEntity: entity.id })
      await settle()
      expect(entity.readerApps).toEqual([TEST_APPS.caller.id])
      expect(site.readerApps).toEqual([TEST_APPS.caller.id])
      expect((await hr.collection('employees').get(made.employee))?.readerApps).toEqual([TEST_APPS.caller.id])
      expect((await hr.collection('employments').get(made.id))?.readerApps).toEqual([TEST_APPS.caller.id])
      expect((await hr.collection('teams').get(team.id))?.readerApps).toEqual([TEST_APPS.caller.id])
      expect(await hr.collection('legalEntities').get(before.id)).toMatchObject({ country: 'PL', readerApps: [TEST_APPS.caller.id] })
      expect((await hr.collection('locations').get(office.id))?.readerApps).toEqual([TEST_APPS.caller.id])
      const listed = await hr.action<{ granted: string[] }>('readerApps', {})
      expect(listed.granted).toEqual([TEST_APPS.caller.id])
      // The hire's upkeep has not settled when HR takes the app away.
      const late = await hr.action<{ id: string; employee: string }>('hire', { relationship: 'employee', firstName: 'Rolf', lastName: unique('Reader'), startDate: day(-5) })
      // The hire names the app at once, so an app asked about it (employment@1 hired) may read it before the upkeep ran.
      expect((await hr.collection('employments').get(late.id))?.readerApps).toEqual([TEST_APPS.caller.id])
      expect((await hr.collection('employees').get(late.employee))?.readerApps).toEqual([TEST_APPS.caller.id])
      await hr.action('saveReaderApps', { apps: [] })
      revoked = true
      await settle()
      for (const [collection, id] of [['employees', made.employee], ['employments', made.id], ['employees', late.employee], ['employments', late.id], ['teams', team.id], ['legalEntities', before.id], ['legalEntities', entity.id], ['locations', office.id], ['locations', site.id]] as const) {
        expect((await hr.collection(collection).get(id))?.readerApps ?? []).toEqual([])
      }
    } finally {
      if (!revoked) {
        await hr.action('saveReaderApps', { apps: [] })
        await settle()
      }
    }
  })

  it('[S287] an HR team member without the HR role hires, and the new person and employment name the apps HR lets read people at once', async () => {
    const caller = TEST_APPS.caller.id
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Teamkadry sp. z o.o.'), country: 'PL' })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Kraj'), people: [people.member.id], legalEntities: [entity.id] })
    let revoked = false
    try {
      await hr.action('saveReaderApps', { apps: [caller] })
      await settle()
      // OPEN-224: the member cannot read the grant itself, so the hire takes the copy on the legal entity; read before the upkeep runs, as the platform does for employment@1 hired.
      expect(await member.collection('readerGrants').list({ limit: 1 })).toEqual([])
      const made = await member.action<{ id: string; employee: string }>('hire', { relationship: 'employee', firstName: 'Nowa', lastName: unique('Kadra'), legalEntity: entity.id, startDate: day(5) })
      expect((await hr.collection('employments').get(made.id))?.readerApps).toEqual([caller])
      expect((await hr.collection('employees').get(made.employee))?.readerApps).toEqual([caller])
      await hr.action('saveReaderApps', { apps: [] })
      revoked = true
      await settle()
      const later = await member.action<{ id: string; employee: string }>('hire', { relationship: 'employee', firstName: 'Bez', lastName: unique('Kadra'), legalEntity: entity.id, startDate: day(5) })
      expect((await hr.collection('employments').get(later.id))?.readerApps ?? []).toEqual([])
      expect((await hr.collection('employees').get(later.employee))?.readerApps ?? []).toEqual([])
    } finally {
      if (!revoked) await hr.action('saveReaderApps', { apps: [] })
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S241][S242] HR lets an app read pay apart from people; every pay record names it, new ones too, until HR takes it away', async () => {
    const caller = TEST_APPS.caller.id
    const eur = (amount: string) => ({ amount, currency: 'EUR' })
    const appsOn = async (collection: 'payEntries' | 'payComponents', id: string) => (await hr.collection(collection).get(id))?.payApps ?? []
    await expect(member.action('savePayApps', { apps: [caller] })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('savePayApps', { apps: ['0e5a7000-0000-4000-8000-0000000000ff'] })).rejects.toMatchObject({ status: 400 })
    const made = await hireNow({ firstName: 'Lara', lastName: unique('Lohnlesen'), startDate: day(-30) })
    const entry = await hr.action<{ id: string }>('setPay', { employment: made.id, validFrom: day(-30), amount: eur('3000'), interval: 'month' })
    expect(await appsOn('payEntries', entry.id)).toEqual([])
    try {
      await hr.action('saveReaderApps', { apps: [caller] })
      await settle()
      expect(await appsOn('payEntries', entry.id)).toEqual([])
      await hr.action('savePayApps', { apps: [caller] })
      await settle()
      expect(await appsOn('payEntries', entry.id)).toEqual([caller])
      const part = await hr.action<{ id: string; payApps: string[] }>('savePayComponent', { employment: made.id, kind: 'allowance', amount: eur('50'), recurrence: 'monthly', validFrom: day(-30) })
      expect(part.payApps).toEqual([caller])
      await settle()
      expect(await appsOn('payComponents', part.id)).toEqual([caller])
      // Two entries right after each other: the first names the apps already, so its trigger changes nothing the second could trip over.
      const raise = await hr.action<{ id: string; version: number; payApps: string[] }>('setPay', { employment: made.id, validFrom: day(-20), amount: eur('3100'), interval: 'month', reason: 'raise' })
      expect(raise.payApps).toEqual([caller])
      const next = await hr.action<{ id: string; version: number }>('setPay', { employment: made.id, validFrom: day(-10), amount: eur('3200'), interval: 'month', reason: 'raise' })
      expect((await hr.collection('payEntries').get(raise.id))?.validTo).toBe(day(-11))
      await settle()
      expect((await hr.collection('payEntries').get(next.id))?.version).toBe(next.version)
      expect(await hr.action('readerApps', {})).toMatchObject({ granted: [caller], payGranted: [caller] })
      await hr.action('savePayApps', { apps: [] })
      await settle()
      expect(await appsOn('payEntries', entry.id)).toEqual([])
      expect(await appsOn('payComponents', part.id)).toEqual([])
      expect((await hr.collection('employments').get(made.id))?.readerApps).toEqual([caller])
    } finally {
      await Promise.all([hr.action('savePayApps', { apps: [] }), hr.action('saveReaderApps', { apps: [] })])
      await settle()
    }
  })
})
