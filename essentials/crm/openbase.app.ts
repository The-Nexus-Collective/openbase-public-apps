import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { importCollections } from '@openbase/app-sdk/import'
import { CONTRACTS } from './contract'
import {
  ACTIVITY_DIRECTIONS,
  ACTIVITY_KINDS,
  CONSENT_CHANNELS,
  CRM_CUSTOMER_MODES,
  CRM_DEAL_TERMS,
  DEAL_STATES,
  FORMS_OF_ADDRESS,
  LEGAL_BASES,
  ORGANIZATION_STATES,
  PERSON_KINDS,
  PERSON_STATES,
  STAGE_KINDS,
  VIEW_ENTITIES,
} from './shared/constants'

const CRM_ADMIN = ['role:crmAdmin', 'app'] as const
const CRM_WRITERS = ['role:editor', 'role:crmAdmin', 'app'] as const
const SENSITIVE_ACCESS = { read: [...CRM_ADMIN], write: [...CRM_ADMIN] }

const readerApps = () =>
  f.apps({
    label: 'Apps that read',
    description: 'Apps granted read access to OpenCRM records as themselves; kept from readerGrants.',
  })

export const organizations = defineCollection({
  label: 'Organizations', titles: { de: 'Organisationen', pl: 'Organizacje', nb: 'Organisasjoner' },
  classification: 'personal',
  opens: '/organizations/:id',
  writes: 'actions',
  custom: true,
  access: {
    read: ['members', 'app', 'field:readerApps'],
    write: [...CRM_WRITERS],
  },
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name' }),
    primaryDomain: f.string({ maxLength: 253, search: true, label: 'Primary domain' }),
    website: f.string({ maxLength: 500, format: 'url', label: 'Website' }),
    industry: f.string({ maxLength: 120, search: true, label: 'Industry' }),
    sizeRange: f.string({ maxLength: 60, label: 'Size range' }),
    country: f.string({ maxLength: 10, label: 'Country' }),
    address: f.text({ maxLength: 1_000, label: 'Address' }),
    phone: f.string({ maxLength: 40, label: 'Phone' }),
    parent: f.ref('organizations', { onDelete: 'nullify', label: 'Parent organization' }),
    externalIds: f.json<string[]>({
      label: 'External IDs',
      description: 'Normalized external system identifiers ("<source>:<id>"), kept in sync with organizationExternalIds.',
    }),
    owner: f.person({ label: 'Owner' }),
    customerNumber: f.string({ maxLength: 40, search: true, label: 'Customer number' }),
    nameKey: f.string({ maxLength: 200, label: 'Normalized name key' }),
    state: f.enum(ORGANIZATION_STATES, { required: true, label: 'Lifecycle state' }),
    mergedInto: f.ref('organizations', { onDelete: 'nullify', label: 'Merged into' }),
    locked: f.json<string[]>({ label: 'Cleared fields', description: 'Fields cleared by a person so apps never refill them.' }),
    readerApps: readerApps(),
  },
  lifecycle: {
    field: 'state',
    initial: 'prospect',
    transitions: {
      becomeCustomer: { from: ['prospect', 'former'], to: 'customer', label: 'Became customer', by: [...CRM_WRITERS] },
      revertToProspect: { from: ['customer'], to: 'prospect', label: 'Returned to prospect', by: [...CRM_WRITERS] },
      markFormer: { from: ['prospect', 'customer'], to: 'former', label: 'Marked former', by: [...CRM_ADMIN] },
      reopenProspect: { from: ['former'], to: 'prospect', label: 'Returned to prospect', by: [...CRM_ADMIN] },
      merge: { from: ['prospect', 'customer', 'former'], to: 'merged', label: 'Merged', by: [...CRM_WRITERS] },
    },
  },
})

