import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import {
  ALIGNS,
  BACK_FONTS,
  BACK_LAYOUTS,
  BACK_PLACEMENTS,
  BACK_SIZES,
  CAMPAIGN_LIMITS,
  CAMPAIGN_STATES,
  CARD_KINDS,
  COMPOSITION_IDS,
  EDGE_IDS,
  ELEMENT_KINDS,
  ELEMENT_LIMITS,
  FONT_IDS,
  FORMAT_IDS,
  FRAME_SHAPES,
  INKS,
  INSPIRATION_LIMITS,
  INSPIRATION_ROLES,
  LIMITS,
  LOCALES,
  OCCASION_KINDS,
  PHOTO_BACKGROUNDS,
  PHOTO_LAYOUT_IDS,
  PHOTO_LIMITS,
  PAGE_SHADOWS,
  SCENES,
  SEND_STATES,
  STYLE_IDS,
  TONE_IDS,
} from './shared/catalog'

export const TEXT_MODELS = ['anthropic/claude-sonnet-5.5'] as const
/** Tried in order: the next one paints when the one before could not. */
export const IMAGE_MODELS = [
  { id: 'openai/gpt-image-2.6-sunburst', aspects: ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9'] },
  { id: 'google/gemini-3.1-flash-image', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] },
] as const

const IMAGES = ['image/png', 'image/jpeg', 'image/webp']
const CHILD = { read: ['app' as const], write: ['app' as const], inherit: ['card'] }

/** The people someone writes cards to: their own address book, seen by nobody else. */
export const recipients = defineCollection({
  label: 'Address book', titles: { de: 'Adressbuch', pl: 'Książka adresowa', nb: 'Adressebok' },
  classification: 'personal',
  writes: 'direct',
  opens: '/people/:id',
  access: { owner: 'owner', read: ['owner'], write: ['owner'] },
  fields: {
    owner: f.person({ label: 'Owner' }),
    name: f.string({ required: true, maxLength: LIMITS.name, search: true, label: 'Name', description: 'How the card addresses them, e.g. "Anna" or "Familie Weber".' }),
    emailAddress: f.string({ maxLength: 254, label: 'Email', description: 'Where a card sent by mail goes.' }),
    address: f.text({ maxLength: LIMITS.address, label: 'Postal address', description: 'Printed on the back of a postcard layout; never shown on a shared card.' }),
    relation: f.string({ maxLength: 80, label: 'Relation', description: 'Who they are to the sender, e.g. "sister" or "customer since 2019".' }),
    interests: f.text({ maxLength: LIMITS.interests, label: 'Interests', description: 'What they love; a card can use it for its idea and message.' }),
    language: f.enum(LOCALES, { label: 'Language', description: 'Language of messages written for them.' }),
    notes: f.text({ maxLength: 2000, label: 'Notes' }),
  },
})

/** Dates to write a card for: birthdays, anniversaries, holidays. A reminder arrives some days before. */
export const occasions = defineCollection({
  label: 'Occasions', titles: { de: 'Anlässe', pl: 'Okazje', nb: 'Anledninger' },
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'owner', read: ['owner'], write: ['owner'] },
  fields: {
    owner: f.person({ label: 'Owner' }),
    title: f.string({ required: true, maxLength: 120, search: true, label: 'Occasion', description: 'e.g. "Anna\'s birthday" or "Wedding anniversary".' }),
    kind: f.enum(OCCASION_KINDS, { required: true, label: 'Kind' }),
    recipient: f.ref('recipients', { onDelete: 'nullify', label: 'For' }),
    date: f.date({ required: true, label: 'Date', description: 'For a yearly occasion any year works, e.g. the date of birth.' }),
    yearly: f.boolean({ label: 'Every year' }),
    remindDays: f.number({ integer: true, min: 0, max: 60, label: 'Remind days before', description: 'Days before the date the reminder arrives; 0 on the day itself.' }),
    nextReminder: f.datetime({ label: 'Next reminder', description: 'Written by the app when it plans the reminder; empty when none is planned.' }),
  },
})

/**
 * The company's contacts for campaigns, shared by everyone with the Campaigns
 * role. `values` holds the contact's own fields (keys in capitals), which a
 * campaign message reads as `{KEY}` placeholders.
 */
