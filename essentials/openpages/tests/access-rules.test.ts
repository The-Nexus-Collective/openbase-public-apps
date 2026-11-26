import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_EMAILS } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle } from './helpers'

type Made = { id: string; title: string }
type Entered = { own: string; company: string }
type Rules = { membersInvite: boolean; ownersArrange: boolean; noPublicLinks: boolean; noGuests: boolean; noExport: boolean; manage: boolean }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

async function ownDatabase(title: string) {
  const { own } = await employee.action<Entered>('enter', {})
  return employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title })
}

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
    await expect(colleague.action('addProperty', { database: db.id, name: 'Rating', type: 'number' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('createView', { database: db.id, name: 'Board', type: 'board' })).rejects.toMatchObject({ status: 403 })
    await employee.action('sharePage', { id: db.id, contributors: [people.colleague.id], rowEditors: [] })
    await expect(colleague.action('addProperty', { database: db.id, name: 'Rating', type: 'number' })).resolves.toMatchObject({ name: 'Rating' })
  })

  it('[S260] keeps someone who can edit content from renaming the database or changing its look', async () => {
    const db = await ownDatabase('Wine List')
    await employee.action('sharePage', { id: db.id, rowEditors: [people.colleague.id] })
    await expect(colleague.action('renamePage', { id: db.id, title: 'Beer List' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('setPageLook', { id: db.id, icon: '🍷' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('setPageOptions', { id: db.id, fullWidth: true })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('describeDatabase', { database: db.id, description: 'Reds' })).rejects.toMatchObject({ status: 403 })
  })

  it('keeps Can edit content to databases', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const page = await employee.action<Made>('createPage', { parent: own, title: 'Packing List' })
    await expect(employee.action('sharePage', { id: page.id, rowEditors: [people.colleague.id] })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('inviteToPage', { page: page.id, email: TEST_EMAILS.colleague, level: 'content' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S261] tells the people with full access when someone who may only read asks to edit', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const page = await employee.action<Made>('createPage', { parent: own, title: 'Garden Plan' })
    await employee.action('sharePage', { id: page.id, viewers: [people.colleague.id] })
    expect(await colleague.action('requestEditAccess', { page: page.id, note: 'I want to add the roses' })).toEqual({ asked: 1 })
    expect(await told('employee', page.id)).toEqual([expect.stringContaining(people.colleague.name)])
    await expect(employee.action('requestEditAccess', { page: page.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S262] hides a page everyone may open from the search of people not named on it', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const page = await employee.action<Made>('createPage', { parent: company, title: 'Quiet Rooms' })
    await employee.action('editPage', { id: page.id, body: 'The quiet rooms are on the fourth floor behind the library.' })
    const found = async () => (await member.action<{ hits: { page: string }[] }>('search', { query: 'Quiet Rooms', titleOnly: true })).hits.map((h) => h.page)
    expect(await found()).toContain(page.id)
    expect(await employee.action('setHideInSearch', { id: page.id, hidden: true })).toMatchObject({ hideInSearch: true })
    expect(await found()).not.toContain(page.id)
    expect(await member.collection('pages').get(page.id)).toMatchObject({ id: page.id })
    await employee.action('sharePage', { id: page.id, viewers: [people.member.id] })
    expect(await found()).toContain(page.id)
  })

  it('[S263] keeps the pages of a space off the web, away from guests and from export when its owners say so', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Legal Hold', access: 'full', type: 'open' })
    const page = await client.action<Made>('createPage', { parent: space.id, title: 'Case Notes' })
    expect(await client.action<Rules>('setSpaceRules', { id: space.id, noPublicLinks: true, noGuests: true, noExport: true })).toMatchObject({ noPublicLinks: true, noGuests: true, noExport: true, membersInvite: false })
    await expect(client.action('createShareLink', { page: page.id })).rejects.toMatchObject({ status: 409 })
    await expect(client.action('publishPage', { page: page.id })).rejects.toMatchObject({ status: 409 })
    await expect(client.action('inviteToPage', { page: page.id, email: TEST_EMAILS.guest, level: 'view' })).rejects.toMatchObject({ status: 409 })
    await expect(client.action('sharePage', { id: page.id, viewers: [people.guest.id] })).rejects.toMatchObject({ status: 409 })
    await expect(client.action('exportPages', { page: page.id })).rejects.toMatchObject({ status: 409 })
    await expect(member.action('setSpaceRules', { id: space.id, noExport: false })).rejects.toMatchObject({ status: 403 })
    expect(await member.action<Rules>('spaceRules', { id: space.id })).toMatchObject({ noExport: true, manage: false })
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
    await expect(colleague.action('inviteToPage', { page: page.id, email: TEST_EMAILS.guest, level: 'edit' })).rejects.toMatchObject({ status: 409 })
    expect(await client.action('spaceRules', { id: space.id })).toMatchObject({ noGuests: true, guestShares: [{ id: page.id, title: 'Bonus Plan' }] })
  })

  it('[S263] puts a space\'s rules on the pages shared on their own only when the rules change, not when the space is renamed', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Audit', access: 'none', type: 'closed' })
    const page = await client.action<Made>('createPage', { parent: space.id, title: 'Findings' })
    await client.action('sharePage', { id: page.id, viewers: [people.colleague.id] })
    await settle()
    const version = async () => (await client.collection('pages').get(space.id))!.version
    const before = await version()
    await client.action('renamePage', { id: space.id, title: 'Audit 2027' })
    await settle()
    expect(await version()).toBe(before + 1)
    await client.action('setSpaceRules', { id: space.id, noExport: true })
    await settle()
    expect(await version()).toBe(before + 3)
    expect(await client.collection('pages').get(page.id)).toMatchObject({ noExport: true })
  })

  it('[S263] holds a page shared on its own to the rules of the space it is moved into with the page above it', async () => {
    const open = await client.action<Made>('createSpace', { title: 'Drafts', access: 'none', type: 'closed' })
    const locked = await client.action<Made>('createSpace', { title: 'Final', access: 'none', type: 'closed' })
    await client.action('setSpaceRules', { id: locked.id, noExport: true })
    const report = await client.action<Made>('createPage', { parent: open.id, title: 'Annual Report' })
    const chapter = await client.action<Made>('createPage', { parent: report.id, title: 'Chapter One' })
    await client.action('sharePage', { id: chapter.id, viewers: [people.colleague.id] })
    await settle()
    await client.action('movePage', { id: report.id, parent: locked.id })
    await settle()
    await expect(colleague.action('exportPages', { page: chapter.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S264] lets only owners change the top of a space, and members add members when allowed', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Studio Booking', access: 'none', type: 'closed' })
    await client.action('setSpaceMember', { id: space.id, person: people.colleague.id, role: 'member' })
    const inside = await colleague.action<Made>('createPage', { parent: space.id, title: 'Rules' })
    await client.action('setSpaceRules', { id: space.id, ownersArrange: true })
    await expect(colleague.action('createPage', { parent: space.id, title: 'Slots' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('createPage', { parent: inside.id, title: 'Slots' })).resolves.toMatchObject({ title: 'Slots' })

    await expect(colleague.action('setSpaceMember', { id: space.id, person: people.member.id, role: 'member' })).rejects.toMatchObject({ status: 403 })
    await client.action('setSpaceRules', { id: space.id, membersInvite: true })
    await colleague.action('setSpaceMember', { id: space.id, person: people.member.id, role: 'member' })
    await expect(colleague.action('setSpaceMember', { id: space.id, person: people.employee.id, role: 'owner' })).rejects.toMatchObject({ status: 403 })
    expect((await colleague.action<{ invite: boolean; manage: boolean }>('spaceMembers', { id: space.id }))).toMatchObject({ invite: true, manage: false })
  })

  it('[S265] lets admins keep export to themselves', async () => {
    const { own } = await member.action<Entered>('enter', {})
    const page = await member.action<Made>('createPage', { parent: own, title: 'Notes to Self' })
    await expect(member.action('setExportSettings', { membersExport: false })).rejects.toMatchObject({ status: 403 })
    await client.action('setExportSettings', { membersExport: false })
    try {
      await expect(member.action('exportPages', { page: page.id })).rejects.toMatchObject({ status: 403 })
      expect(await member.action('exportSettings', {})).toMatchObject({ membersExport: false, mayExport: false, admin: false })
    } finally {
      await client.action('setExportSettings', { membersExport: true })
    }
  })
})
