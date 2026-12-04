import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { teamsUnder, teamTree, type Team } from '../shared/teams'
import { as, company, hr, settle, type Company, type Made } from './helpers'

const COMPANY = '00000000-0000-4000-8000-00000000c001'
const ENGINEERING = '00000000-0000-4000-8000-00000000c002'
const BACKEND = '00000000-0000-4000-8000-00000000c003'
const SALES = '00000000-0000-4000-8000-00000000c004'

const tree: Team[] = [
  { ref: SALES, name: 'Sales', kind: 'department', parent: COMPANY },
  { ref: BACKEND, name: 'Backend', kind: 'team', parent: ENGINEERING },
  { ref: COMPANY, name: 'Acme', kind: 'department', parent: null },
  { ref: ENGINEERING, name: 'Engineering', kind: 'department', parent: COMPANY },
]

describe('departments and teams (pure)', () => {
  it('a department holds its teams and theirs; the tree lists a parent before its teams, siblings by name', () => {
    expect([...teamsUnder(tree, ENGINEERING)].sort()).toEqual([ENGINEERING, BACKEND].sort())
    expect(teamsUnder(tree, COMPANY).size).toBe(4)
    expect(teamTree(tree, (a, b) => a.localeCompare(b)).map((x) => x.path.join(' › '))).toEqual(['Acme', 'Acme › Engineering', 'Acme › Engineering › Backend', 'Acme › Sales'])
    const loop: Team[] = [{ ref: 'a', name: 'A', kind: null, parent: 'b' }, { ref: 'b', name: 'B', kind: null, parent: 'a' }]
    expect(teamTree(loop, (a, b) => a.localeCompare(b))).toHaveLength(2)
  })
})

let c: Company
/** The team@1 refs of the fake, by the ids above. */
let ref: Record<string, string>
/** The record id inside a ref of a fake, to give the same record again. */
const idOf = (r: string) => r.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)![0]
beforeAll(async () => {
  const teams = await fakeHolder('team@1', { records: tree.map((t) => ({ id: t.ref, name: t.name, kind: t.kind, ...(t.parent ? { parent: t.parent } : {}) })) })
  ref = Object.fromEntries(tree.map((t, i) => [t.ref, teams.refs[i]!]))
  c = await company('FR', { team: ref[BACKEND] }, { team: ref[SALES] })
})

describe('the team calendar by department (Till, 2026-12-03)', () => {
  it('[S64] every member reads HR Core’s departments; an absence carries the person’s team, which follows HR Core', async () => {
    const mine = await as('employee').action<Made>('requestAbsence', { type: 'vacation', startDate: '2047-06-03', endDate: '2047-06-04' })
    const theirs = await as('colleague').action<Made>('requestAbsence', { type: 'vacation', startDate: '2047-06-03', endDate: '2047-06-04' })
    await settle()
    const read = await as('colleague').action<{ teams: Team[] }>('teams', {})
    expect(read.teams.map((t) => t.name).sort()).toEqual(['Acme', 'Backend', 'Engineering', 'Sales'])
    const engineering = read.teams.find((t) => t.name === 'Engineering')!
    const under = teamsUnder(read.teams, engineering.ref)
    const seen = (await as('colleague').collection('absences').list({ where: { startDate: '2047-06-03' }, limit: 10 })) as { id: string; team: string | null }[]
    expect(seen.filter((a) => a.team && under.has(a.team)).map((a) => a.id)).toEqual([mine.id])
    expect(seen.find((a) => a.id === theirs.id)?.team).toBe(read.teams.find((t) => t.name === 'Sales')!.ref)

    // HR moves the person to Sales: their absences from today on follow at the next run.
    await fakeHolder('employment@1', {
      records: [
        { id: idOf(c.eEmployee), employee: c.employee, legalEntity: c.entity, startDate: '2026-01-01', relationship: 'employee', manager: c.manager, team: ref[SALES] },
        { id: idOf(c.eManager), employee: c.manager, legalEntity: c.entity, startDate: '2026-01-01', relationship: 'employee' },
        { id: idOf(c.eColleague), employee: c.colleague, legalEntity: c.entity, startDate: '2026-01-01', relationship: 'employee', manager: c.manager, team: ref[SALES] },
      ],
    })
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(((await hr.collection('absences').get(mine.id)) as { team: string | null }).team).toBe(ref[SALES])
  })
})
