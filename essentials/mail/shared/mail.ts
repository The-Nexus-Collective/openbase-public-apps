export type Person = { name: string; address: string }

export type FolderRole = 'inbox' | 'sent' | 'drafts' | 'archive' | 'junk' | 'trash' | 'other'

export type Folder = { id: string; name: string; role: FolderRole; messages: number; unseen: number }

export type Account = {
  connected?: boolean
  id: string
  kind: 'person' | 'shared'
  name: string
  addresses: string[]
  primary: string | null
  canSend: boolean
  folders: Folder[]
}

export type Summary = {
  mailbox: string
  uid: number
  messageId: string | null
  subject: string
  from: Person[]
  to: Person[]
  cc: Person[]
  date: string
  seen: boolean
  flagged: boolean
  answered: boolean
  draft: boolean
  labels: string[]
  hasAttachments: boolean
  size: number
  preview: string
  threadId: string
}

export type Attachment = { index: number; name: string; mediaType: string; size: number }

export type Invitation = {
  uid: string
  method: string
  summary: string
  start: string | null
  end: string | null
  allDay: boolean
  location: string
  organizer: string | null
  calendar: string | null
  partstat: string | null
  cancelled: boolean
}

export type Message = Summary & {
  replyTo: Person[]
  inReplyTo: string | null
  references: string[]
  text: string
  html: string | null
  attachments: Attachment[]
  invitation: Invitation | null
  account: string
}

export type Thread = { subject: string; items: Summary[] }

export type MessagePage = { items: Summary[]; next: number | null; folder: Folder | null; account: string | null }

export const SPECIAL: Record<string, FolderRole> = {
  '\\Sent': 'sent',
  '\\Drafts': 'drafts',
  '\\Archive': 'archive',
  '\\Junk': 'junk',
  '\\Trash': 'trash',
}

export const LABEL_PREFIX = '$'

export function normalizeSubject(subject: string): string {
  let s = subject.trim()
  for (;;) {
    const next = s.replace(/^(re|aw|wg|fw|fwd|sv|vs|odp|pd|antw)\s*(\[\d+\])?\s*:\s*/i, '').trim()
    if (next === s) return s
    s = next
  }
}

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/

export function isAddress(value: string): boolean {
  return ADDRESS.test(value.trim())
}

/** Splits what people type or paste into a recipient field: commas, semicolons, new lines, `Name <a@b>`. */
export function parseRecipients(input: string): { valid: Person[]; invalid: string[] } {
  const valid: Person[] = []
  const invalid: string[] = []
  for (const raw of input.split(/[,;\n]+/)) {
    const part = raw.trim()
    if (!part) continue
    const angle = part.match(/^(.*)<([^>]+)>$/)
    const address = (angle ? angle[2]! : part).trim().toLowerCase()
    const name = angle ? angle[1]!.trim().replace(/^"|"$/g, '') : ''
    if (isAddress(address)) {
      if (!valid.some((p) => p.address === address)) valid.push({ name, address })
    } else invalid.push(part)
  }
  return { valid, invalid }
}

export function formatRecipients(people: Person[]): string {
  return people.map((p) => (p.name ? `${p.name} <${p.address}>` : p.address)).join(', ')
}

export type BookingKind = 'flight' | 'train' | 'bus' | 'boat' | 'hotel' | 'car' | 'restaurant' | 'event'

export type BookingPlace = {
  /** IATA airport code, station code or similar short code. */
  code: string | null
  name: string
  city: string | null
  address: string | null
}

/** One leg, stay or visit a mail confirms, with instants in UTC. */
export type BookingItem = {
  key: string
  kind: BookingKind
  title: string
  start: string
  end: string | null
  /** Wall-clock times where it happens (YYYY-MM-DDTHH:mm), when known. */
  startLocal: string | null
  endLocal: string | null
  allDay: boolean
  from: BookingPlace | null
  to: BookingPlace | null
  place: BookingPlace | null
  provider: string | null
  number: string | null
  confirmation: string | null
  seat: string | null
  travellers: string[]
  manageUrl: string | null
  cancelled: boolean
  /** Whether the person's calendar holds it already. */
  inCalendar: boolean
}

/** `ask`: the mail has no booking markup and the person has not yet said whether AI may read their mail. */
export type Bookings = { items: BookingItem[]; source: 'markup' | 'ai' | 'none'; calendar: string | null; hidden: boolean; ask: boolean }

export type AuthMethod = 'spf' | 'dkim' | 'dmarc'

/** What the receiving server found about the sender: `result` as the server wrote it (`pass`, `fail`, `softfail`, …), `domain` the one it checked. */
export type AuthCheck = { method: AuthMethod; result: string; domain: string | null }

/** The mail as it came: `source` is null when it is too large to show. */
export type Original = { source: string | null; size: number; checks: AuthCheck[] }

const AUTH_DOMAIN: Record<AuthMethod, string[]> = { spf: ['smtp.mailfrom', 'envelope-from'], dkim: ['header.d', 'header.i'], dmarc: ['header.from'] }

/**
 * SPF, DKIM and DMARC from the topmost `Authentication-Results` header,
 * the one the receiving server put on top (RFC 8601); copies further down
 * come from whoever handled the mail before and prove nothing.
 */
export function authChecks(source: string): AuthCheck[] {
  const field = topHeader(source, 'authentication-results')
  if (!field) return []
  const found: { method: string; result: string; props: string }[] = []
  for (const part of field.replace(/\([^()]*\)/g, ' ').split(';').slice(1)) {
    const m = /^\s*([a-z][\w-]*)\s*=\s*([a-z]+)(?=\s|$)(.*)$/i.exec(part)
    if (m) found.push({ method: m[1]!.toLowerCase(), result: m[2]!.toLowerCase(), props: m[3]! })
    else if (found.length) found[found.length - 1]!.props += ` ${part}`
  }
  const out: AuthCheck[] = []
  for (const { method, result, props } of found) {
    if (!(method in AUTH_DOMAIN) || out.some((c) => c.method === method)) continue
    const values = new Map([...props.matchAll(/([\w.-]+)\s*=\s*"?([^\s";]+)"?/g)].map((p) => [p[1]!.toLowerCase(), p[2]!]))
    const domain = AUTH_DOMAIN[method as AuthMethod].map((k) => values.get(k)).find(Boolean) ?? null
    out.push({ method: method as AuthMethod, result, domain: domain ? domain.replace(/^.*@/, '').toLowerCase() : null })
  }
  return out
}

/** The first header of that name in a mail's source, its folded lines joined. */
function topHeader(source: string, name: string): string | undefined {
  const end = source.search(/\r?\n\r?\n/)
  const head = (end === -1 ? source : source.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ')
  return new RegExp(`^${name}:(.*)$`, 'im').exec(head)?.[1]
}

/** The addresses of one header in a mail's source, such as the Bcc only a saved draft keeps. */
export function headerAddresses(source: string, name: string): string[] {
  const value = (topHeader(source, name) ?? '').replace(/"(?:[^"\\]|\\.)*"|\([^()]*\)/g, ' ')
  return [...value.matchAll(/[^\s<>,;:"()]+@[^\s<>,;:"()]+/g)].map((m) => m[0].toLowerCase())
}
