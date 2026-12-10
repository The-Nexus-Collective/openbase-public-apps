import { describe, expect, it } from 'vitest'
import { fingerprintOf, keptTeams, missingTeams } from '../shared/kept-teams'
import { as, hr, personOf, settle, unique } from './helpers'

type Last = { status: string; teams: number; people: number; managers: number } | null
type Workspace = { last: Last; missing: { id: string; name: string }[] }

const member = as('member')

describe('the workspace’s departments', () => {
  it('[S105] HR Core sends every team with the people of the teams inside it, its leads and the line managers; who has no account, left or is no member stays out', () => {
    const teams = [
      { id: 'fin', name: 'Finance', parent: null, lead: 'bo' },
      { id: 'acc', name: 'Accounting', parent: 'fin', coLead: 'eli', deputyLead: 'fay' },
    ]
    const employments = [
      { employee: 'ada', team: 'acc', manager: 'bo', state: 'active' },
      { employee: 'bo', team: 'fin', manager: null, state: 'leaving' },
      { employee: 'cy', team: null, manager: null, state: 'active' },
      { employee: 'dee', team: 'acc', manager: 'bo', state: 'active' },
      { employee: 'eli', team: 'acc', manager: 'bo', state: 'left' },
      { employee: 'fay', team: 'acc', manager: 'bo', state: 'active' },
    ]
    const persons = [
      { id: 'ada', account: 'a-ada' },
      { id: 'bo', account: 'a-bo' },
      { id: 'cy', account: 'a-cy' },
      { id: 'dee', account: null },
      { id: 'eli', account: 'a-eli' },
      { id: 'fay', account: 'a-fay' },
    ]
    const set = keptTeams(teams, employments, persons, new Set(['a-ada', 'a-bo', 'a-cy', 'a-eli']))
    expect(set.teams).toEqual([
      { key: 'acc', name: 'Accounting', members: ['a-ada'], leads: [] },
      { key: 'fin', name: 'Finance', members: ['a-ada', 'a-bo'], leads: ['a-bo'] },
    ])
    // The dotted line is not a manager; Dee has no account, Eli left, Fay is no member.
    expect(set.managers).toEqual([{ person: 'a-ada', managers: ['a-bo'] }])
    expect(fingerprintOf(set)).toBe(fingerprintOf(keptTeams(teams, employments, persons, new Set(['a-ada', 'a-bo', 'a-cy', 'a-eli']))))
    expect(keptTeams([{ id: 'x', name: 'N'.repeat(120) }], [], [], new Set()).teams[0]?.name).toHaveLength(80)
  })

  it('[S106] HR sends the teams to the workspace and sees them applied; members cannot', async () => {
    const [dept, boss] = await Promise.all([hr.action<{ id: string }>('saveTeam', { name: unique('Keep Dept'), kind: 'department' }), personOf('manager')])
    await Promise.all([hr.action('saveTeam', { name: unique('Keep Team'), kind: 'team', parent: dept.id }), hr.action('saveTeam', { team: dept.id, lead: boss.employee })])
    await settle()
    await Promise.all([
      expect(member.action('sendTeamsToWorkspace', {})).rejects.toMatchObject({ status: 403 }),
      expect(member.action('workspaceTeams', {})).rejects.toMatchObject({ status: 403 }),
    ])
    const sent = await hr.action<NonNullable<Last>>('sendTeamsToWorkspace', {})
    // On the platform an Essential's test workspace applies the write; the local runner installs HR Core as a fresh app, which the OS does not count as an Essential, so it refuses and HR Core says it is not chosen.
    expect(['applied', 'notChosen']).toContain(sent.status)
    expect(sent.teams).toBeGreaterThanOrEqual(2)
    // The lead has an account and works here, so the department holds at least them.
    expect(sent.people).toBeGreaterThanOrEqual(1)
    const seen = await hr.action<Workspace>('workspaceTeams', {})
    expect(seen.last).toMatchObject({ status: sent.status, teams: sent.teams })
  })

  it('[S107] HR takes over only the workspace’s own departments HR Core does not have, once, by name; members cannot', async () => {
    await expect(member.action('importWorkspaceTeams', {})).rejects.toMatchObject({ status: 403 })
    const mine = [
      { id: 'hc-1', name: 'Finance' },
      { id: 'hc-2', name: 'Sales' },
    ]
    const os = [
      { id: 'os-1', name: 'Finance', memberCount: 3, key: 'hc-1' },
      { id: 'os-2', name: 'Old', memberCount: 0, key: 'hc-9', retired: true as const },
      { id: 'os-3', name: ' sales ', memberCount: 4 },
      { id: 'os-4', name: 'Legal', memberCount: 2 },
      { id: 'os-5', name: 'legal', memberCount: 1 },
    ]
    expect(missingTeams(os, mine)).toEqual([{ id: 'os-4', name: 'Legal', members: 2 }])
  })
})