export const organizationDomains = defineCollection({
  label: 'Organization domains', titles: { de: 'Domains der Organisationen', pl: 'Domeny organizacji', nb: 'Organisasjonsdomener' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  unique: [['domain']],
  fields: {
    organization: f.ref('organizations', { required: true, label: 'Organization' }),
    domain: f.string({ required: true, maxLength: 253, search: true, label: 'Domain' }),
    primary: f.boolean({ label: 'Primary' }),
  },
})

export const organizationExternalIds = defineCollection({
  label: 'Organization external IDs', titles: { de: 'Externe Kennungen der Organisationen', pl: 'Zewnętrzne identyfikatory organizacji', nb: 'Eksterne ID-er for organisasjoner' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  unique: [['externalId']],
  fields: {
    organization: f.ref('organizations', { required: true, label: 'Organization' }),
    externalId: f.string({ required: true, maxLength: 241, search: true, label: 'External ID' }),
  },
})

export const people = defineCollection({
  label: 'People', titles: { de: 'Personen', pl: 'Osoby', nb: 'Personer' },
  classification: 'personal',
  opens: '/people/:id',
  writes: 'actions',
  custom: true,
  access: {
    read: ['members', 'app', 'field:readerApps'],
    write: [...CRM_WRITERS],
    sensitive: [...CRM_ADMIN],
  },
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name' }),
    givenName: f.string({ maxLength: 100, search: true, label: 'Given name' }),
    familyName: f.string({ maxLength: 100, search: true, label: 'Family name' }),
    salutation: f.string({ maxLength: 60, label: 'Salutation' }),
    formOfAddress: f.enum(FORMS_OF_ADDRESS, { label: 'Form of address' }),
    language: f.string({ maxLength: 35, label: 'Language' }),
    kind: f.enum(PERSON_KINDS, { label: 'Customer kind' }),
    primaryEmail: f.string({ maxLength: 320, search: true, label: 'Primary email' }),
    primaryPhone: f.string({ maxLength: 40, label: 'Phone' }),
    address: f.text({ maxLength: 1_000, label: 'Address' }),
    linkedinUrl: f.string({ maxLength: 500, format: 'url', label: 'LinkedIn URL' }),
    externalIds: f.json<string[]>({
      label: 'External IDs',
      description: 'Normalized external system identifiers ("<source>:<id>"), kept in sync with personExternalIds.',
    }),
    owner: f.person({ label: 'Owner' }),
    organization: f.ref('organizations', { onDelete: 'nullify', label: 'Current organization' }),
    customerNumber: f.string({ maxLength: 40, search: true, label: 'Customer number' }),
    source: f.string({ maxLength: 200, label: 'Source' }),
    legalBasis: f.enum(LEGAL_BASES, { label: 'Legal basis' }),
    objectedEmailAt: f.datetime({ label: 'Objected to email at' }),
    objectedPhoneAt: f.datetime({ label: 'Objected to phone at' }),
    objectedPostAt: f.datetime({ label: 'Objected to post at' }),
    nameKey: f.string({ maxLength: 200, label: 'Normalized name key' }),
    linkedinKey: f.string({ maxLength: 500, label: 'Normalized LinkedIn key' }),
    privatePhone: f.string({ maxLength: 40, sensitive: 'personal', access: SENSITIVE_ACCESS, label: 'Private phone' }),
    birthday: f.date({ sensitive: 'personal', access: SENSITIVE_ACCESS, label: 'Birthday' }),
    state: f.enum(PERSON_STATES, { required: true, label: 'State' }),
    mergedInto: f.ref('people', { onDelete: 'nullify', label: 'Merged into' }),
    locked: f.json<string[]>({ label: 'Cleared fields', description: 'Fields cleared by a person so apps never refill them.' }),
    erasedAt: f.datetime({ label: 'Erased at' }),
    activitiesPendingForget: f.boolean({ label: 'Activities pending erasure' }),
    readerApps: readerApps(),
  },
  lifecycle: {
    field: 'state',
    initial: 'prospect',
    transitions: {
      becomeCustomer: { from: ['prospect', 'former'], to: 'customer', label: 'Became customer', by: [...CRM_WRITERS] },
      revertToProspect: { from: ['customer'], to: 'prospect', label: 'Returned to prospect', by: [...CRM_WRITERS] },
      markFormer: { from: ['prospect', 'customer'], to: 'former', label: 'Marked former', by: [...CRM_ADMIN] },
      reopenProspect: { from: ['former'], to: 'prospect', label: 'Returned to prospect', by: [...CRM_ADMIN] },
      merge: { from: ['prospect', 'customer', 'former'], to: 'merged', label: 'Merged', by: [...CRM_WRITERS] },
      erase: { from: ['prospect', 'customer', 'former', 'merged'], to: 'erased', label: 'Erased', by: [...CRM_ADMIN] },
    },
  },
})

export const personEmails = defineCollection({
  label: 'Person emails', titles: { de: 'E-Mail-Adressen der Personen', pl: 'Adresy e-mail osób', nb: 'E-postadresser for personer' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  unique: [['person', 'address']],
  fields: {
    person: f.ref('people', { required: true, label: 'Person' }),
    address: f.string({ required: true, maxLength: 320, search: true, label: 'Email address' }),
    primary: f.boolean({ label: 'Primary' }),
  },
})

export const personPhones = defineCollection({
  label: 'Person phones', titles: { de: 'Telefonnummern der Personen', pl: 'Numery telefonów osób', nb: 'Telefonnumre for personer' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  unique: [['person', 'normalized']],
  fields: {
    person: f.ref('people', { required: true, label: 'Person' }),
    number: f.string({ required: true, maxLength: 40, label: 'Phone number' }),
    normalized: f.string({ required: true, maxLength: 40, label: 'Normalized number' }),
    label: f.string({ maxLength: 40, label: 'Label' }),
    primary: f.boolean({ label: 'Primary' }),
  },
})

export const personExternalIds = defineCollection({
  label: 'Person external IDs', titles: { de: 'Externe Kennungen der Personen', pl: 'Zewnętrzne identyfikatory osób', nb: 'Eksterne ID-er for personer' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  unique: [['externalId']],
  fields: {
    person: f.ref('people', { required: true, label: 'Person' }),
    externalId: f.string({ required: true, maxLength: 241, search: true, label: 'External ID' }),
  },
})

export const affiliations = defineCollection({
  label: 'Affiliations', titles: { de: 'Zugehörigkeiten', pl: 'Powiązania', nb: 'Tilknytninger' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app', 'field:readerApps'],
    write: [...CRM_WRITERS],
  },
  fields: {
    person: f.ref('people', { required: true, label: 'Person' }),
    organization: f.ref('organizations', { required: true, label: 'Organization' }),
    title: f.string({ maxLength: 200, search: true, label: 'Job title' }),
    primary: f.boolean({ label: 'Primary role' }),
    validFrom: f.date({ label: 'Valid from' }),
    validTo: f.date({ label: 'Valid to' }),
    ended: f.boolean({ label: 'Ended' }),
    readerApps: readerApps(),
  },
})

export const pipelines = defineCollection({
  label: 'Pipelines', titles: { de: 'Pipelines', pl: 'Lejki', nb: 'Pipelines' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_ADMIN],
  },
  unique: [['key']],
  fields: {
    key: f.string({ required: true, maxLength: 60, label: 'Key' }),
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name' }),
    labels: f.json<Record<string, string>>({ required: true, label: 'Localized labels' }),
    isDefault: f.boolean({ label: 'Default pipeline' }),
    sortOrder: f.number({ integer: true, min: 0, label: 'Sort order' }),
  },
})

export const stages = defineCollection({
  label: 'Pipeline stages', titles: { de: 'Pipeline-Stufen', pl: 'Etapy lejka', nb: 'Pipeline-faser' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_ADMIN],
  },
  unique: [['pipeline', 'key']],
  fields: {
    pipeline: f.ref('pipelines', { required: true, label: 'Pipeline' }),
    key: f.string({ required: true, maxLength: 60, label: 'Key' }),
    sortOrder: f.number({ required: true, integer: true, min: 0, label: 'Order' }),
    probability: f.number({ required: true, min: 0, max: 100, label: 'Probability (%)' }),
    labels: f.json<Record<string, string>>({ required: true, label: 'Localized labels' }),
    kind: f.enum(STAGE_KINDS, { required: true, label: 'Kind' }),
  },
})

export const deals = defineCollection({
  label: 'Deals', titles: { de: 'Deals', pl: 'Szanse sprzedaży', nb: 'Avtaler' },
  classification: 'personal',
  opens: '/deals/:id',
  writes: 'actions',
  custom: true,
  access: {
    read: ['members', 'app', 'field:readerApps'],
    write: [...CRM_WRITERS],
  },
  fields: {
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Title' }),
    organization: f.ref('organizations', { onDelete: 'nullify', label: 'Organization' }),
    person: f.ref('people', { onDelete: 'nullify', label: 'Person' }),
    pipeline: f.string({ required: true, maxLength: 60, label: 'Pipeline' }),
    stage: f.string({ required: true, maxLength: 60, label: 'Stage' }),
    amount: f.number({ integer: true, min: 0, label: 'Amount (minor units)' }),
    currency: f.string({ maxLength: 3, label: 'Currency' }),
    closeDate: f.date({ label: 'Close date' }),
    owner: f.person({ label: 'Owner' }),
    lostReason: f.string({ maxLength: 500, label: 'Lost reason' }),
    state: f.enum(DEAL_STATES, { required: true, label: 'State' }),
    readerApps: readerApps(),
  },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      win: { from: ['open', 'lost'], to: 'won', label: 'Won', by: [...CRM_WRITERS] },
      lose: { from: ['open', 'won'], to: 'lost', label: 'Lost', by: [...CRM_WRITERS] },
      reopen: { from: ['won', 'lost'], to: 'open', label: 'Reopened', by: [...CRM_WRITERS] },
    },
  },
})

