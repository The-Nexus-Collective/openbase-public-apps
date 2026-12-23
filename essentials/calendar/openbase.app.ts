import { defineApp, defineCollection, f } from '@openbase/app-sdk'

export const prefs = defineCollection({
  label: 'Calendar preferences', titles: { de: 'Kalendereinstellungen', pl: 'Preferencje kalendarza', nb: 'Kalenderinnstillinger' },
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    view: f.enum(['day', '3day', 'week', 'month', 'schedule'] as const, { label: 'View' }),
    phoneView: f.enum(['day', '3day', 'week', 'month', 'schedule'] as const, { label: 'View on a phone' }),
    weekStart: f.enum(['monday', 'sunday', 'saturday'] as const, { label: 'Week starts on' }),
    duration: f.number({ integer: true, min: 5, max: 480, label: 'Default length in minutes' }),
    video: f.boolean({ label: 'Add a video meeting to new events with guests' }),
    weekends: f.boolean({ label: 'Show weekends' }),
    declined: f.boolean({ label: 'Show declined events' }),
    reminder: f.number({ integer: true, min: -1, max: 10080, label: 'Default reminder in minutes before (-1: none)' }),
  },
  removed: ['language'],
})

export const calendarPrefs = defineCollection({
  label: 'Calendar display', titles: { de: 'Kalenderanzeige', pl: 'Wyświetlanie kalendarza', nb: 'Kalendervisning' },
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    calendar: f.string({ required: true, maxLength: 200, label: 'Calendar id' }),
    hidden: f.boolean({ label: 'Hidden' }),
    color: f.string({ maxLength: 9, label: 'Colour (hex)' }),
  },
})

export const calls = defineCollection({
  label: 'Video meetings of events', titles: { de: 'Videomeetings von Veranstaltungen', pl: 'Spotkania wideo wydarzeń', nb: 'Videomøter for arrangementer' },
  classification: 'personal',
  access: { owner: 'organizer', read: ['owner', 'field:members', 'app'], write: ['owner', 'app'] },
  fields: {
    title: f.string({ required: true, maxLength: 300, label: 'Title' }),
    calendar: f.string({ required: true, maxLength: 200, label: 'Calendar id' }),
    uid: f.string({ required: true, maxLength: 300, label: 'Event UID' }),
    start: f.datetime({ label: 'Starts' }),
    end: f.datetime({ label: 'Ends' }),
    organizer: f.person({ required: true, label: 'Organizer' }),
    members: f.people({ label: 'Invited members who joined' }),
  },
})

export default defineApp({
  name: 'Calendar',
  description: 'Your calendars and those of your team: plan, invite, answer, meet',
  icon: 'calendar',
  color: 'blue',
  category: 'communication',
  desktop: { name: 'Calendar', program: true, targets: ['macos-universal', 'windows-x64'] },
  ios: { url: 'https://apps.apple.com/app/id6842526464' },
  services: ['calendars', 'contacts', 'meetings'],
  collections: { prefs, calendarPrefs, calls },
  contracts: { asks: ['meeting@1'] },
})
