import { beforeAll, describe, expect, it } from 'vitest'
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
  let own = ''
  beforeAll(async () => {
    own = (await employee.action<Entered>('enter', {})).own
  })

  async function handbook() {
    const team = (await employee.action<Made>('createPage', { parent: own, title: 'Team Handbook' })).id
    const [hr] = await Promise.all([
      employee.action<Made>('createPage', { parent: team, title: 'Salary Bands' }).then((m) => m.id),
      employee.action('sharePage', { id: team, viewers: [people.colleague.id, people.member.id], editors: [people.manager.id] }),
    ])
    const [inside, seen] = await Promise.all([
      employee.action<Made>('createPage', { parent: hr, title: 'Band Review' }).then((m) => m.id),
      employee.action<Sharing>('sharePage', { id: hr, commenters: [people.member.id] }),
    ])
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
    const [narrowed] = await Promise.all([
      employee.action<Sharing>('setInherit', { id: ids.hr, inherit: false }),
      expect(colleague.action('setInherit', { id: ids.hr, inherit: false })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(narrowed.restricted).toBe(true)
    expect(narrowed.viewers.sort()).toEqual([people.colleague.id, people.member.id].sort())
    expect(narrowed.editors).toEqual(expect.arrayContaining([people.manager.id, people.employee.id]))
    expect(narrowed.commenters).toEqual([people.member.id])
    expect((await colleague.collection('pages').get(ids.hr))?.title).toBe('Salary Bands')

    await employee.action('sharePage', { id: ids.hr, viewers: [] })
    const [hr, inside, team, theirs] = await Promise.all([
      colleague.collection('pages').get(ids.hr),
      colleague.collection('pages').get(ids.inside),
      colleague.collection('pages').get(ids.team),
      member.collection('pages').get(ids.inside),
    ])
    expect(hr).toBeNull()
    expect(inside).toBeNull()
    expect(team?.title).toBe('Team Handbook')
    expect(theirs?.title).toBe('Band Review')
  })

  async function narrowedElsewhere() {
    const { ids } = await handbook()
    const [, elsewhere] = await Promise.all([
      employee.action('setInherit', { id: ids.hr, inherit: false }),
      employee.action<Made>('createPage', { parent: ids.own, title: 'Archive Shelf' }).then((m) => m.id),
    ])
    await employee.action('sharePage', { id: ids.hr, viewers: [] })
    await employee.action('movePage', { id: ids.hr, parent: elsewhere })
    return ids
  }

  it('keeps its own access when it moves', async () => {
    const ids = await narrowedElsewhere()
    const [theirs, managers] = await Promise.all([colleague.collection('pages').get(ids.inside), manager.collection('pages').get(ids.inside)])
    expect(theirs).toBeNull()
    expect(managers?.title).toBe('Band Review')
  })

  it('inherits again on request once moved back', async () => {
    const [team, elsewhere] = await Promise.all(['Team Handbook', 'Archive Shelf'].map((title) => employee.action<Made>('createPage', { parent: own, title }).then((m) => m.id)))
    const hr = (await employee.action<Made>('createPage', { parent: team, title: 'Salary Bands' })).id
    const [inside] = await Promise.all([
      employee.action<Made>('createPage', { parent: hr, title: 'Band Review' }).then((m) => m.id),
      employee.action('setInherit', { id: hr, inherit: false }),
    ])
    await Promise.all([employee.action('sharePage', { id: team, viewers: [people.colleague.id] }), employee.action('movePage', { id: hr, parent: elsewhere })])
    await employee.action('movePage', { id: hr, parent: team })
    const again = await employee.action<Sharing>('setInherit', { id: hr, inherit: true })
    expect(again.restricted).toBe(false)
    expect((await colleague.collection('pages').get(inside))?.title).toBe('Band Review')
  })

  it('lets everyone at the workspace read a page that still takes access from its place', async () => {
    const page = (await employee.action<Made>('createPage', { parent: own, title: 'Parking Rules' })).id
    const [shared] = await Promise.all([employee.action<Sharing>('sharePage', { id: page, everyone: 'view' }), expect(employee.action('setInherit', { id: own, inherit: false })).rejects.toMatchObject({ status: 409 })])
    expect(shared).toMatchObject({ everyone: 'view', restricted: false })
    expect((await colleague.collection('pages').get(page))?.title).toBe('Parking Rules')
    await employee.action('sharePage', { id: page, everyone: 'none' })
    expect(await colleague.collection('pages').get(page)).toBeNull()
  })

  it('leaves what everyone may do in a space to the space access', async () => {
    await expect(employee.action('sharePage', { id: own, everyone: 'view' })).rejects.toMatchObject({ status: 409 })
  })
})
