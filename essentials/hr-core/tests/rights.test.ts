import { describe, expect, it } from 'vitest'
import { as, day, hire, hr, people, settle, unique, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Team = { id: string; teamsCovered: string[] }
type Overview = { canNotes: boolean; notes: unknown[] }

const member = as('member')

describe('finer HR rights', () => {
  it('[S99] an HR team covers a department with the teams inside it, and may be only for some relationships', async () => {
    const dept = await hr.action<{ id: string }>('saveTeam', { name: unique('Werk'), kind: 'department' })
    const line = await hr.action<{ id: string }>('saveTeam', { name: unique('Montage'), parent: dept.id })
    const team = await hr.action<Team>('saveHrTeam', { name: unique('Ausbildung Werk'), people: [people.member.id], teams: [dept.id], relationships: ['apprentice'] })
    expect([...team.teamsCovered].sort()).toEqual([dept.id, line.id].sort())
    await expect(hr.action('saveHrTeam', { name: 'Wrong', teams: [dept.id], relationships: ['astronaut'] })).rejects.toMatchObject({ status: 400 })
    try {
      const [trainee, worker] = await Promise.all([
        hireNow({ firstName: 'Alex', lastName: unique('Azubi'), relationship: 'apprentice', team: line.id, startDate: day(-30) }),
        hireNow({ firstName: 'Wim', lastName: unique('Werker'), team: line.id, startDate: day(-30) }),
      ])
      await settle()
      expect(await member.collection('employees').get(trainee.employee)).not.toBeNull()
      expect(await member.collection('employees').get(worker.employee)).toBeNull()
      await expect(member.action('hire', { firstName: 'Nia', lastName: unique('Nope'), team: line.id, startDate: day(5) })).rejects.toMatchObject({ status: 403 })
      // A team made inside the department comes under the HR team at once.
      const cell = await hr.action<{ id: string }>('saveTeam', { name: unique('Zelle'), parent: line.id })
      expect((await hr.collection('hrTeams').get(team.id))?.teamsCovered).toContain(cell.id)
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S100] notes and exports are rights of their own', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Rechte GmbH') })
    const team = await hr.action<Team>('saveHrTeam', { name: unique('HR Rechte'), people: [people.member.id], legalEntities: [entity.id], personalDetails: true })
    try {
      const made = await hire({ firstName: 'Nora', lastName: unique('Notiz'), legalEntity: entity.id, startDate: day(-30) })
      await hr.action('addNote', { employee: made.employee, text: 'Only for HR with the notes right.' })
      await expect(member.action('addNote', { employee: made.employee, text: 'Mine' })).rejects.toMatchObject({ status: 403 })
      expect(await member.action<Overview>('personOverview', { employee: made.employee })).toMatchObject({ canNotes: false, notes: [] })
      expect(await member.collection('notes').list({ where: { employee: made.employee } })).toEqual([])
      expect((await member.action<{ canExport: boolean }>('listPeople', {})).canExport).toBe(false)
      await expect(member.action('disabilityList', {})).rejects.toMatchObject({ status: 403 })

      await hr.action('saveHrTeam', { team: team.id, notes: true, export: true })
      await settle()
      expect((await member.action<Overview>('personOverview', { employee: made.employee })).notes.length).toBe(1)
      await member.action('addNote', { employee: made.employee, text: 'Now I may.' })
      expect((await member.action<{ canExport: boolean }>('listPeople', {})).canExport).toBe(true)
      await member.action('disabilityList', {})
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })
})
