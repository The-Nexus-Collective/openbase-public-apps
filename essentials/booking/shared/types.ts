export const LOCALES = ['en', 'de', 'pl', 'nb'] as const
export type Locale = (typeof LOCALES)[number]

export const LOCATIONS = ['video', 'phone', 'place'] as const
export type LocationKind = (typeof LOCATIONS)[number]

export const BOOKING_STATUSES = ['pending', 'confirmed', 'cancelled'] as const
export type BookingStatus = (typeof BOOKING_STATUSES)[number]

export const CANCELLED_BY = ['guest', 'host'] as const
export type CancelledBy = (typeof CANCELLED_BY)[number]

export const MAIL_STATES = ['pending', 'sent', 'failed', 'limit'] as const
export type MailState = (typeof MAIL_STATES)[number]

export const SLOT_STEPS = [5, 10, 15, 20, 30, 60] as const
export type SlotStep = (typeof SLOT_STEPS)[number]

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** Local wall-clock window in the host's time zone (`HH:MM`, `00:00`..`24:00`). */
export type TimeWindow = {
  start: string
  end: string
}

/** Availability windows per weekday (`0` = Sunday .. `6` = Saturday) in the host's time zone. */
export type WeeklyHours = Partial<Record<DayOfWeek, TimeWindow[]>>

export const DEFAULT_WEEKLY_HOURS: WeeklyHours = {
  1: [{ start: '09:00', end: '17:00' }],
  2: [{ start: '09:00', end: '17:00' }],
  3: [{ start: '09:00', end: '17:00' }],
  4: [{ start: '09:00', end: '17:00' }],
  5: [{ start: '09:00', end: '17:00' }],
}

export type QuestionType = 'text' | 'longtext' | 'select' | 'checkbox'

export type Question = {
  id: string
  label: string
  type: QuestionType
  required: boolean
  options?: string[]
}

/** Named alias for stored JSON field typing (`Question[]`). */
export type QuestionList = Question[]

/** Named alias for stored JSON field typing (`string[]`). */
export type CalendarIdList = string[]

export type BookingAnswers = Record<string, string | boolean>

export type PublicHost = {
  name: string
  handle: string
  timeZone: string
}

export type PublicType = {
  acceptsIntake: boolean
  acceptsHostNote: boolean
  reminder: number
  id: string
  slug: string
  title: string
  description: string | null
  duration: number
  location: LocationKind
  place: string | null
  questions: Question[]
  color: string | null
  notice: number
  horizon: number
}

export type PublicBooking = {
  id: string
  eventTitle: string
  handle: string
  slug: string
  hostName: string
  start: string
  end: string
  duration: number
  timeZone: string
  guestName: string
  guestTimeZone: string
  locale: Locale
  location: LocationKind
  place: string | null
  meetingUrl: string | null
  status: BookingStatus
  cancelledBy: CancelledBy | null
  canChange: boolean
}

export type SlotDay = {
  date: string
  slots: string[]
}

export type SlotsResult = {
  timeZone: string
  days: SlotDay[]
}

export type PageResult = {
  host: PublicHost
  types: PublicType[]
  type?: PublicType
}

export type BookResult = {
  token: string
  booking: PublicBooking
}

export type CancelResult = {
  status: 'cancelled'
  booking: PublicBooking
}

export type RescheduleResult = {
  booking: PublicBooking
}

export type MyCalendarInfo = {
  id: string
  account: string
  accountName: string
  name: string
  color: string | null
  isDefault: boolean
  addresses: string[]
  canSend: boolean
  readOnly: boolean
  /** Subscribed by address (for example a Google calendar's iCal address): it can only count as busy. */
  subscribed: boolean
  lent: 'busy' | 'book' | null
}

export type HostShape = {
  id: string
  owner: string
  handle: string
  name: string
  timeZone: string
  calendar: string | null
  busyCalendars: string[]
  active: boolean
}

export type EventTypeShape = {
  id: string
  host: string
  title: string
  slug: string
  description: string | null
  duration: number
  bufferBefore: number
  bufferAfter: number
  notice: number
  horizon: number
  step: SlotStep
  hours: WeeklyHours
  location: LocationKind
  place: string | null
  questions: Question[]
  reminder: number
  color: string | null
  active: boolean
}

export type PublicAddressResult = {
  url: string | null
}
