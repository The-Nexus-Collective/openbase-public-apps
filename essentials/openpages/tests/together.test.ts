import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle, prepared } from './helpers'

type Entered = { own: string; company: string | null }
type Thread = { id: string; text: string; block: string | null; quote: string | null; thread: string | null; resolved: boolean; resolvedBy: string | null; resolvable: boolean; removable: boolean }
type Listed = { comments: Thread[] }
type Updates = { updates: { kind: 'change' | 'comment'; page: { id: string; title: string }; by: string | null; text?: string }[]; following: number }
type Reacted = { comments: { id: string }[]; onWords: { id: string; block: string; quote: string | null; offset: number | null; reactions: { emoji: string; count: number; mine: boolean }[] }[] }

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

let own = ''
let places = { edit: '', comment: '' }

beforeAll(async () => {
  own = (await employee.action<Entered>('enter', {})).own
  const place = async (title: string, share: Record<string, string[]>) => {
    const made = await employee.action<{ id: string }>('createPage', { parent: own, title })
    await employee.action('sharePage', { id: made.id, ...share })
    return made.id
  }
  const [edit, comment] = await Promise.all([place('Together Edit', { editors: [people.colleague.id] }), place('Together Comment', { commenters: [people.colleague.id] })])
  places = { edit, comment }
})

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
  return (await employee.action<{ id: string }>('createPage', { parent: edit ? places.edit : places.comment, title })).id
}

const preparedPage = (title: string, edit = false) => prepared(async () => ({ id: await sharedPage(title, edit) }))

async function written(page: string, body: string): Promise<{ id: string }[]> {
  const { content } = await employee.action<{ content: { id: string } | null }>('editPage', { id: page, body })
  if (!content) throw new Error('no content')
  return JSON.parse(await (await employee.files.download(content.id)).text()).blocks
}

