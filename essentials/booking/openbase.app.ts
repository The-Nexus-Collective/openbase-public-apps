import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { bookingContract } from './contract'
import {
  BOOKING_STATUSES,
  CANCELLED_BY,
  LOCALES,
  LOCATIONS,
  MAIL_STATES,
  type BookingAnswers,
  type CalendarIdList,
  type QuestionList,
  type WeeklyHours,
} from './shared/types'

export { BOOKING_STATUSES, CANCELLED_BY, LOCALES, LOCATIONS, MAIL_STATES }

/** Workspace-wide booking settings: one record under scope `site`. */
export const settings = defineCollection({
  label: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['site'] as const, { required: true, label: 'Scope' }),
    siteUrl: f.string({
      maxLength: 300,
      label: 'Public address',
      description: 'Base URL where visitors open booking pages, e.g. https://booking.example.com; links in mails and calendar invitations point here.',
    }),
  },
})

/** One booking profile per workspace member who offers public booking pages. */
export const hosts = defineCollection({
  label: 'Hosts', titles: { de: 'Gastgeber:innen', pl: 'Gospodarze', nb: 'Verter' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'owner', read: ['members', 'app'], write: ['owner', 'admin', 'app'] },
  unique: [['owner'], ['handle']],
  fields: {
    owner: f.person({ required: true, label: 'Owner' }),
    handle: f.string({
      required: true,
      maxLength: 40,
      label: 'Handle',
      description: 'Lowercase letters, digits and hyphens (3 to 40 characters); the public page lives at /b/<handle>.',
    }),
    name: f.string({ required: true, maxLength: 120, label: 'Display name' }),
    timeZone: f.string({ required: true, maxLength: 80, label: 'Time zone', description: 'IANA time zone such as Europe/Berlin.' }),
    calendar: f.string({ maxLength: 64, label: 'Target calendar', description: 'UUID of the calendar lent to this app at book level.' }),
    busyCalendars: f.json<CalendarIdList>({
      label: 'Busy calendars',
      description: 'UUIDs of additional calendars lent at busy level whose events block slots.',
    }),
    active: f.boolean({ label: 'Active' }),
  },
})

/** A bookable meeting type belonging to a host. */
export const eventTypes = defineCollection({
  label: 'Event types', titles: { de: 'Terminarten', pl: 'Rodzaje spotkań', nb: 'Avtaletyper' },
  classification: 'internal',
  writes: 'actions',
  opens: '/types/:id',
  // Active types are readable by visitors so websites that ask for booking@1
  // can list them; personal booking records stay closed.
  access: { read: ['visitors:active', 'members', 'app'], write: ['writers:host', 'admin', 'app'] },
  unique: [['host', 'slug']],
  fields: {
    host: f.ref('hosts', { required: true, label: 'Host' }),
    title: f.string({ required: true, maxLength: 120, search: true, label: 'Title' }),
    slug: f.string({
      required: true,
      maxLength: 60,
      label: 'Slug',
      description: 'Lowercase letters, digits and hyphens; the public page lives at /b/<handle>/<slug>.',
    }),
    description: f.text({ maxLength: 2_000, search: true, label: 'Description' }),
    duration: f.number({ required: true, integer: true, min: 5, max: 480, label: 'Duration (minutes)' }),
    bufferBefore: f.number({ integer: true, min: 0, max: 240, label: 'Buffer before (minutes)' }),
    bufferAfter: f.number({ integer: true, min: 0, max: 240, label: 'Buffer after (minutes)' }),
    notice: f.number({ integer: true, min: 0, max: 43_200, label: 'Minimum notice (minutes)' }),
    horizon: f.number({ integer: true, min: 1, max: 365, label: 'Booking horizon (days)' }),
    step: f.number({ integer: true, min: 5, max: 60, label: 'Slot step (minutes)' }),
    hours: f.json<WeeklyHours>({
      required: true,
      label: 'Weekly hours',
      description: 'Availability windows per weekday (0 = Sunday .. 6 = Saturday) in the host time zone.',
    }),
    location: f.enum(LOCATIONS, { required: true, label: 'Location' }),
    place: f.text({ maxLength: 500, label: 'Place or phone details' }),
    questions: f.json<QuestionList>({
      label: 'Questions',
      description: 'Up to 10 custom questions shown to visitors when booking.',
    }),
    reminder: f.number({ integer: true, min: 0, max: 43_200, label: 'Reminder (minutes before)' }),
    color: f.string({ maxLength: 32, label: 'Color' }),
    active: f.boolean({ label: 'Active' }),
  },
})

