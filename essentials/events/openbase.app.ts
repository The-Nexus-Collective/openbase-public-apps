import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import type { GuestFields, GuestViews } from './shared/guest-list'
import type { Translation } from './shared/languages'
import type { RegistrationLinks } from './shared/variants'
import type { Answers, FormSpec, PageDoc } from './shared/doc'

export const LOCALES = ['en', 'de', 'pl', 'nb'] as const
export const RESERVATION_STATUSES = ['confirmed', 'waitlisted', 'cancelled', 'declined'] as const
export const MAIL_STATES = ['pending', 'sent', 'not_set_up', 'suppressed', 'limit', 'failed'] as const
export const MODELS = ['anthropic/claude-sonnet-5.6'] as const
export const IMAGE_MODEL = 'google/gemini-3.1-flash-image'

/** Workspace-wide settings of the app: one record, kept under the key `site`. */
export const settings = defineCollection({
  label: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['members', 'app'], write: ['role:organizer', 'admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['site'], { required: true, label: 'Scope' }),
    siteUrl: f.string({ maxLength: 300, label: 'Public address', description: 'Where visitors open the event pages, e.g. https://events.example.com; links in mails point here.' }),
    fromAddress: f.string({ maxLength: 254, label: 'Send from', description: 'Address of the shared mailbox mails to guests go out from, when the app reaches more than one.' }),
    notify: f.people({ label: 'Tell about new reservations' }),
    senders: f.text({ maxLength: 4_000, label: 'Shared mailboxes the app sends from', description: 'Written by the app when it checks, one mailbox per line as "name: address, address"; only the app sees which mailboxes it is a member of.' }),
    checkedAt: f.datetime({ label: 'Mailboxes checked', description: 'Empty while a check is due.' }),
  },
})

/**
 * An event. `page` is what visitors see once it is published: the page the
 * designer agent made and an organizer put live. Drafts stay in `designs`.
 */
export const events = defineCollection({
  label: 'Events', titles: { de: 'Veranstaltungen', pl: 'Wydarzenia', nb: 'Arrangementer' },
  classification: 'internal',
  writes: 'direct',
  opens: '/events/:id',
  access: { read: ['visitors:published', 'members', 'app', 'rel:eventTeams.viewers', 'rel:eventTeams.managers'], write: ['role:organizer', 'admin', 'app', 'rel:eventTeams.managers'] },
  unique: [['slug']],
  fields: {
    title: f.string({ required: true, maxLength: 160, search: true, label: 'Title' }),
    slug: f.string({ required: true, maxLength: 80, label: 'Address', description: 'Lowercase letters, digits and hyphens; the page lives at /e/<address>.' }),
    tagline: f.string({ maxLength: 200, label: 'Tagline' }),
    summary: f.text({ maxLength: 2_000, search: true, label: 'Summary', description: 'One or two sentences for search engines, link previews and the event list.' }),
    startsAt: f.datetime({ required: true, label: 'Starts' }),
    endsAt: f.datetime({ label: 'Ends' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone', description: 'IANA name such as Europe/Berlin; times on the page and in mails are shown in it.' }),
    venue: f.string({ maxLength: 160, label: 'Venue' }),
    address: f.text({ maxLength: 500, label: 'Address of the venue' }),
    onlineUrl: f.string({ maxLength: 500, label: 'Online link', description: 'Sent to confirmed guests only, never shown on the page.' }),
    published: f.boolean({ label: 'Published' }),
    registration: f.enum(['open', 'closed'], { required: true, label: 'Registration' }),
    registrationMode: f.enum(['simple', 'ticket'], { label: 'Registration mode' }),
    waitlist: f.boolean({ label: 'Waiting list when full' }),
    maxSeats: f.number({ integer: true, min: 1, max: 10, label: 'Seats per reservation' }),
    language: f.enum(LOCALES, { required: true, label: 'Language of the page' }),
    translationStatus: f.enum(['queued', 'working', 'ready', 'failed', 'limit'], { label: 'Translation status', access: { write: ['admin', 'role:organizer', 'app'] } }),
    translations: f.json<{ from: string; rows: Translation[] }>({
      label: 'Page translations',
      access: { read: ['admin', 'role:organizer', 'app'], write: ['admin', 'role:organizer', 'app'] },
    }),
    registrationForm: f.json<FormSpec>({ label: 'All registration variants', access: { read: ['admin', 'role:organizer', 'app'], write: ['admin', 'role:organizer', 'app'] } }),
    registrationLinks: f.json<RegistrationLinks>({ label: 'Registration access', access: { read: ['admin', 'role:organizer', 'app'], write: ['admin', 'role:organizer', 'app'] } }),
    page: f.json<PageDoc>({ label: 'Live page', access: { write: ['admin', 'role:organizer', 'app'] } }),
    pageVersion: f.number({ integer: true, min: 0, label: 'Live version', access: { write: ['admin', 'role:organizer', 'app'] } }),
    seoTitle: f.string({ maxLength: 70, label: 'Title for search engines' }),
    seoDescription: f.string({ maxLength: 170, label: 'Description for search engines' }),
    socialImage: f.file({ accept: ['image/jpeg', 'image/png', 'image/webp'], maxSizeMb: 5, label: 'Image for link previews' }),
    organizer: f.string({ maxLength: 160, label: 'Organized by' }),
    contactEmail: f.string({ maxLength: 254, label: 'Contact address' }),
    privacyUrl: f.string({ maxLength: 500, label: 'Privacy notice' }),
  },
})

/**
 * One turn with the designer agent: what the organizer asked for, what the
 * agent answered and the page it made. `working` until the agent is done.
 */
export const designs = defineCollection({
  label: 'Page versions', titles: { de: 'Seitenversionen', pl: 'Wersje stron', nb: 'Sideversjoner' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['role:organizer', 'admin', 'app'], write: ['role:organizer', 'admin', 'app'] },
  unique: [['event', 'number']],
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    number: f.number({ required: true, integer: true, min: 1, label: 'Version' }),
    instruction: f.text({ required: true, maxLength: 4_000, label: 'Asked for' }),
    focus: f.string({ maxLength: 300, label: 'Pointed at', description: 'The element of the page the organizer pointed at, if any.' }),
    status: f.enum(['working', 'ready', 'failed'], { required: true, label: 'Status' }),
    reply: f.text({ maxLength: 4_000, label: 'Answer' }),
    doc: f.json<PageDoc>({ label: 'Page' }),
    changes: f.text({ maxLength: 2_000, label: 'Changes to the event', description: 'Details and tickets the agent changed, as it told the organizer.' }),
    error: f.string({ maxLength: 300, label: 'Error' }),
    costCents: f.number({ min: 0, label: 'Cost (cents)' }),
  },
})

/**
 * The element of an event's page an organizer points at in the editor's
 * preview, one per organizer and event. Their next request to the designer,
 * made with their assistant, aims at it.
 */
export const pointers = defineCollection({
  label: 'Pointed at', titles: { de: 'Verweise', pl: 'Wskazania', nb: 'Pekt på' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['event', 'person']],
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    person: f.person({ required: true, label: 'Organizer' }),
    focus: f.string({ required: true, maxLength: 300, label: 'Element', description: 'Path of the element in the page, e.g. 0.2.1.' }),
    text: f.string({ maxLength: 120, label: 'What it says', description: 'The beginning of the element\'s text, for people.' }),
  },
})

