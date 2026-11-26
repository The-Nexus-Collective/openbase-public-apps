import { describe, expect, it } from 'vitest'
import { as, client, people, settle } from './helpers'

type Made = { id: string; title: string; parent: string | null; kind: string; status: string }
type Space = { id: string; title: string; description: string; type: string; role: string | null; manage: boolean; readable: boolean }
type Spaces = { spaces: Space[]; admin: boolean; create: boolean; membersCreate: boolean }
type Members = { members: { person: string; role: string }[]; type: string; manage: boolean; role: string | null }
type Entered = { own: string; company: string }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const listed = async (by: typeof client, id: string) => (await by.action<Spaces>('spaces', {})).spaces.find((s) => s.id === id)

describe('spaces as teamspaces', () => {
  it('lets everyone see and join an open space, and members change everything in it until they leave', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Choir Rehearsals', access: 'none', type: 'open' })
    expect(await listed(member, space.id)).toMatchObject({ type: 'open', readable: false, role: null })
    expect(await member.collection('pages').get(space.id)).toBeNull()

    expect(await member.action('joinSpace', { id: space.id })).toEqual({ id: space.id, role: 'member' })
    const page = await member.action<Made>('createPage', { parent: space.id, title: 'Tenor Parts' })
    expect((await member.action<{ sharing: { mayShare: boolean } }>('pageView', { id: page.id })).sharing.mayShare).toBe(true)
    expect(await listed(member, space.id)).toMatchObject({ readable: true, role: 'member', manage: false })

    expect(await member.action('leaveSpace', { id: space.id })).toEqual({ id: space.id, left: true })
    expect(await member.collection('pages').get(page.id)).toBeNull()
  })

  it('shows a closed space to everyone by its card, kept with its name, and takes members only by invitation', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Board Papers', access: 'none', type: 'closed', description: 'Minutes and votes' })
    expect(await listed(colleague, space.id)).toMatchObject({ type: 'closed', readable: false, description: 'Minutes and votes' })
    await expect(colleague.action('joinSpace', { id: space.id })).rejects.toMatchObject({ status: 409 })
    await client.action('renamePage', { id: space.id, title: 'Board Papers 2027' })
    await settle()
    expect((await listed(colleague, space.id))?.title).toBe('Board Papers 2027')
  })

  it('lets the owners of a space manage it and its members, keeping one owner', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Audit Files', access: 'none', type: 'closed' })
    await client.action('setSpaceMember', { id: space.id, person: people.colleague.id, role: 'owner' })
    await colleague.action('describeSpace', { id: space.id, description: 'Yearly audit' })
    await colleague.action('setSpaceMember', { id: space.id, person: people.employee.id, role: 'member' })
    await expect(employee.action('setSpaceMember', { id: space.id, person: people.member.id, role: 'member' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('describeSpace', { id: space.id, description: 'Ours' })).rejects.toMatchObject({ status: 403 })

    await colleague.action('setSpaceMember', { id: space.id, person: people.admin.id })
    const seen = await colleague.action<Members>('spaceMembers', { id: space.id })
    expect(seen).toMatchObject({ type: 'closed', manage: true, role: 'owner', members: [{ person: people.colleague.id, role: 'owner' }, { person: people.employee.id, role: 'member' }] })
    await expect(colleague.action('leaveSpace', { id: space.id })).rejects.toMatchObject({ status: 409 })
  })

  it('hides a private space from everyone but its members, and opens it when its type changes', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Hiring Panel', access: 'none' })
    expect(await listed(member, space.id)).toBeUndefined()
    expect(await client.action('setSpaceType', { id: space.id, type: 'open' })).toEqual({ id: space.id, type: 'open', access: 'none' })
    expect(await listed(member, space.id)).toMatchObject({ type: 'open', readable: false })
    const { company } = await employee.action<Entered>('enter', {})
    await expect(client.action('setSpaceType', { id: company, type: 'private' })).rejects.toMatchObject({ status: 409 })
  })

  it('lets members create spaces they own once admins allow it', async () => {
    await expect(employee.action('createSpace', { title: 'Bike Club', access: 'view' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('setSpaceCreation', { members: true })).rejects.toMatchObject({ status: 403 })
    await client.action('setSpaceCreation', { members: true })
    try {
      const space = await employee.action<Made>('createSpace', { title: 'Bike Club', access: 'view' })
      expect(await listed(employee, space.id)).toMatchObject({ role: 'owner', manage: true, type: 'open' })
      await employee.action('describeSpace', { id: space.id, description: 'Rides on Saturdays' })
      expect((await member.collection('pages').get(space.id))?.description).toBe('Rides on Saturdays')
    } finally {
      await client.action('setSpaceCreation', { members: false })
    }
  })

  it('turns a page at the top of a space into a space with the pages inside it', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const page = await client.action<Made>('createPage', { parent: company, title: 'Garden Project' })
    await client.action('editPage', { id: page.id, body: 'Beds by the wall.' })
    const inside = await client.action<Made>('createPage', { parent: page.id, title: 'Seed List' })
    await expect(employee.action('turnIntoSpace', { id: page.id })).rejects.toMatchObject({ status: 403 })

    const space = await client.action<Made>('turnIntoSpace', { id: page.id })
    expect(space).toMatchObject({ kind: 'space', title: 'Garden Project' })
    expect((await colleague.collection('pages').get(inside.id))?.parent).toBe(space.id)
    expect((await client.collection('pages').get(page.id))?.parent).toBe(space.id)
    expect(await listed(colleague, space.id)).toMatchObject({ type: 'open', readable: true })
  })

  it('sends a page without text to the trash when it turns into a space', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const empty = await client.action<Made>('createPage', { parent: company, title: 'Empty Shell' })
    await client.action('turnIntoSpace', { id: empty.id })
    expect((await client.collection('pages').get(empty.id))?.status).toBe('archived')
  })
})
