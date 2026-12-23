import EMOJI_NAMES from './emoji-names.json'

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
  /** Who is in the conversation's huddle now; empty when nobody is. */
  huddle: string[]
  /** The line of the huddle going on now, whose thread is the huddle's chat; null when none is. */
  huddleThread: string | null
  /**
   * The huddle rings for the person: someone else started it in a direct message between the
   * two of them, the person is not in it and did not answer it with Not now, and the
   * conversation is not muted. Apps ring for a short while from first seeing it, as Slack does.
   */
  ring: HuddleRing | null
  /** A direct message's newest message, for its row in a list; null for channels and before any. */
  last: LastMessage | null
}

export type HuddleRing = { session: string; from: string; at: string }

/** How long a huddle rings before it counts as missed, in seconds. */
export const RING_SECONDS = 30

/** What of a conversation decides whether its huddle rings. */
export type RingConversation = {
  kind: 'channel' | 'direct'
  dmKey?: string | null
  huddle?: string[] | null
  huddleSession?: string | null
  huddleBy?: string | null
  huddleAt?: string | null
}

/** What of a person's state in a conversation decides whether its huddle rings for them. */
export type RingState = { muted?: boolean | null; notify?: Notify | null; huddleDismissed?: string | null }

const appConversation = (c: Pick<RingConversation, 'dmKey'>) => (c.dmKey ?? '').startsWith('app:')

/** The people of a direct message; none for a channel or a conversation with an app. */
export const peopleOf = (c: Pick<RingConversation, 'kind' | 'dmKey'>): string[] =>
  c.kind === 'direct' && !appConversation(c) ? (c.dmKey ?? '').split(',').filter(Boolean) : []

/** The other person of a direct message between two, whom a huddle there rings; none for anything else. */
export function calleeOf(c: Pick<RingConversation, 'kind' | 'dmKey'>, people: string[], caller: string): string | null {
  if (c.kind !== 'direct' || appConversation(c)) return null
  const others = people.filter((p) => p !== caller)
  return people.length === 2 && others.length === 1 ? others[0]! : null
}

/** Whether a huddle may ring the person at all: a muted conversation or one set to nothing stays quiet. */
export const ringable = (s: RingState | null): boolean => !s?.muted && s?.notify !== 'nothing'

/** The ring a conversation's huddle gives the person `me`, as `ChannelRow.ring` describes it. */
export function ringOf(c: RingConversation, s: RingState | null, me: string, people: string[]): HuddleRing | null {
  const inside = c.huddle ?? []
  if (!c.huddleSession || !c.huddleBy || !c.huddleAt || !inside.length || inside.includes(me)) return null
  if (calleeOf(c, people, c.huddleBy) !== me || s?.huddleDismissed === c.huddleSession || !ringable(s)) return null
  return { session: c.huddleSession, from: c.huddleBy, at: c.huddleAt }
}

/** The start of a conversation's newest message: its Markdown text, cut short, and its author. */
export type LastMessage = { author: string; text: string; files: boolean }

export type Sidebar = { channels: ChannelRow[]; direct: ChannelRow[]; starred: ChannelRow[]; unread: number; mentions: number; /** Unread replies in the threads the person follows. */ threads: number; blocked: string[] }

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
  canConnectHook: boolean
  /** The files waiting in the person's draft for the conversation. */
  draftFiles: FileRef[]
}

export type Thread = { root: MessageRecord; draftFiles: FileRef[]; /** Replies the person has not read. */ unread: number }

/** What a list beside messages needs to name their conversation. */
export type ConversationRef = Pick<ChannelRow, 'id' | 'kind' | 'name' | 'public' | 'archived' | 'people'>

/** A thread the person follows: its message, how many replies it has and the newest of them, oldest first. */
export type ThreadRow = { root: MessageRecord; channel: ConversationRef; replies: number; latest: MessageRecord[]; unread: number }
/** `files`: the attachments of the messages shown, by message; `more`: there are threads beyond these. */
export type Threads = { items: ThreadRow[]; files: Record<string, FileRef[]>; more: boolean }

export type SavedRow = { message: MessageRecord; channel: ConversationRef; savedAt: string }
export type SavedMessages = { items: SavedRow[]; files: Record<string, FileRef[]>; more: boolean }

