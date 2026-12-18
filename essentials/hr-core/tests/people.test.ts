import { describe, expect, it } from 'vitest'
import { as, day, hire, hr, people, settle, stateOf, today, unique, type Hired } from './helpers'
import { accountStatusOf } from '../shared/accounts'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Overview = { person: { id: string; state: string }; employments: { id: string; state: string; previous: string | null; legalEntity: string; assignments: { id: string; validFrom: string; validTo: string | null; jobTitle: string | null; team: string | null }[] }[] }

describe('hiring and the states that follow the dates', () => {
  it('[S1] HR hires someone new with no legal entity set up: the person, the employment and a default legal entity exist, and both are active', async () => {
    const made = await hire({ firstName: 'Ada', lastName: unique('Lovelace'), startDate: day(-30), jobTitle: 'Engineer' })
    expect(await stateOf(made.id)).toEqual({ employment: 'active', person: 'active' })
    const e = await hr.collection('employments').get(made.id)
    const entities = await hr.collection('legalEntities').list({})
    expect(entities.map((x) => x.id)).toContain(e!.legalEntity)
    const [first] = await hr.collection('orgAssignments').list({ where: { employment: made.id } })
    expect(first).toMatchObject({ validFrom: day(-30), jobTitle: 'Engineer' })
  })

  it('[S2] someone hired from next month is hired and joining until the start', async () => {
    const made = await hire({ firstName: 'Grace', lastName: unique('Hopper'), startDate: day(20) })
    expect(await stateOf(made.id)).toEqual({ employment: 'hired', person: 'joining' })
  })

  it('[S3] an exit next month makes the employment leaving and the person departing; an exit in the past ends both', async () => {
    const made = await hire({ firstName: 'Alan', lastName: unique('Turing'), startDate: day(-100) })
    await hr.action('endEmployment', { employment: made.id, exitDate: day(30), exitType: 'resignation' })
    await settle()
    expect(await stateOf(made.id)).toEqual({ employment: 'leaving', person: 'departing' })
    await hr.action('endEmployment', { employment: made.id, exitDate: day(-1), exitType: 'resignation' })
    await settle()
    expect(await stateOf(made.id)).toEqual({ employment: 'left', person: 'former' })
    await expect(hr.action('endEmployment', { employment: made.id, exitDate: day(5), exitType: 'resignation' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S4] a former person hired again gets a new employment linked to the earlier one and is joining again', async () => {
    const first = await hire({ firstName: 'Edsger', lastName: unique('Dijkstra'), startDate: day(-300), exitDate: day(-100) })
    expect(await stateOf(first.id)).toEqual({ employment: 'left', person: 'former' })
    const again = await hire({ employee: first.employee, startDate: day(10) })
    expect(again.employee).toBe(first.employee)
    expect(await stateOf(again.id)).toEqual({ employment: 'hired', person: 'joining' })
    const view = await hr.action<Overview>('personOverview', { employee: first.employee })
    expect(view.employments.find((e) => e.id === again.id)?.previous).toBe(first.id)
  })

  it('[S5] a move to another legal entity of the group leaves the person active throughout', async () => {
    const gmbh = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme Services GmbH'), country: 'DE' })
    const first = await hire({ firstName: 'Barbara', lastName: unique('Liskov'), startDate: day(-200) })
    await hr.action('endEmployment', { employment: first.id, exitDate: day(14), exitType: 'new-employment' })
    const next = await hire({ employee: first.employee, legalEntity: gmbh.id, startDate: day(15) })
    expect(await stateOf(first.id)).toEqual({ employment: 'leaving', person: 'active' })
    expect((await stateOf(next.id)).employment).toBe('hired')
  })

  it('[S34] a hire at a location belongs to the legal entity running it unless another is named; a shared office leaves the default', async () => {
    const austria = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme Austria GmbH'), country: 'AT' })
    const germany = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme Deutschland GmbH'), country: 'DE' })
    const vienna = await hr.action<{ id: string }>('saveLocation', { name: unique('Vienna'), country: 'AT', city: 'Wien', timeZone: 'Europe/Vienna', legalEntity: austria.id })
    const shared = await hr.action<{ id: string }>('saveLocation', { name: unique('Coworking'), country: 'DE' })
    const entityOf = async (employment: string) => (await hr.collection('employments').get(employment))?.legalEntity
    const lise = await hire({ firstName: 'Lise', lastName: unique('Meitner'), startDate: day(-5), location: vienna.id })
    expect(await entityOf(lise.id)).toBe(austria.id)
    const fritz = await hire({ firstName: 'Fritz', lastName: unique('Strassmann'), startDate: day(-5), location: vienna.id, legalEntity: germany.id })
    expect(await entityOf(fritz.id)).toBe(germany.id)
    const otto = await hire({ firstName: 'Otto', lastName: unique('Hahn'), startDate: day(-5), location: shared.id })
    const [oldest] = await hr.collection('legalEntities').list({ orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1 })
    expect(await entityOf(otto.id)).toBe(oldest!.id)
  })

  it('[S6] dates that do not fit together are refused', async () => {
    await expect(hr.action('hire', { firstName: 'Kurt', lastName: unique('Gödel'), startDate: day(10), exitDate: day(5) })).rejects.toMatchObject({ status: 400 })
    const made = await hire({ firstName: 'Kurt', lastName: unique('Gödel'), startDate: day(10) })
    await expect(hr.action('endEmployment', { employment: made.id, exitDate: day(9), exitType: 'resignation' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('updateEmployment', { employment: made.id, probationEndDate: day(1) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('hire', { startDate: day(1) })).rejects.toMatchObject({ status: 400 })
  })

  it('[S8] nobody moves a state by hand, not even HR: only HR Core does, from the dates', async () => {
    const made = await hire({ firstName: 'Hedy', lastName: unique('Lamarr'), startDate: day(30) })
    for (const t of ['start', 'leave', 'end', 'stay']) await expect(hr.collection('employments').transition(made.id, t)).rejects.toMatchObject({ status: 403 })
    for (const t of ['activate', 'depart', 'release', 'rehire']) await expect(hr.collection('employees').transition(made.employee, t)).rejects.toMatchObject({ status: 403 })
    expect(await stateOf(made.id)).toEqual({ employment: 'hired', person: 'joining' })
  })

  it('[S9] an Openbase account belongs to one person record only', async () => {
    // The environment outlives a run, and other tests link this account to a person too; then that person holds it.
    const [holder] = await hr.collection('employees').list({ where: { account: people.member.id }, limit: 1 })
    if (!holder) await hire({ firstName: 'Margaret', lastName: unique('Hamilton'), startDate: day(-5), account: people.member.id })
    await expect(hr.action('hire', { firstName: 'Other', lastName: unique('Person'), startDate: day(-5), account: people.member.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S10] a personnel number is unique within a legal entity, not across them', async () => {
    const number = unique('P').replace(/\s/g, '')
    const home = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme GmbH'), country: 'DE' })
    const other = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme Nordic AS'), country: 'NO' })
    await hire({ firstName: 'Ken', lastName: unique('Thompson'), startDate: day(-5), personnelNumber: number, legalEntity: home.id })
    await expect(hr.action('hire', { firstName: 'Dennis', lastName: unique('Ritchie'), startDate: day(-5), personnelNumber: number, legalEntity: home.id })).rejects.toMatchObject({ status: 409 })
    const elsewhere = await hire({ firstName: 'Dennis', lastName: unique('Ritchie'), startDate: day(-5), personnelNumber: number, legalEntity: other.id })
    expect(elsewhere.id).toBeTruthy()
  })

  it('[S32] another app hires with refs of the contracts HR Core holds, as a contract call hands them over', async () => {
    const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Recruiting') })
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Recruiting GmbH') })
    const app = '0e5a7000-0000-4000-8000-0000000000c1'
    const made = await hire({ firstName: 'Sally', lastName: unique('Ride'), startDate: day(15), team: `team@1:${app}:${team.id}`, legalEntity: `legal-entity@1:${app}:${entity.id}` })
    expect(await hr.collection('employments').get(made.id)).toMatchObject({ team: team.id, legalEntity: entity.id })
    await expect(hr.action('hire', { firstName: 'X', lastName: unique('Y'), startDate: day(1), team: 'team@1:not-a-ref' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S22] HR corrects a person and an employment', async () => {
    const made = await hire({ firstName: 'Fran', lastName: unique('Allen'), startDate: day(5) })
    const person = await hr.action<{ firstName: string; displayName: string | null; workEmail: string | null }>('updatePerson', { employee: made.employee, firstName: 'Frances', displayName: 'Fran', workEmail: 'fran@example.com' })
    expect(person).toMatchObject({ firstName: 'Frances', displayName: 'Fran', workEmail: 'fran@example.com' })
    await expect(hr.action('updatePerson', { employee: made.employee, workEmail: 'not an address' })).rejects.toMatchObject({ status: 400 })
    const e = await hr.action<{ personnelNumber: string; relationship: string; startDate: string }>('updateEmployment', { employment: made.id, personnelNumber: unique('F').replace(/\s/g, ''), relationship: 'working-student', startDate: day(7) })
    expect(e).toMatchObject({ relationship: 'working-student', startDate: day(7) })
    const [first] = await hr.collection('orgAssignments').list({ where: { employment: made.id } })
    expect(first?.validFrom).toBe(day(7))
  })

  it('[S30] once an employment has started, a change of relationship is a new employment', async () => {
    const made = await hire({ firstName: 'Radia', lastName: unique('Perlman'), startDate: day(-10), relationship: 'working-student' })
    await expect(hr.action('updateEmployment', { employment: made.id, relationship: 'employee' })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('updateEmployment', { employment: made.id, startDate: day(3) })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('hire', { employee: made.employee, relationship: 'employee', startDate: day(1) })).rejects.toMatchObject({ status: 409 })
    await hr.action('endEmployment', { employment: made.id, exitDate: today, exitType: 'new-employment' })
    const next = await hire({ employee: made.employee, relationship: 'employee', startDate: day(1) })
    expect(next.id).not.toBe(made.id)
  })
})

describe('dated org assignments', () => {
  it('[S7] a change from today takes effect at once, a planned one on its day, and a planned one can be cancelled', async () => {
    const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Platform') })
    const made = await hire({ firstName: 'Linus', lastName: unique('Torvalds'), startDate: day(-60), jobTitle: 'Developer' })
    await hr.action('assign', { employment: made.id, validFrom: today, team: team.id, jobTitle: 'Lead developer' })
    await settle()
    let e = await hr.collection('employments').get(made.id)
    expect(e).toMatchObject({ team: team.id, jobTitle: 'Lead developer' })

    const planned = await hr.action<{ id: string; validFrom: string }>('assign', { employment: made.id, validFrom: day(10), jobTitle: 'Architect' })
    await settle()
    e = await hr.collection('employments').get(made.id)
    expect(e?.jobTitle).toBe('Lead developer')
    const view = await hr.action<Overview>('personOverview', { employee: made.employee })
    const entries = view.employments[0]!.assignments
    expect(entries.map((a) => [a.validFrom, a.validTo ?? null, a.jobTitle])).toEqual([
      [day(10), null, 'Architect'],
      [today, day(9), 'Lead developer'],
      [day(-60), day(-1), 'Developer'],
    ])
    expect(entries[0]!.team).toBe(team.id)

    await hr.action('removeAssignment', { entry: planned.id })
    const after = await hr.collection('orgAssignments').list({ where: { employment: made.id }, orderBy: { field: 'validFrom', direction: 'desc' } })
    expect(after.map((a) => [a.validFrom, a.validTo ?? null])).toEqual([
      [today, null],
      [day(-60), day(-1)],
    ])
  })

  it('[S7] an entry from the same date corrects it instead of adding one', async () => {
    const made = await hire({ firstName: 'Tim', lastName: unique('Berners-Lee'), startDate: day(-20), jobTitle: 'Researcher' })
    await hr.action('assign', { employment: made.id, validFrom: day(-20), jobTitle: 'Senior researcher' })
    await settle()
    const entries = await hr.collection('orgAssignments').list({ where: { employment: made.id } })
    expect(entries).toHaveLength(1)
    expect((await hr.collection('employments').get(made.id))?.jobTitle).toBe('Senior researcher')
    await expect(hr.action('assign', { employment: made.id, validFrom: day(-30), jobTitle: 'Before' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S17] changes that took effect stay: removing them is refused', async () => {
    const made = await hire({ firstName: 'Ida', lastName: unique('Rhodes'), startDate: day(-20) })
    const [entry] = await hr.collection('orgAssignments').list({ where: { employment: made.id } })
    await expect(hr.action('removeAssignment', { entry: entry!.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S266] HR of a person links an Openbase account on their page and clears it again; the directory and who reads the employment follow', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Konto GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Konto'), people: [people.member.id], legalEntities: [entity.id] })
    // The environment outlives a run and other tests link the test accounts; the guest's holder lends it for this test and gets it back.
    const [holder] = await hr.collection('employees').list({ where: { account: people.guest.id }, limit: 1 })
    try {
      if (holder) await hr.action('updatePerson', { employee: holder.id, account: null })
      const made = await hire({ firstName: 'Konrad', lastName: unique('Konto'), legalEntity: entity.id, startDate: day(-10) })
      const member = as('member')
      await member.action('updatePerson', { employee: made.employee, account: people.guest.id })
      await settle()
      expect((await hr.collection('employees').get(made.employee))?.account).toBe(people.guest.id)
      expect((await hr.collection('employments').get(made.id))?.viewers).toContain(people.guest.id)
      const [linked] = await hr.collection('directory').list({ where: { employee: made.employee }, limit: 1 })
      expect(linked?.account).toBe(people.guest.id)

      await member.action('updatePerson', { employee: made.employee, account: null })
      await settle()
      expect((await hr.collection('employees').get(made.employee))?.account ?? null).toBeNull()
      expect((await hr.collection('employments').get(made.id))?.viewers ?? []).not.toContain(people.guest.id)
      const [cleared] = await hr.collection('directory').list({ where: { employee: made.employee }, limit: 1 })
      expect(cleared?.account ?? null).toBeNull()
    } finally {
      if (holder) await hr.action('updatePerson', { employee: holder.id, account: people.guest.id })
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })
})

describe('the people list', () => {
  it('[S258] shows where each person’s Openbase account stands: not invited, invited or joined', async () => {
    const [fresh, later] = await Promise.all([
      hireNow({ firstName: 'Kai', lastName: unique('Konto'), workEmail: `kai.${Date.now()}@example.org`, startDate: day(5) }),
      hireNow({ firstName: 'Lea', lastName: unique('Konto'), workEmail: `lea.${Date.now()}@example.org`, startDate: day(5) }),
    ])
    await settle()
    await hr.action('inviteAccounts', { employees: [later.employee], language: 'en' })
    const linked = await hire({ firstName: 'Max', lastName: unique('Konto'), account: people.member.id, startDate: day(-5) }).catch(() => null)
    const listed = await hr.action<{ people: { id: string; accountStatus: string }[] }>('listPeople', { query: 'Konto' })
    const status = Object.fromEntries(listed.people.map((p) => [p.id, p.accountStatus]))
    expect(status[fresh.employee]).toBe('none')
    expect(status[later.employee]).toBe('invited')
    if (linked) expect(status[linked.employee]).toBe('joined')
    expect(accountStatusOf({ account: 'a', accountInvite: 'b' })).toBe('joined')
  })
})
