import { describe, expect, it } from 'vitest'
import type { WikiState } from '../server/wikis'
import type { CustomEmoji } from '../server/emoji'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }
type Viewed = { page: { title: string; body: string; parent: string | null; wiki: boolean }; look: { cover: unknown; coverY: number | null }; wiki: WikiState | null; children: { id: string; title: string }[] }
type Emoji = { emoji: CustomEmoji[]; adminsOnly: boolean; mayAdd: boolean; admin: boolean }

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const DAY = 86_400_000

const admin = as('admin')
const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')
const member = as('member')

async function ownPage(title: string, body?: string, by = employee) {
  const own = (await by.action<Entered>('enter', {})).own
  const id = (await by.action<Made>('createPage', { parent: own, title })).id
  if (body) await by.action('editPage', { id, body })
  return id
}

describe('the cover of a page', () => {
  it('keeps where the cover is shown, and takes the picture of a web page as the cover', async () => {
    const page = await ownPage('Cover Page')
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id] })
    const file = await employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'cover.png' })
    const asset = (await employee.action<Made>('attachAsset', { page, file })).id
    await employee.action('setPageLook', { id: page, cover: asset })
    expect(await employee.action('setPageLook', { id: page, coverY: 20 })).toMatchObject({ cover: asset, coverY: 20 })
    expect((await colleague.action<Viewed>('pageView', { id: page })).look.coverY).toBe(20)
    await expect(colleague.action('setPageLook', { id: page, coverY: 80 })).rejects.toMatchObject({ status: 403 })

    const linked = await employee.action<{ cover: string }>('coverFromLink', { page, url: 'https://museum.example/painting' })
    expect(linked.cover).not.toBe(asset)
    const viewed = await colleague.action<Viewed>('pageView', { id: page })
    expect([viewed.look.cover !== null, viewed.look.coverY]).toEqual([true, null])
    await expect(colleague.action('coverFromLink', { page, url: 'https://museum.example/painting' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('coverFromLink', { page, url: 'http://169.254.169.254/latest' })).rejects.toMatchObject({ status: 400 })
  })
})

describe('translating a page', () => {
  const answers = [
    { match: 'Title:\nPacking List', text: 'Pakkeliste' },
    { match: 'Text:\nBring a passport.', text: 'Ta med pass.' },
  ]

  it('translates a page into a new page next to it', async () => {
    const page = await ownPage('Packing List', 'Bring a passport.')
    await employee.ai.script(answers)
    const copy = await employee.action<{ id: string; mode: string }>('translatePage', { page, language: 'Norwegian', mode: 'copy' })
    expect(copy.mode).toBe('copy')
    const made = await employee.action<Viewed>('pageView', { id: copy.id })
    expect([made.page.title, made.page.body, made.page.parent]).toEqual(['Pakkeliste', 'Ta med pass.', (await employee.action<Viewed>('pageView', { id: page })).page.parent])
  })

  it('translates a page in place', async () => {
    const page = await ownPage('Packing List', 'Bring a passport.')
    await employee.ai.script(answers)
    const inPlace = await employee.action<{ id: string }>('translatePage', { page, language: 'Norwegian', mode: 'replace' })
    expect(inPlace.id).toBe(page)
    expect((await employee.action<Viewed>('pageView', { id: page })).page).toMatchObject({ title: 'Pakkeliste', body: 'Ta med pass.' })
  })

  it('refuses a translation without a language, by someone who may only view the page, and of an empty page', async () => {
    const page = await ownPage('Packing List', 'Bring a passport.')
    await expect(employee.action('translatePage', { page, language: ' ', mode: 'copy' })).rejects.toMatchObject({ status: 422 })
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id] })
    await expect(colleague.action('translatePage', { page, language: 'German', mode: 'replace' })).rejects.toMatchObject({ status: 403 })
    const empty = await ownPage('Nothing Yet')
    await expect(employee.action('translatePage', { page: empty, language: 'German', mode: 'copy' })).rejects.toMatchObject({ status: 409 })
  })
})

