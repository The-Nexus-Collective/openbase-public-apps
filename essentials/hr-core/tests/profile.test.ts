import { describe, expect, it } from 'vitest'
import { as, day, hire, hr, settle, today, unique, week, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Overview = { person: { id: string }; reports: { id: string | null; name: string }[]; peers: { id: string | null }[]; timeZone: string | null; employments: { id: string; workMode?: string | null }[] }
type Row = { id: string }

const member = as('member')

describe('profile, organisation and working days', () => {
  it('[S78] a work email names one person, in lower case; phones are in international format; a title goes before the name', async () => {
    const mail = `${unique('ada').replace(' ', '.')}@example.com`
    const first = await hire({ firstName: 'Ada', lastName: unique('Lovelace'), startDate: day(-10), workEmail: mail.toUpperCase(), workPhone: '+44 20 7946 0000' })
    expect(await hr.collection('employees').get(first.employee)).toMatchObject({ workEmail: mail, workPhone: '+44 20 7946 0000' })
    await expect(hire({ firstName: 'Ada', lastName: unique('Twice'), startDate: day(-10), workEmail: mail })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('updatePerson', { employee: first.employee, workPhone: '0171 123' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePersonalDetails', { employee: first.employee, privatePhone: 'call me' })).rejects.toMatchObject({ status: 400 })
    await hr.action('updatePerson', { employee: first.employee, title: 'Dr.' })
    await hr.action('savePersonalDetails', { employee: first.employee, birthName: 'Byron', birthPlace: 'London', birthCountry: 'gb' })
    const [details] = await hr.collection('personalDetails').list({ where: { employee: first.employee }, limit: 1 })
    expect(details).toMatchObject({ birthName: 'Byron', birthPlace: 'London', birthCountry: 'GB' })
    expect((await hr.collection('employees').get(first.employee))?.title).toBe('Dr.')
  })

  it('[S79] a temporary change goes back by itself; the work mode is part of the dated entry', async () => {
    const made = await hire({ firstName: 'Tom', lastName: unique('Abgeordnet'), startDate: day(-100), jobTitle: 'Developer', workMode: 'office' })
    await hr.action('assign', { employment: made.id, validFrom: day(-10), until: day(20), jobTitle: 'Acting team lead', workMode: 'hybrid' })
    await settle()
    expect(await hr.collection('employments').get(made.id)).toMatchObject({ jobTitle: 'Acting team lead', workMode: 'hybrid' })
    const entries = (await hr.collection('orgAssignments').list({ where: { employment: made.id } })).sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    expect(entries.map((e) => [e.validFrom, e.validTo ?? null, e.jobTitle, e.workMode])).toEqual([
      [day(-100), day(-11), 'Developer', 'office'],
      [day(-10), day(20), 'Acting team lead', 'hybrid'],
      [day(21), null, 'Developer', 'office'],
    ])
    await expect(hr.action('assign', { employment: made.id, validFrom: day(5), until: day(1), jobTitle: 'x' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S80] nobody is hired into a dissolved legal entity; currencies are ISO codes', async () => {
    const old = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Alt GmbH'), currency: 'eur' })
    expect(await hr.collection('legalEntities').get(old.id)).toMatchObject({ currency: 'EUR' })
    await expect(hr.action('saveLegalEntity', { legalEntity: old.id, currency: 'Euro' })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveLegalEntity', { legalEntity: old.id, dissolvedOn: today })
    await expect(hire({ firstName: 'Zu', lastName: unique('Spät'), legalEntity: old.id, startDate: day(1) })).rejects.toMatchObject({ status: 409 })
    await hire({ firstName: 'Noch', lastName: unique('Davor'), legalEntity: old.id, startDate: day(-30) })
    const zurich = await hr.action<{ id: string }>('saveLocation', { name: unique('Zürich'), country: 'CH', currency: 'chf' })
    expect((await hr.collection('locations').get(zurich.id))?.currency).toBe('CHF')
  })

  it('[S81] a team has a code, a deputy and a description, and filtering by it finds the people of its sub-teams', async () => {
    const [lead, deputy] = await Promise.all([
      hireNow({ firstName: 'Lea', lastName: unique('Leitung'), startDate: day(-200) }),
      hireNow({ firstName: 'Dirk', lastName: unique('Vertretung'), startDate: day(-200) }),
    ])
    await settle()
    const parent = await hr.action<{ id: string }>('saveTeam', { name: unique('Finanzen'), kind: 'department', code: 'fin', lead: lead.employee, deputyLead: deputy.employee, description: 'Books and pays.' })
    expect(await hr.collection('teams').get(parent.id)).toMatchObject({ code: 'FIN', deputyLead: deputy.employee, description: 'Books and pays.' })
    const child = await hr.action<{ id: string }>('saveTeam', { name: unique('Buchhaltung'), parent: parent.id })
    const inChild = await hire({ firstName: 'Bea', lastName: unique('Buchung'), startDate: day(-30), team: child.id })
    const found = await hr.action<{ people: Row[] }>('listPeople', { team: parent.id })
    expect(found.people.map((p) => p.id)).toContain(inChild.employee)
  })

  it('[S82] working time knows its days a week, and a person’s days over a range come with holidays and half days', async () => {
    const munich = await hr.action<{ id: string }>('saveLocation', { name: unique('München Tage'), country: 'DE', holidayCalendar: 'DE-BY' })
    const made = await hire({ firstName: 'Tara', lastName: unique('Tage'), startDate: day(-400), location: munich.id, template: null })
    const time = await hr.action<{ daysPerWeek: number }>('setWorkingTime', { employment: made.id, validFrom: day(-400), ...week(8) })
    expect(time.daysPerWeek).toBe(5)
    const range = await hr.action<{ total: number; days: { date: string; reason: string; hours: number }[] }>('personDays', { employment: made.id, from: '2026-12-21', to: '2026-12-27' })
    expect(range.days).toHaveLength(7)
    expect(range.days.find((d) => d.date === '2026-12-25')).toMatchObject({ reason: 'holiday', hours: 0 })
    expect(range.days.find((d) => d.date === '2026-12-27')).toMatchObject({ reason: 'day-off' })
    expect(range.days.filter((d) => d.reason === 'working').every((d) => d.hours === 8)).toBe(true)
    await expect(hr.action('personDays', { employment: made.id, from: '2026-01-01', to: '2027-06-01' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S83] a person page names who reports to them and their peers; every member reads the organisation', async () => {
    const boss = await hire({ firstName: 'Bo', lastName: unique('Chefin'), startDate: day(-300) })
    const [one, two] = await Promise.all([
      hireNow({ firstName: 'Ein', lastName: unique('Bericht'), startDate: day(-100), manager: boss.employee }),
      hireNow({ firstName: 'Zwei', lastName: unique('Bericht'), startDate: day(-100), manager: boss.employee }),
    ])
    await settle()
    const top = await hr.action<Overview>('personOverview', { employee: boss.employee })
    expect(top.reports.map((r) => r.id).sort()).toEqual([one.employee, two.employee].sort())
    const side = await hr.action<Overview>('personOverview', { employee: one.employee })
    expect(side.peers.map((p) => p.id)).toEqual([two.employee])
    const org = await member.action<{ legalEntities: unknown[]; teams: unknown[]; locations: unknown[] }>('orgData', {})
    expect(org.legalEntities.length).toBeGreaterThan(0)
  })

  it('[S84] the list of severely disabled people is for HR with the personal-details right only', async () => {
    const made: Hired = await hire({ firstName: 'Sven', lastName: unique('Schwer'), startDate: day(-300), personnelNumber: unique('SB').replace(' ', '') })
    await hr.action('savePersonalDetails', { employee: made.employee, disabilityDegree: 60, disabilityValidUntil: day(700) })
    const list = await hr.action<{ people: { employee: string; degree: number }[] }>('disabilityList', {})
    expect(list.people.find((p) => p.employee === made.employee)).toMatchObject({ degree: 60 })
    await expect(member.action('disabilityList', {})).rejects.toMatchObject({ status: 403 })
  })
})
