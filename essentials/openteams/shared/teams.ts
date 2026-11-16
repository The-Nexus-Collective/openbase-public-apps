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
  /** Everyone in the workspace is a member; nobody leaves or is removed. */
  mandatory: boolean
  /** The person is a workspace admin and may make the channel mandatory or not. */
  canMandate: boolean
  /** The files waiting in the person's draft for the conversation. */
  draftFiles: FileRef[]
}

export type Thread = { root: MessageRecord; draftFiles: FileRef[] }

/** Where a person's draft for a conversation or thread is kept. */
export const draftKeyOf = (channel: string, thread?: string | null) => (thread ? `thread:${thread}` : channel)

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
  alsoInChannel?: boolean | null
  echo?: string | null
  echoRoot?: string | null
  inThread?: boolean | null
  hasLink?: boolean | null
  links?: LinkCards | null
  linkUrls?: string[] | null
  bot?: string | null
}

/** Without a setting of their own, people hear about every message of a direct message and about mentions in channels. */
export const defaultNotify = (kind: 'channel' | 'direct'): Notify => (kind === 'direct' ? 'all' : 'mentions')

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

export type LinkPreview = { url: string; title: string; description?: string; site?: string }
/** Previews by web address, in the order the addresses appear in the text. */
export type LinkCards = Record<string, Omit<LinkPreview, 'url'>>

export function cardsOf(cards: LinkCards | null | undefined): LinkPreview[] {
  return Object.entries(cards ?? {}).map(([url, card]) => ({ url, ...card }))
}

export type HookRow = { id: string; name: string; createdBy: string; createdAt: string; lastUsedAt: string | null }

export const MAX_LINKS = 3
export const MAX_REACTION_TEXT = 24

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>()[\]"']+[^\s<>()[\]"'.,;:!?]/giu

/** The web addresses written in a message, in order, each once. */
export function urlsIn(text: string, max = MAX_LINKS): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(URL_IN_TEXT)) {
    found.add(m[0])
    if (found.size >= max) break
  }
  return [...found]
}

/** A message quoted into the composer: its text as a block quote, signed with the author's name (not a mention, so nobody is notified). */
export function quote(text: string, author: string): string {
  return `> ${plainText(text, 500)}\n> — ${author.replace(/[\n>]/g, ' ').trim()}\n\n`
}

const SMILE = '🙂'
const WINK = '😉'
const LAUGH = '😄'
const SAD = '😞'
const TONGUE = '😛'
const TONGUE_WINK = '😜'
const SURPRISED = '😮'
const CONFUSED = '😕'
const NEUTRAL = '😐'
const KISS = '😘'
const COOL = '😎'
const ANGRY = '😠'
const CRY = '😢'
const HEART = '❤️'

/** Slack's emoticons; a bare `8)` or `B)` is left alone, it is far more often a list item. */
const EMOTICONS: Record<string, string> = {
  ':)': SMILE, ':-)': SMILE, '(:': SMILE, '(-:': SMILE,
  ';)': WINK, ';-)': WINK,
  ':D': LAUGH, ':-D': LAUGH,
  ':(': SAD, ':-(': SAD,
  ":'(": CRY, ":'-(": CRY,
  ':P': TONGUE, ':-P': TONGUE, ':p': TONGUE, ':-p': TONGUE,
  ';P': TONGUE_WINK, ';-P': TONGUE_WINK, ';p': TONGUE_WINK, ';-p': TONGUE_WINK,
  ':o': SURPRISED, ':-o': SURPRISED, ':O': SURPRISED, ':-O': SURPRISED,
  ':/': CONFUSED, ':-/': CONFUSED, ':\\': CONFUSED, ':-\\': CONFUSED,
  ':|': NEUTRAL, ':-|': NEUTRAL,
  ':*': KISS, ':-*': KISS,
  '8-)': COOL, 'B-)': COOL,
  '>:(': ANGRY, '>:-(': ANGRY,
  '<3': HEART, '</3': '💔',
}

