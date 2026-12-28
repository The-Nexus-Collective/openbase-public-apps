import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import {
  accountContract,
  leadContract,
  marketContract,
  messageContract,
} from './shared/contracts'
import { crmDealContract, organizationContract, personContract } from './shared/crm-contracts'
import { leadV2Contract, targetAccountContract } from './shared/outbound-contracts'
import { knowledgeContract } from './shared/knowledge'
import { SURFACE_TITLES } from './shared/surfaces'

export const MODEL = 'anthropic/claude-sonnet-5.6'

export const CREATOR_CHANNELS = ['linkedin', 'youtube', 'tiktok', 'podcast', 'newsletter'] as const
export const CREATOR_KINDS = ['ugc_creator', 'affiliate', 'customer_advocate'] as const
export const CREATOR_STATUSES = ['invited', 'active', 'paused', 'archived'] as const
export const BRIEF_STATUSES = ['open', 'submitted', 'approved', 'revision_requested', 'archived'] as const
export const DELIVERABLE_STATUSES = ['submitted', 'approved', 'rejected'] as const
export const PAYOUT_KINDS = ['flat_fee', 'commission'] as const

export const portalConfig = defineCollection({
  label: 'Creator portal & referral configuration', titles: { de: 'Creator-Portal & Empfehlungseinstellungen', pl: 'Portal twórców i ustawienia poleceń', nb: 'Skaperportal og henvisningsoppsett' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['role:partnerManager', 'admin', 'app'],
    write: ['admin', 'app'],
  },
  fields: {
    referralBaseUrl: f.string({ required: true, maxLength: 500, label: 'Referral landing base URL' }),
    defaultCommissionBps: f.number({ required: true, min: 0, max: 5_000, integer: true, label: 'Default referral commission (bps)' }),
    referralHookId: f.string({ maxLength: 120, label: 'Referral attribution webhook ID' }),
    referralHookUrl: f.string({ maxLength: 500, label: 'Referral attribution webhook URL' }),
  },
})

