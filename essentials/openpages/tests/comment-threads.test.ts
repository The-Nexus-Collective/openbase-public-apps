import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import type { FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { as, people, prepared, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Thread = { id: string; thread: string | null; attachments: FileRef[]; unread: boolean; muted: boolean; text: string }
type Listed = { comments: Thread[] }

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const heard = async (comment: string) => (await createTestClient(app, { as: 'employee' }).notifications.list({ limit: 100 })).items.some((n) => n.record.id === comment)

let own = ''
beforeAll(async () => {
  own = (await employee.action<Entered>('enter', {})).own
})

async function sharedPage(title: string) {
  const page = (await employee.action<{ id: string }>('createPage', { parent: own, title })).id
  await employee.action('sharePage', { id: page, commenters: [people.colleague.id] })
  return page
}

const say = (page: string, text: string, thread?: string) => colleague.action<{ id: string }>('addComment', { page, text, ...(thread ? { thread } : {}) }).then((c) => c.id)

describe('a thread for one person: unread and muted', () => {
  const at = prepared(async () => {
    const page = await sharedPage('Venue Options')
    const [unread, replied, muted, beside] = await Promise.all(['Which venue?', 'Which hall?', 'Which garden?', 'Which date?'].map((text) => say(page, text)))
    await employee.action('setThreadState', { id: beside!, muted: true })
    return { page, unread: unread!, replied: replied!, muted: muted!, beside: beside! }
  })

  it('marks a thread unread for the person only, and read again', async () => {
    const { page, unread } = at
    expect(await employee.action('setThreadState', { id: unread, unread: true })).toEqual({ id: unread, unread: true, muted: false })
    const [mine, theirs] = await Promise.all([employee.action<Listed>('comments', { page }), colleague.action<Listed>('comments', { page })])
    expect([mine.comments.find((c) => c.id === unread)?.unread, theirs.comments.find((c) => c.id === unread)?.unread]).toEqual([true, false])
    await employee.action('setThreadState', { id: unread, unread: false })
    expect((await employee.action<Listed>('comments', { page })).comments.find((c) => c.id === unread)?.unread).toBe(false)
  })

  it('tells the person about replies to a thread, and mutes only a whole thread, for people who may read it', async () => {
    const { page, replied } = at
    const hall = await say(page, 'The hall?', replied)
    await settle()
    const [told] = await Promise.all([
      heard(hall),
      expect(employee.action('setThreadState', { id: hall, muted: true })).rejects.toMatchObject({ status: 409 }),
      expect(member.action('setThreadState', { id: replied, unread: true })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(told).toBe(true)
  })

  it('mutes the replies of a thread for the person', async () => {
    const { page, muted } = at
    expect(await employee.action('setThreadState', { id: muted, muted: true })).toEqual({ id: muted, unread: false, muted: true })
    const garden = await say(page, 'Or the garden?', muted)
    await settle()
    expect(await heard(garden)).toBe(false)
  })

  it('still tells the person about a new question beside a muted thread', async () => {
    const question = await say(at.page, 'A new question')
    await settle()
    expect(await heard(question)).toBe(true)
  })
})

describe('files on comments', () => {
  const upload = (by: ReturnType<typeof as>, name: string) => by.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'commentFiles', field: 'file', name })

  it('attaches files to a comment or a reply, without text too, and removes the files with the comment', async () => {
    const [page, file, other] = await Promise.all([sharedPage('Floor Plans'), upload(colleague, 'plan.png'), upload(employee, 'other.png')])
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Here is the plan', files: [file] })).id
    const reply = (await employee.action<{ id: string }>('addComment', { page, thread: root, files: [other] })).id
    const [listed] = await Promise.all([
      employee.action<Listed>('comments', { page }),
      expect(colleague.action('addComment', { page })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.action('addComment', { page, text: 'x', files: [{ id: 'nope' }] })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(listed.comments.find((c) => c.id === root)?.attachments.map((f) => f.name)).toEqual(['plan.png'])
    expect(listed.comments.find((c) => c.id === reply)).toMatchObject({ text: 'other.png', attachments: [expect.objectContaining({ name: 'other.png' })] })
    await employee.action('removeComment', { id: root })
    expect(await employee.collection('commentFiles').list({ where: { page } })).toEqual([])
  })
})
