import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }
type Sharing = {
  viewers: string[]
  editors: string[]
  commenters: string[]
  everyone: 'none' | 'view' | 'comment' | 'edit'
  restricted: boolean
  inherited: { from: { id: string; title: string } | null; viewers: string[]; editors: string[]; everyone: string } | null
}

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')
const member = as('member')

describe('a page that stops taking access from its place', () => {
  async function handbook() {
    const own = (await employee.action<Entered>('enter', {})).own
    const team = (await employee.action<Made>('createPage', { parent: own, title: 'Team Handbook' })).id
    const hr = (await employee.action<Made>('createPage', { parent: team, title: 'Salary Bands' })).id
    const inside = (await employee.action<Made>('createPage', { parent: hr, title: 'Band Review' })).id
    await employee.action('sharePage', { id: team, viewers: [people.colleague.id, people.member.id], editors: [people.manager.id] })
    const seen = await employee.action<Sharing>('sharePage', { id: hr, commenters: [people.member.id] })
    return { ids: { own, team, hr, inside }, seen }
  }

  it('shows what a page takes from its place next to its own sharing', async () => {
    const { ids, seen } = await handbook()
    expect(seen.restricted).toBe(false)
    expect(seen.inherited?.from?.id).toBe(ids.team)
    expect(seen.inherited?.viewers.sort()).toEqual([people.colleague.id, people.member.id].sort())
    expect(seen.inherited?.editors).toEqual(expect.arrayContaining([people.manager.id, people.employee.id]))
    expect((await colleague.collection('pages').get(ids.inside))?.title).toBe('Band Review')
  })

  it('keeps everyone who reaches it as its own access, to take people off one by one', async () => {
    const { ids } = await handbook()
    await expect(colleague.action('setInherit', { id: ids.hr, inherit: false })).rejects.toMatchObject({ status: 403 })
    const narrowed = await employee.action<Sharing>('setInherit', { id: ids.hr, inherit: false })
    expect(narrowed.restricted).toBe(true)
    expect(narrowed.viewers.sort()).toEqual([people.colleague.id, people.member.id].sort())
    expect(narrowed.editors).toEqual(expect.arrayContaining([people.manager.id, people.employee.id]))
    expect(narrowed.commenters).toEqual([people.member.id])
    expect((await colleague.collection('pages').get(ids.hr))?.title).toBe('Salary Bands')

    await employee.action('sharePage', { id: ids.hr, viewers: [] })
    expect(await colleague.collection('pages').get(ids.hr)).toBeNull()
    expect(await colleague.collection('pages').get(ids.inside)).toBeNull()
    expect((await colleague.collection('pages').get(ids.team))?.title).toBe('Team Handbook')
    expect((await member.collection('pages').get(ids.inside))?.title).toBe('Band Review')
  })

  it('keeps its own access when it moves, and inherits again on request', async () => {
    const { ids } = await handbook()
    await employee.action('setInherit', { id: ids.hr, inherit: false })
    await employee.action('sharePage', { id: ids.hr, viewers: [] })
    const elsewhere = (await employee.action<Made>('createPage', { parent: ids.own, title: 'Archive Shelf' })).id
    await employee.action('movePage', { id: ids.hr, parent: elsewhere })
    expect(await colleague.collection('pages').get(ids.inside)).toBeNull()
    expect((await manager.collection('pages').get(ids.inside))?.title).toBe('Band Review')

    await employee.action('movePage', { id: ids.hr, parent: ids.team })
    const again = await employee.action<Sharing>('setInherit', { id: ids.hr, inherit: true })
    expect(again.restricted).toBe(false)
    expect((await colleague.collection('pages').get(ids.inside))?.title).toBe('Band Review')
  })

  it('sets what everyone may do only on a page that stops taking access', async () => {
    const { ids } = await handbook()
    await expect(employee.action('sharePage', { id: ids.hr, everyone: 'view' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('setInherit', { id: ids.own, inherit: false })).rejects.toMatchObject({ status: 409 })
  })
})
