import { defineApp, defineCollection, f } from '@openbase/app-sdk'

const owner = { owner: 'person', read: ['owner'], write: ['owner'] } as const

export const prefs = defineCollection({
  label: 'Contact preferences', titles: { de: 'Kontakteinstellungen', pl: 'Preferencje kontaktów', nb: 'Kontaktinnstillinger' },
  classification: 'personal',
  writes: 'direct',
  access: { ...owner, read: [...owner.read], write: [...owner.write] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    sortBy: f.enum(['first', 'last'] as const, { label: 'Sort by first or last name' }),
    nameFormat: f.enum(['first', 'last'] as const, { label: 'Show first name or last name first' }),
    directory: f.boolean({ label: 'Show the workspace directory in the list' }),
  },
})

export const starred = defineCollection({
  label: 'Favourite contacts', titles: { de: 'Favorisierte Kontakte', pl: 'Ulubione kontakty', nb: 'Favorittkontakter' },
  classification: 'personal',
  writes: 'direct',
  access: { ...owner, read: [...owner.read], write: [...owner.write] },
  unique: [['person', 'addressbook', 'uid']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    addressbook: f.string({ required: true, maxLength: 200, label: 'Address book id' }),
    uid: f.string({ required: true, maxLength: 300, label: 'Contact UID' }),
  },
})

export const labels = defineCollection({
  label: 'Contact labels', titles: { de: 'Kontaktlabels', pl: 'Etykiety kontaktów', nb: 'Kontaktetiketter' },
  classification: 'personal',
  writes: 'direct',
  access: { ...owner, read: [...owner.read], write: [...owner.write] },
  unique: [['person', 'name']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    name: f.string({ required: true, maxLength: 80, label: 'Name' }),
  },
})

export const labelled = defineCollection({
  label: 'Contacts in labels', titles: { de: 'Kontakte in Labels', pl: 'Kontakty w etykietach', nb: 'Kontakter i etiketter' },
  classification: 'personal',
  writes: 'direct',
  access: { ...owner, read: [...owner.read], write: [...owner.write] },
  unique: [['label', 'addressbook', 'uid']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    label: f.ref('labels', { required: true, label: 'Label' }),
    addressbook: f.string({ required: true, maxLength: 200, label: 'Address book id' }),
    uid: f.string({ required: true, maxLength: 300, label: 'Contact UID' }),
  },
})

export const dismissed = defineCollection({
  label: 'Dismissed duplicate suggestions', titles: { de: 'Verworfene Dublettenvorschläge', pl: 'Odrzucone sugestie duplikatów', nb: 'Avviste forslag om duplikater' },
  classification: 'personal',
  writes: 'direct',
  access: { ...owner, read: [...owner.read], write: [...owner.write] },
  unique: [['person', 'group']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    group: f.string({ required: true, maxLength: 4000, label: 'The contacts of the suggestion' }),
  },
})

export default defineApp({
  name: 'OpenContacts',
  description: 'The people you deal with: your address books, those of your teams and the workspace directory, on every device',
  icon: 'users',
  color: 'blue',
  category: 'communication',
  services: ['contacts'],
  collections: { prefs, starred, labels, labelled, dismissed },
})