export const dealHistory = defineCollection({
  label: 'Deal history', titles: { de: 'Verlauf der Deals', pl: 'Historia szans sprzedaży', nb: 'Avtalehistorikk' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  fields: {
    deal: f.ref('deals', { required: true, label: 'Deal' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    validTo: f.date({ label: 'Valid to' }),
    recordedAt: f.datetime({ required: true, label: 'Recorded at' }),
    pipeline: f.string({ required: true, maxLength: 60, label: 'Pipeline' }),
    stage: f.string({ required: true, maxLength: 60, label: 'Stage' }),
    owner: f.person({ label: 'Owner' }),
    amount: f.number({ integer: true, min: 0, label: 'Amount (minor units)' }),
    currency: f.string({ maxLength: 3, label: 'Currency' }),
  },
})

// Kept as an append-only `writes: 'actions'` collection (no edit/delete action for members or apps)
// because `kind: 'journal'` rejects `unique` keys, rejects updating `readerApps` when grants change,
// and `forget({ because: 'erased' })` currently matches only contract refs (`person@1:<appId>:<id>`)
// while a holder's own `f.ref('people')` stores bare UUIDs.
export const activities = defineCollection({
  label: 'Activities', titles: { de: 'Aktivitäten', pl: 'Aktywności', nb: 'Aktiviteter' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app', 'field:readerApps'],
    write: [...CRM_WRITERS],
  },
  unique: [['sourceApp', 'externalId']],
  fields: {
    kind: f.enum(ACTIVITY_KINDS, { required: true, label: 'Kind' }),
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Title' }),
    summary: f.text({ maxLength: 4_000, search: true, label: 'Summary' }),
    direction: f.enum(ACTIVITY_DIRECTIONS, { label: 'Direction' }),
    occurredAt: f.datetime({ required: true, label: 'Occurred at' }),
    person: f.ref('people', { onDelete: 'nullify', label: 'Person' }),
    organization: f.ref('organizations', { onDelete: 'nullify', label: 'Organization' }),
    deal: f.ref('deals', { onDelete: 'nullify', label: 'Deal' }),
    sourceApp: f.string({ maxLength: 100, label: 'Source app' }),
    sourceUrl: f.string({ maxLength: 500, format: 'url', label: 'Source link' }),
    externalId: f.string({ maxLength: 200, label: 'External ID' }),
    author: f.person({ label: 'Author' }),
    readerApps: readerApps(),
  },
})

export const notes = defineCollection({
  label: 'Notes', titles: { de: 'Notizen', pl: 'Notatki', nb: 'Notater' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  fields: {
    body: f.text({ required: true, maxLength: 10_000, search: true, label: 'Note' }),
    person: f.ref('people', { onDelete: 'nullify', label: 'Person' }),
    organization: f.ref('organizations', { onDelete: 'nullify', label: 'Organization' }),
    deal: f.ref('deals', { onDelete: 'nullify', label: 'Deal' }),
    author: f.person({ required: true, label: 'Author' }),
  },
})

export const tasks = defineCollection({
  label: 'Tasks', titles: { de: 'Aufgaben', pl: 'Zadania', nb: 'Oppgaver' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  fields: {
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Title' }),
    notes: f.text({ maxLength: 4_000, label: 'Notes' }),
    dueDate: f.date({ label: 'Due date' }),
    completed: f.boolean({ required: true, label: 'Completed' }),
    completedAt: f.datetime({ label: 'Completed at' }),
    assignee: f.person({ label: 'Assignee' }),
    person: f.ref('people', { onDelete: 'nullify', label: 'Person' }),
    organization: f.ref('organizations', { onDelete: 'nullify', label: 'Organization' }),
    deal: f.ref('deals', { onDelete: 'nullify', label: 'Deal' }),
  },
})

export const views = defineCollection({
  label: 'Saved views', titles: { de: 'Gespeicherte Ansichten', pl: 'Zapisane widoki', nb: 'Lagrede visninger' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_ADMIN, 'field:owner'],
  },
  fields: {
    name: f.string({ required: true, maxLength: 100, label: 'Name' }),
    entity: f.enum(VIEW_ENTITIES, { required: true, label: 'Entity' }),
    owner: f.person({ required: true, label: 'Created by' }),
    shared: f.boolean({ label: 'Shared with everyone' }),
    isDefault: f.boolean({ label: 'Default view' }),
    state: f.json<Record<string, unknown>>({ label: 'View configuration' }),
  },
})

export const readerGrants = defineCollection({
  label: 'App access grants', titles: { de: 'App-Zugriffe', pl: 'Dostęp aplikacji', nb: 'Apptilganger' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: [...CRM_ADMIN],
    write: [...CRM_ADMIN],
  },
  fields: {
    readers: f.apps({ label: 'Reader apps', description: 'Apps allowed to read OpenCRM records as themselves.' }),
    callers: f.apps({ label: 'Caller apps', description: 'Apps allowed to call OpenCRM contract write actions as themselves.' }),
    apps: f.apps({ label: 'Granted apps', description: 'Apps granted read or write access to OpenCRM contract actions; sorted union of readers and callers.' }),
  },
})

export const consents = defineCollection({
  label: 'Consents', titles: { de: 'Einwilligungen', pl: 'Zgody', nb: 'Samtykker' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  fields: {
    person: f.ref('people', { required: true, label: 'Person' }),
    channel: f.enum(CONSENT_CHANNELS, { required: true, label: 'Channel' }),
    givenAt: f.datetime({ required: true, label: 'Given at' }),
    sourceText: f.text({ required: true, maxLength: 4_000, label: 'Wording or source' }),
    withdrawnAt: f.datetime({ label: 'Withdrawn at' }),
    recordedBy: f.person({ label: 'Recorded by' }),
  },
})

export const customerNumbers = defineCollection({
  label: 'Customer numbers', titles: { de: 'Kundennummern', pl: 'Numery klientów', nb: 'Kundenumre' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  unique: [['number']],
  fields: {
    number: f.string({ required: true, maxLength: 40, label: 'Customer number' }),
    organization: f.ref('organizations', { onDelete: 'nullify', label: 'Organization' }),
    person: f.ref('people', { onDelete: 'nullify', label: 'Person' }),
  },
})

export const crmSettings = defineCollection({
  label: 'CRM settings', titles: { de: 'CRM-Einstellungen', pl: 'Ustawienia CRM', nb: 'CRM-innstillinger' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: [...CRM_WRITERS],
  },
  unique: [['key']],
  fields: {
    key: f.string({ required: true, maxLength: 40, label: 'Key' }),
    customerNumberStart: f.number({ required: true, integer: true, min: 1, label: 'Customer number start' }),
    nextCustomerNumber: f.number({ required: true, integer: true, min: 1, label: 'Next customer number' }),
    customerNumberIssued: f.boolean({ label: 'Customer number issued' }),
    identityStamp: f.string({ maxLength: 36, label: 'Identity stamp' }),
    customers: f.enum(CRM_CUSTOMER_MODES, { label: 'Customer types' }),
    inquiries: f.boolean({ label: 'Track inquiries or deals' }),
    dealTerm: f.enum(CRM_DEAL_TERMS, { label: 'Word for inquiries or deals' }),
  },
})

export default defineApp({
  name: 'OpenCRM',
  subtitle: 'Organizations, people, deals and shared activity timeline',
  description:
    'Core truth of a company’s customer relationships (B2B and B2C): organizations with lifecycle, people independent of organizations, dated roles, customizable deal pipelines with dated history, and a shared activity timeline.',
  icon: 'briefcase',
  color: 'blue',
  category: 'sales',
  services: ['mail', 'externalMail'],
  roles: {
    crmAdmin: {
      label: 'CRM Admin',
      titles: { de: 'CRM-Admin', pl: 'Administrator CRM', nb: 'CRM-administrator' },
      description: 'Manages pipelines, stages, app grants, imports, erasures, sensitive person fields and lifecycle overrides.',
      descriptions: {
        de: 'Verwaltet Pipelines, Stufen, App-Zugriffe, Importe, Löschungen, sensible Personenfelder und den Kundenstatus.',
        pl: 'Zarządza lejkami, etapami, dostępem aplikacji, importem, usuwaniem danych, wrażliwymi polami osób i statusem klienta.',
        nb: 'Administrerer pipelines, faser, apptilganger, import, sletting, sensitive personfelt og kundestatus.',
      },
      default: 'admin',
    },
    editor: {
      label: 'CRM Editor',
      titles: { de: 'CRM-Bearbeitung', pl: 'Redaktor CRM', nb: 'CRM-redaktør' },
      description: 'Creates, edits and merges organizations, people, roles, deals, notes, tasks and activities, and sends 1:1 mail.',
      descriptions: {
        de: 'Legt Organisationen, Personen, Rollen, Deals, Notizen, Aufgaben und Aktivitäten an, bearbeitet sie, führt sie zusammen und sendet 1:1-Mails.',
        pl: 'Tworzy, edytuje i scala organizacje, osoby, role, szanse, notatki, zadania i aktywności oraz wysyła maile 1:1.',
        nb: 'Oppretter, redigerer og slår sammen organisasjoner, personer, roller, avtaler, notater, oppgaver og aktiviteter, og sender 1:1-e-post.',
      },
      default: 'admin',
    },
  },
  collections: {
    organizations,
    organizationDomains,
    organizationExternalIds,
    people,
    personEmails,
    personPhones,
    personExternalIds,
    affiliations,
    pipelines,
    stages,
    deals,
    dealHistory,
    activities,
    notes,
    tasks,
    views,
    readerGrants,
    consents,
    customerNumbers,
    crmSettings,
    ...importCollections(),
  },
  contracts: {
    defines: CONTRACTS,
    holds: {
      'organization@1': {
        collection: 'organizations',
        fields: {
          name: 'name',
          domain: 'primaryDomain',
          website: 'website',
          industry: 'industry',
          sizeRange: 'sizeRange',
          country: 'country',
          address: 'address',
          phone: 'phone',
          parent: 'parent',
          externalIds: 'externalIds',
          owner: 'owner',
          customerNumber: 'customerNumber',
          mergedInto: 'mergedInto',
        },
        states: {
          prospect: ['prospect'],
          customer: ['customer'],
          former: ['former'],
          merged: ['merged'],
        },
        actions: {
          upsert: 'upsertOrganization',
          match: 'matchOrganization',
        },
        callers: 'readerGrants.apps',
      },
      'person@1': {
        collection: 'people',
        fields: {
          name: 'name',
          givenName: 'givenName',
          familyName: 'familyName',
          salutation: 'salutation',
          formOfAddress: 'formOfAddress',
          language: 'language',
          kind: 'kind',
          email: 'primaryEmail',
          phone: 'primaryPhone',
          address: 'address',
          linkedinUrl: 'linkedinUrl',
          externalIds: 'externalIds',
          owner: 'owner',
          organization: 'organization',
          customerNumber: 'customerNumber',
          objectedEmailAt: 'objectedEmailAt',
          objectedPhoneAt: 'objectedPhoneAt',
          objectedPostAt: 'objectedPostAt',
          mergedInto: 'mergedInto',
        },
        states: {
          prospect: ['prospect'],
          customer: ['customer'],
          former: ['former'],
          merged: ['merged'],
          erased: ['erased'],
        },
        actions: {
          upsert: 'upsertPerson',
          match: 'matchPerson',
          object: 'objectPerson',
          mayContact: 'mayContact',
        },
        callers: 'readerGrants.apps',
      },
      'affiliation@1': {
        collection: 'affiliations',
        fields: {
          person: 'person',
          organization: 'organization',
          title: 'title',
          primary: 'primary',
          validFrom: 'validFrom',
          validTo: 'validTo',
        },
        actions: {
          link: 'linkAffiliation',
        },
        callers: 'readerGrants.apps',
      },
      'crm-pipeline@1': {
        collection: 'pipelines',
        fields: { key: 'key', name: 'name' },
        actions: { ensurePipeline: 'ensurePipeline', followUp: 'dealFollowUp' },
      },
      'deal@2': {
        collection: 'deals',
        fields: {
          title: 'title',
          organization: 'organization',
          person: 'person',
          pipeline: 'pipeline',
          stage: 'stage',
          amount: 'amount',
          currency: 'currency',
          closeDate: 'closeDate',
          owner: 'owner',
          lostReason: 'lostReason',
        },
        states: {
          open: ['open'],
          won: ['won'],
          lost: ['lost'],
        },
        actions: {
          open: 'openDeal',
          move: 'moveDeal',
          history: 'dealHistory',
          pipelines: 'listPipelines',
        },
        callers: 'readerGrants.apps',
      },
      'activity@1': {
        collection: 'activities',
        fields: {
          kind: 'kind',
          title: 'title',
          summary: 'summary',
          direction: 'direction',
          occurredAt: 'occurredAt',
          person: 'person',
          organization: 'organization',
          deal: 'deal',
          sourceApp: 'sourceApp',
          sourceUrl: 'sourceUrl',
          externalId: 'externalId',
          author: 'author',
        },
        actions: {
          record: 'recordActivity',
        },
        callers: 'readerGrants.apps',
      },
    },
  },
})
