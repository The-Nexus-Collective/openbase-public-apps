import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, people, settle } from './helpers'

type Made = { id: string; title: string }

const employee = as('employee')
const colleague = as('colleague')
const admin = as('admin')
const guest = as('guest')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function told(page: string) {
  const { items } = await createTestClient(app, { as: 'employee' }).notifications.list({ limit: 50 })
  return items.filter((n) => n.path === `/pages/${page}`).map((n) => ({ title: n.title, body: n.body }))
}

describe('requesting access to a page one cannot open', () => {
  it('[S750] tells the people with full access who asks and why', async () => {
    const page = await employee.action<Made>('createPage', { parent: own, title: 'Budget Draft' })
    await Promise.all([
      expect(colleague.collection('pages').get(page.id)).resolves.toBeNull(),
      expect(colleague.action('requestPageAccess', { page: page.id, note: 'I own the travel line' })).resolves.toEqual({ sent: true }),
    ])
    await settle()
    expect(await told(page.id)).toEqual([{ title: expect.stringContaining(people.colleague.name), body: 'I own the travel line' }])
  })

  it('[S751] [S752] answers the same for a page that does not exist, refuses one the person may open, and lets only members ask', async () => {
    const page = await employee.action<Made>('createPage', { parent: own, title: 'Open Notes' })
    await employee.action('sharePage', { id: page.id, viewers: [people.colleague.id] })
    await Promise.all([
      expect(colleague.action('requestPageAccess', { page: '0e5a7000-0000-4000-8000-00000000dead' })).resolves.toEqual({ sent: true }),
      expect(colleague.action('requestPageAccess', { page: page.id })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.action('requestPageAccess', { page: 'not-an-id' })).rejects.toMatchObject({ status: 404 }),
      expect(guest.action('requestPageAccess', { page: page.id })).rejects.toMatchObject({ status: 403 }),
      expect(guest.action('exportSettings', {})).resolves.toMatchObject({ mayRequest: false }),
    ])
  })

  it('[S753] stops requests while admins turn them off', async () => {
    const [page] = await Promise.all([
      employee.action<Made>('createPage', { parent: own, title: 'Payroll' }),
      expect(colleague.action('setAccessRequests', { accessRequests: false })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(await admin.action('setAccessRequests', { accessRequests: false })).toEqual({ accessRequests: false })
    try {
      const [settings] = await Promise.all([
        colleague.action('exportSettings', {}),
        expect(colleague.action('requestPageAccess', { page: page.id })).rejects.toMatchObject({ status: 409, issues: ['requests_off'] }),
      ])
      expect(settings).toMatchObject({ accessRequests: false, mayRequest: false })
    } finally {
      await admin.action('setAccessRequests', { accessRequests: true })
    }
  })
})
