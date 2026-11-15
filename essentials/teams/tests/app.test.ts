import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { channelName, mentionsIn, plainText, type BrowseRow, type ChannelDetail, type Extras, type MessageRecord, type Posted, type Sidebar } from '../shared/teams'

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Unread counts follow from a trigger; outside live it runs on `settle`. */
async function until<T>(fn: () => Promise<T>, done: (v: T) => boolean, tries = 20): Promise<T> {
  await admin().triggers.settle()
  let v = await fn()
  for (let i = 0; i < tries && !done(v); i++) {
    await sleep(500)
    await admin().triggers.settle()
    v = await fn()
  }
  return v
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
    expect(row).toMatchObject({ kind: 'direct', people: [ADMIN] })
  })

  it('[S4] new messages count as unread until the person has seen them', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Neu' })
    const unread = await until(() => colleague().action<Sidebar>('sidebar', {}), (s) => (rowOf(s, c.id)?.unread ?? 0) > 0)
    expect(rowOf(unread, c.id)).toMatchObject({ unread: 1, mentions: 0 })
    expect(rowOf(await admin().action<Sidebar>('sidebar', {}), c.id)?.unread).toBe(0)
    await colleague().action('read', { channel: c.id, message: sent.id })
    expect(rowOf(await colleague().action<Sidebar>('sidebar', {}), c.id)).toMatchObject({ unread: 0, mentions: 0 })
    expect((await colleague().action<ChannelDetail>('channel', { id: c.id })).lastRead).toBe(sent.id)
  })

  it('[S5] a mention counts for the person mentioned', async () => {
    const c = await newChannel({ members: [COLLEAGUE, EMPLOYEE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: `Kannst du schauen, @[Test Colleague](person:${COLLEAGUE})?` })
    expect((await message(admin(), sent.id)).mentions).toEqual([COLLEAGUE])
    const s = await until(() => colleague().action<Sidebar>('sidebar', {}), (v) => (rowOf(v, c.id)?.mentions ?? 0) > 0)
    expect(rowOf(s, c.id)?.mentions).toBe(1)
    const e = await until(() => employee().action<Sidebar>('sidebar', {}), (v) => (rowOf(v, c.id)?.unread ?? 0) > 0)
    expect(rowOf(e, c.id)).toMatchObject({ unread: 1, mentions: 0 })
    expect(mentionsIn('Bitte @channel lesen')).toEqual({ people: [], everyone: true })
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

  it('[S9] a reaction is added and taken back', async () => {
    const c = await newChannel({ members: [COLLEAGUE] })
    const sent = await admin().action<Posted>('post', { channel: c.id, text: 'Release ist raus' })
    expect(await colleague().action('react', { id: sent.id, emoji: '🎉' })).toMatchObject({ on: true })
    await admin().action('react', { id: sent.id, emoji: '🎉' })
    expect((await message(admin(), sent.id)).reactions).toEqual({ '🎉': [ADMIN, COLLEAGUE] })
    expect(await colleague().action('react', { id: sent.id, emoji: '🎉' })).toMatchObject({ on: false })
    expect((await message(admin(), sent.id)).reactions).toEqual({ '🎉': [ADMIN] })
    expect((await failure(admin().action('react', { id: sent.id, emoji: 'nope' }))).status).toBe(400)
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
    const after = await until(() => colleague().action<Sidebar>('sidebar', {}), (v) => (rowOf(v, c.id)?.mentions ?? 0) > 0)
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
    expect(f.message).toMatch(/OpenMeet/)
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
    const theirs = await until(() => colleague().collection('messages').search({ query: word }), (r) => r.items.length > 0)
    expect(theirs.items.map((h) => (h.record as unknown as MessageRecord).channel)).toEqual([open.id])
    const mine = await until(() => admin().collection('messages').search({ query: word }), (r) => r.items.length > 1)
    expect(mine.items.length).toBe(2)
    expect(channelName(' #Team Nord ')).toBe('team-nord')
  })
})