/** Where a person's draft for a conversation or thread is kept. */
export const draftKeyOf = (channel: string, thread?: string | null) => (thread ? `thread:${thread}` : channel)

export type BrowseRow = { id: string; name: string; topic: string; purpose: string; members: number; joined: boolean; archived: boolean; lastMessageAt: string | null }

export type MessageRecord = {
  id: string
  createdAt: string
  updatedAt: string
  version: number
  channel: string
  /** Webhook messages have a bot name and no human author. */
  author?: string
  text?: string | null
  kind: 'message' | 'system' | 'meeting'
  event?: unknown
  parent?: string | null
  lastReplyAt?: string | null
  repliers?: string[] | null
  followers?: string[] | null
  reactions?: Record<string, string[]> | null
  hasFiles?: boolean | null
  mentions?: string[] | null
  everyone?: boolean | null
  /** With `everyone`: only `@here`, for the members online when it was sent. */
  here?: boolean | null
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
  from?: string | null
  fromSlack?: string | null
  slackReactions?: Record<string, string[]> | null
  ts?: string | null
  app?: string | null
  blocks?: SlackBlocks | null
}

// Older integrations stored their installer in author. Only people who wrote the message count.
export const authorIds = (m: Pick<MessageRecord, 'author' | 'bot' | 'from'>): string[] =>
  m.author && !m.bot && !m.from ? [m.author] : []

/** Block Kit blocks as a Slack app sent them; the client draws the kinds it knows. */
export type SlackBlocks = Record<string, unknown>[]

export type SlackCommand = { command: string; url: string; description: string; usageHint: string }

/** A Slack app as people of the workspace see it; its secret and token stay with the app. */
export type SlackAppRow = {
  id: string
  name: string
  description: string
  color: string
  botUser: string
  commands: SlackCommand[]
}

/** A Slack app as workspace admins manage it. */
export type SlackAppAdmin = SlackAppRow & {
  appId: string
  botId: string
  scopes: string[]
  events: string[]
  eventsUrl: string
  interactivityUrl: string
  origins: { origin: string; status: string }[]
  verifiedAt: string | null
  disabled: boolean
  openbase: boolean
  channels: number
  /** Why the last event did not arrive, until one arrives again. */
  problem: string | null
  problemAt: string | null
  /** Events still on their way, retries included. */
  pending: number
}

export type OpenbaseAppRequest = { id: string; name: string; scopes: string[] }

/** What the admin decided for someone of an export without an account here. */
export type ImportDecision = 'keep' | 'drop'

/**
 * Someone in an export and who they are in the workspace: matched by e-mail
 * address, chosen by the admin, or nobody. `messages` and `conversations`
 * say what they wrote; someone without an account who wrote messages needs a
 * `decision` before the import starts.
 */
export type ImportPerson = {
  key: string
  name: string
  email: string | null
  bot: boolean
  person: string | null
  messages: number
  conversations: string[]
  decision: ImportDecision | null
}

/** Kept on the import from the moment the export is read, so the view does not read the export again. */
export type ImportPeopleSummary = Omit<ImportPerson, 'person' | 'decision'>[]

/** Where someone kept under their Slack name was a member and which messages they reacted to. */
export type ImportWaiting = { channels: string[]; reactions: string[] }

export type ImportReport = { channels: number; direct: number; members: number; messages: number; files: number; skipped: number; dropped: number }

/**
 * Files the export names only with an address at Slack: how many, how many
 * are still to fetch, attached or failed, and whether a workspace admin
 * approved the address for the app.
 */
export type ImportFiles = {
  origin: string
  links: number
  waiting: number
  done: number
  failed: number
  approval: 'none' | 'pending' | 'approved' | 'rejected'
}

/** What an export holds and how far the import is; the admin checks the people before starting it. */
export type ImportView = {
  files: ImportFiles
  id: string
  name: string
  status: 'ready' | 'running' | 'done'
  people: ImportPerson[]
  /** People without an account who wrote messages and have no decision yet; the import waits for them. */
  undecided: number
  conversations: { public: number; private: number; direct: number }
  step: number
  total: number
  report: ImportReport
}

/** People of an export without an account who wrote messages, need a decision, and have none. */
export function undecidedPeople(people: ImportPerson[]): ImportPerson[] {
  return people.filter((p) => !p.bot && !p.person && p.messages > 0 && !p.decision)
}

