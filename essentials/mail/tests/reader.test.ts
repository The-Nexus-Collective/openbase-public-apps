import { describe, expect, it } from 'vitest'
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
