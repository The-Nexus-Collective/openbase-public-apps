export type FileRef = { id: string; name: string; size: number; contentType: string }

export type Notify = 'all' | 'mentions' | 'nothing'

export type ChannelRow = {
  id: string
  kind: 'channel' | 'direct'
  name: string
  topic: string
  public: boolean
  archived: boolean
  /** The other people of a direct message, without the person asking. */
  people: string[]
  lastMessageAt: string | null
  unread: number
  mentions: number
  muted: boolean
  starred: boolean
  notify: Notify
}

export type Sidebar = { channels: ChannelRow[]; direct: ChannelRow[]; starred: ChannelRow[]; unread: number; mentions: number }

export type ChannelDetail = ChannelRow & {
  purpose: string
  owner: string
  member: boolean
  admin: boolean
  members: { person: string; role: 'admin' | 'member' }[]
  lastRead: string | null
  pinned: number
}

export type BrowseRow = { id: string; name: string; topic: string; purpose: string; members: number; joined: boolean; archived: boolean; lastMessageAt: string | null }

export type MessageRecord = {
  id: string
  createdAt: string
  updatedAt: string
  version: number
  channel: string
  author: string
  text?: string | null
  kind: 'message' | 'system' | 'meeting'
  parent?: string | null
  lastReplyAt?: string | null
  repliers?: string[] | null
  reactions?: Record<string, string[]> | null
  hasFiles?: boolean | null
  mentions?: string[] | null
  everyone?: boolean | null
  edited?: boolean | null
  deleted?: boolean | null
  pinned?: boolean | null
  meeting?: string | null
  meetingUrl?: string | null
  meetingStart?: string | null
  key?: string | null
}

/** What the messages on screen show beyond their own record: their files and how many replies their thread has. */
export type Extras = { files: Record<string, FileRef[]>; replies: Record<string, number> }

export type Posted = { id: string; channel: string; parent: string | null }

export type Meeting = { message: string; joinUrl: string; guestUrl: string | null }

export const MAX_DIRECT = 8
export const MAX_MEMBERS_AT_ONCE = 200
export const MAX_FILES = 10
export const NAME = /^[\p{Ll}\p{Lo}\p{N}][\p{Ll}\p{Lo}\p{N}_-]{0,79}$/u

/** A channel name as people type it ("Team Nord") in the form channels keep ("team-nord"). */
export function channelName(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLocaleLowerCase()
    .replace(/[\s.]+/g, '-')
    .replace(/[^\p{Ll}\p{Lo}\p{N}_-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

const MENTION = /@\[[^\]]*\]\(person:([^)\s]+)\)/g
const EVERYONE = /(^|[\s(])@(channel|here|everyone)(?=$|[\s.,;:!?)])/iu

export function mentionsIn(text: string): { people: string[]; everyone: boolean } {
  const people = new Set<string>()
  for (const m of text.matchAll(MENTION)) if (m[1]) people.add(m[1])
  return { people: [...people], everyone: EVERYONE.test(text) }
}

/** Plain text of a message for a notification or a preview: mentions as @Name, no Markdown marks. */
export function plainText(text: string, max = 200): string {
  const plain = text
    .replace(/@\[([^\]]*)\]\(person:[^)]+\)/g, '@$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain
}

export const directKey = (people: string[]) => [...new Set(people)].sort().join(',')