/** Slack's names for the emoji people use most. */
const SHORTCODES: Record<string, string> = {
  slightly_smiling_face: SMILE, wink: WINK, smile: LAUGH, disappointed: SAD, cry: CRY,
  stuck_out_tongue: TONGUE, stuck_out_tongue_winking_eye: TONGUE_WINK, open_mouth: SURPRISED,
  confused: CONFUSED, neutral_face: NEUTRAL, kissing_heart: KISS, sunglasses: COOL, angry: ANGRY,
  heart: HEART, broken_heart: '💔', smiley: '😃', grinning: '😀', grin: '😁', laughing: '😆',
  sweat_smile: '😅', joy: '😂', rofl: '🤣', blush: '😊', innocent: '😇', heart_eyes: '😍',
  thinking_face: '🤔', upside_down_face: '🙃', relieved: '😌', sob: '😭', scream: '😱',
  rage: '😡', sleeping: '😴', face_with_rolling_eyes: '🙄', hugging_face: '🤗', star_struck: '🤩',
  partying_face: '🥳', '+1': '👍', thumbsup: '👍', '-1': '👎', thumbsdown: '👎', ok_hand: '👌',
  clap: '👏', pray: '🙏', raised_hands: '🙌', muscle: '💪', wave: '👋', point_up: '☝️',
  eyes: '👀', tada: '🎉', fire: '🔥', rocket: '🚀', sparkles: '✨', star: '⭐', '100': '💯',
  white_check_mark: '✅', heavy_check_mark: '✔️', x: '❌', warning: '⚠️', bulb: '💡',
  coffee: '☕', beers: '🍻', birthday: '🎂', gift: '🎁', memo: '📝', calendar: '📆', zap: '⚡',
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const EMOTICON = new RegExp(
  `(^|[\\s([])(${Object.keys(EMOTICONS).sort((a, b) => b.length - a.length).map(escape).join('|')})(?=$|[\\s.,!?;:)\\]])`,
  'gu',
)
const SHORTCODE = /:([a-z0-9_+-]{1,40}):/g
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/

const shortcodes = (text: string) => text.replace(SHORTCODE, (m, name: string) => SHORTCODES[name] ?? m)

/**
 * Typed emoticons (`;-)`) and known shortcodes (`:wink:`) as the emoji they
 * stand for, as Slack shows them. An emoticon counts only on its own, not
 * inside a word or a web address; code keeps what was written.
 */
export function emojify(text: string, emoticons = true): string {
  return text
    .split(CODE)
    .map((part, i) => {
      if (i % 2) return part
      const named = shortcodes(part)
      return emoticons ? named.replace(EMOTICON, (_m, before: string, face: string) => `${before}${EMOTICONS[face]}`) : named
    })
    .join('')
}

/** A reaction is one emoji or a few words on one line; a known shortcode becomes its emoji. */
export function reactionOf(raw: string): string | null {
  const value = raw.trim()
  if (/^:[a-z0-9_+-]{1,40}:$/.test(value)) return shortcodes(value)
  if (EMOJI_REACTION.test(value)) return value
  if (value.length >= 1 && value.length <= MAX_REACTION_TEXT && !/[\n\r\t]/.test(value)) return value
  return null
}

const EMOJI_REACTION = /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f]{0,15}$|^:[a-z0-9_+-]{1,40}:$/u

/**
 * What an incoming webhook posted, as the Markdown a message keeps. Takes the
 * format most tools send to chat webhooks: `text` in mrkdwn, `attachments`
 * (pretext, title, text, fields, fallback) and `blocks` (header, section,
 * context, fields). Anything it cannot read is left out.
 */
export function webhookText(payload: unknown): { text: string; everyone: boolean } {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const parts: string[] = []
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const textOf = (v: unknown) => (v && typeof v === 'object' ? str((v as Record<string, unknown>).text) : str(v))
  if (str(p.text)) parts.push(mrkdwn(str(p.text)))
  for (const b of Array.isArray(p.blocks) ? (p.blocks as Record<string, unknown>[]).slice(0, 50) : []) {
    if (!b || typeof b !== 'object') continue
    if (b.type === 'header' && textOf(b.text)) parts.push(`**${mrkdwn(textOf(b.text))}**`)
    if (b.type === 'section') {
      if (textOf(b.text)) parts.push(mrkdwn(textOf(b.text)))
      const fields = Array.isArray(b.fields) ? (b.fields as unknown[]).map(textOf).filter(Boolean) : []
      if (fields.length) parts.push(fields.map((f) => mrkdwn(f)).join('\n'))
    }
    if (b.type === 'context' && Array.isArray(b.elements)) {
      const line = (b.elements as unknown[]).map(textOf).filter(Boolean).map(mrkdwn).join(' · ')
      if (line) parts.push(`*${line}*`)
    }
    if (b.type === 'divider') parts.push('---')
  }
  for (const a of Array.isArray(p.attachments) ? (p.attachments as Record<string, unknown>[]).slice(0, 20) : []) {
    if (!a || typeof a !== 'object') continue
    const lines: string[] = []
    if (str(a.pretext)) lines.push(mrkdwn(str(a.pretext)))
    const title = str(a.title)
    if (title) lines.push(str(a.title_link) ? `**[${title.replace(/[[\]]/g, '')}](${str(a.title_link)})**` : `**${mrkdwn(title)}**`)
    if (str(a.text)) lines.push(mrkdwn(str(a.text)))
    for (const f of Array.isArray(a.fields) ? (a.fields as Record<string, unknown>[]).slice(0, 20) : []) {
      if (f && typeof f === 'object' && (str(f.title) || str(f.value))) lines.push(`**${mrkdwn(str(f.title))}** ${mrkdwn(str(f.value))}`.trim())
    }
    if (!lines.length && str(a.fallback)) lines.push(mrkdwn(str(a.fallback)))
    if (lines.length) parts.push(lines.join('\n'))
  }
  const text = emojify(parts.join('\n\n').trim(), false)
  return { text, everyone: /<!(channel|here|everyone)>/.test(JSON.stringify([p.text, p.blocks, p.attachments])) }
}

/** mrkdwn as Markdown: `<url|label>` links, `*bold*`, `_italic_`, `~strike~`, the escaped `&amp; &lt; &gt;`. */
export function mrkdwn(text: string): string {
  return text
    .replace(/<!(channel|here|everyone)>/g, '@$1')
    .replace(/<(https?:\/\/[^|>\s]+)\|([^>]+)>/g, (_m, url: string, label: string) => `[${label.replace(/[[\]]/g, '')}](${url})`)
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .replace(/<mailto:([^|>\s]+)\|([^>]+)>/g, '$2')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/g, '$1**$2**')
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/g, '$1*$2*')
    .replace(/(^|[\s(])~([^~\n]+)~(?=$|[\s).,;:!?])/g, '$1~~$2~~')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** Where a conversation's notifications are grouped, so opening it reads them all. */
export const noticeGroup = (channel: string) => `channel:${channel}`