/** Pictures an event's page may show: uploaded by organizers or made by the agent. Readable with the event. */
export const assets = defineCollection({
  label: 'Pictures', titles: { de: 'Bilder', pl: 'Obrazy', nb: 'Bilder' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['app'], write: ['app'], inherit: ['event'] },
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    file: f.file({ required: true, accept: ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'], maxSizeMb: 10, label: 'Picture' }),
    note: f.string({ maxLength: 300, label: 'What it shows', description: 'Tells the designer agent what the picture is, e.g. "logo" or "the venue at night".' }),
    source: f.enum(['upload', 'generated'], { required: true, label: 'Source' }),
  },
})

/**
 * What guests can reserve, with its seats. `lastBookedAt` changes with every
 * reservation, so two reservations for the last seat cannot both commit.
 */
export const ticketTypes = defineCollection({
  label: 'Tickets', titles: { de: 'Tickets', pl: 'Bilety', nb: 'Billetter' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['app'], write: ['app'], inherit: ['event'] },
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    position: f.number({ required: true, min: 0, label: 'Position' }),
    name: f.string({ required: true, maxLength: 80, label: 'Name' }),
    description: f.string({ maxLength: 300, label: 'Description' }),
    price: f.string({ maxLength: 60, label: 'Price', description: 'Shown as written, e.g. "Free" or "€25 at the door"; the app takes no payments.' }),
    capacity: f.number({ required: true, integer: true, min: 0, max: 100_000, label: 'Seats' }),
    salesEnd: f.datetime({ label: 'Reservations until' }),
    hidden: f.boolean({ label: 'Hidden' }),
    lastBookedAt: f.datetime({ label: 'Last reservation' }),
  },
})

/** The public event cannot be the parent of private guest data. Its team is the access boundary for bookings. */
export const eventTeams = defineCollection({
  label: 'Event teams', titles: { de: 'Veranstaltungsteams', pl: 'Zespoły wydarzeń', nb: 'Arrangementsteam' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:organizer', 'admin', 'app', 'field:viewers', 'field:managers'], write: ['role:organizer', 'admin', 'app', 'field:managers'] },
  unique: [['event']],
  removed: ['editForm'],
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    viewers: f.people({ label: 'Viewers' }),
    managers: f.people({ label: 'Managers' }),
    guestFields: f.json<GuestFields>({ label: 'Guest list fields', access: { write: ['admin', 'role:organizer', 'app'] } }),
    invitationEmails: f.json<Record<string, string>>({
      label: 'Invitation addresses',
      access: { read: ['admin', 'role:organizer', 'app'], write: ['admin', 'role:organizer', 'app'] },
    }),
  },
})