export const creators = defineCollection({
  label: 'Creators, affiliates & customer advocates', titles: { de: 'Creator, Affiliates & Kundenfürsprecher', pl: 'Twórcy, partnerzy afiliacyjni i ambasadorzy klientów', nb: 'Skapere, affiliates og kundeambassadører' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['role:partnerManager', 'admin', 'app'],
    write: ['role:partnerManager', 'admin', 'app'],
  },
  unique: [['email'], ['referralCode']],
  lifecycle: {
    field: 'status',
    initial: 'invited',
    transitions: {
      activateCreator: { from: ['invited'], to: 'active', by: ['role:partnerManager', 'admin', 'app'] },
      pauseCreator: { from: ['active'], to: 'paused', by: ['role:partnerManager', 'admin', 'app'] },
      resumeCreator: { from: ['paused'], to: 'active', by: ['role:partnerManager', 'admin', 'app'] },
      archiveCreator: { from: ['invited', 'active', 'paused'], to: 'archived', by: ['role:partnerManager', 'admin', 'app'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Creator or advocate name' }),
    email: f.string({ required: true, maxLength: 254, search: true, label: 'Email address' }),
    handle: f.string({ maxLength: 120, search: true, label: 'Social handle / channel slug' }),
    channel: f.enum(CREATOR_CHANNELS, { required: true, label: 'Primary channel' }),
    kind: f.enum(CREATOR_KINDS, { required: true, label: 'Partner type' }),
    accountRef: f.string({ maxLength: 300, label: 'Legacy Pipeline customer account ref (account@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref (organization@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account ref (target-account@1)' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref (person@1)' }),
    dealRef: f.string({ maxLength: 300, label: 'OpenCRM won deal ref (deal@2)' }),
    referralCode: f.string({ required: true, maxLength: 80, search: true, label: 'Unique UTM / referral code' }),
    status: f.enum(CREATOR_STATUSES, { required: true, label: 'Status' }),
  },
})

export const briefs = defineCollection({
  label: 'Creator briefs & customer story invitations', titles: { de: 'Creator-Briefings & Einladungen zu Kundengeschichten', pl: 'Briefy dla twórców i zaproszenia do historii klientów', nb: 'Skaperbriefer og invitasjoner til kundehistorier' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:partnerManager', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'open',
    transitions: {
      markBriefSubmitted: { from: ['open', 'revision_requested'], to: 'submitted', by: ['role:partnerManager', 'admin', 'app'] },
      approveBrief: { from: ['submitted'], to: 'approved', by: ['role:partnerManager', 'admin', 'app'] },
      requestBriefRevision: { from: ['submitted'], to: 'revision_requested', by: ['role:partnerManager', 'admin', 'app'] },
      archiveBrief: { from: ['open', 'submitted', 'approved', 'revision_requested'], to: 'archived', by: ['role:partnerManager', 'admin', 'app'] },
    },
  },
  fields: {
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Brief title' }),
    creator: f.ref('creators', { required: true, onDelete: 'restrict', label: 'Assigned creator' }),
    dealRef: f.string({ maxLength: 300, label: 'OpenCRM won deal ref (deal@2)' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    talkingPoints: f.text({ required: true, maxLength: 3_000, label: 'Brain-grounded talking points' }),
    prohibitedClaims: f.text({ maxLength: 2_000, label: 'Prohibited claims & compliance guardrails' }),
    payoutMinor: f.number({ required: true, min: 0, integer: true, label: 'Agreed flat fee (minor units)' }),
    currency: f.string({ required: true, maxLength: 10, label: 'Currency' }),
    rightsMonths: f.number({ required: true, min: 1, max: 60, integer: true, label: 'Paid usage-rights window (months)' }),
    status: f.enum(BRIEF_STATUSES, { required: true, label: 'Status' }),
  },
})

export const deliverables = defineCollection({
  label: 'Submitted creator deliverables & compliance checks', titles: { de: 'Eingereichte Creator-Leistungen & Compliance-Prüfungen', pl: 'Przesłane materiały twórców i kontrole zgodności', nb: 'Innsendte skaperleveranser og samsvarskontroller' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:partnerManager', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'submitted',
    transitions: {
      approveDeliverable: { from: ['submitted'], to: 'approved', by: ['role:partnerManager', 'admin', 'app'] },
      rejectDeliverable: { from: ['submitted'], to: 'rejected', by: ['role:partnerManager', 'admin', 'app'] },
    },
  },
  fields: {
    brief: f.ref('briefs', { required: true, onDelete: 'restrict', label: 'Brief' }),
    creator: f.ref('creators', { required: true, onDelete: 'restrict', label: 'Creator' }),
    assetUrl: f.string({ required: true, maxLength: 500, label: 'Video / draft post URL' }),
    captionText: f.text({ required: true, maxLength: 4_000, label: 'Post caption & transcript excerpt' }),
    disclosureCheckPassed: f.boolean({ required: true, label: 'FTC / GDPR #ad disclosure present' }),
    aiComplianceScore: f.number({ required: true, min: 0, max: 100, integer: true, label: 'AI brand-safety score' }),
    aiReviewNotes: f.text({ maxLength: 2_000, label: 'AI compliance review notes' }),
    rightsExpiresAt: f.datetime({ label: 'Usage rights expiration date' }),
    status: f.enum(DELIVERABLE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const payoutLedger = defineCollection({
  label: 'Creator fee & referral commission journal', titles: { de: 'Journal zu Creator-Honoraren & Empfehlungsprovisionen', pl: 'Dziennik honorariów twórców i prowizji z poleceń', nb: 'Logg over skaperhonorarer og henvisningsprovisjoner' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['role:partnerManager', 'admin', 'app'],
    write: ['role:partnerManager', 'admin', 'app'],
  },
  fields: {
    creator: f.ref('creators', { required: true, onDelete: 'restrict', label: 'Creator' }),
    brief: f.ref('briefs', { onDelete: 'restrict', label: 'Associated brief' }),
    kind: f.enum(PAYOUT_KINDS, { required: true, label: 'Payout kind' }),
    amountMinor: f.number({ required: true, min: 0, integer: true, label: 'Amount (minor units)' }),
    currency: f.string({ required: true, maxLength: 10, label: 'Currency' }),
    leadRef: f.string({ maxLength: 300, label: 'Attributed Pipeline lead ref (lead@2 or legacy lead@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Attributed Pipeline lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Creator OpenCRM person ref (person@1)' }),
    referredPersonRef: f.string({ maxLength: 300, label: 'Referred lead OpenCRM person ref (person@1)' }),
    note: f.string({ maxLength: 500, label: 'Ledger note' }),
  },
})

export const syncState = defineCollection({
  label: 'CRM sync cursors', titles: { de: 'Stand des CRM-Abgleichs', pl: 'Stan synchronizacji z CRM', nb: 'Status for CRM-synkronisering' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:partnerManager', 'admin', 'app'],
  },
  unique: [['scope']],
  fields: {
    scope: f.enum(['deal_v2', 'person_erasure'], { required: true, label: 'Sync scope' }),
    cursor: f.string({ maxLength: 2_000, label: 'Last processed changes cursor' }),
    lastReconciledAt: f.datetime({ label: 'Last reconciled at' }),
    lastError: f.string({ maxLength: 500, label: 'Last sync note' }),
  },
})

export const legacyRefMap = defineCollection({
  label: 'Mapped legacy Pipeline refs', titles: { de: 'Zugeordnete alte Pipeline-Verweise', pl: 'Przypisane dawne odwołania Pipeline', nb: 'Tilordnede eldre Pipeline-referanser' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:partnerManager', 'admin', 'app'],
  },
  unique: [['legacyRef']],
  fields: {
    legacyRef: f.string({ required: true, maxLength: 300, label: 'Legacy account@1 or lead@1 ref' }),
    kind: f.enum(['account', 'lead'], { required: true, label: 'Legacy ref kind' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref (organization@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account ref (target-account@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref (person@1)' }),
    mappedAt: f.datetime({ required: true, label: 'Mapped at' }),
  },
})

export default defineApp({
  name: 'Creators',
  description:
    'Creator, affiliate and customer-advocacy engine with external customer-token Creator Portal, AI disclosure & Brain compliance review, usage-rights tracking and UTM referral payouts for OpenGTM.',
  services: ['ai', 'web'],
  models: [MODEL],
  customers: {
    collection: 'creators',
  },
  roles: {
    partnerManager: {
      label: 'Partner & Creator Manager', titles: { de: 'Partner- und Creator-Management', pl: 'Opieka nad partnerami i twórcami', nb: 'Partner- og skaperansvar' },
      description: 'Enrolls creators and customer advocates, issues briefs, approves deliverables and manages referral payouts.', descriptions: { de: 'Nimmt Creator und Kundenfürsprecher auf, vergibt Briefings, gibt Leistungen frei und verwaltet Empfehlungsauszahlungen.', pl: 'Przyjmuje twórców i ambasadorów klientów, wydaje briefy, zatwierdza materiały i zarządza wypłatami za polecenia.', nb: 'Tar inn skapere og kundeambassadører, gir briefer, godkjenner leveranser og styrer henvisningsutbetalinger.' },
      default: 'admin',
    },
  },
  surfaces: {
    'nav:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
    'record:organization@1': { title: SURFACE_TITLES.account.en, titles: SURFACE_TITLES.account },
  },
  collections: {
    portalConfig,
    creators,
    briefs,
    deliverables,
    payoutLedger,
    syncState,
    legacyRefMap,
  },
  widgets: {
    creatorPulse: {
      title: 'Creator Deliverables & Referral Revenue',
      description: 'Shows active creators, approved deliverables, active usage rights and referral leads attributed.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
      'account@1': accountContract,
      'lead@1': leadContract,
      'knowledge@1': knowledgeContract,
      'organization@1': organizationContract,
      'person@1': personContract,
      'deal@2': crmDealContract,
      'target-account@1': targetAccountContract,
      'lead@2': leadV2Contract,
    },
    asks: [
      'market@1',
      'message@1',
      'knowledge@1',
      'organization@1',
      'person@1',
      'deal@2',
      'target-account@1',
      'lead@2',
    ],
    callsAsApp: ['deal@2', 'target-account@1', 'lead@2'],
  },
})
