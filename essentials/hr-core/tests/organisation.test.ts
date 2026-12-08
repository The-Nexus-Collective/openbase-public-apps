import { beforeAll, describe, expect, it } from 'vitest'
import { PERMIT_TEXT, permitStage } from '../server/sync'
import { dateIn } from '../shared/dates'
import { as, day, hire, hr, personOf, settle, today, unique, week, type Hired } from './helpers'

type Rec = Record<string, unknown> & { id: string }
type Overview = { employments: (Rec & { dottedLineManagerName: string | null; workingTimes: Rec[] })[]; changes: Rec[] }

const manager = as('manager')
const employee = as('employee')
let boss: Hired

beforeAll(async () => {
  boss = await personOf('manager')
})

describe('organisation', () => {
  it('[S44] FTE is the weekly hours against the full-time week of the location, else the legal entity, else 40', async () => {
    const entity = await hr.action<Rec>('saveLegalEntity', { name: unique('Acme Teilzeit GmbH'), country: 'DE', fullTimeHours: 40 })
    const munich = await hr.action<Rec>('saveLocation', { name: unique('München'), country: 'DE', legalEntity: entity.id, fullTimeHours: 38 })
    const half = await hr.action<Rec>('saveTemplate', { name: unique('Half'), kind: 'fixed', ...week(4) })
    const made = await hire({ firstName: 'Lise', lastName: unique('Meitner'), startDate: day(-30), location: munich.id, template: half.id })
    const [first] = await hr.collection('workingTimes').list({ where: { employment: made.id } })
    expect(first).toMatchObject({ weeklyHours: 20, fullTimeHours: 38, fte: 0.53 })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: today, ...week(8) })
    const now = (await hr.collection('workingTimes').list({ where: { employment: made.id, validFrom: today } }))[0]
    expect(now).toMatchObject({ weeklyHours: 40, fte: 1.05 })
    const plain = await hire({ firstName: 'Emmy', lastName: unique('Noether'), startDate: day(-30), legalEntity: entity.id })
    const set = await hr.action<Rec>('setWorkingTime', { employment: plain.id, validFrom: day(-30), ...week(6) })
    expect(set).toMatchObject({ weeklyHours: 30, fullTimeHours: 40, fte: 0.75 })
  })

  it('[S45] a legal entity that numbers automatically gives each hire the next free personnel number, never one twice', async () => {
    const entity = await hr.action<Rec>('saveLegalEntity', { name: unique('Acme Nummern GmbH'), country: 'DE', nextPersonnelNumber: 1001 })
    const number = async (h: Hired) => (await hr.collection('employments').get(h.id))?.personnelNumber
    const a = await hire({ firstName: 'Ada', lastName: unique('Byron'), startDate: day(-5), legalEntity: entity.id })
    expect(await number(a)).toBe('1001')
    const b = await hire({ firstName: 'Bea', lastName: unique('Byron'), startDate: day(-5), legalEntity: entity.id, personnelNumber: '1002' })
    expect(await number(b)).toBe('1002')
    const c = await hire({ firstName: 'Cid', lastName: unique('Byron'), startDate: day(-5), legalEntity: entity.id })
    expect(await number(c)).toBe('1003')
    expect((await hr.collection('legalEntities').get(entity.id))?.nextPersonnelNumber).toBe(1004)
    const manual = await hr.action<Rec>('saveLegalEntity', { name: unique('Acme Hand GmbH'), country: 'DE' })
    const d = await hire({ firstName: 'Dan', lastName: unique('Byron'), startDate: day(-5), legalEntity: manual.id })
    expect((await number(d)) ?? null).toBeNull()
  })

  it('[S46] once a legal entity has cost centres, every cost centre given there must be one of them; elsewhere any text goes', async () => {
    const entity = await hr.action<Rec>('saveLegalEntity', { name: unique('Acme Kosten GmbH'), country: 'DE' })
    const other = await hr.action<Rec>('saveLegalEntity', { name: unique('Acme Andere GmbH'), country: 'DE' })
    const code = unique('KST').replace(/\s/g, '')
    await hr.action('saveCostCenter', { code, name: 'Engineering', legalEntity: entity.id })
    const elsewhere = unique('KSO').replace(/\s/g, '')
    await hr.action('saveCostCenter', { code: elsewhere, legalEntity: other.id })
    await expect(hr.action('saveCostCenter', { code })).rejects.toMatchObject({ status: 409 })
    const made = await hire({ firstName: 'Hedy', lastName: unique('Kiesler'), startDate: day(-5), legalEntity: entity.id, costCenter: code })
    expect((await hr.collection('employments').get(made.id))?.costCenter).toBe(code)
    await expect(hr.action('assign', { employment: made.id, validFrom: today, costCenter: 'NOPE-0' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('assign', { employment: made.id, validFrom: today, costCenter: elsewhere })).rejects.toMatchObject({ status: 400 })
    const [listed] = await hr.collection('costCenters').list({ where: { code } })
    await hr.action('deleteCostCenter', { costCenter: listed!.id })
    expect(await hr.collection('costCenters').get(listed!.id)).toBeNull()
    const free = await hire({ firstName: 'Free', lastName: unique('Text'), startDate: day(-5), legalEntity: (await hr.action<Rec>('saveLegalEntity', { name: unique('Acme Frei GmbH') })).id, costCenter: 'ANY-1' })
    expect((await hr.collection('employments').get(free.id))?.costCenter).toBe('ANY-1')
  })

  it('[S47] job titles form a list HR picks from; a title is in it once', async () => {
    const name = unique('Payroll specialist')
    const made = await hr.action<Rec>('saveJobTitle', { name })
    await expect(hr.action('saveJobTitle', { name })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveJobTitle', { jobTitle: made.id, name: `${name} II` })
    expect((await hr.collection('jobTitles').get(made.id))?.name).toBe(`${name} II`)
    await hr.action('deleteJobTitle', { jobTitle: made.id })
    expect(await hr.collection('jobTitles').get(made.id)).toBeNull()
  })

  it('[S48][S52] a dotted-line manager sees the person like the line manager; departments are teams of their own kind; agreement and description change', async () => {
    const department = await hr.action<Rec>('saveTeam', { name: unique('Finance'), kind: 'department' })
    expect(department.kind).toBe('department')
    const made = await hire({
      firstName: 'Mary',
      lastName: unique('Somerville'),
      startDate: day(-5),
      team: department.id,
      dottedLineManager: boss.employee,
      collectiveAgreement: 'TV-L',
      jobDescription: 'Keeps the books.',
    })
    expect(await hr.collection('employments').get(made.id)).toMatchObject({ dottedLineManager: boss.employee, collectiveAgreement: 'TV-L', jobDescription: 'Keeps the books.' })
    expect(await manager.collection('employees').get(made.employee)).not.toBeNull()
    const view = await hr.action<Overview>('personOverview', { employee: made.employee })
    expect(view.employments[0]?.dottedLineManagerName).toBeTruthy()
    await hr.action('updateEmployment', { employment: made.id, collectiveAgreement: 'TVöD', jobDescription: null })
    const changed = await hr.collection('employments').get(made.id)
    expect(changed?.collectiveAgreement).toBe('TVöD')
    expect(changed?.jobDescription ?? null).toBeNull()
    await hr.action('assign', { employment: made.id, validFrom: today, dottedLineManager: null })
    await settle()
    expect(await manager.collection('employees').get(made.employee)).toBeNull()
  })
})

describe('personal details', () => {
  it('[S49] a person keeps gender, nationality, a structured address, a work permit and a disability; managers see none of it', async () => {
    const lead = await personOf('employee')
    await employee.action('savePersonalDetails', {
      employee: lead.employee,
      gender: 'diverse',
      nationality: 'pl',
      privateAddress: 'Hauptstraße 1',
      privatePostalCode: '10115',
      privateCity: 'Berlin',
      privateCountry: 'de',
      workPermit: 'Blaue Karte EU',
      workPermitValidUntil: day(400),
      disabilityDegree: 50,
      disabilityEqualStatus: false,
    })
    const [mine] = await employee.collection('personalDetails').list({ where: { employee: lead.employee } })
    expect(mine).toMatchObject({ gender: 'diverse', nationality: 'PL', privateCity: 'Berlin', privateCountry: 'DE', workPermit: 'Blaue Karte EU', disabilityDegree: 50 })
    expect(await manager.collection('personalDetails').list({ where: { employee: lead.employee } })).toEqual([])
    await expect(employee.action('savePersonalDetails', { employee: lead.employee, nationality: 'Polen' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S50] a new last name or address from a date is kept in the history and applied on its day; a planned one can be cancelled', async () => {
    const made = await hire({ firstName: 'Marie', lastName: unique('Skłodowska'), startDate: day(-100) })
    await hr.action('updatePerson', { employee: made.employee, lastName: 'Curie', validFrom: day(-1) })
    expect((await hr.collection('employees').get(made.employee))?.lastName).toBe('Curie')
    await hr.action('updatePerson', { employee: made.employee, lastName: 'Curie-Skłodowska', validFrom: day(30) })
    expect((await hr.collection('employees').get(made.employee))?.lastName).toBe('Curie')
    await hr.action('savePersonalDetails', { employee: made.employee, privateAddress: 'Rue Cuvier 12', privateCity: 'Paris', privateCountry: 'FR', validFrom: day(10) })
    const view = await hr.action<Overview>('personOverview', { employee: made.employee })
    expect(view.changes.map((c) => [c.kind, c.applied])).toEqual([
      ['name', false],
      ['address', false],
      ['name', true],
    ])
    const [details] = await hr.collection('personalDetails').list({ where: { employee: made.employee } })
    expect(details?.privateCity ?? null).toBeNull()
    const planned = view.changes.find((c) => c.kind === 'address')!
    await hr.action('removePersonalChange', { change: planned.id })
    const applied = view.changes.find((c) => c.applied)!
    await expect(hr.action('removePersonalChange', { change: applied.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S51] HR, and only HR, is told three months before a work permit runs out', async () => {
    const made = await hire({ firstName: 'Chien-Shiung', lastName: unique('Wu'), startDate: day(-100), manager: boss.employee })
    await hr.action('savePersonalDetails', { employee: made.employee, workPermit: 'Aufenthaltserlaubnis', workPermitValidUntil: day(60) })
    await hr.triggers.fire('daily')
    await settle()
    const [details] = await hr.collection('personalDetails').list({ where: { employee: made.employee } })
    const about = (items: { record: { id: string } }[]) => items.filter((n) => n.record.id === details!.id)
    expect(about((await hr.notifications.list({ limit: 100 })).items).length).toBe(1)
    expect(about((await manager.notifications.list({ limit: 100 })).items).length).toBe(0)
  })

  it('[S289] HR is told again 30 days before a work permit runs out and on its last day; a run a few days late still tells (OPEN-253)', async () => {
    const permit = async (first: string, until: string) => {
      const made = await hire({ firstName: first, lastName: unique('Erlaubnis'), startDate: day(-100), manager: boss.employee })
      await hr.action('savePersonalDetails', { employee: made.employee, workPermit: 'Zezwolenie typu A', workPermitValidUntil: until })
      const [details] = await hr.collection('personalDetails').list({ where: { employee: made.employee } })
      return details!.id
    }
    const soon = await permit('Ola', day(20))
    const ends = await permit('Ana', day(0))
    const missed = await permit('Iva', day(-3))
    const gone = await permit('Eda', day(-8))
    await hr.triggers.fire('daily')
    await hr.triggers.fire('daily')
    await settle()
    const items = (await hr.notifications.list({ limit: 100 })).items
    const about = (id: string) => items.filter((n) => n.record.id === id)
    expect(about(soon).map((n) => n.title)).toEqual([expect.stringContaining('runs out in less than 30 days')])
    for (const id of [ends, missed]) expect(about(id).map((n) => n.title)).toEqual([expect.stringContaining('without a new one they may not work after that day')])
    expect(about(gone)).toEqual([])
    expect((await manager.notifications.list({ limit: 100 })).items.filter((n) => [soon, ends, missed].includes(n.record.id))).toEqual([])
  })

  it('[S289] the stage of a work permit by the person’s day, and its text in every language', () => {
    expect(permitStage('2027-02-15', '2026-11-17')).toBe('3m')
    expect(permitStage('2027-02-15', '2026-11-16')).toBeNull()
    expect(permitStage('2027-02-15', '2027-01-16')).toBe('30d')
    expect(permitStage('2027-02-15', '2027-02-14')).toBe('30d')
    expect(permitStage('2027-02-15', '2027-02-15')).toBe('ends')
    expect(permitStage('2027-02-15', '2027-02-22')).toBe('ends')
    expect(permitStage('2027-02-15', '2027-02-23')).toBeNull()
    // Every stage reads in every language, with the day as that language writes it.
    for (const stage of ['3m', '30d', 'ends'] as const) {
      for (const lang of ['en', 'de', 'pl', 'nb'] as const) {
        const title = PERMIT_TEXT[stage][lang]('Wiktoria Nowak', dateIn(lang, '2027-02-15'))
        expect(title).toContain('Wiktoria Nowak')
        expect(title).toContain(dateIn(lang, '2027-02-15'))
        expect(title).not.toContain('2027-02-15')
      }
    }
    expect(PERMIT_TEXT.ends.pl('Wiktoria Nowak', dateIn('pl', '2027-02-15'))).toContain('zezwolenie na pracę wygasa')
  })
})

describe('who sees what, later', () => {
  it('[S53][S135] a manager sees only the employment that runs, never earlier ones; the person sees all of theirs', async () => {
    const first = await hire({ firstName: 'Rosalind', lastName: unique('Franklin'), startDate: day(-400), exitDate: day(-100), manager: boss.employee })
    const again = await hire({ employee: first.employee, startDate: day(-10), manager: boss.employee })
    await settle()
    expect(await manager.collection('employments').get(again.id)).not.toBeNull()
    expect(await manager.collection('employments').get(first.id)).toBeNull()
    expect((await manager.collection('orgAssignments').list({ where: { employment: again.id } })).length).toBeGreaterThan(0)
    expect((await hr.collection('orgAssignments').list({ where: { employment: first.id } })).length).toBeGreaterThan(0)
    expect(await manager.collection('orgAssignments').list({ where: { employment: first.id } })).toEqual([])
    const view = await manager.action<Overview>('personOverview', { employee: first.employee })
    expect(view.employments.map((e) => e.id)).toEqual([again.id])
    expect((await hr.action<Overview>('personOverview', { employee: first.employee })).employments.length).toBe(2)
  })

  it('[S54] colleagues see day and month of a birthday only when the person agreed; nobody else can agree for them', async () => {
    const lead = await personOf('employee')
    const member = as('member')
    const account = (await hr.collection('employees').get(lead.employee))!.account!
    const shown = async () => (await member.collection('birthdays').list({ where: { person: account } }))[0] ?? null
    await employee.action('savePersonalDetails', { employee: lead.employee, dateOfBirth: '1990-05-17', shareBirthday: true })
    await settle()
    expect(await shown()).toMatchObject({ monthDay: '05-17' })
    expect(Object.keys((await shown()) ?? {})).not.toContain('dateOfBirth')
    await employee.action('savePersonalDetails', { employee: lead.employee, shareBirthday: false })
    await settle()
    expect(await shown()).toBeNull()
    await expect(hr.action('savePersonalDetails', { employee: lead.employee, shareBirthday: true })).rejects.toMatchObject({ status: 403 })
  })
})

describe('the company directory', () => {
  it('[S56] everyone reads name, job title, team and manager of each person who works here; nothing more, and not after they left', async () => {
    const member = as('member')
    const team = await hr.action<Rec>('saveTeam', { name: unique('Research') })
    const made = await hire({ firstName: 'Barbara', lastName: unique('McClintock'), startDate: day(-30), jobTitle: 'Geneticist', team: team.id, manager: boss.employee })
    const entry = async () => (await member.collection('directory').list({ where: { employee: made.employee } }))[0] ?? null
    expect(await entry()).toMatchObject({ jobTitle: 'Geneticist', team: team.id, manager: boss.employee })
    expect(Object.keys((await entry()) ?? {})).not.toContain('workEmail')
    expect(await member.collection('employees').get(made.employee)).toBeNull()
    await hr.action('updatePerson', { employee: made.employee, displayName: 'Barbara M.' })
    await settle()
    expect((await entry())?.name).toBe('Barbara M.')
    await hr.action('endEmployment', { employment: made.id, exitDate: day(-1), exitType: 'resignation' })
    await settle()
    expect(await entry()).toBeNull()
  })
})
