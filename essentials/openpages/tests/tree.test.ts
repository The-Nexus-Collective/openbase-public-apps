import { describe, expect, it } from 'vitest'
import { as, client, people, revisionsOf } from './helpers'

type Entered = { own: string; company: string | null; legacy: number }
type Made = { id: string; slug: string; title: string; parent: string | null; kind: string }
type Tree = { nodes: { id: string; title: string; parent: string | null; kind: string; private: boolean }[]; own: string | null; company: string | null; admin: boolean; legacy: number }
type Sharing = { everyone: 'none' | 'view' | 'edit'; private: boolean; adminManaged: boolean }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

describe('spaces and the page tree', () => {
  it('[S40] puts a new page inside a space, where everyone who may change the space reads and changes it', async () => {
    const entered = await employee.action<Entered>('enter', {})
    expect(entered.company).toBeTruthy()
    const page = await employee.action<Made>('createPage', { parent: entered.company, title: 'Onboarding Checklist' })
    expect(page).toMatchObject({ slug: 'onboarding-checklist', parent: entered.company, kind: 'page' })
    expect(await employee.collection('pages').get(page.id)).toMatchObject({ membersView: false, membersEdit: false, adminManaged: false })

    expect((await colleague.collection('pages').get(page.id))?.title).toBe('Onboarding Checklist')
    await colleague.action('editPage', { id: page.id, body: '## First day\n\nPick up the badge at the front desk.' })
    expect((await employee.collection('pages').get(page.id))?.body).toContain('front desk')
    const below = await colleague.action<Made>('createPage', { parent: page.id, title: 'Badge Office Hours' })
    expect(below.parent).toBe(page.id)
  })

  it('[S41] refuses a new page from someone who may only view the place', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Staff Handbook', access: 'view' })
    expect(space.kind).toBe('space')
    expect((await member.collection('pages').get(space.id))?.title).toBe('Staff Handbook')
    await expect(member.action('createPage', { parent: space.id, title: 'My Addition' })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('renamePage', { id: space.id, title: 'Mine now' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S42] lets an admin create a space and say what everyone may do in it', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Projects Open', access: 'edit' })
    const page = await member.action<Made>('createPage', { parent: space.id, title: 'Warehouse Move' })
    expect((await colleague.collection('pages').get(page.id))?.title).toBe('Warehouse Move')
    const view = await client.action<{ sharing: Sharing }>('pageView', { id: space.id })
    expect(view.sharing).toMatchObject({ everyone: 'edit', private: false, adminManaged: true })
  })

  it('[S43] refuses a space, or a change of what everyone may do in one, from someone who is no admin', async () => {
    await expect(employee.action('createSpace', { title: 'Shadow Space', access: 'edit' })).rejects.toMatchObject({ status: 403 })
    const space = await client.action<Made>('createSpace', { title: 'Projects Open', access: 'edit' })
    await expect(employee.action('setSpaceAccess', { id: space.id, access: 'none' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('renamePage', { id: space.id, title: 'Ours' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('sharePage', { id: space.id, editors: [people.employee.id] })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('archivePage', { id: space.id })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('editPage', { id: space.id, title: 'Ours', body: 'Taken over.' })).rejects.toMatchObject({ status: 403 })
    expect((await client.collection('pages').get(space.id))?.title).toBe('Projects Open')
    const own = (await employee.action<Entered>('enter', {})).own
    await expect(client.action('setSpaceAccess', { id: own, access: 'view' })).rejects.toMatchObject({ status: 404 })
  })

  it('[S44] [S55] closes a space to everyone but the people named, and admins still reach it', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Projects Open', access: 'edit' })
    const page = await member.action<Made>('createPage', { parent: space.id, title: 'Warehouse Move' })
    await client.action('sharePage', { id: space.id, editors: [people.colleague.id] })
    const closed = await client.action<Sharing>('setSpaceAccess', { id: space.id, access: 'none' })
    expect(closed.everyone).toBe('none')
    expect(await member.collection('pages').get(page.id)).toBeNull()
    expect(await member.collection('pages').get(space.id)).toBeNull()
    await expect(member.action('readPage', { page: page.id })).rejects.toMatchObject({ status: 404 })
    expect((await colleague.collection('pages').get(page.id))?.title).toBe('Warehouse Move')
    await colleague.action('editPage', { id: page.id, body: '## Date\n\nThe move is in week 12.' })

    expect((await client.collection('pages').get(page.id))?.title).toBe('Warehouse Move')
    await client.action('renamePage', { id: page.id, title: 'Warehouse Move 2027' })
    expect((await client.collection('pages').get(page.id))?.title).toBe('Warehouse Move 2027')
  })

  it('[S45] gives every person a private space of their own on first use', async () => {
    const first = await employee.action<Entered>('enter', {})
    const again = await employee.action<Entered>('enter', {})
    expect(again.own).toBe(first.own)
    expect((await colleague.action<Entered>('enter', {})).own).not.toBe(first.own)

    const note = await employee.action<Made>('createPage', { parent: first.own, title: 'Review Notes' })
    await employee.action('editPage', { id: note.id, body: '## Next\n\nAsk for the [[onboarding-checklist]] review.' })
    expect((await employee.collection('pages').get(note.id))?.title).toBe('Review Notes')
    const view = await employee.action<{ sharing: Sharing; path: { id: string }[] }>('pageView', { id: note.id })
    expect(view.path.map((p) => p.id)).toEqual([first.own])
    expect((await employee.action<{ sharing: Sharing }>('pageView', { id: first.own })).sharing).toMatchObject({ private: true, adminManaged: false })
  })

  it('[S60] never takes a page someone else made for a person\'s private space', async () => {
    const manager = as('manager')
    const company = (await manager.action<Entered>('enter', {})).company
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(people.member.id))), (b) => b.toString(16).padStart(2, '0')).join('')
    const lure = await manager.action<Made>('createPage', { parent: company, title: `private ${digest.slice(0, 24)}` })
    expect(lure.slug).toBe(`private-${digest.slice(0, 24)}`)

    const own = (await member.action<Entered>('enter', {})).own
    expect(own).not.toBe(lure.id)
    const space = await member.collection('pages').get(own)
    expect(space).toMatchObject({ kind: 'space', privateOf: [people.member.id], membersView: false, membersEdit: false, adminManaged: false })
    expect(space?.parent ?? null).toBeNull()
    expect(await manager.collection('pages').get(own)).toBeNull()
  })

  it('[S46] keeps a private space closed to everyone else, admins included', async () => {
    const own = (await employee.action<Entered>('enter', {})).own
    const note = await employee.action<Made>('createPage', { parent: own, title: 'Review Notes' })
    await employee.action('editPage', { id: note.id, body: '## Next\n\nAsk for the [[onboarding-checklist]] review.' })
    for (const other of [client, colleague]) {
      expect(await other.collection('pages').get(own)).toBeNull()
      expect(await other.collection('pages').get(note.id)).toBeNull()
      await expect(other.action('pageView', { id: note.id })).rejects.toMatchObject({ status: 404 })
      await expect(other.action('createPage', { parent: own, title: 'Intruder' })).rejects.toMatchObject({ status: 404 })
      expect((await other.collection('revisions').list({ where: { page: note.id } })).length).toBe(0)
      expect((await other.collection('links').list({ where: { page: note.id } })).length).toBe(0)
      expect((await employee.collection('links').list({ where: { page: note.id } })).length).toBe(1)
      expect((await other.collection('pages').list({ where: { slug: note.slug } })).length).toBe(0)
      expect((await other.collection('pages').search({ query: 'Review Notes' })).items.map((hit) => hit.record.id)).not.toContain(note.id)
      expect((await other.action<Tree>('tree', {})).nodes.map((n) => n.id)).not.toContain(note.id)
    }
  })

  it('[S58] renames a page and keeps its slug, with the earlier title in the history', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const page = await employee.action<Made>('createPage', { parent: company, title: 'Onboarding Checklist' })
    const renamed = await employee.action<Made>('renamePage', { id: page.id, title: 'Onboarding' })
    expect(renamed).toMatchObject({ title: 'Onboarding', slug: page.slug })
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ kind: 'manual_edit', title: 'Onboarding Checklist' })
    await expect(employee.action('renamePage', { id: page.id, title: '   ' })).rejects.toMatchObject({ status: 422 })
  })

  it('[S59] lists the spaces and pages a person may read as a tree', async () => {
    const { own, company } = await employee.action<Entered>('enter', {})
    const onboarding = await employee.action<Made>('createPage', { parent: company, title: 'Onboarding' })
    const badge = await colleague.action<Made>('createPage', { parent: onboarding.id, title: 'Badge Office Hours' })
    await employee.action('createPage', { parent: own, title: 'Review Notes' })
    await client.action('createSpace', { title: 'Staff Handbook', access: 'view' })
    const closed = await client.action<Made>('createSpace', { title: 'Projects Closed', access: 'none' })
    await client.action('createPage', { parent: closed.id, title: 'Warehouse Move 2027' })
    const mine = await employee.action<Tree>('tree', {})
    const titles = mine.nodes.map((n) => n.title)
    expect(titles).toEqual(expect.arrayContaining(['Company', 'Private', 'Onboarding', 'Badge Office Hours', 'Review Notes', 'Staff Handbook']))
    expect(titles).not.toContain('Warehouse Move 2027')
    expect(mine.admin).toBe(false)
    expect(mine.nodes.filter((n) => n.private).map((n) => n.id)).toEqual([mine.own])
    const below = mine.nodes.find((n) => n.id === badge.id)
    expect(mine.nodes.find((n) => n.id === below?.parent)?.title).toBe('Onboarding')

    const theirs = await colleague.action<Tree>('tree', {})
    expect(theirs.nodes.map((n) => n.title)).not.toContain('Review Notes')
    expect((await client.action<Tree>('tree', {})).admin).toBe(true)
  })
})
