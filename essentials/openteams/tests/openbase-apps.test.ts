import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { MessageRecord, SlackAppAdmin } from '../shared/teams'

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
const employee = () => createTestClient(app, { as: 'employee' })
const caller = () => createTestClient(app, { app: 'caller' })
const unique = (base: string) => `${base}-${Math.random().toString(36).slice(2, 8)}`
const channelRef = (id: string) => `chat-channel@1:openteams:${id}`
const messageRef = (id: string) => `chat-message@1:openteams:${id}`

async function newChannel() {
  return admin().action<{ id: string; name: string }>('createChannel', { name: unique('updates'), public: true, members: [] })
}

async function added(): Promise<string> {
  const view = await admin().action<{ apps: SlackAppAdmin[] }>('slackAppsAdmin', {})
  const known = view.apps.find((a) => a.openbase && a.name === TEST_APPS.caller.name)
  if (known) return known.id
  return (await admin().action<{ id: string }>('addOpenbaseApp', { app: TEST_APPS.caller.id, scopes: ['chat:write', 'channels:read'] })).id
}

describe('apps of the workspace in OpenTeams', () => {
  it('[S51] an app that was not added is refused; a person posts, changes and deletes through the contract with their OpenTeams rights', async () => {
    const c = await newChannel()
    expect(await failure(caller().action('chatPost', { channel: channelRef(c.id), text: 'Hello' }))).toMatchObject({ status: 403, message: expect.stringMatching(/was not added/) })

    const posted = await employee().action<{ id: string }>('chatPost', { channel: channelRef(c.id), text: '*Release* is out' })
    const m = (await admin().collection('messages').get(posted.id)) as unknown as MessageRecord
    expect(m).toMatchObject({ channel: c.id, author: TEST_PEOPLE.employee.id, text: '**Release** is out' })
    expect(m.app ?? null).toBeNull()
    expect((await employee().action<{ channels: { id: string }[] }>('chatChannels', {})).channels.map((x) => x.id)).toContain(c.id)

    await employee().action('chatUpdate', { message: posted.id, text: 'Release is out today' })
    expect(((await admin().collection('messages').get(posted.id)) as unknown as MessageRecord)).toMatchObject({ text: 'Release is out today', edited: true })
    expect((await failure(createTestClient(app, { as: 'colleague' }).action('chatUpdate', { message: posted.id, text: 'Not mine' }))).status).toBe(403)
    await employee().action('chatDelete', { message: posted.id })
    expect(await admin().collection('messages').get(posted.id).catch(() => null)).toBeNull()

    const closed = await admin().action<{ id: string }>('createChannel', { name: unique('closed'), public: false, members: [] })
    expect((await failure(employee().action('chatPost', { channel: channelRef(closed.id), text: 'Let me in' }))).status).toBe(404)
  })

  it('[S52] only workspace admins add an app, once, with scopes OpenTeams knows', async () => {
    expect((await failure(employee().action('addOpenbaseApp', { app: TEST_APPS.caller.id }))).status).toBe(403)
    expect((await failure(admin().action('addOpenbaseApp', { app: '0e5a7000-0000-4000-8000-0000000000ff' }))).status).toBe(404)
    expect((await failure(admin().action('addOpenbaseApp', { app: TEST_APPS.caller.id, scopes: ['admin'] }))).status).toBe(400)
    const id = await added()
    expect((await failure(admin().action('addOpenbaseApp', { app: TEST_APPS.caller.id }))).status).toBe(409)
    const view = await admin().action<{ apps: SlackAppAdmin[] }>('slackAppsAdmin', {})
    expect(view.apps.find((a) => a.id === id)).toMatchObject({ openbase: true, name: TEST_APPS.caller.name, scopes: ['chat:write', 'channels:read'] })
    expect((await failure(admin().action('newSlackToken', { id }))).status).toBe(409)
    expect(await admin().action('openbaseAppRequests', {})).toEqual([])
  })

  it('[S53] an added app posts, changes and deletes its own messages only in channels it was added to', async () => {
    const id = await added()
    const c = await newChannel()
    expect((await failure(caller().action('chatPost', { channel: channelRef(c.id), text: 'Too early' }))).status).toBe(403)
    expect((await caller().action<{ channels: { id: string }[] }>('chatChannels', {})).channels.map((x) => x.id)).not.toContain(c.id)

    await admin().action('inviteSlackApp', { channel: c.id, app: id })
    expect((await caller().action<{ channels: { id: string; name: string }[] }>('chatChannels', {})).channels).toContainEqual({ id: c.id, name: c.name })

    const posted = await caller().action<{ id: string }>('chatPost', { channel: channelRef(c.id), text: '*Daily update*: two changes shipped' })
    const m = (await admin().collection('messages').get(posted.id)) as unknown as MessageRecord
    expect(m).toMatchObject({ channel: c.id, bot: TEST_APPS.caller.name, app: id, text: '**Daily update**: two changes shipped' })

    const reply = await caller().action<{ id: string }>('chatPost', { channel: channelRef(c.id), text: 'Details', thread: messageRef(posted.id) })
    expect(((await admin().collection('messages').get(reply.id)) as unknown as MessageRecord).parent).toBe(posted.id)

    await caller().action('chatUpdate', { message: posted.id, text: 'Daily update: three changes' })
    expect(((await admin().collection('messages').get(posted.id)) as unknown as MessageRecord)).toMatchObject({ text: 'Daily update: three changes', edited: true })
    await caller().action('chatDelete', { message: reply.id })
    expect(await admin().collection('messages').get(reply.id).catch(() => null)).toBeNull()

    const own = await admin().action<{ id: string }>('post', { channel: c.id, text: 'A person wrote this' })
    expect((await failure(caller().action('chatUpdate', { message: own.id, text: 'Changed by the app' }))).status).toBe(403)

    await admin().action('disableSlackApp', { id })
    expect((await failure(caller().action('chatPost', { channel: channelRef(c.id), text: 'Off' }))).message).toMatch(/switched off/)
  })
})