export const contacts = defineCollection({
  label: 'Business contacts', titles: { de: 'Geschäftskontakte', pl: 'Kontakty biznesowe', nb: 'Forretningskontakter' },
  classification: 'personal',
  writes: 'direct',
  opens: '/contacts/:id',
  access: { read: ['role:campaigns', 'app'], write: ['role:campaigns', 'app'] },
  unique: [['emailAddress']],
  fields: {
    firstName: f.string({ maxLength: 80, search: true, label: 'First name' }),
    lastName: f.string({ maxLength: 80, search: true, label: 'Last name' }),
    emailAddress: f.string({ required: true, maxLength: 254, search: true, label: 'Email', description: 'Stored in lower case; one contact per address.' }),
    company: f.string({ maxLength: 160, search: true, label: 'Company' }),
    language: f.enum(LOCALES, { label: 'Language', description: 'Language of the mail and card text this contact gets.' }),
    personalLine: f.text({ maxLength: 500, label: 'Personal line', description: 'A sentence just for them, read as {PERSONAL_LINE}.' }),
    values: f.json<Record<string, string>>({ label: 'Own fields', description: 'Further placeholders for campaign texts, e.g. {"CUSTOMER_SINCE": "2019"}; up to 20 keys in capitals.' }),
    doNotEmail: f.boolean({ label: 'No mail', description: 'Campaigns never mail this contact.' }),
    notes: f.text({ maxLength: 2000, label: 'Notes' }),
  },
})

export const groups = defineCollection({
  label: 'Contact groups', titles: { de: 'Kontaktgruppen', pl: 'Grupy kontaktów', nb: 'Kontaktgrupper' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['role:campaigns', 'app'], write: ['role:campaigns', 'app'] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 80, search: true, label: 'Group' }),
  },
})

export const memberships = defineCollection({
  label: 'Group members', titles: { de: 'Gruppenmitglieder', pl: 'Członkowie grup', nb: 'Gruppemedlemmer' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['app'], write: ['app'], inherit: ['group'] },
  unique: [['group', 'contact']],
  fields: {
    group: f.ref('groups', { required: true, label: 'Group' }),
    contact: f.ref('contacts', { required: true, label: 'Contact' }),
  },
})

/**
 * A card sent to many contacts at once: one design, a message template with
 * placeholders, a mail, and a sending plan in batches. Its card is the card
 * whose `campaign` names it. Shared by everyone with the Campaigns role.
 */
