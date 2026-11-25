import { describe, expect, it } from 'vitest'
import { TEST_EMAILS } from '@openbase/app-sdk/testing'
import { as, people } from './helpers'

type Entered = { own: string | null; company: string | null }
type Made = { id: string }
type Invited = { viewers: string[]; commenters: string[]; contributors: string[]; editors: string[]; invited: { id: string; guest: boolean } }
type Listed = { commenting: boolean }

const employee = as('employee')
const colleague = as('colleague')
const guest = as('guest')

describe('a guest from outside the workspace', () => {
  const ids = { own: '', shared: '', inside: '', other: '' }

  it('is invited by e-mail by someone with full access and reaches only that page and what is inside it', async () => {
    ids.own = (await employee.action<Entered>('enter', {})).own!
    ids.shared = (await employee.action<Made>('createPage', { parent: ids.own, title: 'Client Brief' })).id
    ids.inside = (await employee.action<Made>('createPage', { parent: ids.shared, title: 'Client Timeline' })).id
    ids.other = (await employee.action<Made>('createPage', { parent: ids.own, title: 'Internal Margins' })).id
    expect(await guest.collection('pages').get(ids.shared)).toBeNull()

    const shared = await employee.action<Invited>('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'view' })
    expect(shared.invited).toEqual({ id: people.guest.id, name: people.guest.name, guest: true })
    expect(shared.viewers).toEqual([people.guest.id])

    expect((await guest.collection('pages').get(ids.shared))?.title).toBe('Client Brief')
    expect((await guest.collection('pages').get(ids.inside))?.title).toBe('Client Timeline')
    expect(await guest.collection('pages').get(ids.other)).toBeNull()
    expect(await guest.collection('pages').get(ids.own)).toBeNull()
    expect(await guest.action<Entered>('enter', {})).toEqual({ own: null, company: null })
  })

  it('takes the level it was given, and a new level replaces the old one', async () => {
    expect((await guest.action<Listed>('comments', { page: ids.shared })).commenting).toBe(false)
    await expect(guest.action('addComment', { page: ids.shared, text: 'Looks good' })).rejects.toMatchObject({ status: 403 })
    const now = await employee.action<Invited>('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'comment' })
    expect([now.viewers, now.commenters]).toEqual([[], [people.guest.id]])
    await guest.action('addComment', { page: ids.shared, text: 'Looks good' })
    await expect(guest.action('editPage', { id: ids.shared, body: '## Changed' })).rejects.toMatchObject({ status: 403 })
  })

  it('cannot invite anyone, and people who can edit but not share cannot invite guests', async () => {
    await expect(guest.action('inviteToPage', { page: ids.shared, email: TEST_EMAILS.member, level: 'view' })).rejects.toMatchObject({ status: 403 })
    await employee.action('sharePage', { id: ids.shared, contributors: [people.colleague.id] })
    await expect(colleague.action('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'view' })).rejects.toMatchObject({ status: 403 })
  })

  it('adds a member who signs in with the address as a member, without a guest', async () => {
    const shared = await employee.action<Invited>('inviteToPage', { page: ids.other, email: TEST_EMAILS.colleague, level: 'edit' })
    expect(shared.invited).toEqual({ id: people.colleague.id, name: people.colleague.name, guest: false })
    expect(shared.contributors).toEqual([people.colleague.id])
  })

  it('loses the page at once when taken off it', async () => {
    await employee.action('sharePage', { id: ids.shared, commenters: [] })
    expect(await guest.collection('pages').get(ids.shared)).toBeNull()
    expect(await guest.collection('pages').get(ids.inside)).toBeNull()
  })
})
