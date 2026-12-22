import { describe, expect, it, vi } from 'vitest'
import type { ChannelRow, Sidebar } from '../shared/teams'

vi.mock('@openbase/app-sdk/ui', () => ({ deviceStore: { get: async () => null, set: async () => true } }))

const { formatTitle, lastActivity, startConversation } = await import('../src/teams')

function row(id: string, kind: ChannelRow['kind'] = 'channel'): ChannelRow {
  return { id, kind, name: id, topic: '', public: true, archived: false, people: [], lastMessageAt: null, unread: 0, mentions: 0, muted: false, starred: false, notify: 'mentions', huddle: [], huddleThread: null, ring: null, last: null }
}

function sidebar(parts: Partial<Sidebar>): Sidebar {
  return { channels: [], direct: [], starred: [], unread: 0, mentions: 0, threads: 0, blocked: [], ...parts }
}

describe('startConversation', () => {
  const s = sidebar({ starred: [row('design')], channels: [row('general'), row('random')], direct: [row('anna', 'direct')] })

  it('opens the conversation open last on this device', () => {
    expect(startConversation(s, 'anna')).toBe('anna')
    expect(startConversation(s, 'design')).toBe('design')
  })

  it('opens the first channel when nothing was open or it is gone, as the desktop program does', () => {
    expect(startConversation(s, null)).toBe('general')
    expect(startConversation(s, 'left-long-ago')).toBe('general')
  })

  it('falls back to starred, then direct messages, then nothing', () => {
    expect(startConversation(sidebar({ starred: [row('design')], direct: [row('anna', 'direct')] }), null)).toBe('design')
    expect(startConversation(sidebar({ direct: [row('anna', 'direct')] }), null)).toBe('anna')
    expect(startConversation(sidebar({}), null)).toBeNull()
  })
})

describe('lastActivity', () => {
  const now = new Date('2026-11-23T15:00:00')

  it('shows the hour today, the weekday this week and the date before', () => {
    expect(lastActivity('2026-11-23T09:05:00', 'de-DE', now)).toBe('09:05')
    expect(lastActivity('2026-11-20T09:05:00', 'en-GB', now)).toBe('Fri')
    expect(lastActivity('2026-10-02T09:05:00', 'en-GB', now)).toBe('2 Oct')
    expect(lastActivity('2025-10-02T09:05:00', 'en-GB', now)).toBe('2 Oct 2025')
  })

  it('shows nothing without a message', () => {
    expect(lastActivity(null, 'en-GB', now)).toBeUndefined()
    expect(lastActivity('not a date', 'en-GB', now)).toBeUndefined()
  })
})

describe('formatTitle', () => {
  const t = ((key: string) => (key === 'you' ? 'You' : key)) as Parameters<typeof formatTitle>[3]
  const names: Record<string, string> = { anna: 'Anna Berger', ben: 'Ben Schulz' }
  const personName = (id: string) => names[id]

  it('keeps channel names bare beside hash or lock icons', () => {
    expect(formatTitle({ ...row('general'), public: true }, 'me', personName, t)).toBe('general')
    expect(formatTitle({ ...row('infrastructure'), public: false }, 'me', personName, t)).toBe('infrastructure')
  })

  it('prefixes public channels with a hash in running text, but not private channels or direct messages', () => {
    expect(formatTitle({ ...row('general'), public: true }, 'me', personName, t, { hash: true })).toBe('#general')
    expect(formatTitle({ ...row('infrastructure'), public: false }, 'me', personName, t, { hash: true })).toBe('infrastructure')
    expect(formatTitle({ ...row('dm-1', 'direct'), people: ['me', 'anna'] }, 'me', personName, t, { hash: true })).toBe('Anna Berger')
    expect(formatTitle({ ...row('dm-self', 'direct'), name: '', people: ['me'] }, 'me', personName, t)).toBe('You')
  })
})
