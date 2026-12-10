import { beforeAll, describe, expect, it } from 'vitest'
import { as, day, hr, people, personOf, settle, today, unique, week, type Hired, erased } from './helpers'

type Overview = { person: { id: string; managers?: string[] }; hr: boolean; self: boolean; employments: { id: string; workingTimes: unknown[]; managerName?: string | null }[]; details: { privatePhone?: string | null; masked?: string[] } | null; detailsVisible: boolean }
type People = { people: { id: string }[]; mine: string | null; hr: boolean }

const employee = as('employee')
const manager = as('manager')
const colleague = as('colleague')
const member = as('member')

let boss: Hired
let lead: Hired
let dev: Hired

beforeAll(async () => {
  boss = await personOf('manager')
  lead = await personOf('employee')
  dev = await personOf('colleague')
  await hr.action('assign', { employment: lead.id, validFrom: today, manager: boss.employee, jobTitle: 'Team lead' })
  await hr.action('assign', { employment: dev.id, validFrom: today, manager: lead.employee, jobTitle: 'Developer' })
  for (const e of [boss, lead, dev]) await hr.action('setWorkingTime', { employment: e.id, validFrom: today, ...week(8) })
  await hr.action('savePersonalDetails', { employee: lead.employee, privatePhone: '+49 30 1234567', dateOfBirth: '1990-05-17' })
  await settle()
})

