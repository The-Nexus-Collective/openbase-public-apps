import { describe, expect, it } from 'vitest'
import type { PlatformBinding } from '@openbase/app-sdk/server'
import worker from '../server/index'
import { emlName, partitionThread, recipientsLine } from '../src/components/reader'
import { authChecks, type Message, type Original, type Summary } from '../shared/mail'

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

const SOURCE = [
  'Authentication-Results: amazonses.com;',
  ' spf=pass (spfCheck: domain of example.org designates 192.0.2.1 as permitted sender) client-ip=192.0.2.1; envelope-from=bounce@mail.example.org;',
  ' dkim=pass header.i=@example.org; dmarc=pass header.from=example.org;',
  'Authentication-Results: forged.example; spf=pass smtp.mailfrom=bank.example; dkim=pass header.d=bank.example',
  'From: Emil <emil@example.org>',
  'Bcc: Mia <Mia@example.org>, "Lee, Kim (CEO)" <kim@example.org>,',
  ' noah@example.org',
  'Subject: Signatur forespurt',
  '',
  'Gjennomgå og fullfør',
  'Authentication-Results: body.example; spf=fail',
].join('\r\n')

describe('the file a saved original gets', () => {
  it('is named after the subject in a way every file system takes', () => {
    expect(emlName('Re: Q3/Q4 budget? "final"')).toBe('Re Q3 Q4 budget final.eml')
    expect(emlName('  ')).toBe('mail.eml')
    expect(emlName('x'.repeat(300))).toBe(`${'x'.repeat(100)}.eml`)
  })
})

describe('what the receiving server found about the sender', () => {
  it('reads SPF, DKIM and DMARC from the topmost Authentication-Results only', () => {
    expect(authChecks(SOURCE)).toEqual([
      { method: 'spf', result: 'pass', domain: 'mail.example.org' },
      { method: 'dkim', result: 'pass', domain: 'example.org' },
      { method: 'dmarc', result: 'pass', domain: 'example.org' },
    ])
  })

  it('finds nothing in mail no server checked, nor in the body', () => {
    expect(authChecks('From: a@example.org\r\n\r\nAuthentication-Results: x; spf=pass')).toEqual([])
    expect(authChecks('Authentication-Results: x; spf=softfail smtp.mailfrom=a.example; dkim=none')).toEqual([
      { method: 'spf', result: 'softfail', domain: 'a.example' },
      { method: 'dkim', result: 'none', domain: null },
    ])
  })
})

