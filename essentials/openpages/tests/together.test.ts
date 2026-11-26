import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Thread = { id: string; text: string; block: string | null; quote: string | null; thread: string | null; resolved: boolean; resolvedBy: string | null; resolvable: boolean; removable: boolean }
type Listed = { comments: Thread[] }
type Updates = { updates: { kind: 'change' | 'comment'; page: { id: string; title: string }; by: string | null; text?: string }[]; following: number }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const inbox = (persona: 'employee' | 'colleague' | 'member') => createTestClient(app, { as: persona })

const mention = (who: keyof typeof people) => `@[${people[who].name ?? who}](person:${people[who].id})`

const said = {
  mentioned: { employee: (name: string, page: string) => `${name} wspomniał(a) o tobie na stronie ${page}`, colleague: (name: string, page: string) => `${name} nevnte deg på ${page}` },
  commented: { employee: (name: string, page: string) => `${name} skomentował(a) stronę ${page}`, colleague: (name: string, page: string) => `${name} kommenterte ${page}` },
  replied: { employee: (name: string, page: string) => `${name} odpowiedział(a) na stronie ${page}`, colleague: (name: string, page: string) => `${name} svarte på ${page}` },
  changed: { employee: (name: string, page: string) => `${name} zmienił(a) stronę ${page}`, colleague: (name: string, page: string) => `${name} endret ${page}` },
}

async function noticesFor(persona: 'employee' | 'colleague' | 'member', page: string) {
  const { items } = await inbox(persona).notifications.list({ limit: 100 })
  return items.filter((n) => n.path.startsWith(`/pages/${page}`)).map((n) => n.title)
}

async function tellFollowersNow(page: string): Promise<void> {
  await settle()
  await client.triggers.fire('tellFollowers', `changes:${page}`)
  await settle()
}

async function sharedPage(title: string, edit = false) {
  const entered = await employee.action<Entered>('enter', {})
  const made = await employee.action<{ id: string }>('createPage', { parent: entered.own, title })
  await employee.action('sharePage', { id: made.id, ...(edit ? { editors: [people.colleague.id] } : { commenters: [people.colleague.id] }) })
  await settle()
  return made.id
}

async function blocksOf(page: string): Promise<{ id: string }[]> {
  const content = (await employee.collection('pages').get(page))?.content
  if (!content) throw new Error('no content')
  return JSON.parse(await (await employee.files.download(content.id)).text()).blocks
}

