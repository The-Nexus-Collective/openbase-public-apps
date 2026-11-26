import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import type { FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { as, people, settle } from './helpers'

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

async function thread(title: string) {
  const page = await sharedPage(title)
  const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Which venue?' })).id
  return { page, root }
}

const say = (page: string, text: string, thread?: string) => colleague.action<{ id: string }>('addComment', { page, text, ...(thread ? { thread } : {}) }).then((c) => c.id)

describe('a thread for one person: unread and muted', () => {
  it('marks a thread unread for the person only', async () => {
    const { page, root } = await thread('Venue Options')
    expect(await employee.action('setThreadState', { id: root, unread: true })).toEqual({ id: root, unread: true, muted: false })
    const [mine, theirs] = await Promise.all([employee.action<Listed>('comments', { page }), colleague.action<Listed>('comments', { page })])
    expect([mine.comments.find((c) => c.id === root)?.unread, theirs.comments.find((c) => c.id === root)?.unread]).toEqual([true, false])
  })

  it('marks a thread read again', async () => {
    const { page, root } = await thread('Venue Options')
    await employee.action('setThreadState', { id: root, unread: true })
    await employee.action('setThreadState', { id: root, unread: false })
    expect((await employee.action<Listed>('comments', { page })).comments.find((c) => c.id === root)?.unread).toBe(false)
  })

  describe('what the person hears', () => {
    const threads = {} as Record<'replied' | 'muted' | 'beside', { page: string; root: string }>

    beforeAll(async () => {
      const [replied, muted, beside] = await Promise.all([thread('Venue Options'), thread('Venue Options'), thread('Venue Options')])
      await employee.action('setThreadState', { id: beside.root, muted: true })
      Object.assign(threads, { replied, muted, beside })
    })

    it('tells the person about replies to a thread', async () => {
      const { page, root } = threads.replied
      const hall = await say(page, 'The hall?', root)
      await settle()
      expect(await heard(hall)).toBe(true)
    })

    it('mutes the replies of a thread for the person', async () => {
      const { page, root } = threads.muted
      expect(await employee.action('setThreadState', { id: root, muted: true })).toEqual({ id: root, unread: false, muted: true })
      const garden = await say(page, 'Or the garden?', root)
      await settle()
      expect(await heard(garden)).toBe(false)
    })

    it('still tells the person about a new question beside a muted thread', async () => {
      const question = await say(threads.beside.page, 'A new question')
      await settle()
      expect(await heard(question)).toBe(true)
    })
  })

  it('mutes only a whole thread, for people who may read it', async () => {
    const { page, root } = await thread('Venue Options')
    const reply = await say(page, 'The hall?', root)
    await Promise.all([
      expect(employee.action('setThreadState', { id: reply, muted: true })).rejects.toMatchObject({ status: 409 }),
      expect(member.action('setThreadState', { id: root, unread: true })).rejects.toMatchObject({ status: 404 }),
    ])
  })
})

describe('files on comments', () => {
  const upload = (by: ReturnType<typeof as>, name: string) => by.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'commentFiles', field: 'file', name })

  it('attaches files to a comment or a reply, without text too', async () => {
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
  })

  it('removes the files with the comment', async () => {
    const [page, file, other] = await Promise.all([
      employee.action<{ id: string }>('createPage', { parent: own, title: 'Floor Plans' }).then((p) => p.id),
      upload(employee, 'plan.png'),
      upload(employee, 'other.png'),
    ])
    const root = (await employee.action<{ id: string }>('addComment', { page, text: 'Here is the plan', files: [file] })).id
    await employee.action('addComment', { page, thread: root, files: [other] })
    await employee.action('removeComment', { id: root })
    expect(await employee.collection('commentFiles').list({ where: { page } })).toEqual([])
  })
})