export const campaigns = defineCollection({
  label: 'Campaigns', titles: { de: 'Kampagnen', pl: 'Kampanie', nb: 'Kampanjer' },
  classification: 'personal',
  writes: 'direct',
  opens: '/campaigns/:id',
  access: { owner: 'owner', read: ['owner', 'role:campaigns', 'app'], write: ['owner', 'role:campaigns', 'app'] },
  fields: {
    owner: f.person({ label: 'Owner' }),
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name', description: 'Internal name, e.g. "Season\'s greetings 2026".' }),
    description: f.text({ maxLength: 2000, label: 'Internal note' }),
    status: f.enum(CAMPAIGN_STATES, { required: true, label: 'Status', description: 'draft → released (links open) → sending → done; paused and stopped on request. Written by the app.' }),
    logo: f.file({ accept: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'], maxSizeMb: 5, label: 'Logo' }),
    template: f.text({ maxLength: LIMITS.backMessage, label: 'Message template', description: 'The back of the card for every recipient, with placeholders such as {FIRST_NAME}.' }),
    fallbacks: f.json<Record<string, string>>({ label: 'Fallbacks', description: 'Text a placeholder takes when a recipient has no value, e.g. {"FIRST_NAME": "Sie"}.' }),
    senderAccount: f.string({ maxLength: 80, label: 'Mailbox', description: 'Id of the mailbox the mails go out from.' }),
    fromAddress: f.string({ maxLength: 254, label: 'From address' }),
    subject: f.string({ maxLength: CAMPAIGN_LIMITS.subject, label: 'Subject' }),
    body: f.text({ maxLength: CAMPAIGN_LIMITS.body, label: 'Mail text', description: 'Placeholders work here too.' }),
    button: f.string({ maxLength: CAMPAIGN_LIMITS.button, label: 'Button' }),
    accent: f.string({ maxLength: 7, label: 'Accent colour' }),
    availabilityDays: f.number({ integer: true, min: 1, max: CAMPAIGN_LIMITS.availabilityDays, label: 'Links open (days)' }),
    batchSize: f.number({ integer: true, min: 1, max: 50, label: 'Mails per batch' }),
    intervalMinutes: f.number({ integer: true, min: 5, max: 60, label: 'Minutes between batches' }),
    startAt: f.datetime({ label: 'Sending starts' }),
    releasedAt: f.datetime({ label: 'Links released' }),
    expiresAt: f.datetime({ label: 'Links close' }),
    consentAt: f.datetime({ label: 'Permission confirmed', description: 'When the sender confirmed every recipient agreed to get mail from the company.' }),
    linkBase: f.string({ maxLength: 300, label: 'Address of the app', description: 'Public https address the links in the mails start with; written when sending is planned.' }),
    testMail: f.string({ maxLength: 300, label: 'Last test mail', description: 'Written by the app: where the last test mail went, or why it did not leave.' }),
    testAt: f.datetime({ label: 'Test mail at' }),
  },
})

/** A greeting card: its idea, its artwork, front and back. Private to the person who makes it, or shared through its campaign. */
export const cards = defineCollection({
  label: 'Cards', titles: { de: 'Karten', pl: 'Kartki', nb: 'Kort' },
  classification: 'personal',
  writes: 'direct',
  opens: '/cards/:id',
  access: { owner: 'owner', read: ['owner', 'app'], write: ['owner', 'app'], inherit: ['campaign'] },
  fields: {
    owner: f.person({ label: 'Owner' }),
    title: f.string({ maxLength: LIMITS.title, search: true, label: 'Name', description: 'Name in the card library, e.g. "Birthday Anna 2026".' }),
    kind: f.enum(CARD_KINDS, { required: true, label: 'Kind', description: 'illustration: artwork painted from an idea, optionally after reference photos; photo: own photos in frames.' }),
    format: f.enum(FORMAT_IDS, { required: true, label: 'Format' }),
    edges: f.enum(EDGE_IDS, { label: 'Corners', description: 'How round the corners look on screen and on the shared page.' }),
    recipient: f.ref('recipients', { onDelete: 'nullify', label: 'For', description: 'The person the idea is about; the card can go to more people.' }),
    occasion: f.ref('occasions', { onDelete: 'nullify', label: 'Occasion' }),
    campaign: f.ref('campaigns', { onDelete: 'nullify', label: 'Campaign' }),
    description: f.text({ maxLength: LIMITS.description, search: true, label: 'Idea', description: 'What the card should show and feel like, in the sender\'s words; exact words to draw into the picture go in quotes.' }),
    useInterests: f.boolean({ label: 'Use their interests', description: 'Lets the idea and the message use the interests saved for the person.' }),
    style: f.enum(STYLE_IDS, { required: true, label: 'Style' }),
    tone: f.enum(TONE_IDS, { required: true, label: 'Tone' }),
    composition: f.enum(COMPOSITION_IDS, { required: true, label: 'Composition' }),
    artwork: f.ref('artworks', { onDelete: 'nullify', label: 'Artwork', description: 'The version the front shows: the painting of an illustration, the surroundings of a photo card.' }),
    photoLayout: f.enum(PHOTO_LAYOUT_IDS, { label: 'Photo layout' }),
    photoBackground: f.enum(PHOTO_BACKGROUNDS, { label: 'Around the photos', description: 'paper: a plain colour; illustrated: surroundings the AI paints around the frames.' }),
    frameShape: f.enum(FRAME_SHAPES, { label: 'Frame shape' }),
    frameBorder: f.number({ min: 0, max: 6, label: 'Frame border (mm)' }),
    paperColor: f.string({ maxLength: 7, label: 'Paper colour', description: 'Behind the photos of a photo card and of the paper border.' }),
    paperBorder: f.number({ min: 0, max: 10, label: 'Paper border (mm)', description: 'A white edge around the front, as on a printed photo.' }),
    backEnabled: f.boolean({ label: 'Has a back' }),
    backLayout: f.enum(BACK_LAYOUTS, { label: 'Layout of the back', description: 'clean: only the message; lined: on lines; postcard: message left, address and stamp field right.' }),
    backFont: f.enum(BACK_FONTS, { label: 'Writing' }),
    backInk: f.enum(INKS, { label: 'Ink' }),
    backSize: f.enum(BACK_SIZES, { label: 'Writing size' }),
    backPlacement: f.enum(BACK_PLACEMENTS, { label: 'Writing placed' }),
    backAlign: f.enum(ALIGNS, { label: 'Alignment' }),
    backSpacing: f.number({ min: 0.75, max: 1.5, label: 'Line spacing' }),
    backVaried: f.boolean({ label: 'Varied handwriting', description: 'Lets letters wobble a little, as if written by hand.' }),
    backPaper: f.string({ maxLength: 7, label: 'Paper of the back' }),
    backLogo: f.boolean({ label: 'Logo on the back' }),
    backMessage: f.text({ maxLength: LIMITS.backMessage, label: 'Message on the back', description: 'The same for everyone; a recipient can have their own in sends.message.' }),
    signature: f.string({ maxLength: LIMITS.signature, label: 'Signed', description: 'The sender\'s name under the message, e.g. "Deine Mia".' }),
    language: f.enum(LOCALES, { label: 'Language of the card' }),
    scene: f.enum(SCENES, { label: 'Background of the shared page' }),
    sealColor: f.string({ maxLength: 7, label: 'Colour of the seal' }),
    pageShadow: f.enum(PAGE_SHADOWS, { label: 'Shadow of the card on the shared page' }),
    pageTilt: f.boolean({ label: 'Card tilts with the pointer on the shared page' }),
    senderName: f.string({ maxLength: 120, label: 'From', description: 'Shown on the envelope of the shared page, e.g. "Mia" or the company.' }),
    print: f.file({ accept: ['image/png', 'application/pdf'], maxSizeMb: 80, label: 'Print file', description: 'Front and back at 300 dpi, made on the Download step.' }),
  },
})

/** Text and emoji on the front, drawn over the artwork; positions are shares of the card's width and height. */
export const elements = defineCollection({
  label: 'Front elements', titles: { de: 'Elemente der Vorderseite', pl: 'Elementy frontu', nb: 'Elementer på forsiden' },
  classification: 'personal',
  writes: 'direct',
  access: CHILD,
  fields: {
    card: f.ref('cards', { required: true, label: 'Card' }),
    kind: f.enum([...ELEMENT_KINDS, 'logo'], { required: true, label: 'Kind', description: 'logo: the campaign\'s logo.' }),
    text: f.string({ maxLength: ELEMENT_LIMITS.text, label: 'Text' }),
    font: f.enum(FONT_IDS, { label: 'Font' }),
    bold: f.boolean({ label: 'Bold' }),
    color: f.string({ maxLength: 7, label: 'Colour' }),
    size: f.number({ min: ELEMENT_LIMITS.minSize, max: ELEMENT_LIMITS.maxSize, label: 'Size', description: 'Letter height as a share of the card\'s height.' }),
    x: f.number({ min: 0, max: 1, label: 'Centre across' }),
    y: f.number({ min: 0, max: 1, label: 'Centre down' }),
    width: f.number({ min: 0.1, max: 1, label: 'Width', description: 'Where lines wrap, as a share of the card\'s width.' }),
    align: f.enum(ALIGNS, { label: 'Alignment' }),
    outline: f.boolean({ label: 'Outline' }),
    shadow: f.boolean({ label: 'Shadow' }),
    background: f.string({ maxLength: 7, label: 'Text background' }),
    opacity: f.number({ min: 0.1, max: 1, label: 'Opacity' }),
    order: f.number({ integer: true, min: 0, max: 99, label: 'Layer' }),
  },
})

/** Photos the AI looks at for an illustration: a person, clothing, a place, an object or a style. */
export const references = defineCollection({
  label: 'Reference photos', titles: { de: 'Referenzfotos', pl: 'Zdjęcia referencyjne', nb: 'Referansebilder' },
  classification: 'personal',
  writes: 'direct',
  access: CHILD,
  fields: {
    card: f.ref('cards', { required: true, label: 'Card' }),
    image: f.file({ required: true, accept: IMAGES, maxSizeMb: INSPIRATION_LIMITS.maxSizeMb, label: 'Photo' }),
    role: f.enum(INSPIRATION_ROLES, { required: true, label: 'Use it for' }),
    note: f.string({ maxLength: INSPIRATION_LIMITS.note, label: 'Note', description: 'e.g. "the dog is Bruno, keep his white fur".' }),
  },
})

/** The photos in the frames of a photo card; never sent to the AI. */
export const photos = defineCollection({
  label: 'Photos in frames', titles: { de: 'Fotos in Rahmen', pl: 'Zdjęcia w ramkach', nb: 'Bilder i rammer' },
  classification: 'personal',
  writes: 'direct',
  access: CHILD,
  unique: [['card', 'slot']],
  fields: {
    card: f.ref('cards', { required: true, label: 'Card' }),
    slot: f.number({ required: true, integer: true, min: 0, max: PHOTO_LIMITS.photos - 1, label: 'Frame' }),
    image: f.file({ required: true, accept: IMAGES, maxSizeMb: PHOTO_LIMITS.maxSizeMb, label: 'Photo' }),
    zoom: f.number({ min: PHOTO_LIMITS.minZoom, max: PHOTO_LIMITS.maxZoom, label: 'Zoom' }),
    offsetX: f.number({ min: -1, max: 1, label: 'Shift across' }),
    offsetY: f.number({ min: -1, max: 1, label: 'Shift down' }),
  },
})

/**
 * Every version of a card's artwork, newest last. `working` while the model
 * paints; an area change waits in `compose` until the editor sets the
 * repainted area into the version it changes.
 */
export const artworks = defineCollection({
  label: 'Artwork versions', titles: { de: 'Gestaltungsversionen', pl: 'Wersje grafik', nb: 'Versjoner av grafikk' },
  classification: 'personal',
  writes: 'actions',
  access: CHILD,
  unique: [['card', 'number']],
  fields: {
    card: f.ref('cards', { required: true, label: 'Card' }),
    number: f.number({ required: true, integer: true, min: 1, label: 'Version' }),
    source: f.enum(['generated', 'revised', 'area', 'surroundings'], {
      required: true,
      label: 'Made by',
      description: 'generated: from the idea; revised: a change to the whole picture; area: a change inside a painted area; surroundings: painted around the frames of a photo card.',
    }),
    instruction: f.text({ maxLength: LIMITS.instruction, label: 'Change asked for' }),
    basedOn: f.ref('artworks', { onDelete: 'nullify', label: 'Changed from' }),
    status: f.enum(['working', 'compose', 'ready', 'failed'], { required: true, label: 'Status' }),
    image: f.file({ accept: IMAGES, maxSizeMb: 30, label: 'Image' }),
    raw: f.file({ accept: IMAGES, maxSizeMb: 30, label: 'Painted', description: 'What the model painted for an area change, before it is set into the version it changes.' }),
    mask: f.file({ accept: ['image/png'], maxSizeMb: 10, label: 'Area', description: 'White where the change may paint, black elsewhere.' }),
    guide: f.file({ accept: ['image/png', 'image/jpeg'], maxSizeMb: 20, label: 'Guide', description: 'What the model sees of the area or of the frames to paint around.' }),
    area: f.json<{ left: number; top: number; right: number; bottom: number }>({ label: 'Bounds of the area', description: 'Shares of the width and height the painted area spans.' }),
    concept: f.text({ maxLength: 1600, label: 'Concept', description: 'The scene the art director planned from the idea.' }),
    model: f.string({ maxLength: 80, label: 'Model' }),
    costCents: f.number({ min: 0, label: 'Cost (cents)' }),
    error: f.string({ maxLength: 300, label: 'Error' }),
  },
})

/**
 * A card as published for its links: a picture of the front and the back's
 * settings, frozen until the sender publishes again. Visitors never read it;
 * the secret of a link finds it in a public action.
 */
export const publications = defineCollection({
  label: 'Published cards', titles: { de: 'Veröffentlichte Karten', pl: 'Opublikowane kartki', nb: 'Publiserte kort' },
  classification: 'personal',
  writes: 'actions',
  access: CHILD,
  unique: [['card']],
  fields: {
    card: f.ref('cards', { required: true, label: 'Card' }),
    front: f.file({ required: true, accept: ['image/png', 'image/jpeg'], maxSizeMb: 20, label: 'Front' }),
    logo: f.file({ accept: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'], maxSizeMb: 5, label: 'Logo on the back' }),
    face: f.json<Record<string, unknown>>({ required: true, label: 'Back and page', description: 'Format, corners, back settings and page look as published; never an address.' }),
    passwordHash: f.string({ maxLength: 128, label: 'Password', description: 'Salted SHA-256 of the link password; empty without one.' }),
    active: f.boolean({ label: 'Links open' }),
    publishedAt: f.datetime({ label: 'Published' }),
    expiresAt: f.datetime({ label: 'Links close' }),
  },
})

/**
 * One person a card goes to: their own secret link, the message on their
 * back, and the mail when it is sent by mail. Campaign recipients keep the
 * contact's values as they were when the audience was set.
 */
export const sends = defineCollection({
  label: 'Recipients of cards', titles: { de: 'Empfänger:innen von Karten', pl: 'Odbiorcy kartek', nb: 'Mottakere av kort' },
  classification: 'personal',
  writes: 'actions',
  access: CHILD,
  unique: [['token']],
  fields: {
    card: f.ref('cards', { required: true, label: 'Card' }),
    recipient: f.ref('recipients', { onDelete: 'nullify', label: 'From the address book' }),
    contact: f.ref('contacts', { onDelete: 'nullify', label: 'Contact' }),
    name: f.string({ maxLength: LIMITS.name, label: 'Name' }),
    emailAddress: f.string({ maxLength: 254, label: 'Email' }),
    address: f.text({ maxLength: LIMITS.address, label: 'Postal address', description: 'For the print file of a postcard; never on the shared page.' }),
    values: f.json<Record<string, string>>({ label: 'Values', description: 'The placeholders of a campaign recipient as they were when the audience was set.' }),
    message: f.text({ maxLength: LIMITS.backMessage, label: 'Own message', description: 'Their back; empty takes the card\'s message.' }),
    token: f.string({ required: true, maxLength: 64, label: 'Link secret' }),
    status: f.enum(SEND_STATES, { required: true, label: 'Mail', description: 'draft: not mailed; scheduled; sending; sent; suppressed (opted out or bounced before); failed; cancelled.' }),
    scheduledAt: f.datetime({ label: 'Mail planned' }),
    sentAt: f.datetime({ label: 'Mailed' }),
    batch: f.number({ integer: true, min: 0, label: 'Batch' }),
    error: f.string({ maxLength: 300, label: 'Error' }),
  },
})

/** Addresses that asked for no more campaign mail of this workspace; only the app writes them. */
export const optOuts = defineCollection({
  label: 'Unsubscribed', titles: { de: 'Abgemeldet', pl: 'Wypisani', nb: 'Avmeldt' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:campaigns', 'app'], write: ['app'] },
  unique: [['emailAddress']],
  fields: {
    emailAddress: f.string({ required: true, maxLength: 254, label: 'Email' }),
    at: f.datetime({ required: true, label: 'Since' }),
  },
})

/** A contact list as it was imported, with what came of it. */
export const imports = defineCollection({
  label: 'Contact imports', titles: { de: 'Kontaktimporte', pl: 'Importy kontaktów', nb: 'Kontaktimporter' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'owner', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    owner: f.person({ label: 'Imported by' }),
    file: f.file({ required: true, accept: ['text/csv', 'text/plain', 'application/vnd.ms-excel'], maxSizeMb: 1, label: 'File' }),
    created: f.number({ integer: true, min: 0, label: 'Added' }),
    skipped: f.number({ integer: true, min: 0, label: 'Already known' }),
    invalid: f.number({ integer: true, min: 0, label: 'Rows without a valid address' }),
  },
})

/**
 * The shared mailboxes cards go out from: the ones an admin made the app a
 * member of, as the app saw them when it last looked. Only the app writes them.
 */
export const senders = defineCollection({
  label: 'Mail senders', titles: { de: 'Mail-Absender', pl: 'Nadawcy poczty', nb: 'E-postavsendere' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['app'] },
  unique: [['account']],
  fields: {
    account: f.string({ required: true, maxLength: 80, label: 'Mailbox id' }),
    name: f.string({ required: true, maxLength: 200, label: 'Mailbox' }),
    addresses: f.json<string[]>({ required: true, label: 'Addresses' }),
    primary: f.string({ maxLength: 254, label: 'Main address' }),
    checkedAt: f.datetime({ required: true, label: 'Checked' }),
  },
})

export default defineApp({
  name: 'Karten',
  subtitle: 'Personal greeting cards with AI',
  description:
    'Greeting cards made for one person or a whole customer list: describe an idea or bring photos, an AI paints the artwork in the style you choose, you letter front and back, then download it for print, share secret links or mail it. With an address book, reminders before birthdays and campaigns with personal messages.',
  icon: 'gift',
  color: 'amber',
  category: 'communication',
  collections: { recipients, occasions, contacts, groups, memberships, campaigns, cards, elements, references, photos, artworks, publications, sends, optOuts, imports, senders },
  roles: { campaigns: { label: 'Campaigns', titles: { de: 'Kampagnen', pl: 'Kampanie', nb: 'Kampanjer' }, description: 'Sees the company contacts and makes campaigns.', descriptions: { de: 'Sieht die Firmenkontakte und erstellt Kampagnen.', pl: 'Widzi kontakty firmowe i tworzy kampanie.', nb: 'Ser firmakontaktene og lager kampanjer.' }, default: 'admin' } },
  services: ['ai', 'mailboxes'],
  models: [...TEXT_MODELS, ...IMAGE_MODELS.map((m) => m.id)],
})
