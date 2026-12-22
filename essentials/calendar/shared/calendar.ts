export type PartStat = 'ACCEPTED' | 'DECLINED' | 'TENTATIVE' | 'NEEDS-ACTION'

export type CalendarSummary = {
  id: string
  name: string
  account: string
  accountName: string
  color: string | null
  description: string | null
  isDefault: boolean
  addresses: string[]
  canSend: boolean
  /** The person's own account, not a shared one. */
  own: boolean
  /** Shared for reading only, or subscribed: no events can be written into it. */
  readOnly: boolean
  /** Subscribed by address: when the copy was last fetched and why the last fetch failed. */
  subscription: { refreshedAt: string | null; error: string | null } | null
}

export type Guest = {
  address: string
  name: string
  partstat: PartStat
  optional: boolean
  room: boolean
}

export type Conference = { url: string; label: string }

/** A room this app opened itself, when no app of the workspace keeps meetings (meeting@1). */
export const VIDEO_LABEL = 'Video-Meeting'
/** The member link of a meeting from the app keeping meeting@1; the same label Meet writes when it plans a meeting itself. */
export const MEET_LABEL = 'OpenBase.one Meet'
const GUEST_LINK = /^https:\/\/[^/]+\/meet\/g\/[^/?#]+/i

/** The links the app put on an event for its video meeting: its own room, or the meeting and its guest link from the meetings app. */
export function isOwnVideo(c: Conference): boolean {
  return c.label === VIDEO_LABEL || c.label === MEET_LABEL || GUEST_LINK.test(c.url)
}

/** One occurrence as the screens draw it. */
export type Occurrence = {
  /** Unique per occurrence: calendar, uid and recurrence id. */
  key: string
  calendar: string
  uid: string
  etag: string
  recurrenceId: string | null
  start: string
  end: string
  allDay: boolean
  title: string
  location: string
  description: string
  cancelled: boolean
  transparent: boolean
  recurring: boolean
  organizer: string | null
  /** The person organizes it (or nobody does): they may change it. */
  editable: boolean
  /** Their answer when they are invited, otherwise null. */
  response: PartStat | null
  guests: Guest[]
  conferences: Conference[]
  /** The OpenBase.one video meeting of the event, when the person may read it. The link itself opens in the browser. */
  call: string | null
}

export type Holiday = { date: string; name: string }

export type EventsPage = { items: Occurrence[]; holidays: Holiday[]; from: string; to: string }

export type Repeat = {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number
  /** Weekdays as iCalendar codes, e.g. `MO`; for monthly with `setpos`, the one weekday. */
  byDay: string[]
  /** Monthly on the n-th weekday (-1: last); null: on the day of the month. */
  setpos: number | null
  until: string | null
  count: number | null
}

/** What the editor needs beyond an occurrence: the series rule and the person's reminders. */
export type EventDetail = {
  calendar: string
  uid: string
  etag: string
  recurring: boolean
  repeat: Repeat | null
  rrule: string | null
  reminders: number[]
  /** Start of the whole series, for "all events". */
  seriesStart: string
  seriesEnd: string
  timeZone: string | null
  organizer: string | null
  organizerName: string
  sequence: number
}

export type Scope = 'one' | 'following' | 'all'

export type EventInput = {
  title?: string
  start?: string
  end?: string
  allDay?: boolean
  location?: string
  description?: string
  transparent?: boolean
  guests?: { address: string; name?: string; optional?: boolean }[]
  /** null removes the rule. */
  rrule?: string | null
  /** Minutes before the start; empty for none. */
  reminders?: number[]
  video?: boolean
  /** The person moved the event to this IANA zone; a whole series then keeps its clock time there. */
  timeZone?: string
}

export type Suggestion = { name: string; address: string; source: 'directory' | 'contacts' }

export type Busy = { start: string; end: string }

export const MAX_REMINDER_MINUTES = 40_320

/** Google's event colours, used for calendars without a colour of their own. */
export const PALETTE = ['#039be5', '#7986cb', '#33b679', '#8e24aa', '#e67c73', '#f6bf26', '#f4511e', '#0b8043', '#3f51b5', '#d50000', '#616161'] as const

export const occurrenceKey = (calendar: string, uid: string, recurrenceId: string | null) => `${calendar}|${uid}|${recurrenceId ?? ''}`