describe('threads on words', () => {
  it('[S150] keeps the words a thread is about and where they start, and falls back to the whole block when they are not there', async () => {
    const page = await sharedPage('Quick Words')
    await employee.action('editPage', { id: page, body: 'The quick fox and the quick dog.' })
    const [block] = await blocksOf(page)
    const second = 'The quick fox and the '.length
    await colleague.action('addComment', { page, text: 'Which one?', block: block!.id, quote: 'quick', offset: second + 2 })
    await colleague.action('addComment', { page, text: 'This?', block: block!.id, quote: 'slow cat' })
    const listed = (await colleague.action<{ comments: { text: string; quote: string | null; offset: number | null }[] }>('comments', { page })).comments
    expect(listed.find((c) => c.text === 'Which one?')).toMatchObject({ quote: 'quick', offset: second })
    expect(listed.find((c) => c.text === 'This?')).toMatchObject({ quote: 'The quick fox and the quick dog.', offset: null })
  })

  it('keeps a thread on words across blocks: where they start, the block they end in and its words, and where the editor placed them', async () => {
    const page = await sharedPage('Words Across Blocks')
    await employee.action('editPage', { id: page, body: 'The quick fox jumps.\n\nOver the lazy dog.\n\nAnd the slow cat sleeps.' })
    const [first, second, third] = await blocksOf(page)
    const span = 'AQLBl4mFAgA=.AQLBl4mFAhQ='
    await colleague.action('addComment', { page, text: 'All of this?', block: first!.id, quote: 'fox jumps.', offset: 10, endBlock: third!.id, endQuote: 'And  the slow', span })
    await colleague.action('addComment', { page, text: 'Backwards?', block: third!.id, quote: 'slow cat', endBlock: first!.id, endQuote: 'The quick', span: '<script>' })
    await colleague.action('addComment', { page, text: 'Changed since?', block: first!.id, quote: 'quick fox', endBlock: second!.id, endQuote: 'Under the sleepy dog' })
    type Spanned = { text: string; quote: string | null; offset: number | null; endBlock: string | null; endQuote: string | null; span: string | null }
    const listed = (await colleague.action<{ comments: Spanned[] }>('comments', { page })).comments
    expect(listed.find((c) => c.text === 'All of this?')).toMatchObject({ quote: 'fox jumps.', offset: 10, endBlock: third!.id, endQuote: 'And the slow', span })
    expect(listed.find((c) => c.text === 'Backwards?')).toMatchObject({ quote: 'slow cat', endBlock: null, endQuote: null, span: null })
    expect(listed.find((c) => c.text === 'Changed since?')).toMatchObject({ quote: 'quick fox', endBlock: second!.id, endQuote: null })
  })

  it('gathers emoji reactions on the same words in one place, out of the threads, the updates and the notices, until the last one is taken off', async () => {
    type Reacted = { comments: { id: string }[]; onWords: { id: string; block: string; quote: string | null; offset: number | null; reactions: { emoji: string; count: number; mine: boolean }[] }[] }
    const page = await sharedPage('Reaction Words')
    await employee.action('follow', { page, on: true })
    await employee.action('editPage', { id: page, body: 'The quick fox and the quick dog.' })
    const [block] = await blocksOf(page)
    const second = 'The quick fox and the '.length
    await tellFollowersNow(page)
    const before = await noticesFor('employee', page)

    expect(await colleague.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second, emoji: '👍' })).toMatchObject({ emoji: '👍', on: true })
    await employee.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second + 1, emoji: '👍' })
    await employee.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second, emoji: '🎉' })
    await employee.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: 4, emoji: '👀' })
    const seen = await colleague.action<Reacted>('comments', { page })
    expect(seen.comments).toEqual([])
    expect(seen.onWords.map((w) => [w.block, w.quote, w.offset, w.reactions.map((r) => [r.emoji, r.count, r.mine])])).toEqual([
      [block!.id, 'quick', second, [['👍', 2, true], ['🎉', 1, false]]],
      [block!.id, 'quick', 4, [['👀', 1, false]]],
    ])
    await expect(colleague.action('addComment', { page, text: 'Why?', thread: seen.onWords[0]!.id })).rejects.toMatchObject({ status: 409 })
    await tellFollowersNow(page)
    expect(await noticesFor('employee', page)).toEqual(before)
    expect((await employee.action<Updates>('updates', {})).updates.filter((u) => u.page.id === page && u.kind === 'comment')).toEqual([])

    await colleague.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second, emoji: '👍' })
    await employee.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second, emoji: '👍' })
    expect((await colleague.action<Reacted>('comments', { page })).onWords.map((w) => w.reactions.map((r) => r.emoji))).toEqual([['🎉'], ['👀']])
    await employee.action('reactToComment', { id: seen.onWords[0]!.id, emoji: '🎉' })
    expect((await colleague.action<Reacted>('comments', { page })).onWords.map((w) => w.offset)).toEqual([4])

    await expect(colleague.action('reactToWords', { page, block: block!.id, quote: 'quick', emoji: 'yes' })).rejects.toMatchObject({ status: 409 })
    await expect(member.action('reactToWords', { page, block: block!.id, quote: 'quick', emoji: '👍' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('threads on blocks', () => {
  it('[S123] starts a thread on a block with words of that block, answers it, and lets its author or someone who may change the page resolve it', async () => {
    const page = await sharedPage('Stage Plan Threads')
    await employee.action('editPage', { id: page, body: 'The stage is six metres wide.\n\nThe lights hang above it.' })
    const [first, second] = await blocksOf(page)
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Is the stage wide enough?', block: first!.id, quote: '  six metres\n wide ' })).id
    const reply = (await employee.action<{ id: string }>('addComment', { page, text: 'Yes, we measured it.', thread: root, block: 'ignored', quote: 'ignored' })).id
    const made = (await colleague.action<{ id: string }>('addComment', { page, text: 'Which lights?', block: second!.id, quote: 'Something the page never said' })).id
    const lost = (await colleague.action<{ id: string }>('addComment', { page, text: 'And this?', block: 'not-on-the-page', quote: 'Anything at all' })).id

    const listed = (await colleague.action<Listed>('comments', { page })).comments
    expect(listed.map((c) => [c.id, c.block, c.quote, c.thread])).toEqual([
      [root, first!.id, 'six metres wide', null],
      [reply, first!.id, null, root],
      [made, second!.id, 'The lights hang above it.', null],
      [lost, 'not-on-the-page', null, null],
    ])

    await expect(employee.action('addComment', { page, text: 'Nested?', thread: reply })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('addComment', { page, text: 'Bad anchor', block: 'no spaces allowed' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('resolveThread', { id: reply, resolved: true })).rejects.toMatchObject({ status: 409 })

    await colleague.action('resolveThread', { id: root, resolved: true })
    expect((await employee.action<Listed>('comments', { page })).comments[0]).toMatchObject({ resolved: true, resolvedBy: people.colleague.id })
    await employee.action('resolveThread', { id: root, resolved: false })
    expect((await employee.action<Listed>('comments', { page })).comments[0]).toMatchObject({ resolved: false, resolvedBy: null })

    await colleague.action('resolveThread', { id: root, resolved: true })
    await employee.action('addComment', { page, text: 'One more thing.', thread: root })
    await settle()
    expect((await employee.action<Listed>('comments', { page })).comments[0]).toMatchObject({ resolved: false, resolvedBy: null })

    const own = (await employee.action<{ id: string }>('addComment', { page, text: 'Check the lights too.', block: second!.id })).id
    await expect(colleague.action('resolveThread', { id: own, resolved: true })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('resolveThread', { id: own, resolved: true })).rejects.toMatchObject({ status: 404 })
    await employee.action('resolveThread', { id: own, resolved: true })
    await colleague.action('addComment', { page, text: 'Not yet, two are broken.', thread: own })
    await settle()
    expect((await colleague.action<Listed>('comments', { page })).comments.find((c) => c.id === own)).toMatchObject({ resolved: false })
  })

  it('[S124] removes a thread with its answers only for someone who may change the page once others answered it', async () => {
    const page = await sharedPage('Catering Threads')
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Vegan options?', block: 'menu' })).id
    await employee.action('addComment', { page, text: 'Two of them.', thread: root })
    await expect(colleague.action('removeComment', { id: root })).rejects.toMatchObject({ status: 403 })
    await employee.action('removeComment', { id: root })
    expect((await employee.action<Listed>('comments', { page })).comments).toEqual([])

    const alone = (await colleague.action<{ id: string }>('addComment', { page, text: 'Water?', block: 'drinks' })).id
    await colleague.action('addComment', { page, text: 'Still and sparkling.', thread: alone })
    await colleague.action('removeComment', { id: alone })
    expect((await colleague.action<Listed>('comments', { page })).comments).toEqual([])
  })

  it('[S130] changes comments, follows and the waiting notices only through actions', async () => {
    const page = await sharedPage('Direct Writes', true)
    const mine = (await colleague.action<{ id: string }>('addComment', { page, text: 'Mine.', block: 'b1' })).id
    await expect(member.collection('comments').insert({ page, author: people.member.id, text: 'Sneaking in.' })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(colleague.collection('comments').insert({ page, author: people.employee.id, text: 'Signed as someone else.' })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(employee.collection('comments').update(mine, { author: people.employee.id })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(colleague.collection('comments').update(mine, { resolved: true, resolvedBy: people.employee.id })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(colleague.collection('follows').insert({ page, person: people.colleague.id, on: true })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(colleague.collection('changes').insert({ page, editors: [people.colleague.id] })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(colleague.collection('mentions').insert({ page, person: people.colleague.id })).rejects.toMatchObject({ status: expect.any(Number) })
    const kept = await employee.collection('comments').get(mine)
    expect([kept?.author, kept?.resolved ?? null]).toEqual([people.colleague.id, null])
  })
})

describe('mentions on a page', () => {
  it('[S125] tells members newly mentioned in the text of a page once per page, without rewriting the page and never for a mention in code', async () => {
    const page = await sharedPage('Speaker Briefing', true)
    await colleague.action('editPage', { id: page, body: `Thanks ${mention('employee')} for the venue.\n\nAsk @[Gone](person:00000000-0000-4000-8000-000000000999) too.` })
    const written = (await employee.collection('pages').get(page))!.version
    await settle()
    expect((await employee.collection('pages').get(page))!.version).toBe(written)
    expect(await noticesFor('employee', page)).toContain(said.mentioned.employee(people.colleague.name!, 'Speaker Briefing'))
    const before = (await noticesFor('employee', page)).length

    await colleague.action('editPage', { id: page, body: `Thanks again ${mention('employee')}.` })
    await colleague.action('editPage', { id: page, body: 'Nobody named here.' })
    await colleague.action('editPage', { id: page, body: `Back again ${mention('employee')}.` })
    await settle()
    expect((await noticesFor('employee', page)).length).toBe(before)

    await employee.action('editPage', { id: page, body: `Note to self ${mention('employee')}, and \`${mention('colleague')}\` in code.` })
    await settle()
    expect(await noticesFor('colleague', page)).not.toContain(said.mentioned.colleague(people.employee.name!, 'Speaker Briefing'))
    await employee.action('editPage', { id: page, body: `Now for real, ${mention('colleague')}.` })
    await settle()
    expect(await noticesFor('colleague', page)).toContain(said.mentioned.colleague(people.employee.name!, 'Speaker Briefing'))
    expect((await noticesFor('employee', page)).length).toBe(before)

    const told = (await noticesFor('colleague', page)).length
    const named = Math.max(...(await employee.action<{ revisions: { number: number }[] }>('pageView', { id: page })).revisions.map((r) => r.number))
    await employee.action('editPage', { id: page, body: 'Nobody named here.' })
    await employee.action('revertPage', { page, number: named })
    await settle()
    expect((await noticesFor('colleague', page)).length).toBe(told)
  })
})

describe('following pages', () => {
  it('[S126] makes the maker, writers and commenters follow a page, keeps a choice to stop, and follows nothing for moving, restoring or the page look', async () => {
    const page = await sharedPage('Volunteer Rota', true)
    const child = (await employee.action<{ id: string }>('createPage', { parent: page, title: 'Saturday Shifts' })).id
    const follows = async (persona: 'employee' | 'colleague', on = page) => (await inbox(persona).collection('follows').list({ where: { page: on } })).map((f) => f.on)
    expect(await follows('employee')).toEqual([true])
    expect(await follows('employee', child)).toEqual([true])

    await colleague.action('archivePage', { id: page })
    await colleague.action('restorePage', { id: page })
    await colleague.action('setPageLook', { id: page, icon: '🗓️' })
    await settle()
    expect(await follows('colleague')).toEqual([])
    expect(await follows('colleague', child)).toEqual([])

    await colleague.action('addComment', { page, text: 'I can take Saturday.' })
    await settle()
    expect(await follows('colleague')).toEqual([true])

    await colleague.action('follow', { page, on: false })
    await colleague.action('addComment', { page, text: 'And Sunday morning.' })
    await colleague.action('renamePage', { id: page, title: 'Volunteer Rota 2026' })
    await settle()
    expect(await follows('colleague')).toEqual([false])
    expect((await colleague.action<{ following: boolean }>('pageView', { id: page })).following).toBe(false)

    await expect(member.action('follow', { page, on: true })).rejects.toMatchObject({ status: 404 })
    expect(await member.collection('follows').list({ where: { page } })).toEqual([])
  })

  it('[S127] tells followers quietly about a comment, but not its author or the people it already mentions', async () => {
    const page = await sharedPage('Badge Printing')
    await colleague.action('follow', { page, on: true })
    await employee.action('addComment', { page, text: 'Printer is booked.' })
    await settle()
    expect(await noticesFor('colleague', page)).toContain(said.commented.colleague(people.employee.name!, 'Badge Printing'))
    expect(await noticesFor('employee', page)).not.toContain(said.commented.employee(people.employee.name!, 'Badge Printing'))

    const before = (await noticesFor('colleague', page)).length
    await employee.action('addComment', { page, text: `Can you check the paper, ${mention('colleague')}?` })
    await settle()
    const after = await noticesFor('colleague', page)
    expect(after.length).toBe(before + 1)
    expect(after).toContain(said.mentioned.colleague(people.employee.name!, 'Badge Printing'))
  })

  it('[S127] tells someone who follows only replies about replies in threads they wrote in, and shows what they chose', async () => {
    const page = await sharedPage('Cloakroom Tickets')
    await colleague.action('follow', { page, on: true, comments: 'replies' })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('replies')
    const before = (await noticesFor('colleague', page)).length
    const root = await employee.action<{ id: string }>('addComment', { page, text: 'Tickets are printed.' })
    await settle()
    expect((await noticesFor('colleague', page)).length).toBe(before)

    const asked = await colleague.action<{ id: string }>('addComment', { page, text: 'How many?' })
    await employee.action('addComment', { page, thread: asked.id, text: 'Four hundred.' })
    await employee.action('addComment', { page, thread: root.id, text: 'In two colours.' })
    await settle()
    const after = await noticesFor('colleague', page)
    expect(after.length).toBe(before + 1)
    expect(after).toContain(said.replied.colleague(people.employee.name!, 'Cloakroom Tickets'))

    await employee.action('editPage', { id: page, body: 'Tickets at the door.' })
    await settle()
    await colleague.action('follow', { page, on: true, comments: 'all' })
    const seen = await colleague.action<{ notify: string; edited: { at: string; by: string | null } | null }>('pageView', { id: page })
    expect(seen.notify).toBe('all')
    expect(seen.edited?.by).toBe(people.employee.id)
    await colleague.action('follow', { page, on: false })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('off')
  })

  it('[S128] tells followers who changed a page at most once per notice, and people who changed it together about each other', async () => {
    const page = await sharedPage('Floor Plan Changes', true)
    await employee.action('follow', { page, on: true, level: 'updates' })
    await colleague.action('follow', { page, on: true, level: 'updates' })
    await tellFollowersNow(page)
    const changed = async (persona: 'employee' | 'colleague', by: 'employee' | 'colleague') => (await noticesFor(persona, page)).filter((t) => t === said.changed[persona](people[by].name!, 'Floor Plan Changes')).length
    const start = await changed('employee', 'colleague')

    await colleague.action('editPage', { id: page, body: 'The bar moves to the north wall.' })
    await colleague.action('editPage', { id: page, body: 'The bar moves to the north wall, the cloakroom to the south.' })
    await tellFollowersNow(page)
    expect(await changed('employee', 'colleague')).toBe(start + 1)
    expect(await changed('colleague', 'colleague')).toBe(0)

    await tellFollowersNow(page)
    expect(await changed('employee', 'colleague')).toBe(start + 1)

    const fromEmployee = await changed('colleague', 'employee')
    await colleague.action('editPage', { id: page, body: 'The bar stays where it is.' })
    await employee.action('editPage', { id: page, body: 'The bar stays where it is, by the door.' })
    await tellFollowersNow(page)
    expect(await changed('employee', 'colleague')).toBe(start + 2)
    expect(await changed('colleague', 'employee')).toBe(fromEmployee + 1)
  })
})

describe('notify levels', () => {
  it('[S128] tells about changes only the followers who chose All updates, while All comments still hears comments', async () => {
    const page = await sharedPage('Catering Order', true)
    const changes = async () => (await noticesFor('colleague', page)).filter((t) => t === said.changed.colleague(people.employee.name!, 'Catering Order')).length
    await colleague.action('follow', { page, on: true, level: 'comments' })
    await employee.action('editPage', { id: page, body: 'Soup for sixty.' })
    await tellFollowersNow(page)
    expect(await changes()).toBe(0)

    await colleague.action('follow', { page, on: true, level: 'updates' })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('updates')
    await employee.action('editPage', { id: page, body: 'Soup for seventy.' })
    await tellFollowersNow(page)
    expect(await changes()).toBe(1)
  })

  it('keeps a follow made before the levels as All comments, without change notices', async () => {
    const page = await sharedPage('Bus Times', true)
    await colleague.action('follow', { page, on: true })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('all')
    await colleague.action('follow', { page, on: true, level: 'updates' })
    await colleague.action('follow', { page, on: true, comments: 'all' })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('all')
  })
})

describe('updates', () => {
  it('[S129] lists changes and comments by others on the followed pages the person may still read, newest first', async () => {
    const page = await sharedPage('Sponsor Wall', true)
    await colleague.action('follow', { page, on: true })
    await employee.action('editPage', { id: page, body: 'Gold sponsors on top.' })
    await employee.action('addComment', { page, text: 'Logos arrive Monday.' })
    await colleague.action('addComment', { page, text: 'I will hang them.' })
    await settle()

    const seen = await colleague.action<Updates>('updates', {})
    const mine = seen.updates.filter((u) => u.page.id === page)
    expect(mine.map((u) => u.kind).sort()).toEqual(['change', 'comment'])
    expect(mine.find((u) => u.kind === 'comment')).toMatchObject({ by: people.employee.id, text: 'Logos arrive Monday.' })
    expect(mine.every((u) => u.by !== people.colleague.id)).toBe(true)

    await employee.action('sharePage', { id: page, editors: [] })
    expect((await colleague.action<Updates>('updates', {})).updates.filter((u) => u.page.id === page)).toEqual([])
  })
})
