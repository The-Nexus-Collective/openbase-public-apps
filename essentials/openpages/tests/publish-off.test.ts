import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }
type Slug = { slug: string }

const admin = client
const employee = as('employee')
const visitor = createTestClient(app, { as: 'visitor' })

const at = { members: '', admins: '', linked: '', link: '', form: '', db: '', view: '' }

beforeAll(async () => {
  const [mine, theirs] = await Promise.all([employee.action<Entered>('enter', {}), admin.action<Entered>('enter', {})])
  const [page, adminPage, linked, db] = await Promise.all([
    employee.action<Made>('createPage', { parent: mine.own, title: 'Booth Plan' }),
    admin.action<Made>('createPage', { parent: theirs.own, title: 'Holiday Notice' }),
    employee.action<Made>('createPage', { parent: mine.company ?? mine.own, title: 'Fair Schedule' }),
    employee.action<Made>('createDatabase', { parent: mine.own, title: 'Booth Requests' }),
  ])
  const view = await employee.action<Made>('createView', { database: db.id, name: 'Ask', type: 'form' })
  const form = (await employee.action<{ form: { id: string } }>('queryView', { database: db.id, view: view.id })).form
  const [members, admins, link] = await Promise.all([
    employee.action<Slug>('publishPage', { page: page.id }),
    admin.action<Slug>('publishPage', { page: adminPage.id }),
    employee.action<{ link: { id: string } }>('createShareLink', { page: linked.id }),
    employee.action('setForm', { form: form.id, audience: 'anyone' }),
  ])
  Object.assign(at, { members: members.slug, admins: admins.slug, linked: linked.id, link: link.link.id, form: form.id, db: db.id, view: view.id })
  await admin.action('setPublishSettings', { membersPublish: false })
  await settle()
})

afterAll(async () => {
  await admin.action('setPublishSettings', { membersPublish: true })
})

describe('turning member publishing off', () => {
  it("[S652] takes members' pages off the web", async () => {
    await expect(visitor.action('publishedPage', { slug: at.members })).rejects.toMatchObject({ status: 404 })
  })

  it("[S652] keeps admins' pages on the web", async () => {
    await expect(visitor.action<Slug>('publishedPage', { slug: at.admins })).resolves.toMatchObject({ slug: at.admins })
  })

  it("[S652] closes members' forms to the workspace", async () => {
    expect((await employee.action<{ form: { audience: string } }>('queryView', { database: at.db, view: at.view })).form.audience).toBe('workspace')
  })

  it("[S652] ends members' share links", async () => {
    const { links } = await admin.action<{ links: { id: string; revokedAt: string | null }[] }>('shareLinks', { page: at.linked })
    expect(links.find((l) => l.id === at.link)?.revokedAt).toEqual(expect.any(String))
  })
})
