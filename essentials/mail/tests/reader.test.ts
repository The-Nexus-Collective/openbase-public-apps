import { describe, expect, it } from 'vitest'
import type { PlatformBinding } from '@openbase/app-sdk/server'
import worker from '../server/index'
import { partitionThread, recipientsLine } from '../src/components/reader'
import type { Message, Summary } from '../shared/mail'

const t = ((key: string) => (key === 'toWho' ? 'to {who}' : 'me')) as Parameters<typeof recipientsLine>[2]

const msg = (uid: number, seen = true): Summary => ({
  mailbox: 'INBOX',
  uid,
  messageId: `m${uid}`,
  threadId: 't1',
  subject: 'Roadmap',
  preview: '',
  from: [],
  to: [],
  cc: [],
  date: `2026-03-0${uid}T10:00:00Z`,
  size: 120,
  seen,
  flagged: false,
  answered: false,
  draft: false,
  hasAttachments: false,
  labels: [],
})

describe('the line naming who a mail went to', () => {
  it('shows names as they are written', () => {
    const m = { to: [{ name: 'A$&b', address: 'a@example.org' }], cc: [{ name: '$$Cy', address: 'c@example.org' }] } as unknown as Message
    expect(recipientsLine(m, undefined, t)).toBe('to A$&b, $$Cy')
  })
})

describe('partitionThread', () => {
  it('keeps the first message, folds intermediate read messages into one disclosure, and expands unread + latest', () => {
    const items = [msg(1, true), msg(2, true), msg(3, true), msg(4, false), msg(5, true)]
    const blocks = partitionThread(items, new Set())
    expect(blocks.map((b) => (b.type === 'open' ? `open:${b.s.uid}` : `folded:${b.items.map((x) => x.uid).join(',')}`))).toEqual([
      'open:1',
      'folded:2,3',
      'open:4',
      'open:5',
    ])
  })

  it('expands folded messages once their keys are in openKeys', () => {
    const items = [msg(1, true), msg(2, true), msg(3, true), msg(4, true)]
    const blocks = partitionThread(items, new Set(['INBOX:2', 'INBOX:3']))
    expect(blocks.every((b) => b.type === 'open')).toBe(true)
  })
})

describe('server actions called by the assistant', () => {
  const READ_OPS = new Set(['os.mailboxes.accounts', 'os.mailboxes.folders', 'os.mailboxes.list', 'os.mailboxes.read', 'os.mailboxes.attachment'])

  function callWorker(action: string, input: Record<string, unknown>, readOnly: boolean) {
    const moved: { mailbox: string; uids: number[]; to: string }[] = []
    const flagged: { mailbox: string; uids: number[]; add?: string[] }[] = []
    const notificationsRead: unknown[] = []
    const PLATFORM: PlatformBinding = {
      async call(op, args) {
        if (readOnly && !READ_OPS.has(op)) {
          return { ok: false, status: 403, error: 'forbidden', message: 'This request may only read data' }
        }
        if (op === 'os.mailboxes.accounts') {
          return { ok: true, result: [{ id: 'acc-1', kind: 'person', name: 'Ada', addresses: ['ada@example.org'], primary: 'ada@example.org', canSend: true, readOnly: false }] }
        }
        if (op === 'os.mailboxes.folders') {
          return {
            ok: true,
            result: [
              { id: 'acc-1/INBOX', name: 'INBOX', specialUse: '\\Inbox', messages: 1, unseen: 1 },
              { id: 'acc-1/Archive', name: 'Archive', specialUse: '\\Archive', messages: 0, unseen: 0 },
            ],
          }
        }
        if (op === 'os.mailboxes.read') {
          return {
            ok: true,
            result: {
              mailbox: 'acc-1/INBOX',
              uid: 42,
              messageId: '<42@example.org>',
              threadId: 't-42',
              subject: 'Signatur forespurt',
              from: [{ name: 'Emil', address: 'emil@example.org' }],
              to: [{ name: 'Ada', address: 'ada@example.org' }],
              cc: [],
              replyTo: [],
              inReplyTo: null,
              references: [],
              date: '2026-12-01T12:23:00Z',
              receivedAt: '2026-12-01T12:23:00Z',
              flags: [],
              hasAttachments: false,
              size: 512,
              preview: 'Gjennomgå og fullfør',
              text: 'Gjennomgå og fullfør "Preinkubatoravtale TNC NORGE AS".',
              html: '<p>Gjennomgå og fullfør</p>',
              attachments: [],
            },
          }
        }
        if (op === 'os.mailboxes.move') {
          const a = args as { mailbox: string; uids: number[]; to: string }
          moved.push(a)
          return { ok: true, result: { moved: a.uids.map((uid) => ({ from: uid, to: uid })) } }
        }
        if (op === 'os.mailboxes.flag') {
          const a = args as { mailbox: string; uids: number[]; add?: string[] }
          flagged.push(a)
          return { ok: true, result: { updated: a.uids.length } }
        }
        if (op === 'os.notifications.read') {
          notificationsRead.push(args)
          return { ok: true, result: { read: 1 } }
        }
        return { ok: true, result: null }
      },
    }
    const ctx = btoa(JSON.stringify({ userId: '33333333-3333-4333-8333-333333333333', role: 'admin', env: 'live', actor: 'signed' }))
    return worker
      .fetch(
        new Request(`http://app/api/actions/${action}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-openbase-context': ctx },
          body: JSON.stringify(input),
        }),
        { PLATFORM },
      )
      .then(async (res) => ({ status: res.status, json: (await res.json()) as Record<string, unknown>, moved, flagged, notificationsRead }))
  }

  it('reads a mail under a read-only session without writing notifications', async () => {
    const out = await callWorker('message', { mailbox: 'acc-1/INBOX', uid: 42 }, true)
    expect(out.status).toBe(200)
    expect(out.notificationsRead).toEqual([])
    expect(out.json.result).toMatchObject({
      uid: 42,
      subject: 'Signatur forespurt',
      text: 'Gjennomgå og fullfør "Preinkubatoravtale TNC NORGE AS".',
    })
  })

  it('accepts uids as an array, a JSON string, comma-separated numbers or a single number', async () => {
    for (const uids of [[412, 415], '[412, 415]', '412, 415', ['412', '415']]) {
      const out = await callWorker('move', { mailbox: 'acc-1/INBOX', uids, to: 'acc-1/Archive' }, false)
      expect(out.status).toBe(200)
      expect(out.moved).toEqual([{ mailbox: 'acc-1/INBOX', uids: [412, 415], to: 'acc-1/Archive' }])
      expect(out.notificationsRead).toHaveLength(2)
    }
    const single = await callWorker('flag', { mailbox: 'acc-1/INBOX', uids: 42, add: ['\\Seen'] }, false)
    expect(single.status).toBe(200)
    expect(single.flagged).toEqual([{ mailbox: 'acc-1/INBOX', uids: [42], add: ['\\Seen'], remove: [] }])
    expect(single.notificationsRead).toHaveLength(1)
  })
})