describe('server actions called by the assistant', () => {
  const READ_OPS = new Set(['os.mailboxes.accounts', 'os.mailboxes.folders', 'os.mailboxes.list', 'os.mailboxes.read', 'os.mailboxes.attachment', 'os.mailboxes.source'])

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
              attachments: [{ index: 1, name: 'avtale.pdf', mediaType: 'application/pdf', size: 3 }],
            },
          }
        }
        if (op === 'os.mailboxes.source') {
          if ((args as { uid: number }).uid === 43) return { ok: false, status: 413, error: 'limit', message: 'the message is larger than 10 MB' }
          const bytes = new TextEncoder().encode(SOURCE)
          return { ok: true, result: { size: bytes.length, data: btoa(String.fromCharCode(...bytes)) } }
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

  it('shows a mail as it came, and says when it is too large', async () => {
    const out = await callWorker('original', { mailbox: 'acc-1/INBOX', uid: 42 }, true)
    expect(out.status).toBe(200)
    const original = out.json.result as Original
    expect(original.source).toBe(SOURCE)
    expect(original.checks.map((c) => `${c.method}=${c.result}`)).toEqual(['spf=pass', 'dkim=pass', 'dmarc=pass'])
    const large = await callWorker('original', { mailbox: 'acc-1/INBOX', uid: 43 }, true)
    expect(large.json.result).toEqual({ source: null, size: 0, checks: [] })
  })

  it('opens a draft again with its blind copies and files', async () => {
    const out = await callWorker('draft', { mailbox: 'acc-1/INBOX', uid: 42 }, true)
    expect(out.status).toBe(200)
    expect(out.json.result).toMatchObject({
      bcc: ['mia@example.org', 'kim@example.org', 'noah@example.org'].map((address) => ({ name: '', address })),
      attachments: [{ index: 1, name: 'avtale.pdf', size: 3 }],
    })
  })

  it('stops fetching folders once the mailbox account is found', async () => {
    async function readFrom(mailbox: string) {
      const folderCalls: string[] = []
      const PLATFORM: PlatformBinding = {
        async call(op, args) {
          if (op === 'os.mailboxes.accounts') {
            return {
              ok: true,
              result: [
                { id: 'shared-z', kind: 'shared', name: 'Support', addresses: ['support@example.org'], primary: 'support@example.org', canSend: true, readOnly: false },
                { id: 'shared-a', kind: 'shared', name: 'Billing', addresses: ['billing@example.org'], primary: 'billing@example.org', canSend: true, readOnly: false },
                { id: 'own-1', kind: 'person', name: 'Ada', addresses: ['ada@example.org'], primary: 'ada@example.org', canSend: true, readOnly: false },
                { id: 'shared-m', kind: 'shared', name: 'Info', addresses: ['info@example.org'], primary: 'info@example.org', canSend: true, readOnly: false },
              ],
            }
          }
          if (op === 'os.mailboxes.folders') {
            const account = (args as { account: string }).account
            folderCalls.push(account)
            return { ok: true, result: [{ id: `${account}/INBOX`, name: 'INBOX', specialUse: '\\Inbox', messages: 1, unseen: 0 }] }
          }
          if (op === 'os.mailboxes.read') {
            return {
              ok: true,
              result: {
                mailbox,
                uid: 7,
                messageId: '<7@example.org>',
                threadId: 't-7',
                subject: 'Hello',
                from: [{ name: 'Emil', address: 'emil@example.org' }],
                to: [{ name: 'Ada', address: 'ada@example.org' }],
                cc: [],
                replyTo: [],
                inReplyTo: null,
                references: [],
                date: '2026-12-01T12:00:00Z',
                receivedAt: '2026-12-01T12:00:00Z',
                flags: ['\\Seen'],
                hasAttachments: false,
                size: 120,
                preview: 'Hello',
                text: 'Hello',
                html: null,
                attachments: [],
              },
            }
          }
          return { ok: true, result: null }
        },
      }
      const ctx = btoa(JSON.stringify({ userId: '33333333-3333-4333-8333-333333333333', role: 'admin', env: 'live', actor: 'signed' }))
      const res = await worker.fetch(
        new Request('http://app/api/actions/message', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-openbase-context': ctx },
          body: JSON.stringify({ mailbox, uid: 7 }),
        }),
        { PLATFORM },
      )
      return { status: res.status, json: (await res.json()) as { result: { account: string } }, folderCalls }
    }

    const own = await readFrom('own-1/INBOX')
    expect(own.status).toBe(200)
    expect(own.json.result.account).toBe('own-1')
    expect(own.folderCalls).toEqual(['own-1'])

    const shared = await readFrom('shared-a/INBOX')
    expect(shared.status).toBe(200)
    expect(shared.json.result.account).toBe('shared-a')
    expect(shared.folderCalls).toEqual(['own-1', 'shared-a'])
  })
})

describe('the new-mail notification', () => {
  async function notifyFor(from: { name: string; address: string }[], subject: string) {
    const sent: { title: string; body?: string; translations?: Record<string, { title: string; body?: string }> }[] = []
    const PLATFORM: PlatformBinding = {
      async call(op, args) {
        if (op === 'db.list') return { ok: true, result: { items: [{ id: 'arr-1', at: '2026-12-01T12:00:00Z' }] } }
        if (op === 'os.mailboxes.read') {
          return { ok: true, result: { mailbox: 'acc-1/INBOX', uid: 9, subject, from, to: [], cc: [], flags: [], preview: '', attachments: [] } }
        }
        if (op === 'os.notify') sent.push(args as (typeof sent)[number])
        return { ok: true, result: null }
      },
    }
    const ctx = btoa(JSON.stringify({ userId: '33333333-3333-4333-8333-333333333333', role: 'admin', env: 'live', actor: 'signed', trigger: { name: 'arrived', runId: 'run-1' } }))
    const res = await worker.fetch(
      new Request('http://app/api/_triggers/run/arrived', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-openbase-context': ctx },
        body: JSON.stringify({ kind: 'mail', event: 'received', account: { id: 'acc-1', kind: 'person' }, mailbox: 'acc-1/INBOX', uid: 9, messageId: null, at: '2026-12-01T12:00:00Z' }),
      }),
      { PLATFORM },
    )
    expect(res.status).toBe(200)
    return sent
  }

  it('without sender or subject is titled in every language', async () => {
    const [note] = await notifyFor([], '')
    expect(note?.title).toBe('New mail')
    expect(Object.fromEntries(Object.entries(note?.translations ?? {}).map(([l, t]) => [l, t.title]))).toEqual({ de: 'Neue Mail', pl: 'Nowa wiadomość', nb: 'Ny e-post' })
  })

  it('is titled with the sender in every language', async () => {
    const [note] = await notifyFor([{ name: 'Emil', address: 'emil@example.org' }], 'Hello')
    expect(note?.title).toBe('Emil')
    expect(Object.values(note?.translations ?? {}).map((t) => `${t.title}|${t.body}`)).toEqual(['Emil|Hello', 'Emil|Hello', 'Emil|Hello'])
  })
})
