import { beforeAll, describe, expect, it } from 'vitest'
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

let entered: Promise<string> | undefined
const ownSpace = () => (entered ??= employee.action<Entered>('enter', {}).then((e) => e.own))
beforeAll(async () => {
  await ownSpace()
})

async function ownPage(title: string, body?: string) {
  const id = (await employee.action<Made>('createPage', { parent: await ownSpace(), title })).id
  if (body) await employee.action('editPage', { id, body })
  return id
}

async function sharedWithCover() {
  const [page, file] = await Promise.all([
    ownPage('Cover Page'),
    employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'cover.png' }),
  ])
  const [, asset] = await Promise.all([
    employee.action('sharePage', { id: page, viewers: [people.colleague.id] }),
    employee.action<Made>('attachAsset', { page, file }).then((a) => a.id),
  ])
  return { page, asset }
}

describe('the cover of a page', () => {
  it('keeps where the cover is shown', async () => {
    const { page, asset } = await sharedWithCover()
    await employee.action('setPageLook', { id: page, cover: asset })
    expect(await employee.action('setPageLook', { id: page, coverY: 20 })).toMatchObject({ cover: asset, coverY: 20 })
    const [viewed] = await Promise.all([
      colleague.action<Viewed>('pageView', { id: page }),
      expect(colleague.action('setPageLook', { id: page, coverY: 80 })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(viewed.look.coverY).toBe(20)
  })

  it('takes the picture of a web page as the cover', async () => {
    const { page, asset } = await sharedWithCover()
    await employee.action('setPageLook', { id: page, cover: asset, coverY: 20 })
    const linked = await employee.action<{ cover: string }>('coverFromLink', { page, url: 'https://museum.example/painting' })
    expect(linked.cover).not.toBe(asset)
    const [viewed] = await Promise.all([
      colleague.action<Viewed>('pageView', { id: page }),
      expect(colleague.action('coverFromLink', { page, url: 'https://museum.example/painting' })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('coverFromLink', { page, url: 'http://169.254.169.254/latest' })).rejects.toMatchObject({ status: 400 }),
    ])
    expect([viewed.look.cover !== null, viewed.look.coverY]).toEqual([true, null])
  })
})

describe('translating a page', () => {
  const answers = [
    { match: 'Title:\nPacking List', text: 'Pakkeliste' },
    { match: 'Text:\nBring a passport.', text: 'Ta med pass.' },
  ]
  const packingList = async () => (await Promise.all([ownPage('Packing List', 'Bring a passport.'), employee.ai.script(answers)]))[0]

  it('translates a page into a new page next to it', async () => {
    const page = await packingList()
    const copy = await employee.action<{ id: string; mode: string }>('translatePage', { page, language: 'Norwegian', mode: 'copy' })
    expect(copy.mode).toBe('copy')
    const [made, original] = await Promise.all([employee.action<Viewed>('pageView', { id: copy.id }), employee.action<Viewed>('pageView', { id: page })])
    expect([made.page.title, made.page.body, made.page.parent]).toEqual(['Pakkeliste', 'Ta med pass.', original.page.parent])
  })

  it('translates a page in place', async () => {
    const page = await packingList()
    const inPlace = await employee.action<{ id: string }>('translatePage', { page, language: 'Norwegian', mode: 'replace' })
    expect(inPlace.id).toBe(page)
    expect((await employee.action<Viewed>('pageView', { id: page })).page).toMatchObject({ title: 'Pakkeliste', body: 'Ta med pass.' })
  })

  it('refuses a translation without a language, by someone who may only view the page, and of an empty page', async () => {
    const [page, empty] = await Promise.all([ownPage('Packing List', 'Bring a passport.'), ownPage('Nothing Yet')])
    await Promise.all([
      expect(employee.action('translatePage', { page, language: ' ', mode: 'copy' })).rejects.toMatchObject({ status: 422 }),
      employee.action('sharePage', { id: page, viewers: [people.colleague.id] }),
      expect(employee.action('translatePage', { page: empty, language: 'German', mode: 'copy' })).rejects.toMatchObject({ status: 409 }),
    ])
    await expect(colleague.action('translatePage', { page, language: 'German', mode: 'replace' })).rejects.toMatchObject({ status: 403 })
  })
})

describe('a page turned into a wiki', () => {
  async function handbook() {
    const wiki = await ownPage('Handbook')
    const [, inside] = await Promise.all([
      employee.action('sharePage', { id: wiki, editors: [people.manager.id], viewers: [people.colleague.id] }),
      employee.action<Made>('createPage', { parent: wiki, title: 'Expenses' }).then((m) => m.id),
    ])
    return { wiki, inside }
  }

  async function wikiHandbook() {
    const made = await handbook()
    await employee.action('turnIntoWiki', { page: made.wiki, on: true })
    return made
  }

  it('gives a page outside a wiki no owner or verification', async () => {
    const { inside } = await handbook()
    const [viewed] = await Promise.all([
      employee.action<Viewed>('pageView', { id: inside }),
      expect(employee.action('verifyPage', { page: inside })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(viewed.wiki).toBeNull()
  })

  it('turns a page into a wiki for someone with full access, never a private space, and the pages inside show it', async () => {
    const { wiki, inside } = await handbook()
    await expect(colleague.action('turnIntoWiki', { page: wiki, on: true })).rejects.toMatchObject({ status: 403 })
    expect(await employee.action('turnIntoWiki', { page: wiki, on: true })).toEqual({ page: wiki, wiki: true })
    const [viewed] = await Promise.all([
      employee.action<Viewed>('pageView', { id: inside }),
      expect(employee.action('turnIntoWiki', { page: await ownSpace(), on: true })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(viewed.wiki).toEqual({ root: { id: wiki, title: 'Handbook' }, owner: null, verified: null })
  })

  it('gives a wiki page an owner, set by someone who may change it', async () => {
    const { inside } = await wikiHandbook()
    const [owned] = await Promise.all([
      manager.action<WikiState>('setPageOwner', { page: inside, owner: people.manager.id }),
      expect(colleague.action('setPageOwner', { page: inside, owner: people.colleague.id })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(owned.owner).toBe(people.manager.id)
  })

  it('verifies a wiki page until a date, by someone who may change it, and the verification runs out', async () => {
    const { inside } = await wikiHandbook()
    const until = new Date(Date.now() + 30 * DAY).toISOString()
    const [verified] = await Promise.all([
      manager.action<WikiState>('verifyPage', { page: inside, until }),
      expect(colleague.action('verifyPage', { page: inside })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(verified.verified).toMatchObject({ by: people.manager.id, expired: false })
    expect(Date.parse(verified.verified!.until!)).toBe(Date.parse(until))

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

  it('lets members add emoji by name', async () => {
    const [file, other, bad] = await Promise.all([upload(employee, 'parrot.png'), upload(colleague, 'other.png'), upload(colleague, 'x.png')])
    const added = await employee.action<CustomEmoji>('addEmoji', { name: ':Party Parrot:', file })
    expect(added).toMatchObject({ name: 'party_parrot', mine: true })
    const [, , listed] = await Promise.all([
      expect(colleague.action('addEmoji', { name: 'party_parrot', file: other })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.action('addEmoji', { name: 'bad name!', file: bad })).rejects.toMatchObject({ status: 422 }),
      member.action<Emoji>('customEmoji', {}),
      expect(colleague.action('removeEmoji', { id: added.id })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(listed.emoji.map((e) => e.name)).toContain('party_parrot')
    expect([listed.adminsOnly, listed.mayAdd]).toEqual([false, true])
    expect(await employee.action('removeEmoji', { id: added.id })).toEqual({ id: added.id, removed: true })
    expect((await member.action<Emoji>('customEmoji', {})).emoji.map((e) => e.name)).not.toContain('party_parrot')
  })

  it('lets only admins add and remove emoji while admins keep it to themselves', async () => {
    const [file, cat, star] = await Promise.all([upload(employee, 'disco.png'), upload(colleague, 'cat.png'), upload(admin, 'star.png')])
    const added = await employee.action<CustomEmoji>('addEmoji', { name: 'disco_parrot', file })
    const [, set] = await Promise.all([
      expect(employee.action('setEmojiSettings', { adminsOnly: true })).rejects.toMatchObject({ status: 403 }),
      admin.action('setEmojiSettings', { adminsOnly: true }),
    ])
    expect(set).toEqual({ adminsOnly: true })
    try {
      const [listed] = await Promise.all([
        member.action<Emoji>('customEmoji', {}),
        expect(colleague.action('addEmoji', { name: 'rocket_cat', file: cat })).rejects.toMatchObject({ status: 403 }),
        expect(employee.action('removeEmoji', { id: added.id })).rejects.toMatchObject({ status: 403 }),
        admin.action<CustomEmoji>('addEmoji', { name: 'admin_star', file: star }).then((theirs) => admin.action('removeEmoji', { id: theirs.id })),
      ])
      expect(listed.mayAdd).toBe(false)
    } finally {
      await admin.action('setEmojiSettings', { adminsOnly: false })
    }
    await employee.action('removeEmoji', { id: added.id })
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
