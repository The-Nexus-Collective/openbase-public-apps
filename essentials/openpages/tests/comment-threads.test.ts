import { describe, expect, it } from 'vitest'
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

async function sharedPage(title: string) {
  const own = (await employee.action<Entered>('enter', {})).own
  const page = (await employee.action<{ id: string }>('createPage', { parent: own, title })).id
  await employee.action('sharePage', { id: page, commenters: [people.colleague.id] })
  await settle()
  return page
}

describe('a thread for one person: unread and muted', () => {
  it('marks a thread unread for the person only, and mutes its replies for them', async () => {
    const page = await sharedPage('Venue Options')
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Which venue?' })).id
    await settle()

    expect(await employee.action('setThreadState', { id: root, unread: true })).toEqual({ id: root, unread: true, muted: false })
    const mine = (await employee.action<Listed>('comments', { page })).comments.find((c) => c.id === root)
    const theirs = (await colleague.action<Listed>('comments', { page })).comments.find((c) => c.id === root)
    expect([mine?.unread, theirs?.unread]).toEqual([true, false])
    await employee.action('setThreadState', { id: root, unread: false })
    expect((await employee.action<Listed>('comments', { page })).comments.find((c) => c.id === root)?.unread).toBe(false)

    const hall = (await colleague.action<{ id: string }>('addComment', { page, text: 'The hall?', thread: root })).id
    await settle()
    expect(await heard(hall)).toBe(true)
    expect(await employee.action('setThreadState', { id: root, muted: true })).toEqual({ id: root, unread: false, muted: true })
    const garden = (await colleague.action<{ id: string }>('addComment', { page, text: 'Or the garden?', thread: root })).id
    await settle()
    expect(await heard(garden)).toBe(false)

    const question = (await colleague.action<{ id: string }>('addComment', { page, text: 'A new question' })).id
    await settle()
    expect(await heard(question)).toBe(true)

    const reply = (await employee.action<Listed>('comments', { page })).comments.find((c) => c.thread === root)!
    await expect(employee.action('setThreadState', { id: reply.id, muted: true })).rejects.toMatchObject({ status: 409 })
    await expect(member.action('setThreadState', { id: root, unread: true })).rejects.toMatchObject({ status: 404 })
  })
})

describe('files on comments', () => {
  const upload = (by: ReturnType<typeof as>, name: string) => by.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'commentFiles', field: 'file', name })

  it('attaches files to a comment or a reply, without text too, and removes them with the comment', async () => {
    const page = await sharedPage('Floor Plans')
    const file = await upload(colleague, 'plan.png')
    const root = (await colleague.action<{ id: string }>('addComment', { page, text: 'Here is the plan', files: [file] })).id
    const reply = (await employee.action<{ id: string }>('addComment', { page, thread: root, files: [await upload(employee, 'other.png')] })).id
    const listed = (await employee.action<Listed>('comments', { page })).comments
    expect(listed.find((c) => c.id === root)?.attachments.map((f) => f.name)).toEqual(['plan.png'])
    expect(listed.find((c) => c.id === reply)).toMatchObject({ text: 'other.png', attachments: [expect.objectContaining({ name: 'other.png' })] })

    await expect(colleague.action('addComment', { page })).rejects.toMatchObject({ status: 409 })
    await expect(colleague.action('addComment', { page, text: 'x', files: [{ id: 'nope' }] })).rejects.toMatchObject({ status: 409 })

    await employee.action('removeComment', { id: root })
    expect(await employee.collection('commentFiles').list({ where: { page } })).toEqual([])
  })
})
