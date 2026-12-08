import { describe, expect, it } from 'vitest'
import { defaultTemplate } from '../shared/hr'
import { as, day, hr, personOf, settle, unique, week, type Hired, erased } from './helpers'

type Row = { id: string; issues: string[] }
type People = { people: Row[] }
type Copy = { person: { id: string }; employments: { id: string; workingTimes: unknown[] }[]; notes: unknown[] }

const colleague = as('colleague')
const manager = as('manager')

describe('records HR keeps complete and in the open', () => {
  it('[S64] a move without a gap keeps the seniority date; a later return starts it again', async () => {
    const other = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Nahtlos GmbH') })
    const first = await hr.action<Hired>('hire', { firstName: 'Sina', lastName: unique('Seniorität'), startDate: day(-700), exitDate: day(-1) })
    const moved = await hr.action<Hired>('hire', { employee: first.employee, legalEntity: other.id, startDate: day(0) })
    await settle()
    expect((await hr.collection('employments').get(moved.id))?.seniorityDate).toBe(day(-700))
    const own = await hr.action<Hired>('hire', { firstName: 'Ole', lastName: unique('Lücke'), startDate: day(-700), exitDate: day(-30) })
    const back = await hr.action<Hired>('hire', { employee: own.employee, legalEntity: other.id, startDate: day(0) })
    expect((await hr.collection('employments').get(back.id))?.seniorityDate ?? null).toBeNull()
  })

  it('[S65] the org chart names a managing director as such', async () => {
    const md = await hr.action<Hired>('hire', { firstName: 'Gesa', lastName: unique('Geschäftsführerin'), relationship: 'managing-director', startDate: day(-10), jobTitle: 'CEO' })
    await settle()
    const [entry] = await as('member').collection('directory').list({ where: { employee: md.employee } })
    expect(entry).toMatchObject({ relationship: 'managing-director', jobTitle: 'CEO' })
  })

  it('[S66] HR sees which running employments still miss data; nobody else does', async () => {
    const plain = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Ohne Nummern GmbH') })
    const made = await hr.action<Hired>('hire', { firstName: 'Ida', lastName: unique('Lückenhaft'), legalEntity: plain.id, startDate: day(-5), template: null })
    await settle()
    const row = async () => (await hr.action<People>('listPeople', { includeFormer: true })).people.find((p) => p.id === made.employee)
    expect((await row())?.issues).toEqual(['noWorkingTime', 'noPersonnelNumber', 'noLocation', 'noManager'])
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-5), ...week(8) })
    await hr.action('updateEmployment', { employment: made.id, personnelNumber: unique('P').replace(' ', '') })
    await settle()
    expect((await row())?.issues).toEqual(['noLocation', 'noManager'])
    const boss = await personOf('manager')
    const report = await hr.action<Hired>('hire', { firstName: 'Rio', lastName: unique('Bericht'), legalEntity: plain.id, startDate: day(-5), manager: boss.employee, template: null })
    await settle()
    const seen = (await manager.action<People>('listPeople', {})).people.find((p) => p.id === report.employee)
    expect(seen?.issues).toEqual([])
  })

  it('[S67][S131] HR notes stay with HR: neither the person nor their manager reads them', async () => {
    const dev = await personOf('colleague')
    const note = await hr.action<{ id: string }>('addNote', { employee: dev.employee, text: 'Asked for a bike lease; decide in March.' })
    expect(await colleague.collection('notes').get(note.id)).toBeNull()
    expect(await manager.collection('notes').get(note.id)).toBeNull()
    await expect(colleague.action('addNote', { employee: dev.employee, text: 'mine' })).rejects.toMatchObject({ status: 403 })
    const seen = await hr.action<{ notes: { id: string }[] }>('personOverview', { employee: dev.employee })
    expect(seen.notes.map((n) => n.id)).toContain(note.id)
    await hr.action('removeNote', { note: note.id })
    expect(await hr.collection('notes').get(note.id)).toBeNull()
  })

  it('[S68] a person is told when HR changes their data, not when they change it themself', async () => {
    const dev = await personOf('colleague')
    const about = async () => (await colleague.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === dev.employee)
    const before = (await about()).length
    const planned = await hr.action<{ id: string }>('setWorkingTime', { employment: dev.id, validFrom: day(40), ...week(7) })
    expect((await about()).length).toBe(before + 1)
    await hr.action('removeWorkingTime', { entry: planned.id })
    await colleague.action('savePersonalDetails', { employee: dev.employee, privatePhone: '+49 30 7654321' })
    expect((await about()).length).toBe(before + 1)
  })

  it('[S69] the person and their HR get a copy of the person’s data; HR’s notes only for HR', async () => {
    const dev = await personOf('colleague')
    await hr.action('addNote', { employee: dev.employee, text: 'Only for HR.' })
    const own = await colleague.action<Copy>('personData', { employee: dev.employee })
    expect(own.person.id).toBe(dev.employee)
    expect(own.employments.length).toBeGreaterThan(0)
    expect(own.notes).toEqual([])
    expect((await hr.action<Copy>('personData', { employee: dev.employee })).notes.length).toBeGreaterThan(0)
    // A report of the manager's own, so the manager reads the person whatever other files did with the colleague.
    const boss = await personOf('manager')
    const report = await hr.action<Hired>('hire', { firstName: 'Ria', lastName: unique('Auskunft'), startDate: day(-5), manager: boss.employee })
    await settle()
    expect(await manager.collection('employees').get(report.employee)).not.toBeNull()
    await expect(manager.action('personData', { employee: report.employee })).rejects.toMatchObject({ status: 403 })
  })

  it('[S70] a hire entered by mistake is deleted before it starts, never after', async () => {
    const wrong = await hr.action<Hired>('hire', { firstName: 'Doppelt', lastName: unique('Angelegt'), startDate: day(20) })
    await settle()
    await hr.action('removeHire', { employee: wrong.employee })
    await settle()
    expect(await erased(wrong.employee)).toBe(true)
    expect(await hr.collection('directory').list({ where: { employee: wrong.employee } })).toEqual([])
    const started = await hr.action<Hired>('hire', { firstName: 'Schon', lastName: unique('Da'), startDate: day(-1) })
    await settle()
    await expect(hr.action('removeHire', { employee: started.employee })).rejects.toMatchObject({ status: 409 })
  })

  it('[S71] a hire gets the default working time, probation in months and an employer with its registered office', async () => {
    const entity = await hr.action<{ id: string; registerNumber: string; city: string }>('saveLegalEntity', {
      name: unique('Sitz GmbH'),
      legalForm: 'GmbH',
      registerNumber: 'Amtsgericht München HRB 123456',
      street: 'Leopoldstraße 1',
      postalCode: '80802',
      city: 'München',
    })
    expect(entity).toMatchObject({ registerNumber: 'Amtsgericht München HRB 123456', city: 'München' })
    const tpl = await hr.action<{ id: string }>('saveTemplate', { name: unique('Vollzeit Standard'), kind: 'fixed', ...week(8), leaveEntitlement: 30, isDefault: true })
    try {
      const made = await hr.action<Hired>('hire', { firstName: 'Dora', lastName: unique('Default'), legalEntity: entity.id, startDate: '2027-01-15', probationMonths: 6 })
      const times = await hr.collection('workingTimes').list({ where: { employment: made.id } })
      expect(times.map((w) => w.template)).toEqual([tpl.id])
      expect((await hr.collection('employments').get(made.id))?.probationEndDate).toBe('2027-07-14')
      const other = await hr.action<{ id: string }>('saveTemplate', { name: unique('Teilzeit'), kind: 'fixed', ...week(4), isDefault: true })
      expect((await hr.collection('workingTimeTemplates').get(tpl.id))?.isDefault).toBe(false)
      await hr.action('saveTemplate', { template: other.id, isDefault: false })
    } finally {
      await hr.action('saveTemplate', { template: tpl.id, isDefault: false })
    }
  })

  it('[S290] a Polish hire gets the Polish legal entity’s default, not the one for every legal entity; a German hire the latter (OPEN-229)', async () => {
    const pl = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Bursztyn sp. z o.o.'), country: 'PL' })
    const de = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Lindenhof GmbH'), country: 'DE' })
    const general = await hr.action<{ id: string }>('saveTemplate', { name: unique('Vollzeit 40 h'), kind: 'fixed', ...week(8), leaveEntitlement: 30, isDefault: true })
    const polish = await hr.action<{ id: string }>('saveTemplate', { name: unique('Pełny etat 40 h'), kind: 'fixed', ...week(8), leaveEntitlement: 26, legalEntity: pl.id, isDefault: true })
    try {
      // The legal entity's own default does not take the mark from the one for every legal entity.
      expect((await hr.collection('workingTimeTemplates').get(general.id))?.isDefault).toBe(true)
      const nowy = await hr.action<Hired>('hire', { firstName: 'Nowy', lastName: unique('Pracownik'), legalEntity: pl.id, startDate: day(10) })
      const neu = await hr.action<Hired>('hire', { firstName: 'Neu', lastName: unique('Mitarbeiter'), legalEntity: de.id, startDate: day(10) })
      expect((await hr.collection('workingTimes').list({ where: { employment: nowy.id } })).map((w) => [w.template, w.leaveEntitlement])).toEqual([[polish.id, 26]])
      expect((await hr.collection('workingTimes').list({ where: { employment: neu.id } })).map((w) => [w.template, w.leaveEntitlement])).toEqual([[general.id, 30]])
      // The hire dialog proposes the same, whichever comes first in the list.
      const listed = await hr.collection('workingTimeTemplates').list({ where: { isDefault: true } })
      for (const order of [listed, [...listed].reverse()]) {
        expect(defaultTemplate(order, pl.id)?.id).toBe(polish.id)
        expect(defaultTemplate(order, de.id)?.id).toBe(general.id)
      }
    } finally {
      await hr.action('saveTemplate', { template: polish.id, isDefault: false })
      await hr.action('saveTemplate', { template: general.id, isDefault: false })
    }
  })
})
