import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { createApiTestClient, createTestClient, TEST_PAGE_SIZE, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { earlierPeople, fileNote, importAll, peopleRows, removeAll, slackTriggers } from '../server/slack'
import { readPatch, unreadOf } from '../server/index'
import { countUnread, onNewest } from '../server/threads'
import { channelName, directKey, draftKeyOf, emojify, type HookRow, mentionsIn, mrkdwn, peopleOf, plainText, quote, reactionOf, ringOf, slackReach, urlsIn, webhookText, type BrowseRow, type ChannelDetail, type Extras, type MessageRecord, type Posted, type SavedMessages, type Sidebar, type Thread, type ThreadRow, type Threads, type ImportView, type Webhooks } from '../shared/teams'

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const admin = () => createTestClient(app, { as: 'admin' })
const colleague = () => createTestClient(app, { as: 'colleague' })
const employee = () => createTestClient(app, { as: 'employee' })
const ADMIN = TEST_PEOPLE.admin.id
const COLLEAGUE = TEST_PEOPLE.colleague.id
const EMPLOYEE = TEST_PEOPLE.employee.id

const unique = (base: string) => `${base}-${Math.random().toString(36).slice(2, 8)}`

async function newChannel(opts: { public?: boolean; members?: string[] } = {}) {
  return admin().action<{ id: string; name: string }>('createChannel', { name: unique('team'), public: opts.public ?? true, members: opts.members ?? [] })
}

async function message(client: ReturnType<typeof admin>, id: string) {
  return (await client.collection('messages').get(id)) as unknown as MessageRecord
}

const rowOf = (s: Sidebar, id: string) => [...s.starred, ...s.channels, ...s.direct].find((r) => r.id === id)

describe('teams', () => {
  it('[S1] a colleague finds a public channel, joins it and writes there', async () => {
    const c = await newChannel()
    const found = await colleague().action<{ items: BrowseRow[] }>('browse', { query: c.name })
    expect(found.items.find((r) => r.id === c.id)).toMatchObject({ name: c.name, joined: false, members: 1 })
    await colleague().action('joinChannel', { id: c.id })
    const sent = await colleague().action<Posted>('post', { channel: c.id, text: 'Hallo zusammen' })
    expect(sent).toMatchObject({ channel: c.id, parent: null })
    expect(await message(admin(), sent.id)).toMatchObject({ text: 'Hallo zusammen', author: COLLEAGUE, kind: 'message' })
    const detail = await admin().action<ChannelDetail>('channel', { id: c.id })
    expect(detail.members.map((m) => m.person).sort()).toEqual([ADMIN, COLLEAGUE].sort())
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toBeTruthy()
  })

  it('counts the members of several channels together, also with more members than one read returns', async () => {
    const people = [COLLEAGUE, EMPLOYEE, TEST_PEOPLE.member.id].slice(0, TEST_PAGE_SIZE)
    const [busy, quiet] = [await newChannel(), await newChannel()]
    await admin().action('addMembers', { id: busy.id, people })
    const { items } = await admin().action<{ items: BrowseRow[] }>('browse', {})
    const members = (id: string) => items.find((r) => r.id === id)?.members
    expect([members(busy.id), members(quiet.id)]).toEqual([people.length + 1, 1])
  })

  it('[S2] a private channel stays hidden from people who are not in it', async () => {
    const c = await newChannel({ public: false })
    expect((await failure(employee().action('channel', { id: c.id }))).status).toBe(404)
    expect((await failure(employee().action('joinChannel', { id: c.id }))).status).toBeGreaterThanOrEqual(403)
    expect((await failure(employee().action('post', { channel: c.id, text: 'hi' }))).status).toBeGreaterThanOrEqual(403)
    expect((await employee().action<{ items: BrowseRow[] }>('browse', {})).items.some((r) => r.id === c.id)).toBe(false)
    expect(await employee().collection('messages').list({ where: { channel: c.id } })).toEqual([])
    await admin().action('addMembers', { id: c.id, people: [EMPLOYEE] })
    expect((await employee().action<ChannelDetail>('channel', { id: c.id })).member).toBe(true)
  })

  it('[S3] a direct message is the same conversation every time, for the people in it only', async () => {
    const a = await admin().action<{ id: string; created: boolean }>('openDirect', { people: [COLLEAGUE] })
    const b = await colleague().action<{ id: string; created: boolean }>('openDirect', { people: [ADMIN] })
    expect(b.id).toBe(a.id)
    await admin().action('post', { channel: a.id, text: 'Kurze Frage' })
    expect((await failure(employee().action('channel', { id: a.id }))).status).toBe(404)
    const row = rowOf(await colleague().action<Sidebar>('sidebar', {}), a.id)
    expect(row).toMatchObject({ kind: 'direct', people: [ADMIN], last: { author: ADMIN, text: 'Kurze Frage', files: false } })
  })

  it('[S3a] a person has a direct message of their own from the start and writes to themselves in it, shown with their own face', async () => {
    await admin().action('joinMandatory', {})
    await admin().action('joinMandatory', {})
    const own = (await admin().action<Sidebar>('sidebar', {})).direct.filter((r) => r.people.length === 1 && r.people[0] === ADMIN)
    expect(own).toHaveLength(1)
    const a = await admin().action<{ id: string; created: boolean }>('openDirect', { people: [ADMIN] })
    expect(a).toEqual({ id: own[0]?.id, created: false })
    expect((await admin().action<{ id: string; created: boolean }>('openDirect', { people: [] })).id).toBe(a.id)
    await admin().action('post', { channel: a.id, text: 'Nicht vergessen' })
    expect(rowOf(await admin().action<Sidebar>('sidebar', {}), a.id)).toMatchObject({ kind: 'direct', people: [ADMIN], ring: null, last: { author: ADMIN, text: 'Nicht vergessen' } })
    expect((await failure(colleague().action('channel', { id: a.id }))).status).toBe(404)
  })

  it('[S3b] a direct message’s row shows what was said last there, not in a thread, never a deleted text', async () => {
    const d = await admin().action<{ id: string }>('openDirect', { people: [EMPLOYEE] })
    const first = await admin().action<Posted>('post', { channel: d.id, text: 'Hast du **kurz** Zeit?' })
    const answer = await employee().action<Posted>('post', { channel: d.id, text: 'Ja, gleich' })
    await admin().action('post', { channel: d.id, parent: first.id, text: 'Im Thread' })
    expect(rowOf(await admin().action<Sidebar>('sidebar', {}), d.id)?.last).toEqual({ author: EMPLOYEE, text: 'Ja, gleich', files: false })
    await employee().action('deleteMessage', { id: answer.id })
    expect(rowOf(await admin().action<Sidebar>('sidebar', {}), d.id)?.last).toEqual({ author: ADMIN, text: 'Hast du **kurz** Zeit?', files: false })
    const c = await newChannel()
    await admin().action('post', { channel: c.id, text: 'Im Kanal' })
    expect(rowOf(await admin().action<Sidebar>('sidebar', {}), c.id)?.last).toBeNull()
  })

  it('[S4] new messages count as unread until the person has seen them', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Neu' })
    await admin().triggers.settle()
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 1, mentions: 0 })
    expect(rowOf(await admin().action<Sidebar>('sidebar', {}), c.id)?.unread).toBe(0)
    await colleague().action('read', { channel: c.id, message: sent.id })
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 0, mentions: 0 })
    expect((await colleague().action<ChannelDetail>('channel', { id: c.id })).lastRead).toBe(sent.id)
  })

  it('[S4] two devices reading a conversation at once lose no later message', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const first = await admin().action<Posted>('post', { channel: c.id, text: 'Bitte @channel lesen' })
    await admin().triggers.settle()
    await Promise.all([1, 2, 3].map(() => colleague().action('read', { channel: c.id, message: first.id })))
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 0, mentions: 0 })
    await admin().action('post', { channel: c.id, text: 'Noch mal @channel' })
    await admin().triggers.settle()
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 1, mentions: 1 })
    expect(await colleague().action<ChannelDetail>('channel', { id: c.id })).toMatchObject({ unread: 1, mentions: 1 })
  })

  it('[S4] reading sets a count right that an earlier version took off twice', () => {
    const counted = { count: -1, mentions: -1, replies: 0 }
    const state = readPatch({ lastRead: 'm1' }, counted, 'm1', '2026-12-22T10:00:00.000Z')
    expect(state).toMatchObject({ readCount: -1, readMentions: -1 })
    expect(unreadOf(state, { count: 0, mentions: 0, replies: 0 })).toEqual({ unread: 1, mentions: 1 })
    expect(readPatch({ lastRead: 'm1', readCount: -1, readMentions: -1 }, counted, 'm1', '2026-12-22T10:00:00.000Z')).toBeNull()
  })

  it('a change that keeps meeting newer versions is tried five times and told which is the last', async () => {
    const tries: boolean[] = []
    const conflict = () => new OpenBaseError(409, 'conflict', 'A newer version exists')
    await onNewest(async (last) => {
      tries.push(last)
      if (!last) throw conflict()
    })
    expect(tries).toEqual([false, false, false, false, true])
    expect((await failure(onNewest(() => Promise.reject(conflict())))).code).toBe('conflict')
  })

  it('[S5] a mention counts for the person mentioned', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: `Kannst du schauen, @[Test Colleague](person:${COLLEAGUE})?` })
    expect((await message(admin(), sent.id)).mentions).toEqual([COLLEAGUE])
    await admin().triggers.settle()
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)?.mentions).toBe(1)
    expect(rowOf(await employee().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 1, mentions: 0 })
  })

  it('[S5] @here while nobody else is online adds only an unread message', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    // The test people are never online, so @here reaches nobody; @channel reaches everyone.
    const here = await admin().action<Posted>('post', { channel: c.id, text: '@here kurz schauen' })
    expect(await message(admin(), here.id)).toMatchObject({ everyone: true, here: true })
    await admin().triggers.settle()
    expect(rowOf(await employee().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 1, mentions: 0 })
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 1, mentions: 0 })
  })

  it('[S5] @channel is a mention for everyone in the channel', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    const all = await admin().action<Posted>('post', { channel: c.id, text: 'Bitte @channel lesen' })
    expect((await message(admin(), all.id)).here).toBeFalsy()
    await admin().triggers.settle()
    expect(rowOf(await employee().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 1, mentions: 1 })
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 1, mentions: 1 })
  })

  it('@channel, @here and Slack reach markers are read from the text', () => {
    expect(mentionsIn('Bitte @channel lesen')).toEqual({ people: [], everyone: true, here: false })
    expect(mentionsIn('@here kurz, (@HERE)')).toEqual({ people: [], everyone: true, here: true })
    expect(mentionsIn('@here und @everyone')).toEqual({ people: [], everyone: true, here: false })
    expect(mentionsIn('mail@here.example')).toEqual({ people: [], everyone: false, here: false })
    expect(slackReach('<!here> Deploy')).toEqual({ everyone: true, here: true })
  })

  it('a mention reads as plain text with the person\'s name', () => {
    expect(plainText(`Hi @[Ada](person:${COLLEAGUE}) **jetzt**`)).toBe('Hi @Ada jetzt')
  })

  it('[S6] a reply goes into the thread of its message', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const root = await admin().action<Posted>('post', { channel: c.id, text: 'Wer übernimmt?' })
    const reply = await colleague().action<Posted>('post', { channel: c.id, parent: root.id, text: 'Ich' })
    expect(reply.parent).toBe(root.id)
    const nested = await admin().action<Posted>('post', { channel: c.id, parent: reply.id, text: 'Danke' })
    expect(nested.parent).toBe(root.id)
    expect(await message(admin(), root.id)).toMatchObject({ repliers: [ADMIN, COLLEAGUE] })
    expect((await admin().action<Extras>('extras', { files: [], threads: [root.id] })).replies[root.id]).toBe(2)
    expect((await colleague().action<{ root: MessageRecord }>('thread', { id: nested.id })).root.id).toBe(root.id)
    const top = await admin().collection('messages').list({ where: { channel: c.id, parent: null, kind: 'message' } })
    expect(top.map((m) => m.id)).toEqual([root.id])
  })

  async function threadIn(client: ReturnType<typeof admin>, root: string): Promise<ThreadRow | undefined> {
    return (await client.action<Threads>('threads', {})).items.find((t) => t.root.id === root)
  }

  it('[S63] Threads lists the threads a person started, answered or was mentioned in, the newest reply first', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    const first = await admin().action<Posted>('post', { channel: c.id, text: 'Erstes Thema' })
    const second = await admin().action<Posted>('post', { channel: c.id, text: 'Zweites Thema' })
    const texts = ['eins', 'zwei', 'drei']
    for (const text of texts) await colleague().action('post', { channel: c.id, parent: first.id, text })
    await colleague().action('post', { channel: c.id, parent: second.id, text: `Und du, @[Test Employee](person:${EMPLOYEE})?` })
    const mine = (await admin().action<Threads>('threads', {})).items
    expect(mine.slice(0, 2).map((t) => t.root.id)).toEqual([second.id, first.id])
    expect(mine[1]).toMatchObject({ replies: 3, channel: { id: c.id, name: c.name, kind: 'channel' } })
    expect(mine[1]?.latest.map((m) => m.text)).toEqual(['zwei', 'drei'])
    expect(await threadIn(employee(), second.id)).toMatchObject({ replies: 1 })
    expect(await threadIn(employee(), first.id)).toBeUndefined()
  })

  it('[S64] replies count as unread in their thread until the person reads it, not in the channel', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const before = (await admin().action<Sidebar>('sidebar', {})).threads
    const root = await admin().action<Posted>('post', { channel: c.id, text: 'Frage' })
    await colleague().action('post', { channel: c.id, parent: root.id, text: 'Antwort' })
    await admin().triggers.settle()
    expect(await threadIn(admin(), root.id)).toMatchObject({ unread: 1 })
    expect(await threadIn(colleague(), root.id)).toMatchObject({ unread: 0 })
    const sidebar = await admin().action<Sidebar>('sidebar', {})
    expect(sidebar.threads).toBe(before + 1)
    expect(rowOf(sidebar, c.id)).toMatchObject({ unread: 0, mentions: 0 })
    expect((await admin().action<Thread>('thread', { id: root.id })).unread).toBe(1)
    await admin().action('readThreads', { thread: root.id })
    expect(await threadIn(admin(), root.id)).toMatchObject({ unread: 0 })
    expect((await admin().action<Sidebar>('sidebar', {})).threads).toBe(before)
  })

  it('[S64] all threads are marked read at once, and a muted conversation’s are not in the total', async () => {
    const c = await newChannel({ members: [EMPLOYEE] })
    const root = await employee().action<Posted>('post', { channel: c.id, text: 'Frage' })
    await admin().action('post', { channel: c.id, parent: root.id, text: 'Antwort' })
    await employee().action('settings', { channel: c.id, muted: true })
    await admin().triggers.settle()
    const muted = (await employee().action<Sidebar>('sidebar', {})).threads
    await employee().action('settings', { channel: c.id, muted: false })
    expect((await employee().action<Sidebar>('sidebar', {})).threads).toBe(muted + 1)
    expect(await threadIn(employee(), root.id)).toMatchObject({ unread: 1 })
    await employee().action('readThreads', {})
    expect((await employee().action<Sidebar>('sidebar', {})).threads).toBe(0)
    expect(await threadIn(employee(), root.id)).toMatchObject({ unread: 0 })
  })

  it('[S64] two devices reading a thread at once lose no later reply', async () => {
    const c = await newChannel({ members: [EMPLOYEE] })
    const root = await employee().action<Posted>('post', { channel: c.id, text: 'Frage' })
    await admin().action('post', { channel: c.id, parent: root.id, text: 'Antwort' })
    await admin().triggers.settle()
    await Promise.all([1, 2, 3].map(() => employee().action('readThreads', { thread: root.id })))
    expect(await threadIn(employee(), root.id)).toMatchObject({ unread: 0 })
    await admin().action('post', { channel: c.id, parent: root.id, text: 'Noch eine' })
    await admin().triggers.settle()
    expect(await threadIn(employee(), root.id)).toMatchObject({ unread: 1 })
  })

  it('[S64] a message is counted for any number of people, as many at a time as a journal takes', async () => {
    const posts: number[] = []
    const ctx = { db: { collection: () => ({ post: async (entries: unknown[]) => void posts.push(entries.length) }) } } as unknown as Parameters<typeof countUnread>[0]
    await countUnread(ctx, Array.from({ length: 45 }, (_, i) => ({ person: `p${i}`, channel: 'c', count: 1, mentions: 0 })))
    expect(posts).toEqual([20, 20, 5])
  })

  it('[S68] @channel in a thread counts only for those who follow it', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    const root = await colleague().action<Posted>('post', { channel: c.id, text: 'Thema' })
    const before = (await employee().action<Sidebar>('sidebar', {})).threads
    await admin().action('post', { channel: c.id, parent: root.id, text: 'Bitte @channel lesen' })
    await admin().triggers.settle()
    expect((await employee().action<Sidebar>('sidebar', {})).threads).toBe(before)
    expect(await threadIn(employee(), root.id)).toBeUndefined()
    expect(await threadIn(colleague(), root.id)).toMatchObject({ unread: 1 })
  })

  it('[S67] blocking a person takes their threads off the list and out of the count, and new replies there do not count', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    const root = await colleague().action<Posted>('post', { channel: c.id, text: 'Thema' })
    await employee().action('post', { channel: c.id, parent: root.id, text: 'Dabei' })
    const before = (await employee().action<Sidebar>('sidebar', {})).threads
    await admin().action('post', { channel: c.id, parent: root.id, text: 'Eins' })
    await admin().triggers.settle()
    expect((await employee().action<Sidebar>('sidebar', {})).threads).toBe(before + 1)
    await employee().action('block', { person: COLLEAGUE, blocked: true })
    await admin().action('post', { channel: c.id, parent: root.id, text: 'Zwei' })
    await admin().triggers.settle()
    expect(await threadIn(employee(), root.id)).toBeUndefined()
    expect((await employee().action<Sidebar>('sidebar', {})).threads).toBe(before)
    await employee().action('block', { person: COLLEAGUE, blocked: false })
  })

  it('[S65] a thread of a private channel is listed only for its members', async () => {
    const c = await newChannel({ public: false, members: [EMPLOYEE] })
    const root = await admin().action<Posted>('post', { channel: c.id, text: 'Vertraulich' })
    await employee().action('post', { channel: c.id, parent: root.id, text: 'Ok' })
    expect(await threadIn(employee(), root.id)).toBeTruthy()
    await admin().action('removeMember', { id: c.id, person: EMPLOYEE })
    expect(await threadIn(employee(), root.id)).toBeUndefined()
  })

  it('[S63] a thread with more replies than one read takes still counts them all', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const root = await admin().action<Posted>('post', { channel: c.id, text: 'Lang' })
    const n = TEST_PAGE_SIZE + 1
    await Promise.all(Array.from({ length: n }, (_, i) => colleague().action('post', { channel: c.id, parent: root.id, text: `Antwort ${i}` })))
    const t = await threadIn(admin(), root.id)
    expect(t?.replies).toBe(n)
    expect(t?.latest).toHaveLength(2)
  })

  it('[S66] Saved lists what the person saved with its text, author and conversation, the last saved first', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const a = await colleague().action<Posted>('post', { channel: c.id, text: 'Merken' })
    const b = await colleague().action<Posted>('post', { channel: c.id, text: 'Auch merken' })
    await admin().action('saveMessage', { id: b.id, saved: true })
    await admin().action('saveMessage', { id: a.id, saved: true })
    const { items } = await admin().action<SavedMessages>('savedMessages', {})
    expect(items.slice(0, 2).map((s) => s.message.id)).toEqual([a.id, b.id])
    expect(items[0]).toMatchObject({ message: { text: 'Merken', author: COLLEAGUE }, channel: { id: c.id, name: c.name } })
    expect((await colleague().action<SavedMessages>('savedMessages', {})).items.some((s) => s.message.id === a.id)).toBe(false)
    await colleague().action('deleteMessage', { id: a.id })
    expect((await admin().action<SavedMessages>('savedMessages', {})).items[0]?.message.id).toBe(b.id)
  })

  it('[S67] Saved leaves out messages of people the person blocked', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Merken' })
    await colleague().action('saveMessage', { id: sent.id, saved: true })
    const found = async () => (await colleague().action<SavedMessages>('savedMessages', {})).items.some((s) => s.message.id === sent.id)
    expect(await found()).toBe(true)
    await colleague().action('block', { person: ADMIN, blocked: true })
    expect(await found()).toBe(false)
    await colleague().action('block', { person: ADMIN, blocked: false })
    expect(await found()).toBe(true)
  })

  it('[S69] saved messages the person may no longer read do not hide the ones they may', async () => {
    const open = await newChannel({ members: [EMPLOYEE] })
    const closed = await newChannel({ public: false, members: [EMPLOYEE] })
    const kept = await admin().action<Posted>('post', { channel: open.id, text: 'Bleibt' })
    await employee().action('saveMessage', { id: kept.id, saved: true })
    const lost = await Promise.all(Array.from({ length: TEST_PAGE_SIZE + 1 }, (_, i) => admin().action<Posted>('post', { channel: closed.id, text: `Weg ${i}` })))
    await Promise.all(lost.map((m) => employee().action('saveMessage', { id: m.id, saved: true })))
    await admin().action('removeMember', { id: closed.id, person: EMPLOYEE })
    expect((await employee().action<SavedMessages>('savedMessages', {})).items[0]?.message.id).toBe(kept.id)
  })

  it('[S7] only the author changes a message', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Tippfeler' })
    await admin().action('editMessage', { id: sent.id, text: 'Tippfehler' })
    expect(await message(admin(), sent.id)).toMatchObject({ text: 'Tippfehler', edited: true })
    expect((await failure(colleague().action('editMessage', { id: sent.id, text: 'Gehackt' }))).status).toBe(403)
  })

  it('[S8] deleting a message with replies keeps its thread', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const root = await colleague().action<Posted>('post', { channel: c.id, text: 'Frage' })
    await admin().action('post', { channel: c.id, parent: root.id, text: 'Antwort' })
    const lone = await colleague().action<Posted>('post', { channel: c.id, text: 'Weg damit' })
    expect((await failure(createTestClient(app, { as: 'member' }).action('deleteMessage', { id: lone.id }))).status).toBeGreaterThanOrEqual(403)
    await colleague().action('deleteMessage', { id: lone.id })
    expect(await admin().collection('messages').get(lone.id)).toBeNull()
    await colleague().action('deleteMessage', { id: root.id })
    expect(await message(admin(), root.id)).toMatchObject({ deleted: true, text: '' })
    expect((await admin().action<Extras>('extras', { files: [], threads: [root.id] })).replies[root.id]).toBe(1)
  })

  it('[S57] a message is reported to the admins once, never by its author', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Das gehört hier nicht hin' })
    expect(await colleague().action('report', { id: sent.id, reason: 'beleidigend' })).toMatchObject({ reported: true })
    await colleague().action('report', { id: sent.id, reason: 'noch mal' })
    const reports = await colleague().collection('reports').list({ where: { message: sent.id } })
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ reporter: COLLEAGUE, author: ADMIN, channel: c.id, reason: 'beleidigend' })
    expect((await failure(admin().action('report', { id: sent.id }))).status).toBe(400)
  })

  it('[S58] a blocked person neither notifies nor counts as unread, and unblocking undoes it', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    await colleague().action('block', { person: ADMIN, blocked: true })
    expect((await colleague().action<Sidebar>('sidebar', {})).blocked).toEqual([ADMIN])
    expect((await admin().action<Sidebar>('sidebar', {})).blocked).toEqual([])
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Hallo' })
    await admin().triggers.settle()
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)?.unread).toBe(0)
    expect(await message(colleague(), sent.id)).toMatchObject({ text: 'Hallo' })
    await colleague().action('block', { person: ADMIN, blocked: false })
    expect((await colleague().action<Sidebar>('sidebar', {})).blocked).toEqual([])
    expect((await failure(colleague().action('block', { person: COLLEAGUE, blocked: true }))).status).toBe(400)
  })

  it('[S59] a report reaches the admins, not its author or other members', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    const sent = await colleague().action<Posted>('post', { channel: c.id, text: 'Unfreundlich' })
    await employee().action('report', { id: sent.id })
    expect(await colleague().collection('reports').list({ where: { message: sent.id } })).toEqual([])
    expect(await createTestClient(app, { as: 'member' }).collection('reports').list({ where: { message: sent.id } })).toEqual([])
    expect(await admin().collection('reports').list({ where: { message: sent.id } })).toHaveLength(1)
  })

  it('[S60] nobody but the one who blocked sees the block', async () => {
    await colleague().action('block', { person: EMPLOYEE, blocked: true })
    expect(await employee().collection('blocks').list({ where: { person: COLLEAGUE } })).toEqual([])
    expect(await createTestClient(app, { as: 'member' }).collection('blocks').list({ where: { person: COLLEAGUE } })).toEqual([])
    expect(await colleague().collection('blocks').list({ where: { blocked: EMPLOYEE } })).toHaveLength(1)
    await colleague().action('block', { person: EMPLOYEE, blocked: false })
  })

  it('[S9] a reaction is added and taken back', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Release ist raus' })
    expect(await colleague().action('react', { id: sent.id, emoji: '🎉' })).toMatchObject({ on: true })
    await admin().action('react', { id: sent.id, emoji: '🎉' })
    expect((await message(admin(), sent.id)).reactions).toEqual({ '🎉': [ADMIN, COLLEAGUE] })
    expect(await colleague().action('react', { id: sent.id, emoji: '🎉' })).toMatchObject({ on: false })
    expect((await message(admin(), sent.id)).reactions).toEqual({ '🎉': [ADMIN] })
    expect((await failure(admin().action('react', { id: sent.id, emoji: 'viel zu lang für eine Reaktion' }))).status).toBe(400)
  })

  it('[S10] pinned messages are for everyone, saved ones for the person only', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Wichtig' })
    await colleague().action('pinMessage', { id: sent.id, pinned: true })
    expect((await admin().action<ChannelDetail>('channel', { id: c.id })).pinned).toBe(1)
    await colleague().action('saveMessage', { id: sent.id, saved: true })
    expect((await colleague().collection('saved').list({ where: { message: sent.id } })).length).toBe(1)
    expect((await admin().collection('saved').list({ where: { message: sent.id } })).length).toBe(0)
    await colleague().action('saveMessage', { id: sent.id, saved: false })
    expect((await colleague().collection('saved').list({ where: { message: sent.id } })).length).toBe(0)
  })

  it('[S11] a muted conversation stays quiet and is not counted', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    await colleague().action('settings', { channel: c.id, muted: true, starred: true, notify: 'nothing' })
    const s = await colleague().action<Sidebar>('sidebar', {})
    expect(s.starred.find((r) => r.id === c.id)).toMatchObject({ muted: true, starred: true, notify: 'nothing' })
    await admin().action('post', { channel: c.id, text: `@[Test Colleague](person:${COLLEAGUE}) bitte` })
    await admin().triggers.settle()
    const after = await colleague().action<Sidebar>('sidebar', {})
    expect(rowOf(after, c.id)?.mentions).toBe(1)
    const counted = [...after.starred, ...after.channels, ...after.direct].filter((r) => !r.muted).reduce((n, r) => n + r.mentions, 0)
    expect(after.mentions).toBe(counted)
  })

  it('[S12] an archived channel is kept to read but takes no new messages', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    await colleague().action('updateChannel', { id: c.id, topic: 'Planung Q3' })
    expect((await failure(colleague().action('updateChannel', { id: c.id, name: 'neu' }))).status).toBe(403)
    await admin().action('updateChannel', { id: c.id, name: `${c.name}-alt` })
    await admin().action('archiveChannel', { id: c.id, archived: true })
    expect((await failure(colleague().action('post', { channel: c.id, text: 'noch was' }))).status).toBe(409)
    expect(await admin().action<ChannelDetail>('channel', { id: c.id })).toMatchObject({ archived: true, topic: 'Planung Q3', name: `${c.name}-alt` })
    await admin().action('archiveChannel', { id: c.id, archived: false })
    await colleague().action('post', { channel: c.id, text: 'wieder offen' })
  })

  it('[S13] admins manage members; the last admin hands the channel on before leaving', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    expect((await failure(admin().action('leaveChannel', { id: c.id }))).status).toBe(409)
    expect((await failure(colleague().action('removeMember', { id: c.id, person: EMPLOYEE }))).status).toBe(403)
    await admin().action('removeMember', { id: c.id, person: COLLEAGUE, role: 'admin' })
    await admin().action('leaveChannel', { id: c.id })
    await colleague().action('removeMember', { id: c.id, person: EMPLOYEE })
    const d = await colleague().action<ChannelDetail>('channel', { id: c.id })
    expect(d.members).toEqual([{ person: COLLEAGUE, role: 'admin' }])
  })

  it('[S14] a meeting starts only when the workspace has a meeting app', async () => {
    const c = await newChannel()
    const f = await failure(admin().action('startMeeting', { channel: c.id }))
    expect(f.status).toBe(409)
    expect(f.message).toMatch(/install Meet/)
  })

  it('[S15] files arrive with the message for everyone in the channel', async () => {
    const c = await newChannel({ public: false, members: [COLLEAGUE] })
    const file = await admin().files.upload(new Blob(['Agenda']), { collection: 'attachments', field: 'file', name: 'agenda.txt' })
    const sent = await admin().action<Posted>('post', { channel: c.id, files: [file] })
    expect((await message(colleague(), sent.id)).hasFiles).toBe(true)
    const extras = await colleague().action<Extras>('extras', { files: [sent.id], threads: [] })
    expect(extras.files[sent.id]?.map((x) => x.name)).toEqual(['agenda.txt'])
    expect((await colleague().collection('attachments').list({ where: { message: sent.id } })).length).toBe(1)
    expect((await employee().collection('attachments').list({ where: { message: sent.id } })).length).toBe(0)
    expect((await failure(admin().action('post', { channel: c.id, text: '' }))).status).toBe(400)
  })

  it('[S16] search finds messages only in conversations the person reads', async () => {
    const word = unique('kronleuchter')
    const open = await newChannel()
    const closed = await newChannel({ public: false })
    await admin().action('post', { channel: open.id, text: `Der ${word} ist da` })
    await admin().action('post', { channel: closed.id, text: `Der ${word} ist geheim` })
    const theirs = await colleague().collection('messages').search({ query: word })
    expect(theirs.items.map((h) => (h.record as unknown as MessageRecord).channel)).toEqual([open.id])
    const mine = await admin().collection('messages').search({ query: word })
    expect(mine.items.length).toBe(2)
  })

  it('a channel name is cleaned into lower case with dashes', () => {
    expect(channelName(' #Team Nord ')).toBe('team-nord')
  })

  it('[S17] a thread reply also sent to the channel shows there and stays in step with the reply', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const root = await admin().action<Posted>('post', { channel: c.id, text: 'Wer übernimmt?' })
    const reply = await colleague().action<Posted>('post', { channel: c.id, parent: root.id, text: 'Ich, bis Freitag', alsoInChannel: true })
    expect(await message(admin(), reply.id)).toMatchObject({ parent: root.id, alsoInChannel: true, inThread: true })
    const top = (await admin().collection('messages').list({ where: { channel: c.id, parent: null, kind: 'message' } })) as unknown as MessageRecord[]
    const echo = top.find((m) => m.echo === reply.id)
    expect(echo).toMatchObject({ text: 'Ich, bis Freitag', author: COLLEAGUE, echoRoot: root.id })
    expect((await admin().action<Extras>('extras', { files: [], threads: [root.id] })).replies[root.id]).toBe(1)
    await colleague().action('editMessage', { id: echo!.id, text: 'Ich, bis Donnerstag' })
    expect(await message(admin(), reply.id)).toMatchObject({ text: 'Ich, bis Donnerstag', edited: true })
    expect(await message(admin(), echo!.id)).toMatchObject({ text: 'Ich, bis Donnerstag' })
    await colleague().action('deleteMessage', { id: echo!.id })
    expect(await admin().collection('messages').get(echo!.id)).toBeNull()
    expect(await message(admin(), reply.id)).toMatchObject({ alsoInChannel: false, text: 'Ich, bis Donnerstag' })
    const again = await colleague().action<Posted>('post', { channel: c.id, parent: root.id, text: 'Erledigt', alsoInChannel: true })
    await colleague().action('deleteMessage', { id: again.id })
    const left = (await admin().collection('messages').list({ where: { channel: c.id, parent: null, kind: 'message' } })) as unknown as MessageRecord[]
    expect(left.some((m) => m.echo === again.id)).toBe(false)
    expect(quote('Erste Zeile\nzweite', 'Ada')).toBe('> Erste Zeile zweite\n> — Ada\n\n')
  })

  it('[S18] without a setting of their own people hear about every direct message and about mentions in channels', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const d = await admin().action<{ id: string }>('openDirect', { people: [EMPLOYEE] })
    await admin().action('post', { channel: d.id, text: 'Hallo' })
    const s = await colleague().action<Sidebar>('sidebar', {})
    expect(rowOf(s, c.id)?.notify).toBe('mentions')
    expect(rowOf(await employee().action<Sidebar>('sidebar', {}), d.id)?.notify).toBe('all')
    expect(rowOf(await admin().action<Sidebar>('sidebar', {}), c.id)?.notify).toBe('mentions')
  })

  it('[S19] a reaction is one emoji or a few words on one line', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Kann jemand prüfen?' })
    expect(await colleague().action('react', { id: sent.id, emoji: ' schau ich mir an ' })).toMatchObject({ on: true })
    expect((await message(admin(), sent.id)).reactions).toEqual({ 'schau ich mir an': [COLLEAGUE] })
    expect((await failure(colleague().action('react', { id: sent.id, emoji: 'zwei\nZeilen' }))).status).toBe(400)
    expect((await failure(colleague().action('react', { id: sent.id, emoji: 'x'.repeat(25) }))).status).toBe(400)
    expect(reactionOf('👍🏽')).toBe('👍🏽')
    expect(reactionOf('   ')).toBeNull()
  })

  it('[S27] typed emoticons and shortcodes become emoji, code and web addresses stay as written', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Klappt ;-) super :) danke :tada: <3 siehe https://example.com/a:/b und `;-)` (gut :D)' })
    expect((await message(admin(), sent.id)).text).toBe('Klappt 😉 super 🙂 danke 🎉 ❤️ siehe https://example.com/a:/b und `;-)` (gut 😄)')
    await admin().action('editMessage', { id: sent.id, text: 'Doch nicht :( :unbekannt:' })
    expect((await message(admin(), sent.id)).text).toBe('Doch nicht 😞 :unbekannt:')
    expect(await colleague().action('react', { id: sent.id, emoji: ':wink:' })).toMatchObject({ on: true, emoji: '😉' })
    expect(emojify('Punkt 8) und 12:30 Uhr, C:/Daten, :-)x\n```\n:)\n```')).toBe('Punkt 8) und 12:30 Uhr, C:/Daten, :-)x\n```\n:)\n```')
    expect(webhookText({ text: 'Build :white_check_mark: :)' }).text).toBe('Build ✅ :)')
  })

  it('[S20] messages with web addresses, files or in threads can be found by those filters', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const link = await admin().action<Posted>('post', { channel: c.id, text: 'Plan: https://example.com/plan.' })
    const root = await admin().action<Posted>('post', { channel: c.id, text: 'Frage ohne Link' })
    const reply = await colleague().action<Posted>('post', { channel: c.id, parent: root.id, text: 'Antwort' })
    expect(await message(admin(), link.id)).toMatchObject({ hasLink: true })
    expect((await message(admin(), root.id)).hasLink).toBeFalsy()
    const linked = await admin().collection('messages').list({ where: { channel: c.id, hasLink: true } })
    expect(linked.map((m) => m.id)).toEqual([link.id])
    const threaded = await admin().collection('messages').list({ where: { channel: c.id, inThread: true } })
    expect(threaded.map((m) => m.id)).toEqual([reply.id])
    const fromColleague = await admin().collection('messages').list({ where: { channel: c.id, author: COLLEAGUE } })
    expect(fromColleague.map((m) => m.id)).toEqual([reply.id])
    await admin().action('editMessage', { id: root.id, text: 'Jetzt mit https://example.org' })
    expect(await message(admin(), root.id)).toMatchObject({ hasLink: true })
    expect(urlsIn('a https://x.de/a, b https://x.de/a und (https://y.de)')).toEqual(['https://x.de/a', 'https://y.de'])
  })

  it('[S21] a connected integration posts into its channel until it is disconnected', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const [refused, made] = await Promise.all([
      failure(colleague().action('createHook', { channel: c.id, name: 'CI' })),
      admin().action<{ url: string; hook: HookRow }>('createHook', { channel: c.id, name: 'CI' }),
    ])
    expect(refused.status).toBe(403)
    expect(made.url).toMatch(/\/api\/v1\/_hooks\//)
    const [listed, self, hidden] = await Promise.all([
      colleague().action<HookRow[]>('hooks', { channel: c.id }),
      failure(admin().action('incoming', { target: `${c.id}:${ADMIN}`, payload: { text: 'selbst' } })),
      employee().action<HookRow[]>('hooks', { channel: c.id }),
    ])
    expect(listed.map((h) => h.name)).toEqual(['CI'])
    expect(self.status).toBe(403)
    expect(hidden).toEqual([])
    const hook = createApiTestClient({ hook: made.url })
    const sent = await hook.deliver({ text: 'Build *grün* <https://ci.example.com/1|#1>' })
    expect(sent.status).toBe(200)
    const id = (sent.body as { result: { id: string } }).result.id
    expect(await message(colleague(), id)).toMatchObject({ bot: 'CI', text: 'Build **grün** [#1](https://ci.example.com/1)', channel: c.id })
    expect((await hook.deliver({ text: '  ' })).status).toBe(400)
    await admin().triggers.settle()
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)?.unread).toBe(1)
    await admin().action('archiveChannel', { id: c.id, archived: true })
    expect((await hook.deliver('Noch eine Meldung')).status).toBe(409)
    await admin().action('archiveChannel', { id: c.id, archived: false })
    await admin().action('revokeHook', { channel: c.id, id: made.hook.id })
    expect((await hook.deliver('Nach dem Trennen')).status).toBe(404)
    expect(await colleague().action<HookRow[]>('hooks', { channel: c.id })).toEqual([])
  })

  it('[S61] the webhooks page lists the webhooks of the channels a person is in', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const { hook } = await admin().action<{ hook: HookRow }>('createHook', { channel: c.id, name: 'CI' })
    const [mine, member, outside] = await Promise.all([admin(), colleague(), employee()].map((p) => p.action<Webhooks>('webhooks', {})))
    expect(mine!.items.find((h) => h.id === hook.id)).toMatchObject({ name: 'CI', channel: c.id, channelName: c.name, createdBy: ADMIN, removable: true })
    expect(mine!.channels).toContainEqual({ id: c.id, name: c.name })
    expect(member!.items.find((h) => h.id === hook.id)).toMatchObject({ channelName: c.name, removable: false })
    expect(member!.channels.some((x) => x.id === c.id)).toBe(false)
    expect(outside!.items.some((h) => h.id === hook.id)).toBe(false)
  })

  it('[S62] a workspace admin disconnects the webhook of a private channel without learning its name', async () => {
    const c = await colleague().action<{ id: string }>('createChannel', { name: unique('geheim'), public: false, members: [EMPLOYEE] })
    const { hook, url } = await colleague().action<{ hook: HookRow; url: string }>('createHook', { channel: c.id, name: 'Alarm' })
    const seen = await admin().action<Webhooks>('webhooks', {})
    expect(seen.items.find((h) => h.id === hook.id)).toMatchObject({ name: 'Alarm', channelName: null, removable: true })
    expect(seen.channels.some((x) => x.id === c.id)).toBe(false)
    expect((await failure(employee().action('revokeHook', { channel: c.id, id: hook.id }))).status).toBe(403)
    await admin().action('revokeHook', { channel: c.id, id: hook.id })
    expect((await createApiTestClient({ hook: url }).deliver('Nach dem Trennen')).status).toBe(404)
  })

  it('[S71] a workspace admin connects a webhook to a public channel without joining it', async () => {
    const c = await colleague().action<{ id: string; name: string }>('createChannel', { name: unique('alarme'), public: true, members: [EMPLOYEE] })
    expect(await admin().action<ChannelDetail>('channel', { id: c.id })).toMatchObject({ member: false, canConnectHook: true })
    expect((await admin().action<Webhooks>('webhooks', {})).channels).toContainEqual({ id: c.id, name: c.name })
    expect((await failure(employee().action('createHook', { channel: c.id, name: 'CI' }))).status).toBe(403)
    const { url } = await admin().action<{ url: string }>('createHook', { channel: c.id, name: 'CI' })
    const sent = await createApiTestClient({ hook: url }).deliver({ text: 'Build fertig' })
    expect(sent.status).toBe(200)
    const posted = await message(colleague(), (sent.body as { result: { id: string } }).result.id)
    expect(posted).toMatchObject({ bot: 'CI', channel: c.id })
    expect(posted.author).toBeUndefined()
    expect(await colleague().collection('messages').list({ where: { channel: c.id, author: ADMIN } })).toEqual([])
    expect((await failure(admin().action('deleteMessage', { id: posted.id }))).status).toBe(403)
    expect((await admin().action<ChannelDetail>('channel', { id: c.id })).member).toBe(false)
    expect(await admin().action<HookRow[]>('hooks', { channel: c.id })).toMatchObject([{ name: 'CI', createdBy: ADMIN }])
  })

  it('a workspace admin who left their own private channel cannot rejoin it through a webhook', async () => {
    const c = await newChannel({ public: false, members: [COLLEAGUE] })
    await admin().action('removeMember', { id: c.id, person: COLLEAGUE, role: 'admin' })
    await admin().action('leaveChannel', { id: c.id })
    const { hook } = await colleague().action<{ hook: HookRow }>('createHook', { channel: c.id, name: 'CI' })
    const seen = await admin().action<Webhooks>('webhooks', {})
    expect(seen.channels.some((x) => x.id === c.id)).toBe(false)
    expect(seen.items.find((h) => h.id === hook.id)).toMatchObject({ channelName: null, removable: true })
    expect((await failure(admin().action('createHook', { channel: c.id, name: 'Alerts' }))).status).toBe(403)
    expect(await admin().action<ChannelDetail>('channel', { id: c.id })).toMatchObject({ member: false, canConnectHook: false })
    expect(await colleague().action<HookRow[]>('hooks', { channel: c.id })).toEqual([hook])
  })

  it('a workspace admin can connect a webhook as a plain member of a private channel', async () => {
    const c = await colleague().action<{ id: string }>('createChannel', { name: unique('private'), public: false, members: [ADMIN] })
    expect(await admin().action<ChannelDetail>('channel', { id: c.id })).toMatchObject({ admin: false, canConnectHook: true })
    expect((await admin().action<Webhooks>('webhooks', {})).channels.some((x) => x.id === c.id)).toBe(true)
    await admin().action('createHook', { channel: c.id, name: 'CI' })
    expect(await admin().action<ChannelDetail>('channel', { id: c.id })).toMatchObject({ admin: false, member: true })
  })

  it('two simultaneous webhook connections return both addresses without joining the admin', async () => {
    const c = await colleague().action<{ id: string }>('createChannel', { name: unique('builds'), public: true })
    const connect = (name: string) => admin().action<{ url: string; hook: HookRow }>('createHook', { channel: c.id, name })
    const [first, second] = await Promise.all([connect('CI'), connect('Alerts')])
    expect(first.url).not.toBe(second.url)
    const hooks = await colleague().action<HookRow[]>('hooks', { channel: c.id })
    expect(hooks.map((h) => h.id).sort()).toEqual([first.hook.id, second.hook.id].sort())
    const lines = await colleague().collection('messages').list({ where: { channel: c.id, kind: 'system', author: ADMIN } })
    expect(lines).toHaveLength(0)
  })

  it('an integration message in Slack blocks and mrkdwn reads as Markdown', () => {
    expect(webhookText({ blocks: [{ type: 'header', text: { type: 'plain_text', text: 'Alarm' } }, { type: 'section', text: { type: 'mrkdwn', text: '<!channel> CPU _hoch_' } }] })).toEqual({ text: '**Alarm**\n\n@channel CPU *hoch*', everyone: true, here: false })
    expect(mrkdwn('~alt~ &amp; neu')).toBe('~~alt~~ & neu')
  })

  it('[S22] the web addresses of a message are read once in the background for a preview', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Siehe https://example.com/seite und nochmal https://example.com/seite' })
    await admin().triggers.settle()
    const checked = await message(admin(), sent.id)
    expect(checked.linkUrls).toEqual(['https://example.com/seite'])
    expect(Object.keys(checked.links ?? {})).toEqual(['https://example.com/seite'])
    expect(checked.links?.['https://example.com/seite']).toMatchObject({ site: 'example.com' })
    expect(typeof checked.links?.['https://example.com/seite']?.title).toBe('string')
    await admin().action('editMessage', { id: sent.id, text: 'Ohne Adresse' })
    await admin().triggers.settle()
    const cleared = await message(admin(), sent.id)
    expect(cleared).toMatchObject({ hasLink: false, links: {}, linkUrls: [] })
  })

  it('[S23] a workspace admin makes a channel one everyone is in, and nobody leaves it', async () => {
    const c = await newChannel({ public: false, members: [EMPLOYEE] })
    await admin().action('removeMember', { id: c.id, person: EMPLOYEE, role: 'admin' })
    expect((await failure(employee().action('setMandatory', { id: c.id, mandatory: true }))).status).toBe(403)
    expect(await admin().action('setMandatory', { id: c.id, mandatory: true })).toMatchObject({ mandatory: true })
    const d = await colleague().action<ChannelDetail>('channel', { id: c.id })
    expect(d).toMatchObject({ mandatory: true, public: true, member: true, canMandate: false })
    expect(d.members.map((m) => m.person)).toEqual(expect.arrayContaining(Object.values(TEST_PEOPLE).filter((p) => p.role !== 'guest').map((p) => p.id)))
    expect((await admin().action<ChannelDetail>('channel', { id: c.id })).canMandate).toBe(true)
    expect((await failure(colleague().action('leaveChannel', { id: c.id }))).status).toBe(409)
    expect((await failure(employee().action('removeMember', { id: c.id, person: COLLEAGUE }))).status).toBe(409)
    expect((await failure(employee().action('archiveChannel', { id: c.id, archived: true }))).status).toBe(409)
    expect((await failure(admin().action('updateChannel', { id: c.id, public: false }))).status).toBe(409)
    expect((await failure(employee().action('setMandatory', { id: c.id, mandatory: false }))).status).toBe(403)
    await admin().action('setMandatory', { id: c.id, mandatory: false })
    await colleague().action('leaveChannel', { id: c.id })
    expect((await colleague().action<ChannelDetail>('channel', { id: c.id })).member).toBe(false)
    const direct = await admin().action<{ id: string }>('openDirect', { people: [COLLEAGUE] })
    expect((await failure(admin().action('setMandatory', { id: direct.id, mandatory: true }))).status).toBe(400)
  })

  it('[S24] joining the channels everyone is in on start adds what is missing, once', async () => {
    const c = await newChannel()
    await admin().action('setMandatory', { id: c.id, mandatory: true })
    await admin().action('setMandatory', { id: c.id, mandatory: false })
    await colleague().action('leaveChannel', { id: c.id })
    await admin().action('setMandatory', { id: c.id, mandatory: true })
    const count = async () => (await admin().action<ChannelDetail>('channel', { id: c.id })).members.length
    const before = await count()
    expect((await colleague().action<{ joined: string[] }>('joinMandatory', {})).joined).not.toContain(c.id)
    await employee().action('joinMandatory', {})
    expect(await count()).toBe(before)
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toBeTruthy()
  })

  it('[S25] files wait in the draft until the message is sent, and are then held once, by the message', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const file = await admin().files.upload(new Blob(['Entwurf']), { collection: 'attachments', field: 'file', name: 'entwurf.txt' })
    expect((await failure(admin().action('setDraftFiles', { channel: c.id, key: 'thread:nope', files: [file] }))).status).toBeGreaterThanOrEqual(400)
    const kept = await admin().action<{ draft: string }>('setDraftFiles', { channel: c.id, key: c.id, value: 'Hier der Plan', files: [file] })
    expect((await admin().action<ChannelDetail>('channel', { id: c.id })).draftFiles.map((x) => x.name)).toEqual(['entwurf.txt'])
    expect((await colleague().action<ChannelDetail>('channel', { id: c.id })).draftFiles).toEqual([])
    expect(await colleague().collection('attachments').list({ where: { draft: kept.draft } })).toEqual([])
    expect((await failure(admin().collection('drafts').delete(kept.draft))).status).toBeGreaterThanOrEqual(400)
    const waiting = await admin().collection('attachments').list({ where: { draft: kept.draft } })
    expect(waiting.length).toBe(1)
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Hier der Plan', files: [file] })
    const rows = await admin().collection('attachments').list({ where: { message: sent.id } })
    expect(rows.map((r) => r.id)).toEqual([waiting[0]!.id])
    expect(rows[0]?.draft ?? null).toBeNull()
    expect(await admin().collection('attachments').list({ where: { draft: kept.draft } })).toEqual([])
    expect(await admin().collection('drafts').get(kept.draft)).toBeNull()
    expect((await colleague().action<Extras>('extras', { files: [sent.id], threads: [] })).files[sent.id]?.map((x) => x.name)).toEqual(['entwurf.txt'])
    expect((await admin().action<ChannelDetail>('channel', { id: c.id })).draftFiles).toEqual([])

    const root = await admin().action<Posted>('post', { channel: c.id, text: 'Frage' })
    const other = await admin().files.upload(new Blob(['Antwort']), { collection: 'attachments', field: 'file', name: 'antwort.txt' })
    await admin().action('setDraftFiles', { channel: c.id, key: `thread:${root.id}`, files: [other] })
    expect((await admin().action<Thread>('thread', { id: root.id })).draftFiles.map((x) => x.name)).toEqual(['antwort.txt'])
    expect(await admin().action('setDraftFiles', { channel: c.id, key: `thread:${root.id}`, files: [] })).toMatchObject({ draft: null })
    expect((await admin().action<Thread>('thread', { id: root.id })).draftFiles).toEqual([])
    expect(draftKeyOf(c.id, root.id)).toBe(`thread:${root.id}`)
  })

  it('[S26] a device that saw an older draft does not overwrite a newer one', async () => {
    const key = unique('draft')
    const drafts = admin().collection('drafts')
    const d = (await drafts.insert({ person: ADMIN, key, value: 'Erster Stand' })) as unknown as { id: string; version: number }
    const newer = (await drafts.update(d.id, { value: 'Neuer Stand vom Telefon' }, { expectedVersion: d.version })) as unknown as { version: number }
    expect((await failure(drafts.update(d.id, { value: 'Alter Stand vom Laptop' }, { expectedVersion: d.version }))).status).toBeGreaterThanOrEqual(409)
    expect(await drafts.get(d.id)).toMatchObject({ value: 'Neuer Stand vom Telefon', version: newer.version })
    expect((await colleague().collection('drafts').list({ where: { key } })).length).toBe(0)
  })

  describe('Slack import', () => {
    const at = (ts: string) => new Date(Number(ts) * 1000).toISOString()
    const exportZip = (tag: string) => {
      const general = `allgemein-${tag}`
      const users = [
        { id: 'U1', name: 'chef', profile: { real_name: 'Chefin Slack', email: 'Admin@test.openbase.one' } },
        { id: 'U2', name: 'colli', profile: { real_name: 'Colli Slack', email: 'colleague@test.openbase.one' } },
        { id: 'U3', name: 'ex', profile: { real_name: 'Ex Kollegin', email: 'ex@firma.example' } },
        { id: 'U4', name: 'emp', profile: { real_name: 'Emp Slack', email: 'emp.alt@firma.example' } },
        { id: 'B1', name: 'ci', is_bot: true, profile: { real_name: 'CI' } },
      ]
      const channels = [{ id: `C${tag}`, name: general, created: 1709200000, creator: 'U1', members: ['U1', 'U2', 'U3'], topic: { value: 'Alles' } }]
      const groups = [
        { id: `G${tag}`, name: `geheim-${tag}`, created: 1709200000, creator: 'U2', members: ['U2', 'U4'] },
        { id: `H${tag}`, name: `leer-${tag}`, created: 1709200000, creator: 'U3', members: ['U3'] },
      ]
      const dms = [{ id: `D${tag}`, created: 1709200000, members: ['U1', 'U2'] }]
      const day = (messages: unknown[]) => strToU8(JSON.stringify(messages))
      return zipSync({
        'export/users.json': strToU8(JSON.stringify(users)),
        'export/channels.json': strToU8(JSON.stringify(channels)),
        'export/groups.json': strToU8(JSON.stringify(groups)),
        'export/dms.json': strToU8(JSON.stringify(dms)),
        [`export/${general}/2024-03-01.json`]: day([
          { type: 'message', user: 'U1', ts: '1709280000.000100', thread_ts: '1709280000.000100', text: 'Hallo <@U2> :tada:', reactions: [{ name: 'tada', users: ['U2', 'U3'] }] },
          { type: 'message', user: 'U2', ts: '1709280060.000200', thread_ts: '1709280000.000100', text: 'Antwort *fett*' },
          { type: 'message', subtype: 'channel_join', user: 'U3', ts: '1709280100.000300', text: '<@U3> ist beigetreten' },
          { type: 'message', user: 'U3', ts: '1709280120.000400', text: 'Ich bin bald weg', user_profile: { real_name: 'Ex Kollegin' } },
          { type: 'message', subtype: 'bot_message', username: 'CI', bot_id: 'B1', ts: '1709280180.000500', text: 'Build ok', files: [{ id: 'F1', name: 'log.txt', url_private_download: `https://files.slack.com/files-pri/T1-F1/download/log.txt?t=xoxe-${tag}` }] },
        ]),
        [`export/geheim-${tag}/2024-03-02.json`]: day([{ type: 'message', user: 'U4', ts: '1709366400.000100', text: 'Psst' }]),
        [`export/leer-${tag}/2024-03-02.json`]: day([{ type: 'message', user: 'U3', ts: '1709366500.000100', text: 'Allein' }]),
        [`export/D${tag}/2024-03-03.json`]: day([{ type: 'message', user: 'U2', ts: '1709452800.000100', text: 'Hi Chefin' }]),
      })
    }
    const upload = async (tag: string) => admin().files.upload(new Blob([exportZip(tag)]), { collection: 'imports', field: 'file', name: 'slack.zip' })
    const runToEnd = async (id: string) => {
      let view = await admin().action<ImportView>('runSlackImport', { id })
      while (view.status !== 'done') view = await admin().action<ImportView>('runSlackImport', { id })
      return view
    }
    const run = async (tag: string) => {
      const started = await admin().action<ImportView>('startSlackImport', { file: await upload(tag) })
      await admin().action('decideImportPerson', { id: started.id, key: 'U3', decision: 'keep' })
      await admin().action('setImportPerson', { id: started.id, key: 'U4', person: EMPLOYEE })
      return runToEnd(started.id)
    }
    const importedOnce = async () => {
      const tag = Math.random().toString(36).slice(2, 8)
      const general = `allgemein-${tag}`
      const done = await run(tag)
      const channel = (await admin().action<{ items: BrowseRow[] }>('browse', { query: general })).items.find((r) => r.name === general)!
      return { id: done.id, tag, general, channel }
    }

    it('[S28] an admin brings a Slack workspace over with its authors, times, threads and reactions', async () => {
      const tag = Math.random().toString(36).slice(2, 8)
      const general = `allgemein-${tag}`
      const started = await admin().action<ImportView>('startSlackImport', { file: await upload(tag) })
      expect(started).toMatchObject({ status: 'ready', conversations: { public: 1, private: 2, direct: 1 }, total: 4 })
      const person = (key: string) => started.people.find((p) => p.key === key)?.person ?? null
      expect([person('U1'), person('U2'), person('U3'), person('U4'), person('B1')]).toEqual([ADMIN, COLLEAGUE, null, null, null])
      expect(started.people.find((p) => p.key === 'U3')).toMatchObject({ messages: 2, conversations: [`#${general}`, `#leer-${tag}`], decision: null })
      expect(started.undecided).toBe(2)
      await admin().action('setImportPerson', { id: started.id, key: 'U4', person: EMPLOYEE })
      const checked = await admin().action<ImportView>('slackImport', { id: started.id })
      expect(checked.people.find((p) => p.key === 'U4')?.person).toBe(EMPLOYEE)
      expect(checked.undecided).toBe(1)
      expect((await failure(admin().action('runSlackImport', { id: started.id }))).status).toBe(409)
      expect((await failure(admin().action('decideImportPerson', { id: started.id, key: 'U1', decision: 'keep' }))).status).toBe(409)
      await admin().action('decideImportPerson', { id: started.id, key: 'U3', decision: 'keep' })
      expect((await admin().action<ImportView>('slackImport', { id: started.id })).undecided).toBe(0)

      const done = await runToEnd(started.id)
      expect(done).toMatchObject({ status: 'done', step: 4, report: { channels: 2, direct: 1, messages: 6, files: 1, skipped: 1, dropped: 0 } })

      const found = await admin().action<{ items: BrowseRow[] }>('browse', { query: general })
      const channel = found.items.find((r) => r.name === general)!
      expect(channel).toBeTruthy()
      const list = (await admin().collection('messages').list({ where: { channel: channel.id }, limit: 50 })) as unknown as MessageRecord[]
      const byText = (part: string) => list.find((m) => (m.text ?? '').includes(part))!
      const root = byText('Hallo')
      expect(root).toMatchObject({ author: ADMIN, createdAt: at('1709280000.000100'), text: `Hallo @[Colli Slack](person:${COLLEAGUE}) 🎉`, reactions: { '🎉': [COLLEAGUE] }, slackReactions: { '🎉': ['U3'] } })
      expect(root.from).toBeFalsy()
      expect(root.ts).toBe('1709280000.000100')
      expect(((await admin().collection('channels').get(channel.id)) as { slackId?: string }).slackId).toBe(`C${tag}`)
      const reply = byText('fett')
      expect(reply).toMatchObject({ author: COLLEAGUE, parent: root.id, createdAt: at('1709280060.000200') })
      expect(byText('bald weg')).toMatchObject({ author: ADMIN, from: 'Ex Kollegin', fromSlack: 'U3' })
      expect(byText('Build ok')).toMatchObject({ from: 'CI', text: 'Build ok\n📎 log.txt' })
      expect(list.some((m) => (m.text ?? '').includes('beigetreten'))).toBe(false)
      const history = await admin().collection('messages').history(reply.id)
      expect(history[0]).toMatchObject({ imported: true, importedBy: ADMIN })

      const thread = await colleague().action<Thread>('thread', { id: root.id })
      expect(thread.root).toMatchObject({ lastReplyAt: at('1709280060.000200'), repliers: [COLLEAGUE] })
      const secret = (await employee().collection('messages').list({ where: { text: 'Psst' } })) as unknown as MessageRecord[]
      expect(secret.map((m) => m.author)).toEqual([EMPLOYEE])
      const members = await employee().collection('memberships').list({ where: { channel: secret[0]!.channel } })
      expect(members.map((m) => m.person).sort()).toEqual([COLLEAGUE, EMPLOYEE].sort())
    })

    it('[S28] running the same export again brings nothing twice', async () => {
      const first = await importedOnce()
      const before = await admin().collection('messages').list({ where: { channel: first.channel.id }, limit: 50 })
      const second = await run(first.tag)
      expect(second).toMatchObject({ status: 'done', report: { channels: 0, direct: 0, messages: 0 } })
      expect(await admin().collection('messages').list({ where: { channel: first.channel.id }, limit: 50 })).toHaveLength(before.length)
    })

    it('[S28] a channel named with umlauts and accents keeps its messages, though Slack does not mark its file names as UTF-8', async () => {
      const tag = Math.random().toString(36).slice(2, 8)
      const name = `grüße-café-${tag}`
      const zip = zipSync({
        'export/users.json': strToU8(JSON.stringify([{ id: 'U1', name: 'chef', profile: { real_name: 'Chefin Slack', email: 'Admin@test.openbase.one' } }])),
        'export/channels.json': strToU8(JSON.stringify([{ id: `C${tag}`, name, created: 1709200000, creator: 'U1', members: ['U1'] }])),
        [`export/${name}/2024-03-01.json`]: strToU8(JSON.stringify([{ type: 'message', user: 'U1', ts: '1709280000.000100', text: 'Schöne Grüße' }])),
      })
      // Slack writes UTF-8 names but leaves general purpose bit 11 clear in both headers of every entry.
      const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
      const clearUtf8 = (at: number) => view.setUint16(at, view.getUint16(at, true) & ~0x800, true)
      const end = zip.length - 22
      for (let at = view.getUint32(end + 16, true), n = view.getUint16(end + 10, true); n > 0; n--) {
        clearUtf8(at + 8)
        clearUtf8(view.getUint32(at + 42, true) + 6)
        at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
      }
      const file = await admin().files.upload(new Blob([zip]), { collection: 'imports', field: 'file', name: 'umlaute.zip' })
      const started = await admin().action<ImportView>('startSlackImport', { file })
      expect(started.people.find((p) => p.key === 'U1')).toMatchObject({ person: ADMIN, messages: 1, conversations: [`#${name}`] })
      const done = await admin().action<ImportView>('runSlackImport', { id: started.id })
      expect(done).toMatchObject({ status: 'done', report: { channels: 1, messages: 1 } })

      const channel = (await admin().action<{ items: BrowseRow[] }>('browse', { query: name })).items.find((r) => r.name === name)!
      const list = (await admin().collection('messages').list({ where: { channel: channel.id }, limit: 50 })) as unknown as MessageRecord[]
      expect(list.map((m) => m.text)).toEqual(['Schöne Grüße'])
    })

    it('[S31] someone kept under their Slack name is named after the import and takes over their messages, reactions and channels', async () => {
      const { id: first, channel } = await importedOnce()
      expect((await admin().action<ImportView>('slackImport', { id: first })).people.find((p) => p.key === 'U3')).toMatchObject({ person: null, decision: 'keep' })
      expect((await failure(admin().action('assignImportPerson', { id: first, key: 'U2', person: EMPLOYEE }))).status).toBe(409)
      await admin().action('assignImportPerson', { id: first, key: 'U3', person: EMPLOYEE })
      await admin().triggers.fire('relinked', `relink:${first}:U3:0`)
      await admin().triggers.settle()

      const list = (await admin().collection('messages').list({ where: { channel: channel.id }, limit: 50 })) as unknown as MessageRecord[]
      const byText = (part: string) => list.find((m) => (m.text ?? '').includes(part))!
      const moved = byText('bald weg')
      expect(moved).toMatchObject({ author: EMPLOYEE })
      expect(moved.from).toBeFalsy()
      expect(moved.fromSlack).toBeFalsy()
      expect(byText('Hallo').reactions?.['🎉']?.sort()).toEqual([COLLEAGUE, EMPLOYEE].sort())
      expect(byText('Hallo').slackReactions).toBeFalsy()
      const members = await admin().collection('memberships').list({ where: { channel: channel.id, person: EMPLOYEE } })
      expect(members).toHaveLength(1)
      expect((await admin().action<ImportView>('slackImport', { id: first })).people.find((p) => p.key === 'U3')).toMatchObject({ person: EMPLOYEE, decision: null })
    })

    it('[S33] files the export names by their address come from Slack once an admin approved it', async () => {
      const { id: first, channel } = await importedOnce()
      const before = await admin().action<ImportView>('slackImport', { id: first })
      expect(before.files).toMatchObject({ origin: 'https://files.slack.com', links: 1, waiting: 1, done: 0, approval: 'none' })
      expect((await failure(admin().action('fetchSlackFiles', { id: first }))).status).toBe(409)
      expect((await admin().action<ImportView>('requestSlackFiles', { id: first })).files.approval).toBe('pending')
      await admin().http.decide('https://files.slack.com', 'approved')
      await admin().http.script([{ match: 'GET https://files.slack.com/files-pri/T1-F1/download/log.txt', status: 200, headers: { 'content-type': 'text/plain' }, body: 'build log' }], { reset: true })
      await admin().action('fetchSlackFiles', { id: first })
      await admin().triggers.fire('fetchedFiles', `files:${first}:0`)
      await admin().triggers.settle()
      const after = await admin().action<ImportView>('slackImport', { id: first })
      expect(after.files).toMatchObject({ waiting: 0, done: 1, failed: 0, approval: 'approved' })

      const built = ((await admin().collection('messages').list({ where: { channel: channel.id, text: 'Build ok' } })) as unknown as MessageRecord[])[0]!
      expect(built).toMatchObject({ text: 'Build ok', hasFiles: true })
      const attached = (await admin().collection('attachments').list({ where: { message: built.id } })) as unknown as { file: { name: string; contentType: string } }[]
      expect(attached.map((a) => a.file)).toMatchObject([{ name: 'log.txt', contentType: 'text/plain' }])
      expect(await colleague().collection('importFiles').list({})).toHaveLength(0)
    })

    /** Two files wait; Slack redirects the first to another origin's login page, which `download` refuses as it does an origin nobody approved. */
    const fetchWith = async (approval: 'approved' | 'rejected') => {
      const links = ['fremd.txt', 'eigen.txt'].map((name) => ({ id: name, name, url: `https://files.slack.com/${name}`, message: name, channel: 'c', status: 'waiting' }))
      const attached: string[] = []
      const stores: Record<string, unknown> = {
        importFiles: {
          list: async () => links.filter((l) => l.status === 'waiting'),
          update: async (id: string, data: { status: string }) => Object.assign(links.find((l) => l.id === id)!, data),
        },
        messages: { get: async (id: string) => ({ id, text: '' }), update: async () => ({}) },
        attachments: { insert: async (a: { message: string }) => attached.push(a.message) },
      }
      const http = {
        origins: { list: async () => [{ origin: 'https://files.slack.com', status: approval }] },
        download: async ({ name }: { name: string }) => {
          if (approval !== 'approved' || name === 'fremd.txt') throw new OpenBaseError(403, 'forbidden', 'not approved for this app')
          return { status: 200, headers: {}, file: { id: name } }
        },
      }
      const ctx = { db: { collection: (name: string) => stores[name] }, http } as unknown as Parameters<typeof slackTriggers.fetchedFiles>[1]
      await slackTriggers.fetchedFiles({ kind: 'timer', key: 'files:i:0', at: new Date().toISOString(), data: { import: 'i' } }, ctx)
      return { statuses: links.map((l) => l.status), attached }
    }

    it('[S70] a file Slack sends elsewhere instead of handing over stays a note, and the files after it still come', async () => {
      expect(await fetchWith('approved')).toEqual({ statuses: ['failed', 'done'], attached: ['eigen.txt'] })
    })

    it('[S70] once the approval of Slack’s file address is withdrawn, the files keep waiting', async () => {
      expect(await fetchWith('rejected')).toEqual({ statuses: ['waiting', 'waiting'], attached: [] })
    })

    it.each([
      ['Slack asks to slow down', async () => ({ status: 429, headers: {}, file: null }), { failed: 0, timers: 1, error: null }],
      ['a file cannot be stored', async () => ({ status: 200, headers: {}, file: { id: 'x' } }), { failed: 0, timers: 0, error: 'full' }],
    ])('starts no further Slack files once %s', async (_, download, expected) => {
      const links = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, name: `l${i}`, url: `https://files.slack.com/l${i}`, message: `m${i}`, channel: 'c', status: 'waiting' }))
      const asked: string[] = []
      const timers: unknown[] = []
      const stores: Record<string, unknown> = {
        importFiles: { list: async () => links, update: async (id: string, data: { status: string }) => Object.assign(links.find((l) => l.id === id)!, data) },
        messages: { get: async (id: string) => ({ id, text: '' }), update: async () => ({}) },
        attachments: { insert: async () => { throw new Error('full') } },
      }
      const http = { download: async ({ name }: { name: string }) => { asked.push(name); return download() } }
      const ctx = { db: { collection: (name: string) => stores[name] }, http, timers: { set: async (t: unknown) => timers.push(t) } } as unknown as Parameters<typeof slackTriggers.fetchedFiles>[1]
      const error = await Promise.resolve(slackTriggers.fetchedFiles({ kind: 'timer', key: 'files:i:0', at: new Date().toISOString(), data: { import: 'i' } }, ctx)).then(() => null, (err: Error) => err.message)
      expect(asked.length).toBeLessThanOrEqual(3)
      expect({ failed: links.filter((l) => l.status === 'failed').length, timers: timers.length, error }).toEqual(expected)
    })

    it('fetches files of three messages at once, and the files of one message after each other', async () => {
      const links = ['m1/a', 'm1/b', 'm2/c', 'm3/d', 'm4/e'].map((id) => ({ id, name: id, url: `https://files.slack.com/${id}`, message: id.slice(0, 2), channel: 'c', status: 'waiting' }))
      const texts = new Map(['m1', 'm2', 'm3', 'm4'].map((m) => [m, links.filter((l) => l.message === m).map((l) => fileNote(l.name)).join('\n')]))
      const running: string[] = []
      const seen: string[][] = []
      const stores: Record<string, unknown> = {
        importFiles: { list: async () => links, update: async (id: string, data: { status: string }) => Object.assign(links.find((l) => l.id === id)!, data) },
        messages: { get: async (id: string) => ({ id, text: texts.get(id) }), update: async (id: string, data: { text: string }) => texts.set(id, data.text) },
        attachments: { insert: async () => ({}) },
      }
      const download = async ({ name }: { name: string }) => {
        running.push(name.slice(0, 2))
        seen.push([...running])
        for (let i = 0; i < 20; i++) await Promise.resolve()
        running.splice(running.indexOf(name.slice(0, 2)), 1)
        return { status: 200, headers: {}, file: { id: name } }
      }
      const ctx = { db: { collection: (name: string) => stores[name] }, http: { download } } as unknown as Parameters<typeof slackTriggers.fetchedFiles>[1]
      await slackTriggers.fetchedFiles({ kind: 'timer', key: 'files:i:0', at: new Date().toISOString(), data: { import: 'i' } }, ctx)
      expect(Math.max(...seen.map((r) => r.length))).toBe(3)
      expect(seen.every((r) => new Set(r).size === r.length)).toBe(true)
      expect([...texts.values()]).toEqual(['', '', '', ''])
      expect(new Set(links.map((l) => l.status))).toEqual(new Set(['done']))
    })

    it('[S32] messages of someone left out do not come over; the thread they started stays as a removed message', async () => {
      const t2 = Math.random().toString(36).slice(2, 8)
      const name = `weg-${t2}`
      const zip = zipSync({
        'export/users.json': strToU8(JSON.stringify([
          { id: 'U1', name: 'chef', profile: { real_name: 'Chefin Slack', email: 'Admin@test.openbase.one' } },
          { id: 'U9', name: 'alt', profile: { real_name: 'Alt Konto', email: 'alt@firma.example' } },
        ])),
        'export/channels.json': strToU8(JSON.stringify([{ id: `C${t2}`, name, created: 1709200000, creator: 'U1', members: ['U1', 'U9'] }])),
        [`export/${name}/2024-03-01.json`]: strToU8(JSON.stringify([
          { type: 'message', user: 'U9', ts: '1709280000.000100', thread_ts: '1709280000.000100', text: 'Frage von Alt' },
          { type: 'message', user: 'U1', ts: '1709280060.000200', thread_ts: '1709280000.000100', text: 'Antwort der Chefin' },
          { type: 'message', user: 'U9', ts: '1709280120.000300', text: 'Noch was von Alt' },
          { type: 'message', user: 'U1', ts: '1709280180.000400', text: 'Ende' },
        ])),
      })
      const file = await admin().files.upload(new Blob([zip]), { collection: 'imports', field: 'file', name: 'weg.zip' })
      const started = await admin().action<ImportView>('startSlackImport', { file })
      expect(started.undecided).toBe(1)
      await admin().action('setImportPerson', { id: started.id, key: 'U1', person: '' })
      const rematched = await admin().action<ImportView>('rematchImportPeople', { id: started.id })
      expect(rematched.people.find((p) => p.key === 'U1')?.person).toBe(ADMIN)
      await admin().action('decideImportPerson', { id: started.id, key: 'U9', decision: 'drop' })
      const done = await admin().action<ImportView>('runSlackImport', { id: started.id })
      expect(done).toMatchObject({ status: 'done', report: { channels: 1, dropped: 2 } })

      const channel = (await admin().action<{ items: BrowseRow[] }>('browse', { query: name })).items.find((r) => r.name === name)!
      const list = (await admin().collection('messages').list({ where: { channel: channel.id }, limit: 50 })) as unknown as MessageRecord[]
      expect(list.some((m) => (m.text ?? '').includes('Alt'))).toBe(false)
      const reply = list.find((m) => m.text === 'Antwort der Chefin')!
      const root = list.find((m) => m.id === reply.parent)!
      expect(root).toMatchObject({ deleted: true, text: '' })
      expect(list.filter((m) => !m.parent).map((m) => m.text).sort()).toEqual(['', 'Ende'])
      await admin().action('discardImport', { id: started.id })
    })

    it('[S29] only a workspace admin imports from Slack', async () => {
      const file = await upload(Math.random().toString(36).slice(2, 8))
      expect((await failure(colleague().action('startSlackImport', { file }))).status).toBe(403)
      const started = await admin().action<ImportView>('startSlackImport', { file })
      for (const call of [() => colleague().action('slackImport', { id: started.id }), () => employee().action('runSlackImport', { id: started.id })]) {
        expect((await failure(call())).status).toBe(403)
      }
      expect((await admin().action<ImportView>('slackImport', { id: started.id })).status).toBe('ready')
      await admin().action('discardImport', { id: started.id })
    })

    it('[S56] an export of a workspace with many people is read, decided and brought over, without accounts that left no trace', async () => {
      const tag = Math.random().toString(36).slice(2, 8)
      const name = `gross-${tag}`
      const users = Array.from({ length: 8 }, (_, i) => ({
        id: `U${String(i).padStart(9, '0')}`,
        name: `person.${i}`,
        profile: { real_name: `Vorname Nachname-Doppelname ${i}`, display_name: `Person ${i}`, email: `vorname.nachname.${i}@eine-lange-firmendomain.example` },
      }))
      const writers = users.slice(0, 4)
      const left = Array.from({ length: 3 }, (_, i) => ({ id: `W${String(i).padStart(9, '0')}`, name: `deactivateduser${i}`, deleted: true, profile: { real_name: `deactivateduser${i}`, email: `deactivateduser${i}@slack-corp.com` } }))
      const reacted = left[0]!
      const zip = zipSync({
        'users.json': strToU8(JSON.stringify([...users, ...left])),
        'channels.json': strToU8(JSON.stringify([{ id: `C${tag}`, name, created: 1709200000, creator: writers[0]!.id, members: [...users, ...left].map((u) => u.id) }])),
        [`${name}/2024-03-01.json`]: strToU8(JSON.stringify(writers.map((u, i) => ({ type: 'message', user: u.id, ts: `17092800${i}0.000100`, text: `Hallo von ${u.name}`, ...(i === 0 ? { reactions: [{ name: 'tada', users: [reacted.id] }] } : {}) })))),
      })
      const file = await admin().files.upload(new Blob([zip]), { collection: 'imports', field: 'file', name: 'gross.zip' })
      const started = await admin().action<ImportView>('startSlackImport', { file })
      expect(started.people).toHaveLength(9)
      expect(started.people.some((p) => p.key === reacted.id)).toBe(true)
      expect(started.people.some((p) => p.key === left[1]!.id)).toBe(false)
      expect(started.undecided).toBe(4)
      expect(started.people.find((p) => p.key === writers[0]!.id)).toMatchObject({ messages: 1, conversations: [`#${name}`], person: null })

      await admin().action('setImportPerson', { id: started.id, key: writers[0]!.id, person: EMPLOYEE })
      for (const u of writers.slice(1)) await admin().action('decideImportPerson', { id: started.id, key: u.id, decision: 'drop' })
      const rematched = await admin().action<ImportView>('rematchImportPeople', { id: started.id })
      expect(rematched.undecided).toBe(0)
      expect(rematched.people.find((p) => p.key === writers[0]!.id)?.person).toBe(EMPLOYEE)
      expect(rematched.people.find((p) => p.key === writers[1]!.id)?.decision).toBe('drop')
      expect((await failure(admin().action('setImportPerson', { id: started.id, key: 'UNOTTHERE', person: '' }))).status).toBe(400)

      const done = await admin().action<ImportView>('runSlackImport', { id: started.id })
      expect(done).toMatchObject({ status: 'done', report: { channels: 1, messages: 1, dropped: 3 } })
      expect(done.people).toHaveLength(9)
      await admin().action('discardImport', { id: started.id })
      expect(await admin().collection('importPeople').list({ where: { import: started.id }, limit: 1 })).toEqual([])
    }, 240_000)

    it('a channel with more messages than one call brings over is continued where the call stopped, threads included', async () => {
      const tag = Math.random().toString(36).slice(2, 8)
      const name = `lang-${tag}`
      const ts = (i: number) => `${1709280000 + i}.000100`
      const total = TEST_PAGE_SIZE + 1
      // Every message after the first answers it, so the thread runs across every call.
      const day = Array.from({ length: total }, (_, i) => ({ type: 'message', user: 'U1', ts: ts(i), text: `Nachricht ${i}`, ...(i > 0 ? { thread_ts: ts(0) } : {}) }))
      const zip = zipSync({
        'users.json': strToU8(JSON.stringify([{ id: 'U1', name: 'chefin', profile: { real_name: 'Chefin Slack', email: 'admin@test.openbase.one' } }])),
        'channels.json': strToU8(JSON.stringify([{ id: `C${tag}`, name, created: 1709200000, creator: 'U1', members: ['U1'] }])),
        [`${name}/2024-03-01.json`]: strToU8(JSON.stringify(day)),
      })
      const file = await admin().files.upload(new Blob([zip]), { collection: 'imports', field: 'file', name: 'lang.zip' })
      const started = await admin().action<ImportView>('startSlackImport', { file })
      // Where a call stops depends on how fast the platform is; only that the channel is split and finished is fixed.
      const views: ImportView[] = []
      do views.push(await admin().action<ImportView>('runSlackImport', { id: started.id }))
      while (views.at(-1)!.status !== 'done' && views.length < 30)
      expect(views.length).toBeGreaterThan(1)
      expect(views[0]!.status).toBe('running')
      expect(views[0]!.step).toBe(0)
      expect(views.at(-1)!.status).toBe('done')
      expect(views.at(-1)!.step).toBe(1)
      const channel = (await admin().action<{ items: BrowseRow[] }>('browse', { query: name })).items.find((r) => r.name === name)!
      const root = (await admin().collection('messages').list({ where: { channel: channel.id, ts: ts(0) }, limit: 1 }))[0] as unknown as MessageRecord
      const last = (await admin().collection('messages').list({ where: { channel: channel.id, ts: ts(total - 1) }, limit: 1 }))[0] as unknown as MessageRecord
      expect(last.parent).toBe(root.id)
      await admin().action('discardImport', { id: started.id })
    }, 240_000)

    it('[S56] the people of an import are written, read and removed page by page past one page', async () => {
      type Row = { id: string; import: string; key: string }
      const rows: Row[] = []
      const pages: number[] = []
      const store = {
        import: async (records: { id: string; data: { import: string; key: string } }[]) => {
          pages.push(records.length)
          rows.push(...records.map((r) => ({ id: r.id, ...r.data })))
          return { imported: records.map((r) => r.id) }
        },
        list: async (q: { where: { import: string }; limit: number; offset?: number }) => {
          const mine = rows.filter((r) => r.import === q.where.import).sort((a, b) => a.key.localeCompare(b.key))
          return mine.slice(q.offset ?? 0, (q.offset ?? 0) + q.limit)
        },
        delete: async (id: string) => {
          rows.splice(rows.findIndex((r) => r.id === id), 1)
          return true
        },
      }
      const ctx = { db: { collection: () => store } } as unknown as Parameters<typeof peopleRows>[0]
      const people = (importId: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${importId}-${i}`, createdAt: '2024-03-01T00:00:00.000Z', createdBy: ADMIN, data: { import: importId, key: `U${String(i).padStart(2, '0')}` } }))

      expect(await importAll(ctx, 'importPeople', [...people('i1', 7), ...people('i2', 2)], 3)).toBe(9)
      expect(pages).toEqual([3, 3, 3])
      const read = await peopleRows(ctx, { id: 'i1' } as Parameters<typeof peopleRows>[1], 3)
      expect(read.map((r) => r.key)).toEqual(['U00', 'U01', 'U02', 'U03', 'U04', 'U05', 'U06'])
      expect(await peopleRows(ctx, { id: 'i1' } as Parameters<typeof peopleRows>[1], 7)).toHaveLength(7)

      await removeAll(ctx, 'importPeople', 'i1', 3)
      expect(rows.map((r) => r.import)).toEqual(['i2', 'i2'])
    })

    it('an import started before its people were records of their own gives each of them the same person record', () => {
      const conversations = ['#allgemein']
      const rows = earlierPeople({
        people: [
          { key: 'U1', name: 'Chefin Slack', email: 'admin@test.openbase.one', bot: false, messages: 1, conversations },
          { key: 'U3', name: 'Ex Kollegin', email: 'ex@firma.example', bot: false, messages: 2, conversations },
          { key: 'B1', name: 'CI', email: null, bot: true, messages: 0, conversations: [] },
        ],
        mapping: { U1: ADMIN, U3: null, B1: null },
        decisions: { U3: 'keep' },
        waiting: { U3: { channels: Array.from({ length: 400 }, (_, i) => `C${i}`), reactions: ['M1'] } },
      })
      expect(rows.map((r) => [r.key, r.person, r.decision, r.written])).toEqual([
        ['U1', ADMIN, null, 1],
        ['U3', null, 'keep', 2],
        ['B1', null, null, 0],
      ])
      expect(rows[1]!.waiting).toEqual({ channels: Array.from({ length: 300 }, (_, i) => `C${i}`), reactions: ['M1'] })
      expect(rows[0]!.waiting).toBeNull()
    })

    it('[S30] discarding an import keeps what was brought over', async () => {
      const { id: first, general } = await importedOnce()
      await admin().action('discardImport', { id: first })
      expect((await failure(admin().action('slackImport', { id: first }))).status).toBe(404)
      const found = await admin().action<{ items: BrowseRow[] }>('browse', { query: general })
      expect(found.items.some((r) => r.name === general)).toBe(true)
    })
  })

  it('[S54] a conversation nobody huddles in says so in its header and the sidebar', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const d = await admin().action<{ id: string }>('openDirect', { people: [COLLEAGUE] })
    for (const id of [c.id, d.id]) {
      expect((await colleague().action<ChannelDetail>('channel', { id })).huddle).toEqual([])
      expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), id)?.huddle).toEqual([])
      expect((await colleague().action<ChannelDetail>('channel', { id })).huddleThread).toBeNull()
    }
  })

  // A huddle starts only when someone enters the room, which a test cannot: the ring is checked as the rule the sidebar applies.
  it('[S55] a huddle in a direct message between two rings the other person until they answer Not now', () => {
    const direct = { kind: 'direct' as const, dmKey: directKey([ADMIN, COLLEAGUE]), huddle: [ADMIN], huddleSession: 's1', huddleBy: ADMIN, huddleAt: '2026-11-27T12:00:00.000Z' }
    const people = peopleOf(direct)
    expect(ringOf(direct, null, COLLEAGUE, people)).toEqual({ session: 's1', from: ADMIN, at: direct.huddleAt })
    expect(ringOf(direct, null, ADMIN, people)).toBeNull()
    expect(ringOf({ ...direct, huddle: [ADMIN, COLLEAGUE] }, null, COLLEAGUE, people)).toBeNull()

    const channel = { ...direct, kind: 'channel' as const, dmKey: null }
    expect(ringOf(channel, null, COLLEAGUE, peopleOf(channel))).toBeNull()
    const three = { ...direct, dmKey: directKey([ADMIN, COLLEAGUE, EMPLOYEE]) }
    expect(ringOf(three, null, COLLEAGUE, peopleOf(three))).toBeNull()

    expect(ringOf(direct, { huddleDismissed: 's1' }, COLLEAGUE, people)).toBeNull()
    expect(ringOf({ ...direct, huddleSession: 's2' }, { huddleDismissed: 's1' }, COLLEAGUE, people)?.session).toBe('s2')
    expect(ringOf(direct, { muted: true }, COLLEAGUE, people)).toBeNull()
    expect(ringOf(direct, { notify: 'nothing' }, COLLEAGUE, people)).toBeNull()
  })

  it('[S55] Not now while no huddle runs changes nothing, and only the conversation’s people give it', async () => {
    const d = await admin().action<{ id: string }>('openDirect', { people: [COLLEAGUE] })
    expect(await colleague().action('dismissHuddle', { channel: d.id })).toEqual({ channel: d.id, session: null })
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), d.id)?.ring).toBeNull()
    expect((await failure(employee().action('dismissHuddle', { channel: d.id }))).status).toBeGreaterThanOrEqual(403)
  })
})

