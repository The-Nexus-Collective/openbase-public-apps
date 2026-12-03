import { describe, expect, it } from 'vitest'
import { TEST_APPS } from '@openbase/app-sdk/testing'
import { UPKEEP_MS, as, day, hire, hr, people, personOf, settle, unique, week } from './helpers'

const member = as('member')

describe('HR teams for their own place, and team leads', () => {
  it('[S101] an HR team may cover each member’s own location, and follows the member when they move', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Filialen GmbH') })
    const north = await hr.action<{ id: string }>('saveLocation', { name: unique('Nord'), country: 'DE', legalEntity: entity.id })
    const south = await hr.action<{ id: string }>('saveLocation', { name: unique('Süd'), country: 'DE', legalEntity: entity.id })
    const me = await personOf('member')
    await hr.action('assign', { employment: me.id, validFrom: day(0), location: north.id })
    await expect(hr.action('saveHrTeam', { name: 'Wrong', own: ['planet'] })).rejects.toMatchObject({ status: 400 })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR vor Ort'), people: [people.member.id], own: ['location'] })
    try {
      const here = await hire({ firstName: 'Nele', lastName: unique('Nord'), location: north.id, startDate: day(-20) })
      const there = await hire({ firstName: 'Sven', lastName: unique('Süd'), location: south.id, startDate: day(-20) })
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
    const a = await hire({ firstName: 'Lea', lastName: unique('Lead'), startDate: day(-10) })
    const b = await hire({ firstName: 'Cora', lastName: unique('Co'), startDate: day(-10) })
    const c = await hire({ firstName: 'Dirk', lastName: unique('Deputy'), startDate: day(-10) })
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

  it('[S104][S206] HR lets another app read people, employments and teams; the list reaches every record, and taking the app away while upkeep runs leaves it on none', async () => {
    await expect(member.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveReaderApps', { apps: ['0e5a7000-0000-4000-8000-0000000000ff'] })).rejects.toMatchObject({ status: 400 })
    let revoked = false
    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      const made = await hire({ firstName: 'Ria', lastName: unique('Reader'), startDate: day(-5) })
      const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Gelesen') })
      expect((await hr.collection('employees').get(made.employee))?.readerApps).toEqual([TEST_APPS.caller.id])
      expect((await hr.collection('employments').get(made.id))?.readerApps).toEqual([TEST_APPS.caller.id])
      expect((await hr.collection('teams').get(team.id))?.readerApps).toEqual([TEST_APPS.caller.id])
      const listed = await hr.action<{ granted: string[] }>('readerApps', {})
      expect(listed.granted).toEqual([TEST_APPS.caller.id])
      // The hire's upkeep has not settled when HR takes the app away.
      const late = await hr.action<{ id: string; employee: string }>('hire', { relationship: 'employee', firstName: 'Rolf', lastName: unique('Reader'), startDate: day(-5) })
      await hr.action('saveReaderApps', { apps: [] })
      revoked = true
      await settle()
      for (const [collection, id] of [['employees', made.employee], ['employments', made.id], ['employees', late.employee], ['employments', late.id], ['teams', team.id]] as const) {
        expect((await hr.collection(collection).get(id))?.readerApps ?? []).toEqual([])
      }
    } finally {
      if (!revoked) await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
  }, UPKEEP_MS)
})