/**
 * A guest's booking. Readable only by the host's owner, workspace admins and
 * the app (never visitors or other members). `manageToken` is readable only
 * by the app so confirmation and reminder triggers can include the manage link
 * while `tokenHash` uniquely indexes guest lookups.
 */
export const bookings = defineCollection({
  label: 'Bookings', titles: { de: 'Buchungen', pl: 'Rezerwacje', nb: 'Bestillinger' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['writers:host', 'admin', 'app'], write: ['writers:host', 'admin', 'app'], sensitive: ['app'] },
  unique: [['tokenHash'], ['requestId']],
  fields: {
    eventType: f.ref('eventTypes', { required: true, label: 'Event type' }),
    host: f.ref('hosts', { required: true, label: 'Host' }),
    start: f.datetime({ required: true, label: 'Starts' }),
    end: f.datetime({ required: true, label: 'Ends' }),
    guestName: f.string({ required: true, maxLength: 160, search: true, label: 'Guest name' }),
    guestEmail: f.string({ required: true, maxLength: 254, search: true, label: 'Guest email' }),
    guestTimeZone: f.string({ required: true, maxLength: 80, label: 'Guest time zone' }),
    locale: f.enum(LOCALES, { required: true, label: 'Language' }),
    message: f.text({ maxLength: 2_000, label: 'Message' }),
    answers: f.json<BookingAnswers>({ label: 'Answers' }),
    phone: f.string({ maxLength: 40, label: 'Phone' }),
    status: f.enum(BOOKING_STATUSES, { required: true, label: 'Status' }),
    cancelledBy: f.enum(CANCELLED_BY, { label: 'Cancelled by' }),
    cancelReason: f.text({ maxLength: 1_000, label: 'Cancellation reason' }),
    calendar: f.string({ maxLength: 64, label: 'Calendar' }),
    calendarUid: f.string({ maxLength: 255, label: 'Calendar event UID' }),
    etag: f.string({ maxLength: 200, label: 'Calendar event ETag' }),
    meetingUrl: f.string({ maxLength: 500, label: 'Meeting link' }),
    tokenHash: f.string({ required: true, maxLength: 64, label: 'Manage token hash' }),
    manageToken: f.string({ maxLength: 64, sensitive: 'personal', label: 'Manage token' }),
    requestId: f.string({ required: true, maxLength: 80, label: 'Request id' }),
    intake: f.text({ maxLength: 3000, label: 'Integration details', description: 'Untrusted visitor context for a host integration. Never shared on invitations.' }),
    hostNote: f.text({ maxLength: 1_000, sensitive: 'personal', label: 'Guest details for the host' }),
    rescheduledAt: f.datetime({ label: 'Last rescheduled at' }),
    hostMailState: f.enum(MAIL_STATES, { label: 'Host mail state' }),
    mailState: f.enum(MAIL_STATES, { label: 'Mail state' }),
    mailedKey: f.string({ maxLength: 120, label: 'Last mailed state' }),
    remindedFor: f.datetime({ label: 'Reminded for' }),
  },
})

/**
 * 5-minute UTC cell locks preventing concurrent double bookings across all
 * event types of a host. A booking holds every cell overlapping
 * [start - bufferBefore, end + bufferAfter).
 */
export const holds = defineCollection({
  label: 'Slot holds', titles: { de: 'Vorgemerkte Zeitfenster', pl: 'Wstępnie zajęte terminy', nb: 'Holdte tidspunkter' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['writers:host', 'admin', 'app'], write: ['writers:host', 'admin', 'app'] },
  unique: [['host', 'cell']],
  fields: {
    host: f.ref('hosts', { required: true, label: 'Host' }),
    cell: f.datetime({ required: true, label: 'Cell start (UTC)' }),
    booking: f.ref('bookings', { required: true, label: 'Booking' }),
  },
})

export default defineApp({
  name: 'OpenBase Booking',
  subtitle: 'Public booking pages on your calendar',
  description:
    'Share public booking pages linked to your calendar. Visitors pick a free time without signing in, get a calendar invitation and confirmation mail, and can cancel or reschedule through their link.',
  icon: 'calendar',
  color: 'teal',
  category: 'communication',
  services: ['calendars', 'mailboxes', 'meetings'],
  collections: { settings, hosts, eventTypes, bookings, holds },
  formats: {
    defines: { 'booking@1': bookingContract },
    holds: {
      'booking@1': {
        collection: 'eventTypes',
        fields: {
          title: 'title',
          slug: 'slug',
          description: 'description',
          duration: 'duration',
          location: 'location',
        },
        actions: { slots: 'contractSlots', book: 'contractBook', intakePage: 'intakePage' },
      },
    },
  },
})
