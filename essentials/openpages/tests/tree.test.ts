import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people, revisionsOf } from './helpers'

type Entered = { own: string; company: string | null; legacy: number }
type Made = { id: string; slug: string; title: string; parent: string | null; kind: string }
type Tree = { nodes: { id: string; title: string; parent: string | null; kind: string; private: boolean }[]; own: string | null; company: string | null; admin: boolean; legacy: number }
type Sharing = { everyone: 'none' | 'view' | 'edit'; private: boolean; adminManaged: boolean }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

let entered: Entered = { own: '', company: null, legacy: 0 }

beforeAll(async () => {
  entered = await employee.action<Entered>('enter', {})
})

describe('spaces and the page tree', () => {
  it('[S40] [S58] puts a new page inside a space, where everyone who may change the space reads and changes it, and renames it keeping its slug, with the earlier title in the history', async () => {
    expect(entered.company).toBeTruthy()
    const page = await employee.action<Made>('createPage', { parent: entered.company, title: 'Onboarding Checklist' })
    expect(page).toMatchObject({ slug: 'onboarding-checklist', parent: entered.company, kind: 'page' })
    const [mine, theirs] = await Promise.all([employee.collection('pages').get(page.id), colleague.collection('pages').get(page.id)])
    expect(mine).toMatchObject({ membersView: false, membersEdit: false, adminManaged: false })
    expect(theirs?.title).toBe('Onboarding Checklist')

    await colleague.action('editPage', { id: page.id, body: '## First day\n\nPick up the badge at the front desk.' })
    const [changed, below] = await Promise.all([employee.collection('pages').get(page.id), colleague.action<Made>('createPage', { parent: page.id, title: 'Badge Office Hours' })])
    expect(changed?.body).toContain('front desk')
    expect(below.parent).toBe(page.id)

    const renamed = await employee.action<Made>('renamePage', { id: page.id, title: 'Onboarding' })
    expect(renamed).toMatchObject({ title: 'Onboarding', slug: page.slug })
    const [revisions] = await Promise.all([revisionsOf(page.id), expect(employee.action('renamePage', { id: page.id, title: '   ' })).rejects.toMatchObject({ status: 422 })])
    expect(revisions.at(-1)).toMatchObject({ kind: 'manual_edit', title: 'Onboarding Checklist' })
  })

  it('[S41] refuses a new page from someone who may only view the place', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Staff Handbook', access: 'view' })
    expect(space.kind).toBe('space')
    const [seen] = await Promise.all([
      member.collection('pages').get(space.id),
      expect(member.action('createPage', { parent: space.id, title: 'My Addition' })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('renamePage', { id: space.id, title: 'Mine now' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(seen?.title).toBe('Staff Handbook')
  })

  it('[S42] [S43] [S44] [S55] lets an admin create a space and say what everyone may do in it, refuses that from someone who is no admin, and closes it to everyone but the people named while admins still reach it', async () => {
    const [space] = await Promise.all([
      client.action<Made>('createSpace', { title: 'Projects Open', access: 'edit' }),
      expect(employee.action('createSpace', { title: 'Shadow Space', access: 'edit' })).rejects.toMatchObject({ status: 403 }),
      expect(client.action('setSpaceAccess', { id: entered.own, access: 'view' })).rejects.toMatchObject({ status: 404 }),
    ])
    const [page] = await Promise.all([
      member.action<Made>('createPage', { parent: space.id, title: 'Warehouse Move' }),
      client.action('sharePage', { id: space.id, editors: [people.colleague.id] }),
      expect(employee.action('setSpaceAccess', { id: space.id, access: 'none' })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('renamePage', { id: space.id, title: 'Ours' })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('sharePage', { id: space.id, editors: [people.employee.id] })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('archivePage', { id: space.id })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('editPage', { id: space.id, title: 'Ours', body: 'Taken over.' })).rejects.toMatchObject({ status: 403 }),
    ])
    const [seen, view, kept] = await Promise.all([
      as('manager').collection('pages').get(page.id),
      client.action<{ sharing: Sharing }>('pageView', { id: space.id }),
      client.collection('pages').get(space.id),
    ])
    expect(seen?.title).toBe('Warehouse Move')
    expect(view.sharing).toMatchObject({ everyone: 'edit', private: false, adminManaged: true })
    expect(kept?.title).toBe('Projects Open')

    const closed = await client.action<Sharing>('setSpaceAccess', { id: space.id, access: 'none' })
    expect(closed.everyone).toBe('none')
    const [hiddenPage, hiddenSpace, theirs, admins] = await Promise.all([
      member.collection('pages').get(page.id),
      member.collection('pages').get(space.id),
      colleague.collection('pages').get(page.id),
      client.collection('pages').get(page.id),
      expect(member.action('readPage', { page: page.id })).rejects.toMatchObject({ status: 404 }),
      colleague.action('editPage', { id: page.id, body: '## Date\n\nThe move is in week 12.' }),
    ])
    expect(hiddenPage).toBeNull()
    expect(hiddenSpace).toBeNull()
    expect(theirs?.title).toBe('Warehouse Move')
    expect(admins?.title).toBe('Warehouse Move')
    expect((await client.action<Made>('renamePage', { id: page.id, title: 'Warehouse Move 2027' })).title).toBe('Warehouse Move 2027')
  })

  it('[S60] never takes a page someone else made for a person\'s private space', async () => {
    const manager = as('manager')
    const company = (await manager.action<Entered>('enter', {})).company
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(people.member.id))), (b) => b.toString(16).padStart(2, '0')).join('')
    const lure = await manager.action<Made>('createPage', { parent: company, title: `private ${digest.slice(0, 24)}` })
    expect(lure.slug).toBe(`private-${digest.slice(0, 24)}`)

    const own = (await member.action<Entered>('enter', {})).own
    expect(own).not.toBe(lure.id)
    const [space, theirs] = await Promise.all([member.collection('pages').get(own), manager.collection('pages').get(own)])
    expect(space).toMatchObject({ kind: 'space', privateOf: [people.member.id], membersView: false, membersEdit: false, adminManaged: false })
    expect(space?.parent ?? null).toBeNull()
    expect(theirs).toBeNull()
  })

  it('[S45] [S46] gives every person a private space of their own on first use, closed to everyone else, admins included', async () => {
    const first = entered
    const [again, theirs, note] = await Promise.all([
      employee.action<Entered>('enter', {}),
      colleague.action<Entered>('enter', {}),
      employee.action<Made>('createPage', { parent: first.own, title: 'Review Notes' }),
    ])
    expect(again.own).toBe(first.own)
    expect(theirs.own).not.toBe(first.own)

    await employee.action('editPage', { id: note.id, body: '## Next\n\nAsk for the [[onboarding-checklist]] review.' })
    const [kept, view, space, links] = await Promise.all([
      employee.collection('pages').get(note.id),
      employee.action<{ sharing: Sharing; path: { id: string }[] }>('pageView', { id: note.id }),
      employee.action<{ sharing: Sharing }>('pageView', { id: first.own }),
      employee.collection('links').list({ where: { page: note.id } }),
    ])
    expect(kept?.title).toBe('Review Notes')
    expect(view.path.map((p) => p.id)).toEqual([first.own])
    expect(space.sharing).toMatchObject({ private: true, adminManaged: false })
    expect(links.length).toBe(1)
    const own = first.own
    await Promise.all(
      [client, colleague].flatMap((other) => [
        expect(other.collection('pages').get(own)).resolves.toBeNull(),
        expect(other.collection('pages').get(note.id)).resolves.toBeNull(),
        expect(other.action('pageView', { id: note.id })).rejects.toMatchObject({ status: 404 }),
        expect(other.action('createPage', { parent: own, title: 'Intruder' })).rejects.toMatchObject({ status: 404 }),
        expect(other.collection('revisions').list({ where: { page: note.id } }).then((r) => r.length)).resolves.toBe(0),
        expect(other.collection('links').list({ where: { page: note.id } }).then((l) => l.length)).resolves.toBe(0),
        expect(other.collection('pages').list({ where: { slug: note.slug } }).then((p) => p.length)).resolves.toBe(0),
        expect(other.collection('pages').search({ query: 'Review Notes' }).then((found) => found.items.map((hit) => hit.record.id))).resolves.not.toContain(note.id),
        expect(other.action<Tree>('tree', {}).then((t) => t.nodes.map((n) => n.id))).resolves.not.toContain(note.id),
      ]),
    )
  })

  it('[S59] lists the spaces and pages a person may read as a tree', async () => {
    const { own, company } = entered
    const [badge] = await Promise.all([
      employee.action<Made>('createPage', { parent: company, title: 'Onboarding' }).then((onboarding) => colleague.action<Made>('createPage', { parent: onboarding.id, title: 'Badge Office Hours' })),
      employee.action('createPage', { parent: own, title: 'Review Notes' }),
      client.action('createSpace', { title: 'Staff Handbook', access: 'view' }),
      client.action<Made>('createSpace', { title: 'Projects Closed', access: 'none' }).then((closed) => client.action('createPage', { parent: closed.id, title: 'Warehouse Move 2027' })),
    ])
    const [mine, theirs, admins] = await Promise.all([employee.action<Tree>('tree', {}), colleague.action<Tree>('tree', {}), client.action<Tree>('tree', {})])
    const titles = mine.nodes.map((n) => n.title)
    expect(titles).toEqual(expect.arrayContaining(['Company', 'Private', 'Onboarding', 'Badge Office Hours', 'Review Notes', 'Staff Handbook']))
    expect(titles).not.toContain('Warehouse Move 2027')
    expect(mine.admin).toBe(false)
    expect(mine.nodes.filter((n) => n.private).map((n) => n.id)).toEqual([mine.own])
    const below = mine.nodes.find((n) => n.id === badge.id)
    expect(mine.nodes.find((n) => n.id === below?.parent)?.title).toBe('Onboarding')

    expect(theirs.nodes.map((n) => n.title)).not.toContain('Review Notes')
    expect(admins.admin).toBe(true)
  })

  it('[S910] gives the sidebar the spaces, one level below what is open and the way to the open page, and pages shared by name from a closed place', async () => {
    const { company } = entered
    const make = (parent: string | null, title: string) => employee.action<Made>('createPage', { parent, title })
    const lane = await make(company, 'Sidebar Lane')
    const step = await make(lane.id, 'Sidebar Step')
    const deeper = await make(step.id, 'Sidebar Deeper')
    const deepest = await make(deeper.id, 'Sidebar Deepest')
    const closed = await client.action<Made>('createSpace', { title: 'Sidebar Closed', access: 'none' })
    const [lent, kept] = await Promise.all([client.action<Made>('createPage', { parent: closed.id, title: 'Sidebar Lent' }), client.action<Made>('createPage', { parent: closed.id, title: 'Sidebar Kept' })])
    await client.action('sharePage', { id: lent.id, viewers: [people.colleague.id] })
    const ids = (t: Tree) => t.nodes.map((n) => n.id)
    const [first, opened, at, theirs] = await Promise.all([
      employee.action<Tree>('sidebarTree', {}),
      employee.action<Tree>('sidebarTree', { open: [step.id] }),
      employee.action<Tree>('sidebarTree', { at: deepest.id }),
      colleague.action<Tree>('sidebarTree', {}),
    ])
    expect(ids(first)).toEqual(expect.arrayContaining([company, first.own, lane.id, step.id]))
    expect(ids(first)).not.toContain(deeper.id)
    expect(ids(opened)).toEqual(expect.arrayContaining([deeper.id, deepest.id]))
    expect(ids(at)).toEqual(expect.arrayContaining([lane.id, step.id, deeper.id, deepest.id]))
    expect(ids(first)).not.toContain(lent.id)
    expect(theirs.nodes.find((n) => n.id === lent.id)).toMatchObject({ parent: closed.id })
    expect(ids(theirs)).not.toContain(closed.id)
    expect(ids(theirs)).not.toContain(kept.id)
    await expect(employee.action('sidebarTree', { open: ['not an id'] })).rejects.toMatchObject({ status: 422 })
  })

  it('[S913] finds pages to pick by their title, ids or slugs, as far as the person may read them, without the whole tree', async () => {
    type Found = { pages: { id: string; slug: string; title: string; kind: string }[] }
    const closed = await client.action<Made>('createSpace', { title: 'Finder Closed', access: 'none' })
    const [shown, hidden] = await Promise.all([employee.action<Made>('createPage', { parent: entered.company, title: 'Finder Gate Plan' }), client.action<Made>('createPage', { parent: closed.id, title: 'Finder Gate Secret' })])
    const titles = (f: Found) => f.pages.map((p) => p.title)
    const [byTitle, spaces, named, admins] = await Promise.all([
      employee.action<Found>('findPages', { query: 'finder gate' }),
      employee.action<Found>('findPages', { kinds: ['space'], limit: 200 }),
      employee.action<Found>('findPages', { ids: [shown.id, hidden.id], slugs: [] }),
      client.action<Found>('findPages', { query: 'Finder Gate' }),
    ])
    expect(titles(byTitle)).toEqual(['Finder Gate Plan'])
    expect(spaces.pages.every((p) => p.kind === 'space')).toBe(true)
    expect(spaces.pages.map((p) => p.id)).toContain(entered.company)
    expect(named.pages.map((p) => p.id)).toEqual([shown.id])
    expect(titles(admins)).toEqual(expect.arrayContaining(['Finder Gate Plan', 'Finder Gate Secret']))
    expect((await employee.action<Found>('findPages', { slugs: [shown.slug] })).pages.map((p) => p.id)).toEqual([shown.id])
    await expect(employee.action('findPages', { kinds: ['row'] })).rejects.toMatchObject({ status: 422 })
  })
})