/** Without a setting of their own, people hear about every message of a direct message and about mentions in channels. */
export const defaultNotify = (kind: 'channel' | 'direct'): Notify => (kind === 'direct' ? 'all' : 'mentions')

/** What the messages on screen show beyond their own record: their files and how many replies their thread has. */
export type Extras = { files: Record<string, FileRef[]>; replies: Record<string, number> }

export type Posted = { id: string; channel: string; parent: string | null }

/** `meeting`: the meeting@1 reference, for programs that join the call themselves. */
export type Meeting = { message: string; meeting: string; joinUrl: string; guestUrl: string | null }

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
const EVERYONE = /(^|[\s(])@(channel|here|everyone)(?=$|[\s.,;:!?)])/giu
const SLACK_EVERYONE = /<!(channel|here|everyone)>/g

/** Whom a message addresses besides the people named: every member (`@channel`, `@everyone`), or only those online (`@here` alone). */
export type Reach = { everyone: boolean; here: boolean }

function reachOf(words: string[]): Reach {
  const said = words.map((w) => w.toLowerCase())
  return { everyone: said.length > 0, here: said.length > 0 && said.every((w) => w === 'here') }
}

/** The same in Slack's `<!channel>`, `<!here>` and `<!everyone>`. */
export function slackReach(raw: string): Reach {
  return reachOf([...raw.matchAll(SLACK_EVERYONE)].map((m) => m[1]!))
}

/** The message fields for `reach`; only a channel has members to address. */
export function reachFields(reach: Reach, channel: boolean): { everyone?: true; here?: true } {
  return reach.everyone && channel ? { everyone: true, ...(reach.here ? { here: true } : {}) } : {}
}

export function mentionsIn(text: string): { people: string[] } & Reach {
  const people = new Set<string>()
  for (const m of text.matchAll(MENTION)) if (m[1]) people.add(m[1])
  return { people: [...people], ...reachOf([...text.matchAll(EVERYONE)].map((m) => m[2]!)) }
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

/** A webhook on the page of all of them; `channelName` is null when its channel is not shared with the reader. */
export type WebhookRow = HookRow & { channel: string; channelName: string | null; removable: boolean }
/** `channels`: where the person may connect another one. */
export type Webhooks = { items: WebhookRow[]; channels: { id: string; name: string }[] }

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

/** Slack's names for emoji, the ones people use most first; the native apps' engine reads the same table. */
const SHORTCODES: Record<string, string> = Object.fromEntries(EMOJI_NAMES)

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
export function webhookText(payload: unknown): { text: string } & Reach {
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
  return { text, ...slackReach(JSON.stringify([p.text, p.blocks, p.attachments])) }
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

/** Slack's name for an emoji, e.g. `+1` for 👍; a reaction in words or an emoji without a known name is kept as it is. */
export function shortcodeOf(emoji: string): string {
  for (const [name, value] of Object.entries(SHORTCODES)) if (value === emoji) return name
  return emoji
}

/**
 * A message's Markdown as Slack's mrkdwn, for Slack apps: mentions as
 * `<@U…>` (or the name when the person has no Slack id), links as
 * `<url|label>`, bold `*`, italic `_`, strike `~`, and `&`, `<`, `>`
 * escaped as Slack does.
 */
export function toMrkdwn(markdown: string, slackIdOf: (person: string) => string | undefined): string {
  const tokens: string[] = []
  const keep = (t: string) => `\u0000${tokens.push(t) - 1}\u0000`
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  let out = markdown
    .replace(/@\[([^\]]*)\]\(person:([^)\s]+)\)/g, (_m, name: string, id: string) => {
      const slack = slackIdOf(id)
      return keep(slack ? `<@${slack}>` : `@${esc(name)}`)
    })
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) => keep(`<${url}|${esc(label)}>`))
    .replace(/@(channel|here|everyone)\b/g, (_m, who: string) => keep(`<!${who}>`))
  out = esc(out)
    .replace(/\*\*([^*\n]+)\*\*/g, (_m, t: string) => `\u0001${t}\u0001`)
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/g, '$1_$2_')
    .replace(/\u0001/g, '*')
    .replace(/~~([^~\n]+)~~/g, '~$1~')
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => tokens[Number(i)] ?? '')
}

/** Where a conversation's notifications are grouped, so opening it reads them all. */
export const noticeGroup = (channel: string) => `channel:${channel}`
