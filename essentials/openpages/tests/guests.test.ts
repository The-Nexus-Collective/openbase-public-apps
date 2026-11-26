import { beforeAll, describe, expect, it } from 'vitest'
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

  it('is invited by e-mail by someone with full access and reaches only that page and what is inside it', async () => {
    const ids = await clientBrief()
    expect(await guest.collection('pages').get(ids.shared)).toBeNull()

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
    expect(guestEntered).toEqual({ own: null, company: null })
  })

  it('takes the level it was given, and a new level replaces the old one', async () => {
    const ids = await clientBrief('view')
    const [listed] = await Promise.all([
      guest.action<Listed>('comments', { page: ids.shared }),
      expect(guest.action('addComment', { page: ids.shared, text: 'Looks good' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(listed.commenting).toBe(false)
    const now = await employee.action<Invited>('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'comment' })
    expect([now.viewers, now.commenters]).toEqual([[], [people.guest.id]])
    await Promise.all([
      guest.action('addComment', { page: ids.shared, text: 'Looks good' }),
      expect(guest.action('editPage', { id: ids.shared, body: '## Changed' })).rejects.toMatchObject({ status: 403 }),
    ])
  })

  it('cannot invite anyone, and people who can edit but not share cannot invite guests', async () => {
    const ids = await clientBrief('view')
    await Promise.all([
      expect(guest.action('inviteToPage', { page: ids.shared, email: TEST_EMAILS.member, level: 'view' })).rejects.toMatchObject({ status: 403 }),
      employee.action('sharePage', { id: ids.shared, contributors: [people.colleague.id] }),
    ])
    await expect(colleague.action('inviteToPage', { page: ids.shared, email: TEST_EMAILS.guest, level: 'view' })).rejects.toMatchObject({ status: 403 })
  })

  it('adds a member who signs in with the address as a member, without a guest', async () => {
    const ids = await clientBrief()
    const shared = await employee.action<Invited>('inviteToPage', { page: ids.other, email: TEST_EMAILS.colleague, level: 'edit' })
    expect(shared.invited).toEqual({ id: people.colleague.id, name: people.colleague.name, guest: false })
    expect(shared.contributors).toEqual([people.colleague.id])
  })

  it('loses the page at once when taken off it', async () => {
    const ids = await clientBrief('comment')
    expect((await guest.collection('pages').get(ids.shared))?.title).toBe('Client Brief')
    await employee.action('sharePage', { id: ids.shared, commenters: [] })
    const [sharedPage, inside] = await Promise.all([guest.collection('pages').get(ids.shared), guest.collection('pages').get(ids.inside)])
    expect(sharedPage).toBeNull()
    expect(inside).toBeNull()
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
