import { defineApp, defineCollection, f } from '@openbase/app-sdk'

export const settings = defineCollection({
  label: 'Mail settings', titles: { de: 'Mail-Einstellungen', pl: 'Ustawienia poczty', nb: 'E-postinnstillinger' },
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    signature: f.text({ maxLength: 4000, label: 'Signature (Markdown)' }),
    undoSeconds: f.number({ min: 0, max: 30, integer: true, label: 'Seconds to undo a send' }),
    density: f.enum(['comfortable', 'compact'] as const, { label: 'List density' }),
    readingPane: f.enum(['split', 'list'] as const, { label: 'Reading layout' }),
    aiBookings: f.boolean({ label: 'Lets AI read the mail they open for bookings; empty until they answered' }),
  },
  removed: ['detectBookings'],
})

export const bookings = defineCollection({
  label: 'Bookings found in mail', titles: { de: 'In E-Mails gefundene Buchungen', pl: 'Rezerwacje znalezione w poczcie', nb: 'Bestillinger funnet i e-post' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'message']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    message: f.string({ required: true, maxLength: 500, label: 'Message-ID of the mail' }),
    source: f.enum(['markup', 'ai', 'none'] as const, { required: true, label: 'Read from' }),
    items: f.json({ label: 'Legs, stays and reservations the mail confirms' }),
    hidden: f.boolean({ label: 'The person said the bookings are wrong' }),
  },
})

export const files = defineCollection({
  label: 'Mail files', titles: { de: 'Mail-Dateien', pl: 'Pliki poczty', nb: 'E-postfiler' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    file: f.file({ label: 'File' }),
    name: f.string({ maxLength: 300, label: 'File name' }),
    messageId: f.string({ maxLength: 500, label: 'Message-ID of the mail it came with' }),
    part: f.number({ integer: true, min: 0, label: 'Attachment number in that mail' }),
    purpose: f.enum(['received', 'outgoing'] as const, { required: true, label: 'Purpose' }),
  },
})

export const arrivals = defineCollection({
  label: 'New mail signals', titles: { de: 'Signale für neue E-Mails', pl: 'Sygnały nowej poczty', nb: 'Signaler om ny e-post' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'account']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    account: f.string({ required: true, maxLength: 200, label: 'Mail account' }),
    at: f.datetime({ label: 'Last mail arrived at' }),
  },
})

export default defineApp({
  name: 'Mail',
  description: 'Your mail, with the people and calendars it belongs to',
  icon: 'at',
  color: 'red',
  category: 'communication',
  desktop: { name: 'Mail', program: true, targets: ['macos-universal', 'windows-x64'] },
  ios: { url: 'https://apps.apple.com/app/id6842537825' },
  services: ['mailboxes', 'calendars', 'contacts', 'ai'],
  models: ['anthropic/claude-haiku-5.5'],
  collections: { settings, files, bookings, arrivals },
})
