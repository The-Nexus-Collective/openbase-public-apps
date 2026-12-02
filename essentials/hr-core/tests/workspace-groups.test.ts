import { describe, expect, it } from 'vitest'
import { groupCountsOf, keptGroups } from '../shared/kept-groups'
import { as, hr, personOf, unique } from './helpers'

type Last = { status: string; groups: number; people: number } | null

const member = as('member')

describe('groups HR Core keeps in the workspace', () => {
  it('[S202] HR Core puts everyone working here whose employment matches every choice in a group; who has no account, left or is no member stays out', () => {
    const rules = [
      { id: 'acme', name: '  Acme ', legalEntities: ['acme'] },
      { id: 'eng', name: 'Engineering apprentices', teams: ['eng'], relationships: ['apprentice'] },
      { id: 'all', name: 'Everyone' },
      { id: 'leads', name: 'Leads', jobTitles: ['team lead'] },
    ]
    const teams = [{ id: 'eng', parent: null }, { id: 'platform', parent: 'eng' }]
    const employments = [
      { employee: 'ada', legalEntity: 'acme', team: 'platform', relationship: 'apprentice', state: 'active' },
      { employee: 'bo', legalEntity: 'acme', team: 'platform', relationship: 'employee', jobTitle: 'Team Lead', state: 'leaving' },
      { employee: 'cy', legalEntity: 'beta', team: null, relationship: 'employee', state: 'active' },
      { employee: 'dee', legalEntity: 'acme', relationship: 'employee', state: 'active' },
      { employee: 'eli', legalEntity: 'acme', relationship: 'employee', state: 'left' },
      { employee: 'fay', legalEntity: 'acme', relationship: 'employee', state: 'active' },
    ]
    const people = [
      { id: 'ada', account: 'a-ada' },
      { id: 'bo', account: 'a-bo' },
      { id: 'cy', account: 'a-cy' },
      { id: 'dee', account: null },
      { id: 'eli', account: 'a-eli' },
      { id: 'fay', account: 'a-fay' },
    ]
    const set = keptGroups(rules, teams, employments, people, new Set(['a-ada', 'a-bo', 'a-cy', 'a-eli']))
    expect(set.groups).toEqual([
      { key: 'group:acme', name: 'Acme', members: ['a-ada', 'a-bo'] },
      { key: 'group:all', name: 'Everyone', members: ['a-ada', 'a-bo', 'a-cy'] },
      { key: 'group:eng', name: 'Engineering apprentices', members: ['a-ada'] },
      { key: 'group:leads', name: 'Leads', members: ['a-bo'] },
    ])
    expect(groupCountsOf(set)).toEqual({ groups: 4, people: 3 })
  })

  it('[S203] HR defines a group, sends it and deletes it; members can neither define, send nor read the groups', async () => {
    const me = await personOf('employee')
    const [employment] = await hr.collection('employments').list({ where: { employee: me.employee }, limit: 1 })
    await expect(member.action('saveWorkspaceGroup', { name: unique('Group') })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('sendGroupsToWorkspace', {})).rejects.toMatchObject({ status: 403 })
    await expect(member.action('workspaceGroupKeeping', {})).rejects.toMatchObject({ status: 403 })
    const name = unique('Everyone at')
    const group = await hr.action<{ id: string }>('saveWorkspaceGroup', { name, description: 'For the IT roles', legalEntities: [employment!.legalEntity] })
    await expect(hr.action('saveWorkspaceGroup', { name: ` ${name.toUpperCase()} ` })).rejects.toMatchObject({ status: 400 })
    const sent = await hr.action<NonNullable<Last>>('sendGroupsToWorkspace', {})
    // On the platform an Essential's test workspace takes the write; the local runner installs HR Core as a fresh app, which the OS does not count as an Essential, so it refuses and HR Core says it may not keep groups.
    expect(['applied', 'notChosen']).toContain(sent.status)
    expect(sent.groups).toBeGreaterThanOrEqual(1)
    expect(sent.people).toBeGreaterThanOrEqual(1)
    expect((await hr.action<{ last: Last }>('workspaceGroupKeeping', {})).last).toMatchObject({ status: sent.status, groups: sent.groups })
    await hr.action('deleteWorkspaceGroup', { group: group.id })
    expect(await hr.collection('workspaceGroups').get(group.id)).toBeNull()
  })
})