describe('threads on words', () => {
  const quickWords = preparedPage('Quick Words')

  it('[S150] keeps the words a thread is about and where they start, and falls back to the whole block when they are not there', async () => {
    const page = quickWords.id
    const [block] = await written(page, 'The quick fox and the quick dog.')
    const second = 'The quick fox and the '.length
    await Promise.all([
      colleague.action('addComment', { page, text: 'Which one?', block: block!.id, quote: 'quick', offset: second + 2 }),
      colleague.action('addComment', { page, text: 'This?', block: block!.id, quote: 'slow cat' }),
    ])
    const listed = (await colleague.action<{ comments: { text: string; quote: string | null; offset: number | null }[] }>('comments', { page })).comments
    expect(listed.find((c) => c.text === 'Which one?')).toMatchObject({ quote: 'quick', offset: second })
    expect(listed.find((c) => c.text === 'This?')).toMatchObject({ quote: 'The quick fox and the quick dog.', offset: null })
  })

  const wordsAcrossBlocks = preparedPage('Words Across Blocks')

  it('keeps a thread on words across blocks: where they start, the block they end in and its words, and where the editor placed them', async () => {
    const page = wordsAcrossBlocks.id
    const [first, second, third] = await written(page, 'The quick fox jumps.\n\nOver the lazy dog.\n\nAnd the slow cat sleeps.')
    const span = 'AQLBl4mFAgA=.AQLBl4mFAhQ='
    await Promise.all([
      colleague.action('addComment', { page, text: 'All of this?', block: first!.id, quote: 'fox jumps.', offset: 10, endBlock: third!.id, endQuote: 'And  the slow', span }),
      colleague.action('addComment', { page, text: 'Backwards?', block: third!.id, quote: 'slow cat', endBlock: first!.id, endQuote: 'The quick', span: '<script>' }),
      colleague.action('addComment', { page, text: 'Changed since?', block: first!.id, quote: 'quick fox', endBlock: second!.id, endQuote: 'Under the sleepy dog' }),
    ])
    type Spanned = { text: string; quote: string | null; offset: number | null; endBlock: string | null; endQuote: string | null; span: string | null }
    const listed = (await colleague.action<{ comments: Spanned[] }>('comments', { page })).comments
    expect(listed.find((c) => c.text === 'All of this?')).toMatchObject({ quote: 'fox jumps.', offset: 10, endBlock: third!.id, endQuote: 'And the slow', span })
    expect(listed.find((c) => c.text === 'Backwards?')).toMatchObject({ quote: 'slow cat', endBlock: null, endQuote: null, span: null })
    expect(listed.find((c) => c.text === 'Changed since?')).toMatchObject({ quote: 'quick fox', endBlock: second!.id, endQuote: null })
  })

  async function reactedWords(title: string) {
    const page = await sharedPage(title)
    const [block] = await written(page, 'The quick fox and the quick dog.')
    const second = 'The quick fox and the '.length
    expect(await colleague.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second, emoji: '👍' })).toMatchObject({ emoji: '👍', on: true })
    await Promise.all([
      employee.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second + 1, emoji: '👍' }),
      employee.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: second, emoji: '🎉' }),
    ])
    await employee.action('reactToWords', { page, block: block!.id, quote: 'quick', offset: 4, emoji: '👀' })
    return { page, block: block!.id, second }
  }

  const gathered = prepared(() => reactedWords('Reaction Words'))

  it('gathers emoji reactions on the same words in one place, out of the threads', async () => {
    const { page, block, second } = gathered
    const seen = await colleague.action<Reacted>('comments', { page })
    expect(seen.comments).toEqual([])
    expect(seen.onWords.map((w) => [w.block, w.quote, w.offset, w.reactions.map((r) => [r.emoji, r.count, r.mine])])).toEqual([
      [block, 'quick', second, [['👍', 2, true], ['🎉', 1, false]]],
      [block, 'quick', 4, [['👀', 1, false]]],
    ])
    await expect(colleague.action('addComment', { page, text: 'Why?', thread: seen.onWords[0]!.id })).rejects.toMatchObject({ status: 409 })
  })

  const reactionNotices = prepared(async () => {
    const page = await sharedPage('Reaction Notices')
    const [[block]] = await Promise.all([written(page, 'The quick fox and the quick dog.'), employee.action('follow', { page, on: true })])
    return { page, block: block!.id }
  })

  it('keeps emoji reactions on words out of the updates and the notices', async () => {
    const { page, block } = reactionNotices
    await colleague.action('reactToWords', { page, block, quote: 'quick', emoji: '👍' })
    await tellFollowersNow(page)
    const [after, updates] = await Promise.all([noticesFor('employee', page), employee.action<Updates>('updates', {})])
    expect(after.filter((title) => title.startsWith(people.colleague.name!))).toEqual([])
    expect(updates.updates.filter((u) => u.page.id === page && u.kind === 'comment')).toEqual([])
  })

  const takenOff = prepared(() => reactedWords('Reaction Words Off'))

  it('takes reactions on words off until the last one is gone, and refuses what is no emoji or a page the person may not read', async () => {
    const { page, block, second } = takenOff
    await Promise.all([
      colleague.action('reactToWords', { page, block, quote: 'quick', offset: second, emoji: '👍' }),
      employee.action('reactToWords', { page, block, quote: 'quick', offset: second, emoji: '👍' }),
    ])
    const [seen] = await Promise.all([
      colleague.action<Reacted>('comments', { page }),
      expect(colleague.action('reactToWords', { page, block, quote: 'quick', emoji: 'yes' })).rejects.toMatchObject({ status: 409 }),
      expect(member.action('reactToWords', { page, block, quote: 'quick', emoji: '👍' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(seen.onWords.map((w) => w.reactions.map((r) => r.emoji))).toEqual([['🎉'], ['👀']])
    await employee.action('reactToComment', { id: seen.onWords[0]!.id, emoji: '🎉' })
    expect((await colleague.action<Reacted>('comments', { page })).onWords.map((w) => w.offset)).toEqual([4])
  })
})

describe('threads on blocks', () => {
  const stagePlanThreads = prepared(async () => {
    const page = await sharedPage('Stage Plan Threads')
    const [first, second] = await written(page, 'The stage is six metres wide.\n\nThe lights hang above it.')
    return { page, first: first!, second: second! }
  })

  it('[S123] starts a thread on a block with words of that block and answers it', async () => {
    const { page, first, second } = stagePlanThreads
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Is the stage wide enough?', block: first!.id, quote: '  six metres\n wide ' })).id
    const reply = (await employee.action<{ id: string }>('addComment', { page, text: 'Yes, we measured it.', thread: root, block: 'ignored', quote: 'ignored' })).id
    const made = (await colleague.action<{ id: string }>('addComment', { page, text: 'Which lights?', block: second!.id, quote: 'Something the page never said' })).id
    const lost = (await colleague.action<{ id: string }>('addComment', { page, text: 'And this?', block: 'not-on-the-page', quote: 'Anything at all' })).id

    const [listed] = await Promise.all([
      colleague.action<Listed>('comments', { page }),
      expect(employee.action('addComment', { page, text: 'Nested?', thread: reply })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('addComment', { page, text: 'Bad anchor', block: 'no spaces allowed' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('resolveThread', { id: reply, resolved: true })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(listed.comments.map((c) => [c.id, c.block, c.quote, c.thread])).toEqual([
      [root, first!.id, 'six metres wide', null],
      [reply, first!.id, null, root],
      [made, second!.id, 'The lights hang above it.', null],
      [lost, 'not-on-the-page', null, null],
    ])
  })

  const stagePlanResolving = preparedPage('Stage Plan Resolving')

  it('[S123] lets the author of a thread or someone who may change the page resolve it and open it again', async () => {
    const page = stagePlanResolving.id
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Is the stage wide enough?', block: 'stage' })).id
    await colleague.action('resolveThread', { id: root, resolved: true })
    expect((await employee.action<Listed>('comments', { page })).comments[0]).toMatchObject({ resolved: true, resolvedBy: people.colleague.id })
    await employee.action('resolveThread', { id: root, resolved: false })
    expect((await employee.action<Listed>('comments', { page })).comments[0]).toMatchObject({ resolved: false, resolvedBy: null })
  })

  const stagePlanAnswers = preparedPage('Stage Plan Answers')

  it('[S123] opens a resolved thread again when someone answers it', async () => {
    const page = stagePlanAnswers.id
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Is the stage wide enough?', block: 'stage' })).id
    await colleague.action('resolveThread', { id: root, resolved: true })
    await employee.action('addComment', { page, text: 'One more thing.', thread: root })
    await settle()
    expect((await employee.action<Listed>('comments', { page })).comments[0]).toMatchObject({ resolved: false, resolvedBy: null })
  })

  const stagePlanLights = prepared(async () => {
    const page = await sharedPage('Stage Plan Lights')
    return { page, lights: (await employee.action<{ id: string }>('addComment', { page, text: 'Check the lights too.', block: 'lights' })).id }
  })

  it('[S123] refuses resolving to others than the author and people who may change the page', async () => {
    const { page, lights } = stagePlanLights
    await Promise.all([
      expect(colleague.action('resolveThread', { id: lights, resolved: true })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('resolveThread', { id: lights, resolved: true })).rejects.toMatchObject({ status: 404 }),
    ])
    await employee.action('resolveThread', { id: lights, resolved: true })
    await colleague.action('addComment', { page, text: 'Not yet, two are broken.', thread: lights })
    await settle()
    expect((await colleague.action<Listed>('comments', { page })).comments.find((c) => c.id === lights)).toMatchObject({ resolved: false })
  })

  const cateringThreads = preparedPage('Catering Threads')

  it('[S124] removes a thread with its answers only for someone who may change the page once others answered it', async () => {
    const page = cateringThreads.id
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Vegan options?', block: 'menu' })).id
    await employee.action('addComment', { page, text: 'Two of them.', thread: root })
    await expect(colleague.action('removeComment', { id: root })).rejects.toMatchObject({ status: 403 })
    await employee.action('removeComment', { id: root })
    expect((await employee.action<Listed>('comments', { page })).comments).toEqual([])
  })

  const cateringDrinks = preparedPage('Catering Drinks')

  it('[S124] lets the author remove a thread only they answered', async () => {
    const page = cateringDrinks.id
    const alone = (await colleague.action<{ id: string }>('addComment', { page, text: 'Water?', block: 'drinks' })).id
    await colleague.action('addComment', { page, text: 'Still and sparkling.', thread: alone })
    await colleague.action('removeComment', { id: alone })
    expect((await colleague.action<Listed>('comments', { page })).comments).toEqual([])
  })

  const directWrites = preparedPage('Direct Writes', true)

  it('[S130] changes comments, follows and the waiting notices only through actions', async () => {
    const page = directWrites.id
    const mine = (await colleague.action<{ id: string }>('addComment', { page, text: 'Mine.', block: 'b1' })).id
    await Promise.all([
      expect(member.collection('comments').insert({ page, author: people.member.id, text: 'Sneaking in.' })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.collection('comments').insert({ page, author: people.employee.id, text: 'Signed as someone else.' })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(employee.collection('comments').update(mine, { author: people.employee.id })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.collection('comments').update(mine, { resolved: true, resolvedBy: people.employee.id })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.collection('follows').insert({ page, person: people.colleague.id, on: true })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.collection('changes').insert({ page, editors: [people.colleague.id] })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.collection('mentions').insert({ page, person: people.colleague.id })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    const kept = await employee.collection('comments').get(mine)
    expect([kept?.author, kept?.resolved ?? null]).toEqual([people.colleague.id, null])
  })
})

describe('mentions on a page', () => {
  const speakerBriefing = preparedPage('Speaker Briefing', true)

  it('[S125] tells members newly mentioned in the text of a page, without rewriting the page', async () => {
    const page = speakerBriefing.id
    const edited = await colleague.action<{ version: number }>('editPage', { id: page, body: `Thanks ${mention('employee')} for the venue.\n\nAsk @[Gone](person:00000000-0000-4000-8000-000000000999) too.` })
    await settle()
    const [now, notices] = await Promise.all([employee.collection('pages').get(page), noticesFor('employee', page)])
    expect(now!.version).toBe(edited.version)
    expect(notices).toContain(said.mentioned.employee(people.colleague.name!, 'Speaker Briefing'))
  })

  const speakerNotes = prepared(async () => {
    const page = await sharedPage('Speaker Notes', true)
    await colleague.action('editPage', { id: page, body: `Thanks ${mention('employee')} for the venue.` })
    return { id: page }
  })

  it('[S125] tells a member mentioned again on the same page nothing more', async () => {
    const page = speakerNotes.id
    const mentioned = said.mentioned.employee(people.colleague.name!, 'Speaker Notes')
    await colleague.action('editPage', { id: page, body: `Thanks again ${mention('employee')}.` })
    await colleague.action('editPage', { id: page, body: 'Nobody named here.' })
    await colleague.action('editPage', { id: page, body: `Back again ${mention('employee')}.` })
    await settle()
    expect((await noticesFor('employee', page)).filter((t) => t === mentioned)).toHaveLength(1)
  })

  const speakerCode = preparedPage('Speaker Code', true)

  it('[S125] tells nobody about a mention in code or of themselves', async () => {
    const page = speakerCode.id
    await employee.action('editPage', { id: page, body: `Note to self ${mention('employee')}, and \`${mention('colleague')}\` in code.` })
    await settle()
    const [theirs, mine] = await Promise.all([noticesFor('colleague', page), noticesFor('employee', page)])
    expect(theirs).not.toContain(said.mentioned.colleague(people.employee.name!, 'Speaker Code'))
    expect(mine).not.toContain(said.mentioned.employee(people.employee.name!, 'Speaker Code'))
  })

  const speakerRevert = prepared(async () => {
    const page = await sharedPage('Speaker Revert', true)
    await employee.action('editPage', { id: page, body: `Now for real, ${mention('colleague')}.` })
    return { id: page }
  })

  it('[S125] tells nobody again when a page goes back to a version that named them', async () => {
    const page = speakerRevert.id
    const [notices, view] = await Promise.all([noticesFor('colleague', page), employee.action<{ revisions: { number: number }[] }>('pageView', { id: page })])
    expect(notices).toContain(said.mentioned.colleague(people.employee.name!, 'Speaker Revert'))
    const named = Math.max(...view.revisions.map((r) => r.number))
    await employee.action('editPage', { id: page, body: 'Nobody named here.' })
    await employee.action('revertPage', { page, number: named })
    await settle()
    expect((await noticesFor('colleague', page)).length).toBe(notices.length)
  })
})

describe('following pages', () => {
  const follows = async (persona: 'employee' | 'colleague', page: string) => (await inbox(persona).collection('follows').list({ where: { page } })).map((f) => f.on)

  const volunteerRota = preparedPage('Volunteer Rota', true)

  it('[S126] makes the maker follow a page and the pages made inside it', async () => {
    const page = volunteerRota.id
    const child = (await employee.action<{ id: string }>('createPage', { parent: page, title: 'Saturday Shifts' })).id
    expect(await Promise.all([follows('employee', page), follows('employee', child)])).toEqual([[true], [true]])
  })

  const volunteerRotaLook = prepared(async () => {
    const page = await sharedPage('Volunteer Rota Look', true)
    return { page, child: (await employee.action<{ id: string }>('createPage', { parent: page, title: 'Saturday Shifts' })).id }
  })

  it('[S126] follows nothing for moving, restoring or the page look', async () => {
    const { page, child } = volunteerRotaLook
    await colleague.action('archivePage', { id: page })
    await colleague.action('restorePage', { id: page })
    await colleague.action('setPageLook', { id: page, icon: '🗓️' })
    await settle()
    expect(await Promise.all([follows('colleague', page), follows('colleague', child)])).toEqual([[], []])
  })

  const volunteerRotaComments = preparedPage('Volunteer Rota Comments', true)

  it('[S126] makes commenters follow a page', async () => {
    const page = volunteerRotaComments.id
    await colleague.action('addComment', { page, text: 'I can take Saturday.' })
    await settle()
    expect(await follows('colleague', page)).toEqual([true])
  })

  const volunteerRotaStop = preparedPage('Volunteer Rota Stop', true)

  it('[S126] keeps a choice to stop following through comments and changes', async () => {
    const page = volunteerRotaStop.id
    await colleague.action('follow', { page, on: false })
    await colleague.action('addComment', { page, text: 'And Sunday morning.' })
    await colleague.action('renamePage', { id: page, title: 'Volunteer Rota 2026' })
    await settle()
    const [mine, view, theirs] = await Promise.all([
      follows('colleague', page),
      colleague.action<{ following: boolean }>('pageView', { id: page }),
      member.collection('follows').list({ where: { page } }),
      expect(member.action('follow', { page, on: true })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(mine).toEqual([false])
    expect(view.following).toBe(false)
    expect(theirs).toEqual([])
  })

  const badgePrinting = prepared(async () => {
    const page = await sharedPage('Badge Printing')
    await colleague.action('follow', { page, on: true })
    await employee.action('addComment', { page, text: 'Printer is booked.' })
    return { id: page }
  })

  it('[S127] tells followers quietly about a comment, but not its author or the people it already mentions', async () => {
    const page = badgePrinting.id
    const [theirs, mine] = await Promise.all([noticesFor('colleague', page), noticesFor('employee', page)])
    expect(theirs).toContain(said.commented.colleague(people.employee.name!, 'Badge Printing'))
    expect(mine).not.toContain(said.commented.employee(people.employee.name!, 'Badge Printing'))

    await employee.action('addComment', { page, text: `Can you check the paper, ${mention('colleague')}?` })
    await settle()
    const after = await noticesFor('colleague', page)
    expect(after.length).toBe(theirs.length + 1)
    expect(after).toContain(said.mentioned.colleague(people.employee.name!, 'Badge Printing'))
  })

  const cloakroomTickets = preparedPage('Cloakroom Tickets')

  it('[S127] tells someone who follows only replies about replies in threads they wrote in', async () => {
    const page = cloakroomTickets.id
    await colleague.action('follow', { page, on: true, comments: 'replies' })
    const [root, asked] = await Promise.all([
      employee.action<{ id: string }>('addComment', { page, text: 'Tickets are printed.' }),
      colleague.action<{ id: string }>('addComment', { page, text: 'How many?' }),
    ])
    await Promise.all([
      employee.action('addComment', { page, thread: asked.id, text: 'Four hundred.' }),
      employee.action('addComment', { page, thread: root.id, text: 'In two colours.' }),
    ])
    await settle()
    const after = await noticesFor('colleague', page)
    expect(after.filter((t) => t.startsWith(people.employee.name!))).toEqual([said.replied.colleague(people.employee.name!, 'Cloakroom Tickets')])
  })

  const cloakroomChoices = preparedPage('Cloakroom Choices')

  it('[S127] shows what someone chose to follow', async () => {
    const page = cloakroomChoices.id
    const [replies] = await Promise.all([
      colleague.action('follow', { page, on: true, comments: 'replies' }).then(() => colleague.action<{ notify: string }>('pageView', { id: page })),
      employee.action('editPage', { id: page, body: 'Tickets at the door.' }),
    ])
    expect(replies.notify).toBe('replies')
    await colleague.action('follow', { page, on: true, comments: 'all' })
    const seen = await colleague.action<{ notify: string; edited: { at: string; by: string | null } | null }>('pageView', { id: page })
    expect(seen.notify).toBe('all')
    expect(seen.edited?.by).toBe(people.employee.id)
    await colleague.action('follow', { page, on: false })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('off')
  })

  const changedCount = async (page: string, title: string, persona: 'employee' | 'colleague', by: 'employee' | 'colleague') => (await noticesFor(persona, page)).filter((t) => t === said.changed[persona](people[by].name!, title)).length

  const floorPlanChanges = prepared(async () => {
    const page = await sharedPage('Floor Plan Changes', true)
    const [start] = await Promise.all([
      changedCount(page, 'Floor Plan Changes', 'employee', 'colleague'),
      employee.action('follow', { page, on: true, level: 'updates' }),
      colleague.action('follow', { page, on: true, level: 'updates' }),
    ])
    await colleague.action('editPage', { id: page, body: 'The bar moves to the north wall.' })
    await colleague.action('editPage', { id: page, body: 'The bar moves to the north wall, the cloakroom to the south.' })
    return { page, start }
  })

  it('[S128] tells followers who changed a page at most once per notice', async () => {
    const { page, start } = floorPlanChanges
    await client.triggers.fire('tellFollowers', `changes:${page}`)
    await client.triggers.fire('tellFollowers', `changes:${page}`)
    await settle()
    expect(await Promise.all([changedCount(page, 'Floor Plan Changes', 'employee', 'colleague'), changedCount(page, 'Floor Plan Changes', 'colleague', 'colleague')])).toEqual([start + 1, 0])
  })

  const floorPlanTogether = prepared(async () => {
    const page = await sharedPage('Floor Plan Together', true)
    const [start, fromEmployee] = await Promise.all([
      changedCount(page, 'Floor Plan Together', 'employee', 'colleague'),
      changedCount(page, 'Floor Plan Together', 'colleague', 'employee'),
      employee.action('follow', { page, on: true, level: 'updates' }),
      colleague.action('follow', { page, on: true, level: 'updates' }),
    ])
    await colleague.action('editPage', { id: page, body: 'The bar stays where it is.' })
    return { page, start, fromEmployee }
  })

  it('[S128] tells people who changed a page together about each other', async () => {
    const { page, start, fromEmployee } = floorPlanTogether
    await employee.action('editPage', { id: page, body: 'The bar stays where it is, by the door.' })
    await tellFollowersNow(page)
    expect(await Promise.all([changedCount(page, 'Floor Plan Together', 'employee', 'colleague'), changedCount(page, 'Floor Plan Together', 'colleague', 'employee')])).toEqual([start + 1, fromEmployee + 1])
  })
})

describe('notify levels', () => {
  const changes = async (page: string, title: string) => (await noticesFor('colleague', page)).filter((t) => t === said.changed.colleague(people.employee.name!, title)).length

  const cateringOrder = prepared(async () => {
    const page = await sharedPage('Catering Order', true)
    await colleague.action('follow', { page, on: true, level: 'comments' })
    return { id: page }
  })

  it('[S128] tells nothing about changes to a follower who chose All comments', async () => {
    const page = cateringOrder.id
    await employee.action('editPage', { id: page, body: 'Soup for sixty.' })
    await tellFollowersNow(page)
    expect(await changes(page, 'Catering Order')).toBe(0)
  })

  const cateringOrderUpdates = prepared(async () => {
    const page = await sharedPage('Catering Order Updates', true)
    await colleague.action('follow', { page, on: true, level: 'updates' })
    await employee.action('editPage', { id: page, body: 'Soup for seventy.' })
    return { id: page }
  })

  it('[S128] tells about changes the followers who chose All updates', async () => {
    const page = cateringOrderUpdates.id
    const [view] = await Promise.all([colleague.action<{ notify: string }>('pageView', { id: page }), tellFollowersNow(page)])
    expect(view.notify).toBe('updates')
    expect(await changes(page, 'Catering Order Updates')).toBe(1)
  })

  const busTimes = preparedPage('Bus Times', true)

  it('keeps a follow made before the levels as All comments, without change notices', async () => {
    const page = busTimes.id
    await colleague.action('follow', { page, on: true })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('all')
    await colleague.action('follow', { page, on: true, level: 'updates' })
    await colleague.action('follow', { page, on: true, comments: 'all' })
    expect((await colleague.action<{ notify: string }>('pageView', { id: page })).notify).toBe('all')
  })
})

describe('updates', () => {
  const sponsorWall = prepared(async () => {
    const page = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Sponsor Wall' })).id
    await employee.action('sharePage', { id: page, editors: [people.colleague.id] })
    await Promise.all([
      employee.action('editPage', { id: page, body: 'Gold sponsors on top.' }),
      employee.action('addComment', { page, text: 'Logos arrive Monday.' }),
      colleague.action('addComment', { page, text: 'I will hang them.' }),
    ])
    return { id: page }
  })

  it('[S129] lists changes and comments by others on the followed pages the person may still read, newest first', async () => {
    const page = sponsorWall.id
    const seen = await colleague.action<Updates>('updates', {})
    const mine = seen.updates.filter((u) => u.page.id === page)
    expect(mine.map((u) => u.kind).sort()).toEqual(['change', 'comment'])
    expect(mine.find((u) => u.kind === 'comment')).toMatchObject({ by: people.employee.id, text: 'Logos arrive Monday.' })
    expect(mine.every((u) => u.by !== people.colleague.id)).toBe(true)

    await employee.action('sharePage', { id: page, editors: [] })
    expect((await colleague.action<Updates>('updates', {})).updates.filter((u) => u.page.id === page)).toEqual([])
  })
})