export const guestViews = defineCollection({
  label: 'Guest list views', titles: { de: 'Gästelistenansichten', pl: 'Widoki listy gości', nb: 'Gjestelistevisninger' },
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'event']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    event: f.ref('events', { required: true, label: 'Event' }),
    preferences: f.json<GuestViews>({ required: true, label: 'Column layouts' }),
  },
})

export const reservations = defineCollection({
  label: 'Reservations', titles: { de: 'Reservierungen', pl: 'Rezerwacje', nb: 'Reservasjoner' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:organizer', 'admin', 'app'], write: ['role:organizer', 'admin', 'app'], sensitive: ['app'], inherit: ['team'] },
  unique: [['event', 'email'], ['code']],
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    team: f.ref('eventTeams', { label: 'Event team' }),
    ticketType: f.ref('ticketTypes', { required: true, label: 'Ticket' }),
    firstName: f.string({ maxLength: 60, label: 'First name' }),
    lastName: f.string({ maxLength: 59, label: 'Last name' }),
    variantId: f.string({ maxLength: 32, label: 'Registration variant ID' }),
    variantLabel: f.string({ maxLength: 60, label: 'Registration variant' }),
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name' }),
    email: f.string({ maxLength: 254, search: true, label: 'Email' }),
    seats: f.number({ required: true, integer: true, min: 0, max: 10, label: 'Seats' }),
    status: f.enum(RESERVATION_STATUSES, { required: true, label: 'Status' }),
    code: f.string({ required: true, maxLength: 16, search: true, label: 'Code' }),
    token: f.string({ required: true, maxLength: 64, sensitive: 'personal', label: 'Link token' }),
    answers: f.json<Answers>({ label: 'Answers', description: 'What the guest answered to the questions of the page.' }),
    locale: f.enum(LOCALES, { required: true, label: 'Language' }),
    checkedInAt: f.datetime({ label: 'Checked in' }),
    cancelledAt: f.datetime({ label: 'Cancelled' }),
    cancelledBy: f.enum(['guest', 'organizer'], { label: 'Cancelled by' }),
    resentAt: f.datetime({ label: 'Confirmation sent again' }),
    mailedKey: f.string({ maxLength: 80, label: 'Last mail' }),
    mailState: f.enum(MAIL_STATES, { label: 'Mail' }),
    remindedFor: f.datetime({ label: 'Reminded for' }),
  },
})

/** Guest lists exported as CSV, for organizers. */
export const exports = defineCollection({
  label: 'Exports', titles: { de: 'Exporte', pl: 'Eksporty', nb: 'Eksporter' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'requestedBy', read: ['owner', 'admin'], write: ['owner', 'admin', 'app'] },
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    file: f.file({ accept: ['text/csv'], label: 'File' }),
    requestedBy: f.person({ label: 'Requested by' }),
  },
})

export const registrationProofs = defineCollection({
  label: 'Registration verification', titles: { de: 'Anmeldebestätigung', pl: 'Weryfikacja rejestracji', nb: 'Bekreftelse av påmelding' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'] },
  unique: [['event', 'entry', 'email']],
  fields: {
    event: f.ref('events', { required: true, label: 'Event' }),
    entry: f.string({ required: true, maxLength: 64, label: 'Registration link' }),
    email: f.string({ required: true, maxLength: 254, label: 'Email' }),
    code: f.string({ required: true, maxLength: 20, label: 'Verification code' }),
    expires: f.datetime({ required: true, label: 'Valid until' }),
    language: f.enum(LOCALES, { required: true, label: 'Language' }),
  },
})

export default defineApp({
  name: 'OpenEvents',
  description: 'Event pages a designer agent builds from what you tell your assistant, reservations with waiting lists, and the mails guests get.',
  subtitle: 'Event pages and reservations',
  icon: 'calendar',
  color: 'pink',
  category: 'communication',
  roles: {
    organizer: { label: 'Organizer', titles: { de: 'Organisation', pl: 'Organizator', nb: 'Arrangør' }, description: 'Creates events, has their pages designed and manages the guests', descriptions: { de: 'Legt Veranstaltungen an, lässt ihre Seiten gestalten und verwaltet die Gäste.', pl: 'Tworzy wydarzenia, zleca projektowanie ich stron i zarządza gośćmi.', nb: 'Oppretter arrangementer, får sidene deres utformet og styrer gjestene.' }, default: 'admin' },
  },
  collections: { settings, events, designs, pointers, assets, ticketTypes, eventTeams, guestViews, reservations, registrationProofs, exports },
  widgets: {
    design: { title: 'Page version', description: 'A version of an event page the designer is making or made: its state, answer and a way to open it.' },
  },
  services: ['ai', 'mailboxes'],
  models: [...MODELS, IMAGE_MODEL],
  site: { sitemaps: ['sitemap.xml'], disallow: ['/r/', '/i/'] },
})