describe('a page turned into a wiki', () => {
  async function handbook() {
    const wiki = await ownPage('Handbook')
    await employee.action('sharePage', { id: wiki, editors: [people.manager.id], viewers: [people.colleague.id] })
    const inside = (await employee.action<Made>('createPage', { parent: wiki, title: 'Expenses' })).id
    return { wiki, inside }
  }

  async function wikiHandbook() {
    const made = await handbook()
    await employee.action('turnIntoWiki', { page: made.wiki, on: true })
    return made
  }

  it('gives a page outside a wiki no owner or verification', async () => {
    const { inside } = await handbook()
    expect((await employee.action<Viewed>('pageView', { id: inside })).wiki).toBeNull()
    await expect(employee.action('verifyPage', { page: inside })).rejects.toMatchObject({ status: 409 })
  })

  it('turns a page into a wiki for someone with full access, never a private space, and the pages inside show it', async () => {
    const { wiki, inside } = await handbook()
    await expect(colleague.action('turnIntoWiki', { page: wiki, on: true })).rejects.toMatchObject({ status: 403 })
    expect(await employee.action('turnIntoWiki', { page: wiki, on: true })).toEqual({ page: wiki, wiki: true })
    expect((await employee.action<Viewed>('pageView', { id: inside })).wiki).toEqual({ root: { id: wiki, title: 'Handbook' }, owner: null, verified: null })
    const own = (await employee.action<Entered>('enter', {})).own
    await expect(employee.action('turnIntoWiki', { page: own, on: true })).rejects.toMatchObject({ status: 409 })
  })

  it('gives a wiki page an owner, set by someone who may change it', async () => {
    const { inside } = await wikiHandbook()
    expect((await manager.action<WikiState>('setPageOwner', { page: inside, owner: people.manager.id })).owner).toBe(people.manager.id)
    await expect(colleague.action('setPageOwner', { page: inside, owner: people.colleague.id })).rejects.toMatchObject({ status: 403 })
  })

  it('verifies a wiki page until a date, by someone who may change it, and the verification runs out', async () => {
    const { inside } = await wikiHandbook()
    const until = new Date(Date.now() + 30 * DAY).toISOString()
    const verified = await manager.action<WikiState>('verifyPage', { page: inside, until })
    expect(verified.verified).toMatchObject({ by: people.manager.id, expired: false })
    expect(Date.parse(verified.verified!.until!)).toBe(Date.parse(until))
    await expect(colleague.action('verifyPage', { page: inside })).rejects.toMatchObject({ status: 403 })

    await client.triggers.fire('expireVerification', `verify:${inside}:wiki`)
    await settle()
    expect((await colleague.action<Viewed>('pageView', { id: inside })).wiki?.verified).toMatchObject({ expired: true, by: people.manager.id })
  })

  it('takes a verification away, and the wiki state once the page is no wiki', async () => {
    const { wiki, inside } = await wikiHandbook()
    await manager.action('verifyPage', { page: inside, until: new Date(Date.now() + 30 * DAY).toISOString() })
    expect((await manager.action<WikiState>('unverifyPage', { page: inside })).verified).toBeNull()
    await employee.action('turnIntoWiki', { page: wiki, on: false })
    expect((await employee.action<Viewed>('pageView', { id: inside })).wiki).toBeNull()
  })
})

describe('custom emoji of the workspace', () => {
  const upload = (by: ReturnType<typeof as>, name: string) => by.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'emoji', field: 'file', name })

  it('lets members add emoji by name unless admins keep it to themselves', async () => {
    const added = await employee.action<CustomEmoji>('addEmoji', { name: ':Party Parrot:', file: await upload(employee, 'parrot.png') })
    expect(added).toMatchObject({ name: 'party_parrot', mine: true })
    await expect(colleague.action('addEmoji', { name: 'party_parrot', file: await upload(colleague, 'other.png') })).rejects.toMatchObject({ status: 409 })
    await expect(colleague.action('addEmoji', { name: 'bad name!', file: await upload(colleague, 'x.png') })).rejects.toMatchObject({ status: 422 })
    const listed = await member.action<Emoji>('customEmoji', {})
    expect(listed.emoji.map((e) => e.name)).toContain('party_parrot')
    expect([listed.adminsOnly, listed.mayAdd]).toEqual([false, true])
    await expect(colleague.action('removeEmoji', { id: added.id })).rejects.toMatchObject({ status: 403 })

    await expect(employee.action('setEmojiSettings', { adminsOnly: true })).rejects.toMatchObject({ status: 403 })
    expect(await admin.action('setEmojiSettings', { adminsOnly: true })).toEqual({ adminsOnly: true })
    try {
      expect((await member.action<Emoji>('customEmoji', {})).mayAdd).toBe(false)
      await expect(colleague.action('addEmoji', { name: 'rocket_cat', file: await upload(colleague, 'cat.png') })).rejects.toMatchObject({ status: 403 })
      await expect(employee.action('removeEmoji', { id: added.id })).rejects.toMatchObject({ status: 403 })
      const theirs = await admin.action<CustomEmoji>('addEmoji', { name: 'admin_star', file: await upload(admin, 'star.png') })
      await admin.action('removeEmoji', { id: theirs.id })
    } finally {
      await admin.action('setEmojiSettings', { adminsOnly: false })
    }
    expect(await employee.action('removeEmoji', { id: added.id })).toEqual({ id: added.id, removed: true })
    expect((await member.action<Emoji>('customEmoji', {})).emoji.map((e) => e.name)).not.toContain('party_parrot')
  })
})
