import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient, TEST_EMAILS } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle } from './helpers'

type Made = { id: string; title: string }
type Entered = { own: string; company: string }
type Rules = { membersInvite: boolean; ownersArrange: boolean; noPublicLinks: boolean; noGuests: boolean; noExport: boolean; manage: boolean }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

let places: Entered = { own: '', company: '' }
beforeAll(async () => {
  places = await employee.action<Entered>('enter', {})
})

const ownDatabase = (title: string) => employee.action<{ id: string; view: string }>('createDatabase', { parent: places.own, title })

async function told(persona: 'employee' | 'colleague', page: string) {
  const { items } = await createTestClient(app, { as: persona }).notifications.list({ limit: 50 })
  return items.filter((n) => n.path === `/pages/${page}`).map((n) => n.title)
}

describe('access levels and space security', () => {
  it('[S260] lets someone who can edit content add and rename rows', async () => {
    const db = await ownDatabase('Reading List')
    await employee.action('sharePage', { id: db.id, rowEditors: [people.colleague.id] })
    const row = await colleague.action<Made>('addRow', { database: db.id, title: 'Dune' })
    await expect(colleague.action('renamePage', { id: row.id, title: 'Dune Messiah' })).resolves.toMatchObject({ title: 'Dune Messiah' })
  })

  it('[S260] keeps someone who can edit content off the properties and views until they can edit', async () => {
    const db = await ownDatabase('Film List')
    await employee.action('sharePage', { id: db.id, rowEditors: [people.colleague.id] })
    await Promise.all([
      expect(colleague.action('addProperty', { database: db.id, name: 'Rating', type: 'number' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('createView', { database: db.id, name: 'Board', type: 'board' })).rejects.toMatchObject({ status: 403 }),
    ])
    await employee.action('sharePage', { id: db.id, contributors: [people.colleague.id], rowEditors: [] })
    await expect(colleague.action('addProperty', { database: db.id, name: 'Rating', type: 'number' })).resolves.toMatchObject({ name: 'Rating' })
  })

  it('[S260] keeps someone who can edit content from renaming the database or changing its look', async () => {
    const db = await ownDatabase('Wine List')
    await employee.action('sharePage', { id: db.id, rowEditors: [people.colleague.id] })
    await Promise.all([
      expect(colleague.action('renamePage', { id: db.id, title: 'Beer List' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('setPageLook', { id: db.id, icon: '🍷' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('setPageOptions', { id: db.id, fullWidth: true })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('describeDatabase', { database: db.id, description: 'Reds' })).rejects.toMatchObject({ status: 403 }),
    ])
  })

  it('keeps Can edit content to databases', async () => {
    const page = await employee.action<Made>('createPage', { parent: places.own, title: 'Packing List' })
    await Promise.all([
      expect(employee.action('sharePage', { id: page.id, rowEditors: [people.colleague.id] })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('inviteToPage', { page: page.id, email: TEST_EMAILS.colleague, level: 'content' })).rejects.toMatchObject({ status: 409 }),
    ])
  })

  it('[S261] tells the people with full access when someone who may only read asks to edit', async () => {
    const page = await employee.action<Made>('createPage', { parent: places.own, title: 'Garden Plan' })
    await employee.action('sharePage', { id: page.id, viewers: [people.colleague.id] })
    expect(await colleague.action('requestEditAccess', { page: page.id, note: 'I want to add the roses' })).toEqual({ asked: 1 })
    const [tellings] = await Promise.all([told('employee', page.id), expect(employee.action('requestEditAccess', { page: page.id })).rejects.toMatchObject({ status: 409 })])
    expect(tellings).toEqual([expect.stringContaining(people.colleague.name)])
  })

  it('[S262] hides a page everyone may open from the search of people not named on it', async () => {
    const page = await employee.action<Made>('createPage', { parent: places.company, title: 'Quiet Rooms' })
    const found = async () => (await member.action<{ hits: { page: string }[] }>('search', { query: 'Quiet Rooms', titleOnly: true })).hits.map((h) => h.page)
    const [, seen] = await Promise.all([employee.action('editPage', { id: page.id, body: 'The quiet rooms are on the fourth floor behind the library.' }), found()])
    expect(seen).toContain(page.id)
    expect(await employee.action('setHideInSearch', { id: page.id, hidden: true })).toMatchObject({ hideInSearch: true })
    const [hidden, opened] = await Promise.all([found(), member.collection('pages').get(page.id)])
    expect(hidden).not.toContain(page.id)
    expect(opened).toMatchObject({ id: page.id })
    await employee.action('sharePage', { id: page.id, viewers: [people.member.id] })
    expect(await found()).toContain(page.id)
  })

  it('[S263] keeps the pages of a space off the web, away from guests and from export when its owners say so', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Legal Hold', access: 'full', type: 'open' })
    const [page, rules] = await Promise.all([
      client.action<Made>('createPage', { parent: space.id, title: 'Case Notes' }),
      client.action<Rules>('setSpaceRules', { id: space.id, noPublicLinks: true, noGuests: true, noExport: true }),
    ])
    expect(rules).toMatchObject({ noPublicLinks: true, noGuests: true, noExport: true, membersInvite: false })
    const [theirs] = await Promise.all([
      member.action<Rules>('spaceRules', { id: space.id }),
      expect(client.action('createShareLink', { page: page.id })).rejects.toMatchObject({ status: 409 }),
      expect(client.action('publishPage', { page: page.id })).rejects.toMatchObject({ status: 409 }),
      expect(client.action('inviteToPage', { page: page.id, email: TEST_EMAILS.guest, level: 'view' })).rejects.toMatchObject({ status: 409 }),
      expect(client.action('sharePage', { id: page.id, viewers: [people.guest.id] })).rejects.toMatchObject({ status: 409 }),
      expect(client.action('exportPages', { page: page.id })).rejects.toMatchObject({ status: 409 }),
      expect(member.action('setSpaceRules', { id: space.id, noExport: false })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(theirs).toMatchObject({ noExport: true, manage: false })
  })

  it('[S263] keeps a page shared on its own in a space without export from being exported', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Board Minutes', access: 'none', type: 'closed' })
    const page = await client.action<Made>('createPage', { parent: space.id, title: 'Q3 Minutes' })
    await client.action('sharePage', { id: page.id, viewers: [people.colleague.id] })
    await client.action('setSpaceRules', { id: space.id, noExport: true })
    await settle()
    await expect(colleague.action('exportPages', { page: page.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S263] keeps guests off a page shared on its own in a space without guests, and lists the guests it was shared with before', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Payroll', access: 'none', type: 'closed' })
    const page = await client.action<Made>('createPage', { parent: space.id, title: 'Bonus Plan' })
    await client.action('sharePage', { id: page.id, viewers: [people.guest.id], editors: [people.colleague.id] })
    await client.action('setSpaceRules', { id: space.id, noGuests: true })
    await settle()
    const [rules] = await Promise.all([
      client.action('spaceRules', { id: space.id }),
      expect(colleague.action('inviteToPage', { page: page.id, email: TEST_EMAILS.guest, level: 'edit' })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(rules).toMatchObject({ noGuests: true, guestShares: [{ id: page.id, title: 'Bonus Plan' }] })
  })

  async function audit() {
    const space = await client.action<Made & { version: number }>('createSpace', { title: 'Audit', access: 'none', type: 'closed' })
    const page = await client.action<Made>('createPage', { parent: space.id, title: 'Findings' })
    await client.action('sharePage', { id: page.id, viewers: [people.colleague.id] })
    return { space, page }
  }
  const versionOf = async (id: string) => (await client.collection('pages').get(id))!.version

  it('[S263] puts a space\'s rules on the pages shared on their own when the rules change', async () => {
    const { space, page } = await audit()
    await client.action('setSpaceRules', { id: space.id, noExport: true })
    await settle()
    const [after, shared] = await Promise.all([versionOf(space.id), client.collection('pages').get(page.id)])
    expect(after).toBe(space.version + 2)
    expect(shared).toMatchObject({ noExport: true })
  })

  it('[S263] does not put a space\'s rules on the pages shared on their own again when the space is renamed', async () => {
    const { space } = await audit()
    const renamed = await client.action<{ version: number }>('renamePage', { id: space.id, title: 'Audit 2027' })
    await settle()
    expect(await versionOf(space.id)).toBe(renamed.version)
  })

  describe('a page shared on its own below a page in another space', () => {
    const at = { report: '', chapter: '', locked: '' }
    beforeAll(async () => {
      const [open, locked] = await Promise.all([
        client.action<Made>('createSpace', { title: 'Drafts', access: 'none', type: 'closed' }),
        client.action<Made>('createSpace', { title: 'Final', access: 'none', type: 'closed' }),
      ])
      const [report] = await Promise.all([client.action<Made>('createPage', { parent: open.id, title: 'Annual Report' }), client.action('setSpaceRules', { id: locked.id, noExport: true })])
      const chapter = await client.action<Made>('createPage', { parent: report.id, title: 'Chapter One' })
      await client.action('sharePage', { id: chapter.id, viewers: [people.colleague.id] })
      await settle()
      Object.assign(at, { report: report.id, chapter: chapter.id, locked: locked.id })
    })

    it('[S263] holds a page shared on its own to the rules of the space it is moved into with the page above it', async () => {
      await client.action('movePage', { id: at.report, parent: at.locked })
      await settle()
      await expect(colleague.action('exportPages', { page: at.chapter })).rejects.toMatchObject({ status: 409 })
    })
  })

  async function studio() {
    const space = await client.action<Made>('createSpace', { title: 'Studio Booking', access: 'none', type: 'closed' })
    await client.action('setSpaceMember', { id: space.id, person: people.colleague.id, role: 'member' })
    return space
  }

  it('[S264] lets only owners change the top of a space', async () => {
    const space = await studio()
    const inside = await colleague.action<Made>('createPage', { parent: space.id, title: 'Rules' })
    await client.action('setSpaceRules', { id: space.id, ownersArrange: true })
    await Promise.all([
      expect(colleague.action('createPage', { parent: space.id, title: 'Slots' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('createPage', { parent: inside.id, title: 'Slots' })).resolves.toMatchObject({ title: 'Slots' }),
    ])
  })

  it('[S264] lets members add members when allowed', async () => {
    const space = await studio()
    await expect(colleague.action('setSpaceMember', { id: space.id, person: people.member.id, role: 'member' })).rejects.toMatchObject({ status: 403 })
    await client.action('setSpaceRules', { id: space.id, membersInvite: true })
    await colleague.action('setSpaceMember', { id: space.id, person: people.member.id, role: 'member' })
    const [members] = await Promise.all([
      colleague.action<{ invite: boolean; manage: boolean }>('spaceMembers', { id: space.id }),
      expect(colleague.action('setSpaceMember', { id: space.id, person: people.employee.id, role: 'owner' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(members).toMatchObject({ invite: true, manage: false })
  })

  it('[S265] lets admins keep export to themselves', async () => {
    const { own } = await member.action<Entered>('enter', {})
    const [page] = await Promise.all([
      member.action<Made>('createPage', { parent: own, title: 'Notes to Self' }),
      expect(member.action('setExportSettings', { membersExport: false })).rejects.toMatchObject({ status: 403 }),
    ])
    await client.action('setExportSettings', { membersExport: false })
    try {
      await Promise.all([
        expect(member.action('exportPages', { page: page.id })).rejects.toMatchObject({ status: 403 }),
        expect(member.action('exportSettings', {})).resolves.toMatchObject({ membersExport: false, mayExport: false, admin: false }),
      ])
    } finally {
      await client.action('setExportSettings', { membersExport: true })
    }
  })
})
