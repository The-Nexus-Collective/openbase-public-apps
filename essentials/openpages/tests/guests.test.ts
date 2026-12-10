import { beforeAll, describe, expect, it } from 'vitest'
import { TEST_EMAILS } from '@openbase/app-sdk/testing'
import { as, people, prepared } from './helpers'

type Entered = { own: string | null; company: string | null }
type Made = { id: string }
type Invited = { viewers: string[]; commenters: string[]; contributors: string[]; editors: string[]; invited: { id: string; guest: boolean } }
type Listed = { commenting: boolean }

const employee = as('employee')
const colleague = as('colleague')
const guest = as('guest')

describe('a guest from outside the workspace', () => {
  let entered: Promise<string> | undefined
  const ownSpace = () => (entered ??= employee.action<Entered>('enter', {}).then((e) => e.own!))
  beforeAll(async () => {
    await ownSpace()
  })

  async function clientBrief(level?: 'view' | 'comment') {
    const own = await ownSpace()
    const shared = (await employee.action<Made>('createPage', { parent: own, title: 'Client Brief' })).id
    const [inside, other] = await Promise.all([
      employee.action<Made>('createPage', { parent: shared, title: 'Client Timeline' }).then((m) => m.id),
      employee.action<Made>('createPage', { parent: own, title: 'Internal Margins' }).then((m) => m.id),
      level ? employee.action('inviteToPage', { page: shared, email: TEST_EMAILS.guest, level }) : null,
    ])
    return { own, shared, inside, other }
  }

  const briefs = prepared(async () => {
    const [invited, viewing] = await Promise.all([clientBrief(), clientBrief('view')])
    return { invited, viewing }
  })

  it('is invited by e-mail by someone with full access, reaches only that page and what is inside it, and loses it at once when taken off it, while a member who signs in with the address is added as a member', async () => {
    const ids = briefs.invited
    const [before, invitedMember] = await Promise.all([
      guest.collection('pages').get(ids.shared),
      employee.action<Invited>('inviteToPage', { page: ids.other, email: TEST_EMAILS.colleague, level: 'edit' }),
    ])
    expect(before).toBeNull()
    expect(invitedMember.invited).toEqual({ id: people.colleague.id, name: people.colleague.name, guest: false })
    expect(invitedMember.contributors).toEqual([people.colleague.id])

    const shared = await employee.action<Invited>('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'view' })
    expect(shared.invited).toEqual({ id: people.guest.id, name: people.guest.name, guest: true })
    expect(shared.viewers).toEqual([people.guest.id])

    const [sharedPage, inside, other, own, guestEntered] = await Promise.all([
      guest.collection('pages').get(ids.shared),
      guest.collection('pages').get(ids.inside),
      guest.collection('pages').get(ids.other),
      guest.collection('pages').get(ids.own),
      guest.action<Entered>('enter', {}),
    ])
    expect(sharedPage?.title).toBe('Client Brief')
    expect(inside?.title).toBe('Client Timeline')
    expect(other).toBeNull()
    expect(own).toBeNull()
    expect(guestEntered).toMatchObject({ own: null, company: null })

    await employee.action('sharePage', { id: ids.shared, viewers: [] })
    const [sharedAfter, insideAfter] = await Promise.all([guest.collection('pages').get(ids.shared), guest.collection('pages').get(ids.inside)])
    expect(sharedAfter).toBeNull()
    expect(insideAfter).toBeNull()
  })

  it('takes the level it was given and a new level replaces the old one, cannot invite anyone, and people who can edit but not share cannot invite guests', async () => {
    const ids = briefs.viewing
    const [listed] = await Promise.all([
      guest.action<Listed>('comments', { page: ids.shared }),
      expect(guest.action('addComment', { page: ids.shared, text: 'Looks good' })).rejects.toMatchObject({ status: 403 }),
      expect(guest.action('inviteToPage', { page: ids.shared, email: TEST_EMAILS.member, level: 'view' })).rejects.toMatchObject({ status: 403 }),
      employee.action('sharePage', { id: ids.shared, contributors: [people.colleague.id] }),
    ])
    expect(listed.commenting).toBe(false)
    const [now] = await Promise.all([
      employee.action<Invited>('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'comment' }),
      expect(colleague.action('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'view' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect([now.viewers, now.commenters]).toEqual([[], [people.guest.id]])
    await Promise.all([
      guest.action('addComment', { page: ids.shared, text: 'Looks good' }),
      expect(guest.action('editPage', { id: ids.shared, body: '## Changed' })).rejects.toMatchObject({ status: 403 }),
    ])
  })
})
