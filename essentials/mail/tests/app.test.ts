import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

function refused(f: Failure) {
  expect(f.status).toBeGreaterThanOrEqual(400)
  expect(f.status).toBeLessThan(500)
}

const NOT_MINE = 'acc-0000/INBOX'

describe('mail', () => {
  const admin = createTestClient(app, { as: 'admin' })
  const colleague = createTestClient(app, { as: 'colleague' })

  it('[S1][S12] a signature is the person’s own', async () => {
    const mine = await admin.collection('settings').insert({ person: TEST_PEOPLE.admin.id, signature: 'Best regards\nAda', undoSeconds: 10, density: 'compact' })
    expect(mine.signature).toBe('Best regards\nAda')
    const seen = await colleague.collection('settings').list()
    expect(seen.find((s) => s.id === mine.id)).toBeUndefined()
    refused(await failure(colleague.collection('settings').update(mine.id, { signature: 'not yours' })))
    const again = await admin.collection('settings').get(mine.id)
    expect(again?.signature).toBe('Best regards\nAda')
  })

  it('[S2] undoing a send is limited to 30 seconds', async () => {
    const f = await failure(colleague.collection('settings').insert({ person: TEST_PEOPLE.colleague.id, undoSeconds: 45 }))
    expect(f.status).toBe(400)
  })

  it('[S3] mail without a valid recipient is not sent', async () => {
    const bad = await failure(admin.action('send', { account: 'acc-1', to: ['not an address'], subject: 'Hi', body: 'Hello', key: 's3-bad' }))
    expect(bad.status).toBe(400)
    expect(String(bad.message)).toMatch(/not a mail address/i)
    const nobody = await failure(admin.action('send', { account: 'acc-1', to: [], subject: 'Hi', body: 'Hello', key: 's3-nobody' }))
    expect(nobody.status).toBeGreaterThanOrEqual(400)
    const draftBad = await failure(admin.action('saveDraft', { account: 'acc-1', to: ['@@'], subject: 'Draft' }))
    expect(draftBad.status).toBe(400)
  })

  it('[S3] recipients written out as text are read as addresses', async () => {
    for (const to of ['["not an address"]', 'ada@example.com, not an address']) {
      const bad = await failure(admin.action('send', { account: 'acc-1', to, subject: 'Hi', body: 'Hello', key: `s3-text-${to.length}` }))
      expect(bad.status).toBe(400)
      expect(String(bad.message)).toMatch(/not a mail address: not an address/i)
    }
  })

  it('[S4] a person without a mailbox finds nobody in their mail', async () => {
    const r = await admin.action<{ items: unknown[] }>('suggest', { query: 'dariusz' })
    expect(r.items).toEqual([])
    const all = await admin.action<{ items: unknown[] }>('search', { query: 'invoice' })
    expect(all.items).toEqual([])
  })

  it('[S4] a person without a mailbox sees no accounts and no mail', async () => {
    const overview = await admin.action<{ accounts: unknown[] }>('overview', {})
    expect(Array.isArray(overview.accounts)).toBe(true)
    expect(overview.accounts).toHaveLength(0)
    refused(await failure(admin.action('messages', { folder: NOT_MINE })))
    refused(await failure(admin.action('starred', { account: 'acc-0000' })))
    refused(await failure(admin.action('search', { account: 'acc-0000', query: 'invoice' })))
    refused(await failure(admin.action('message', { mailbox: NOT_MINE, uid: 1 })))
    refused(await failure(admin.action('original', { mailbox: NOT_MINE, uid: 1 })))
    refused(await failure(admin.action('thread', { mailbox: NOT_MINE, uid: 1 })))
    refused(await failure(admin.action('draft', { mailbox: NOT_MINE, uid: 1 })))
  })

  it('[S5] changes to mail that is not the person’s are refused', async () => {
    refused(await failure(admin.action('flag', { mailbox: NOT_MINE, uids: [1], add: ['\\Seen'] })))
    refused(await failure(admin.action('move', { mailbox: NOT_MINE, uids: [1], to: 'acc-0000/Archive' })))
    refused(await failure(admin.action('remove', { mailbox: NOT_MINE, uids: [1] })))
    refused(await failure(admin.action('openAttachment', { mailbox: NOT_MINE, uid: 1, index: 0 })))
    refused(await failure(admin.action('respond', { mailbox: NOT_MINE, uid: 1, answer: 'ACCEPTED' })))
    refused(await failure(admin.action('discardDraft', { mailbox: NOT_MINE, uid: 1 })))
  })

  it('[S6] recipient suggestions come with addresses', async () => {
    const empty = await admin.action<{ items: unknown[] }>('suggest', { query: ' ' })
    expect(empty.items).toEqual([])
    const found = await admin.action<{ items: { name: string; address: string }[] }>('suggest', { query: 'a' })
    expect(found.items.length).toBeLessThanOrEqual(8)
    for (const p of found.items) expect(p.address).toMatch(/@/)
  })

  it('[S7] kept attachments change only through the app', async () => {
    refused(await failure(admin.collection('files').insert({ person: TEST_PEOPLE.admin.id, name: 'x.pdf', purpose: 'received' })))
  })

  it('[S8] the same send with one key gets the same answer', async () => {
    const input = { account: 'acc-0000', to: ['someone@example.com'], subject: 'Once', body: 'Only once', key: 's8-once' }
    const first = await failure(admin.action('send', input, { key: 's8-once' }))
    const second = await failure(admin.action('send', input, { key: 's8-once' }))
    refused(first)
    expect(second).toMatchObject({ status: first.status, code: first.code })
  })

  it('[S9] bookings of mail that is not the person’s are refused', async () => {
    refused(await failure(admin.action('bookings', { mailbox: NOT_MINE, uid: 1 })))
    refused(await failure(admin.action('addBooking', { mailbox: NOT_MINE, uid: 1, key: 'abc', locale: 'de' })))
    refused(await failure(admin.action('hideBookings', { mailbox: NOT_MINE, uid: 1, hidden: true })))
  })

  it('[S10] taking a booking out that was never in the calendar changes nothing', async () => {
    const r = await admin.action<{ removed: boolean }>('removeBooking', { key: 'never-added' })
    expect(r.removed).toBe(false)
  })

  it('[S11] kept bookings are the person’s own and change only through the app', async () => {
    refused(await failure(admin.collection('bookings').insert({ person: TEST_PEOPLE.admin.id, message: '<s11@example.com>', source: 'none', items: [], hidden: false })))
    refused(await failure(colleague.collection('bookings').insert({ person: TEST_PEOPLE.admin.id, message: '<s11@example.com>', source: 'ai', items: [], hidden: true })))
    const seen = await colleague.collection('bookings').list()
    expect(seen).toHaveLength(0)
  })
})