describe('who sees what', () => {
  it('[S18] a person sees their own records and keeps their own personal details', async () => {
    const mine = await employee.action<People>('listPeople', {})
    expect(mine.mine).toBe(lead.employee)
    expect(mine.hr).toBe(false)
    const own = await employee.action<Overview>('personOverview', { employee: lead.employee })
    expect(own).toMatchObject({ self: true, hr: false, detailsVisible: true })
    expect(own.details?.privatePhone).toBe('+49 30 1234567')
    // OPEN-223: the person does not read their manager's record, yet sees who it is.
    expect(await employee.collection('employees').get(boss.employee)).toBeNull()
    expect(own.employments[0]?.managerName).toBe('Test Manager')
    expect(own.employments[0]?.workingTimes.length).toBeGreaterThan(0)
    const saved = await employee.action<{ privateAddress: string }>('savePersonalDetails', { employee: lead.employee, privateAddress: 'Hauptstraße 1, 10115 Berlin' })
    expect(saved.privateAddress).toBe('Hauptstraße 1, 10115 Berlin')
    const hours = await employee.action<{ hours: number }>('plannedHours', { employment: lead.id, date: day(0) })
    expect(typeof hours.hours).toBe('number')
  })

  it('[S19] a manager sees the people below them, their employments and working time', async () => {
    const seen = await manager.action<People>('listPeople', {})
    expect(seen.people.map((p) => p.id)).toEqual(expect.arrayContaining([boss.employee, lead.employee, dev.employee]))
    const report = await manager.action<Overview>('personOverview', { employee: dev.employee })
    expect(report.self).toBe(false)
    expect(report.employments[0]?.workingTimes.length).toBeGreaterThan(0)
    expect(report.detailsVisible).toBe(false)
    const p = await hr.collection('employees').get(dev.employee)
    expect(p?.managers).toEqual([people.employee.id, people.manager.id].sort())
    await manager.action('plannedHours', { employment: dev.id, date: day(1) })
    const leadSees = await employee.action<People>('listPeople', {})
    expect(leadSees.people.map((x) => x.id).sort()).toEqual([lead.employee, dev.employee].sort())
  })

  it('[S20] personal details stay with the person and HR; nobody reads up the reporting line', async () => {
    const report = await manager.action<Overview>('personOverview', { employee: lead.employee })
    expect(report.details).toBeNull()
    expect(await manager.collection('personalDetails').list({})).toEqual([])
    await expect(manager.action('savePersonalDetails', { employee: lead.employee, privatePhone: '000' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('personOverview', { employee: boss.employee })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('plannedHours', { employment: boss.id, date: day(1) })).rejects.toMatchObject({ status: 404 })
    expect(await colleague.collection('employments').get(lead.id)).toBeNull()
    const outsider = await member.action<People>('listPeople', {})
    expect(outsider.people.map((x) => x.id)).not.toContain(lead.employee)
  })

  it('[S136][S137] a planned move is seen by the person and HR, never by their manager', async () => {
    await employee.action('savePersonalDetails', { employee: lead.employee, privateAddress: 'Torstraße 5', privateCity: 'Berlin', privateCountry: 'DE', validFrom: day(40) })
    const own = (await employee.collection('personalChanges').list({ where: { employee: lead.employee } })).find((c) => c.kind === 'address' && c.validFrom === day(40))
    expect(own).toMatchObject({ applied: false, street: 'Torstraße 5', city: 'Berlin' })
    expect(await hr.collection('personalChanges').get(own!.id)).toMatchObject({ street: 'Torstraße 5', city: 'Berlin' })
    expect(await manager.collection('personalChanges').get(own!.id)).toBeNull()
    expect(await manager.collection('personalChanges').list({ where: { employee: lead.employee } })).toEqual([])
    await employee.action('removePersonalChange', { change: own!.id })
  })

  it('[S21] only HR changes master data', async () => {
    await expect(employee.action('hire', { firstName: 'Eve', lastName: unique('Intruder'), startDate: day(1) })).rejects.toMatchObject({ status: 403 })
    await expect(manager.action('assign', { employment: dev.id, validFrom: day(1), jobTitle: 'Boss' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('updatePerson', { employee: lead.employee, firstName: 'Me' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('endEmployment', { employment: lead.id, exitDate: day(1), exitType: 'resignation' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('setWorkingTime', { employment: lead.id, validFrom: day(1), ...week(2) })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('saveTeam', { name: 'Shadow team' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.collection('employees').update(lead.employee, { firstName: 'Me' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S31] someone an admin gives the HR role changes master data until it is taken back', async () => {
    await hr.assignRole('hr', people.member.id)
    try {
      const made = await member.action<Hired>('hire', { firstName: 'Joan', lastName: unique('Clarke'), startDate: day(3) })
      expect(made.employee).toBeTruthy()
      expect((await member.action<People>('listPeople', {})).hr).toBe(true)
    } finally {
      await hr.revokeRole('hr', people.member.id)
    }
    await expect(member.action('hire', { firstName: 'Joan', lastName: unique('Clarke'), startDate: day(3) })).rejects.toMatchObject({ status: 403 })
  })
})

type Employment = { id: string; personnelNumber?: string | null; seniorityDate?: string | null; collectiveAgreement?: string | null; masked?: string[] }
type Scoped = People & { hrLimits: { legalEntities: string[]; locations: string[] } | null; canDelete: boolean }
type Team = { id: string }

describe('field access and HR of one legal entity', () => {
  it('[S61][S129] managers see how someone works here, not the terms of their contract', async () => {
    await hr.action('updateEmployment', { employment: dev.id, seniorityDate: day(-900), collectiveAgreement: 'TV-L E9' })
    await settle()
    const seen = (await manager.collection('employments').get(dev.id)) as Employment | null
    expect(seen?.masked).toEqual(expect.arrayContaining(['seniorityDate', 'collectiveAgreement']))
    expect(seen?.seniorityDate ?? null).toBeNull()
    expect(seen?.collectiveAgreement ?? null).toBeNull()
    expect(seen?.masked ?? []).not.toContain('personnelNumber')
    const own = (await colleague.collection('employments').get(dev.id)) as Employment | null
    expect(own).toMatchObject({ seniorityDate: day(-900), collectiveAgreement: 'TV-L E9' })
    await expect(manager.collection('employments').update(dev.id, { collectiveAgreement: 'none' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S62] an HR team of one legal entity reads and changes its people, and nobody else', async () => {
    const mine = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Tochter GmbH'), nextPersonnelNumber: 7001 })
    const other = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Schwester GmbH') })
    const team = await hr.action<Team>('saveHrTeam', { name: unique('HR Tochter'), people: [people.member.id], legalEntities: [mine.id], personalDetails: true })
    try {
      const inside = await hr.action<Hired>('hire', { firstName: 'Ida', lastName: unique('Inside'), legalEntity: mine.id, startDate: day(-30) })
      const outside = await hr.action<Hired>('hire', { firstName: 'Otto', lastName: unique('Outside'), legalEntity: other.id, startDate: day(-30) })
      await settle()
      const list = await member.action<Scoped>('listPeople', {})
      expect(list.hr).toBe(true)
      expect(list.hrLimits).toEqual({ legalEntities: [mine.id], locations: [], teams: [] })
      expect(list.people.map((p) => p.id)).toContain(inside.employee)
      expect(list.people.map((p) => p.id)).not.toContain(outside.employee)
      await member.action('updateEmployment', { employment: inside.id, jobDescription: 'Runs the warehouse' })
      await member.action('savePersonalDetails', { employee: inside.employee, privatePhone: '+49 40 555' })
      await expect(member.action('updateEmployment', { employment: outside.id, jobDescription: 'Nope' })).rejects.toMatchObject({ status: 404 })
      const made = await member.action<Hired>('hire', { firstName: 'Nia', lastName: unique('New'), legalEntity: mine.id, startDate: day(5) })
      await settle()
      expect(((await hr.collection('employments').get(inside.id)) as Employment | null)?.personnelNumber).toBe('7001')
      expect(((await hr.collection('employments').get(made.id)) as Employment | null)?.personnelNumber).toBe('7002')
      await expect(member.action('hire', { firstName: 'Nia', lastName: unique('Wrong'), legalEntity: other.id, startDate: day(5) })).rejects.toMatchObject({ status: 403 })
      await expect(member.action('saveHrTeam', { team: team.id, legalEntities: [mine.id, other.id] })).rejects.toMatchObject({ status: 403 })
      await expect(member.collection('hrTeams').update(team.id, { everywhere: true })).rejects.toMatchObject({ status: 403 })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S63] who leaves an HR team loses access to its people at once', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Kurz GmbH') })
    const team = await hr.action<Team>('saveHrTeam', { name: unique('HR Kurz'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const made = await hr.action<Hired>('hire', { firstName: 'Kai', lastName: unique('Kurz'), legalEntity: entity.id, startDate: day(-10) })
      await settle()
      expect(await member.collection('employees').get(made.employee)).not.toBeNull()
      await hr.action('saveHrTeam', { team: team.id, people: [] })
      await settle()
      expect(await member.collection('employees').get(made.employee)).toBeNull()
      expect(await member.collection('employments').get(made.id)).toBeNull()
      await expect(member.action('updateEmployment', { employment: made.id, jobDescription: 'Late' })).rejects.toMatchObject({ status: 403 })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S75] an HR team of a location sees the people working there, hires only there, and loses them when they move away', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Standort GmbH') })
    const [munich, hamburg] = await Promise.all([
      hr.action<{ id: string }>('saveLocation', { name: unique('München'), country: 'DE', legalEntity: entity.id }),
      hr.action<{ id: string }>('saveLocation', { name: unique('Hamburg'), country: 'DE', legalEntity: entity.id }),
    ])
    const team = await hr.action<Team>('saveHrTeam', { name: unique('HR München'), people: [people.member.id], locations: [munich.id] })
    try {
      const [here, there] = await Promise.all([
        hr.action<Hired>('hire', { firstName: 'Mia', lastName: unique('München'), location: munich.id, startDate: day(-30) }),
        hr.action<Hired>('hire', { firstName: 'Hein', lastName: unique('Hamburg'), location: hamburg.id, startDate: day(-30) }),
      ])
      await settle()
      const list = await member.action<Scoped>('listPeople', {})
      expect(list.hrLimits).toEqual({ legalEntities: [], locations: [munich.id], teams: [] })
      expect(list.people.map((p) => p.id)).toContain(here.employee)
      expect(list.people.map((p) => p.id)).not.toContain(there.employee)
      await member.action('updateEmployment', { employment: here.id, jobDescription: 'Bakes' })
      await member.action<Hired>('hire', { firstName: 'Neu', lastName: unique('München'), location: munich.id, startDate: day(3) })
      await expect(member.action('hire', { firstName: 'Neu', lastName: unique('Hamburg'), location: hamburg.id, startDate: day(3) })).rejects.toMatchObject({ status: 403 })
      await hr.action('assign', { employment: here.id, validFrom: today, location: hamburg.id })
      await settle()
      expect(await member.collection('employees').get(here.employee)).toBeNull()
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S76] an HR team without the exits or personal-details right neither records exits nor sees private details', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Rechte GmbH') })
    const team = await hr.action<Team>('saveHrTeam', { name: unique('HR Rechte'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const made = await hr.action<Hired>('hire', { firstName: 'Rita', lastName: unique('Rechte'), legalEntity: entity.id, startDate: day(-100) })
      await hr.action('savePersonalDetails', { employee: made.employee, privatePhone: '+49 30 999', dateOfBirth: '1985-03-01' })
      await settle()
      const [details] = await hr.collection('personalDetails').list({ where: { employee: made.employee }, limit: 1 })
      expect(await member.collection('personalDetails').get(details!.id)).toBeNull()
      await expect(member.action('savePersonalDetails', { employee: made.employee, privatePhone: '+49 30 1' })).rejects.toMatchObject({ status: 403 })
      const seen = await member.action<Overview>('personOverview', { employee: made.employee })
      expect(seen).toMatchObject({ hr: true, detailsVisible: false, details: null })
      await expect(member.action('endEmployment', { employment: made.id, exitDate: day(30), exitType: 'resignation', exitReason: 'Moves away' })).rejects.toMatchObject({ status: 403 })
      await hr.action('endEmployment', { employment: made.id, exitDate: day(30), exitType: 'resignation', exitReason: 'Moves away' })
      await settle()
      const left = (await member.collection('employments').get(made.id)) as (Employment & { exitDate?: string; exitReason?: string | null }) | null
      expect(left?.exitDate).toBe(day(30))
      expect(left?.exitReason ?? null).toBeNull()
      expect(left?.masked).toContain('exitReason')
      await hr.action('saveHrTeam', { team: team.id, exits: true, personalDetails: true })
      await settle()
      expect(((await member.collection('employments').get(made.id)) as { exitReason?: string } | null)?.exitReason).toBe('Moves away')
      expect((await member.collection('personalDetails').get(details!.id))?.privatePhone).toBe('+49 30 999')
      await member.action('takeBackExit', { employment: made.id })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S77] only an HR team with the deletion right deletes a hire, and that right needs the personal-details right', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Lösch GmbH') })
    await expect(hr.action('saveHrTeam', { name: unique('HR Löschen'), people: [people.member.id], legalEntities: [entity.id], deletion: true })).rejects.toMatchObject({ status: 400 })
    const team = await hr.action<Team>('saveHrTeam', { name: unique('HR Löschen'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const wrong = await hr.action<Hired>('hire', { firstName: 'Dora', lastName: unique('Doppelt'), legalEntity: entity.id, startDate: day(20) })
      await settle()
      expect((await member.action<Scoped>('listPeople', {})).canDelete).toBe(false)
      await expect(member.action('removeHire', { employee: wrong.employee })).rejects.toMatchObject({ status: 403 })
      await hr.action('saveHrTeam', { team: team.id, personalDetails: true, deletion: true })
      await settle()
      expect((await member.action<Overview & { canDelete: boolean }>('personOverview', { employee: wrong.employee })).canDelete).toBe(true)
      await member.action('removeHire', { employee: wrong.employee })
      expect(await erased(wrong.employee)).toBe(true)
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })
})
