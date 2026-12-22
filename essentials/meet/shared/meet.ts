export type Role = 'host' | 'cohost' | 'member'

export type RoomRow = {
  id: string
  title: string
  code: string
  role: Role
  host: string
  start: string | null
  end: string | null
  lastUsed: string | null
  createdAt: string
  live: boolean
  inCall: number
  hasRecording: boolean
  recordedAt?: string | null
  recordingSize?: number | null
  /** The address people open: the public page when guests may join. */
  link: string
}

export type Upcoming = {
  key: string
  title: string
  start: string
  end: string
  allDay: boolean
  /** A meeting of this app: opens inside it. */
  room: string | null
  /** The code of a meeting of this app the person has not joined yet. */
  code: string | null
  /** Another video link of the event, opened outside. */
  url: string | null
  /**
   * The event's link is a guest link of a meeting the Calendar app added to it: Calendar holds
   * it, and the person joins through it as themselves, here, instead of as a guest through the
   * link. A meeting of Meet known only by its guest link has none; Meet's apps enter it by `url`.
   */
  calendarCall: { calendar: string; uid: string } | null
  label: string | null
  attendees: number
}

export type Person = { id: string; name: string }

export type InCall = { identity: string; kind: 'member' | 'guest' | 'phone'; id: string | null; name: string; role: 'moderator' | 'participant'; joinedAt: string; microphone: boolean; camera: boolean; screen: boolean; hand: boolean }

export type CaptureTranscriptStatus = 'none' | 'recording' | 'processing' | 'done' | 'failed' | 'skipped'

export type CaptureSummary = {
  id: string
  session: string
  startedAt: string
  endedAt: string | null
  transcriptStatus: CaptureTranscriptStatus
  partial: boolean
}

export type TranscriberApp = {
  id: string
  name: string
  asks: boolean
  allowed: boolean
}

export type Transcribers = {
  items: TranscriberApp[]
  soundDays: number
}

export type CaptureSettings = Transcribers

export const SOUND_RETENTION_DAYS = [0, 7, 30, 90, 365] as const

export type RoomDetail = {
  id: string
  title: string
  code: string
  role: Role
  canEdit: boolean
  moderator: boolean
  host: Person
  cohosts: Person[]
  members: Person[]
  requests: { id: string; person: Person; status: 'pending' | 'declined'; since: string }[]
  access: 'workspace' | 'invited'
  lobby: boolean
  guests: boolean
  recordable: boolean
  start: string | null
  end: string | null
  calendar: string | null
  uid: string | null
  notes: string
  link: string
  guestUrl: string | null
  guestExpires: string | null
  live: boolean
  inCall: InCall[]
  recordingNow: boolean
  dialIn: { numbers: string[]; pin: string } | null
  recording: { file: { id: string; name: string; size: number; contentType: string }; at: string | null } | null
  captures: CaptureSummary[]
  isAdmin: boolean
  addons: boolean
}

export type SessionRow = { id: string; startedAt: string; endedAt: string | null; peak: number; people: { personId: string | null; kind: 'member' | 'guest' | 'phone'; name: string; joinedAt: string; leftAt: string | null }[] }

export type Enter = { state: 'ready'; id: string } | { state: 'waiting' } | { state: 'declined' } | { state: 'asking' }

/** meeting@1 join: `ready` names the room whose call the person joins. */
export type Joined = { id: string; state: 'ready'; collection: 'rooms'; record: string } | { id: string; state: 'waiting' | 'declined' | 'asking' }

export type Attendee = { address: string; name?: string }

export type Suggestion = { name: string; address: string; source: 'directory' | 'contacts' }

export type CalendarChoice = { id: string; name: string; accountName: string; canSend: boolean; own: boolean; isDefault: boolean }

const LETTERS = 'abcdefghijkmnopqrstuvwxyz'

/** A code like Google Meet's: three groups of letters, easy to read out and to type. */
export function newCode(random: (n: number) => Uint8Array): string {
  const bytes = random(10)
  const chars = Array.from(bytes, (b) => LETTERS[b % LETTERS.length]!)
  return `${chars.slice(0, 3).join('')}-${chars.slice(3, 7).join('')}-${chars.slice(7, 10).join('')}`
}

export const CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/

/** Finds a meeting code in what someone typed or pasted: the code itself, without dashes, or a link to the meeting. */
export function codeFrom(text: string): string | null {
  const s = text.trim().toLowerCase()
  const inLink = s.match(/\/j\/([a-z]{3}-?[a-z]{4}-?[a-z]{3})(?:[/?#]|$)/)
  const raw = inLink ? inLink[1]! : s.replace(/\s+/g, '')
  const letters = raw.replace(/-/g, '')
  if (!/^[a-z]{10}$/.test(letters)) return null
  return `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7)}`
}

/** A public meeting page (`/meet/g/…`). It opens in the browser and does not need an account. */
export function guestUrlFrom(text: string): string | null {
  const m = text.trim().match(/https?:\/\/[^/\s]+\/meet\/g\/[A-Za-z0-9_-]{20,100}/i)
  return m ? m[0] : null
}

export const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

export const MAX_ATTENDEES = 100
export const GUEST_LINK_DAYS = 90
