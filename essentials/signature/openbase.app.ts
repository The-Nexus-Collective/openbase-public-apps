import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONTRACTS } from './contract'
import { activityContract, crmDealContract, organizationContract } from './shared/crm-contracts'
import type { Drawing, Submission } from './shared/types'
import { DOCX, FIELD_TYPES, LOCALES, MAX_KEY } from './shared/types'

export const DOCUMENT_STATUSES = ['draft', 'sent', 'completed', 'declined', 'cancelled', 'expired'] as const
export const SIGNER_STATUSES = ['pending', 'signed', 'declined'] as const
export const MAIL_STATES = ['sent', 'notified', 'not_set_up', 'suppressed', 'limit', 'failed'] as const
export const ACTIVITY_KINDS = [
  'sent',
  'invited',
  'viewed',
  'code_sent',
  'signed',
  'declined',
  'reminded',
  'link_renewed',
  'completed',
  'cancelled',
  'expired',
  'forwarded',
  'mail_failed',
  'finish_failed',
] as const

/** Workspace-wide settings: one record, kept under the key `site`. */
export const settings = defineCollection({
  label: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['site'], { required: true, label: 'Scope' }),
    siteUrl: f.string({ maxLength: 300, label: 'Public address', description: 'Where signers open their links, e.g. https://sign.example.com; empty: the app’s own address.' }),
    fromAddress: f.string({ maxLength: 254, label: 'Send from', description: 'Address of the shared mailbox mails to signers go out from, when the app reaches more than one.' }),
    senders: f.text({ maxLength: 4_000, label: 'Shared mailboxes the app sends from', description: 'Written by the app when it checks, one mailbox per line as "name: address, address"; only the app sees which mailboxes it is a member of.' }),
    checkedAt: f.datetime({ label: 'Mailboxes checked', description: 'Empty while a check is due.' }),
    remindEvery: f.number({ integer: true, min: 0, max: 30, label: 'Remind every (days)', description: 'Default for new documents; 0 sends no reminders.' }),
    expiresIn: f.number({ integer: true, min: 1, max: 365, label: 'Signing period (days)', description: 'Default for new documents.' }),
  },
})

/**
 * The workspace's signing certificate: a self-signed RSA key made by the app
 * the first time a document is sent. Members read the certificate to check
 * signed PDFs; the private key is readable by the app only.
 */
export const keys = defineCollection({
  label: 'Signing certificate', titles: { de: 'Signaturzertifikat', pl: 'Certyfikat podpisu', nb: 'Signeringssertifikat' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['app'], sensitive: ['app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['site'], { required: true, label: 'Scope' }),
    privateKey: f.text({ maxLength: 4_000, sensitive: 'personal', label: 'Private key', description: 'PKCS#8, base64.' }),
    certificate: f.text({ required: true, maxLength: 4_000, label: 'Certificate', description: 'X.509, DER as base64.' }),
    fingerprint: f.string({ required: true, maxLength: 64, label: 'SHA-256 fingerprint' }),
    validUntil: f.datetime({ required: true, label: 'Valid until' }),
  },
})

/**
 * A PDF to be signed, or a template to start such documents from. `file` is
 * the working copy: each signature lands in a new version of it. Once every
 * signer signed, `signed` holds the final PDF with the workspace's digital
 * signature and `certificate` the completion certificate. `linkKey` derives
 * the signers' links; only the owner and the app read it.
 */
export const documents = defineCollection({
  label: 'Documents', titles: { de: 'Dokumente', pl: 'Dokumenty', nb: 'Dokumenter' },
  classification: 'personal',
  writes: 'actions',
  opens: '/documents/:id',
  access: {
    owner: 'owner',
    read: ['owner', 'field:viewers', 'rel:signers.person', 'members:public', 'app'],
    write: ['owner', 'app'],
    sensitive: ['owner', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'draft',
    transitions: {
      send: { from: ['draft'], to: 'sent', label: 'Send', by: ['owner'], sets: ['sentAt', 'expiresAt', 'fileSha256'] },
      complete: { from: ['sent'], to: 'completed', label: 'Complete', by: ['app'], sets: ['signed', 'certificate', 'sha256', 'completedAt', 'signedCount', 'waitingFor'] },
      decline: { from: ['sent'], to: 'declined', label: 'Decline', by: ['app'], sets: ['reason', 'endedAt', 'waitingFor'] },
      cancel: { from: ['sent'], to: 'cancelled', label: 'Cancel', by: ['owner'], sets: ['reason', 'endedAt', 'waitingFor'] },
      expire: { from: ['sent'], to: 'expired', label: 'Expire', by: ['app'], sets: ['endedAt', 'waitingFor'] },
    },
    final: ['completed', 'declined', 'cancelled', 'expired'],
  },
  fields: {
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Title' }),
    message: f.text({ maxLength: 2_000, label: 'Message to the signers' }),
    kind: f.enum(['document', 'template'], { required: true, label: 'Kind' }),
    owner: f.person({ required: true, label: 'Owner' }),
    viewers: f.people({ label: 'Shared with', description: 'Colleagues who follow the document without signing it.' }),
    public: f.boolean({ label: 'Everyone may use it', description: 'Templates only: every member may start documents from it.' }),
    language: f.enum(LOCALES, { required: true, label: 'Language of the mails and the signing page' }),
    file: f.file({ required: true, accept: ['application/pdf'], maxSizeMb: 25, label: 'PDF' }),
    source: f.file({ accept: [DOCX, 'application/pdf'], maxSizeMb: 25, label: 'Word file', description: 'A template written in Word, or a document filled from one; the OS turns it into the PDF (ADR 0057). The create dialog\'s one upload lands here too; a PDF is copied into `file` and never stays here.' }),
    wordKeys: f.json<string[]>({ label: 'Placeholders', description: 'The {{keys}} the Word file asks for, read when it was uploaded.' }),
    converting: f.string({ maxLength: 60, label: 'Converting', description: 'Set while the OS turns the Word file into the PDF: the mark of that conversion, which its file job carries; empty once it ended.' }),
    sendWhenReady: f.json<{ expiresAt: string | null }>({ label: 'Send when ready', description: 'A request from a Word template goes out once its PDF is made.' }),
    signed: f.file({ accept: ['application/pdf'], maxSizeMb: 30, label: 'Signed PDF' }),
    certificate: f.file({ accept: ['application/pdf'], maxSizeMb: 5, label: 'Completion certificate' }),
    status: f.enum(DOCUMENT_STATUSES, { required: true, label: 'Status' }),
    order: f.enum(['sequential', 'parallel'], { required: true, label: 'Signing order' }),
    verifyEmail: f.boolean({ label: 'Code by mail before signing', description: 'Signers outside the workspace confirm their address with a one-time code.' }),
    remindEvery: f.number({ integer: true, min: 0, max: 30, label: 'Remind every (days)' }),
    expiresIn: f.number({ integer: true, min: 1, max: 365, label: 'Signing period (days)' }),
    sentAt: f.datetime({ label: 'Sent' }),
    expiresAt: f.datetime({ label: 'Signing open until' }),
    completedAt: f.datetime({ label: 'Completed' }),
    endedAt: f.datetime({ label: 'Ended' }),
    reason: f.string({ maxLength: 500, label: 'Reason' }),
    fileSha256: f.string({ maxLength: 64, label: 'SHA-256 of the working copy', description: 'Each signature is refused when the PDF changed since the app last wrote it.' }),
    sha256: f.string({ maxLength: 64, label: 'SHA-256 of the signed PDF' }),
    linkKey: f.string({ maxLength: 64, sensitive: 'personal', label: 'Link key' }),
    reference: f.string({ maxLength: 200, label: 'Reference', description: 'The id the app that sent the request keeps for it, e.g. the ref of an employment.' }),
    subject: f.string({ maxLength: 200, label: 'CRM record', description: 'Ref of a deal@2 or organization@1 record this document belongs to.' }),
    signerCount: f.number({ integer: true, min: 0, max: 50, label: 'Signers' }),
    signedCount: f.number({ integer: true, min: 0, max: 50, label: 'Signed' }),
    waitingFor: f.json<string[]>({ label: 'Waiting for', description: 'The roles, or names, of the signers whose turn it is.' }),
  },
})

/**
 * Who signs a document, in `position` order. Everyone signs on the page their
 * mailed link opens; people of the workspace (`person`) may also sign in the
 * app, where their signature waits in `submission` until the app puts it into
 * the PDF. A member's link is made with their own `linkKey`, which only the app
 * reads: the document's key is readable by its owner, who must not be able to
 * sign as a colleague. In a template, `role` names the signer to be.
 */
export const signers = defineCollection({
  label: 'Signers', titles: { de: 'Unterzeichnende', pl: 'Podpisujący', nb: 'Signerende' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['field:person', 'app'], write: ['field:person', 'app'], inherit: ['document'], sensitive: ['app'] },
  unique: [
    ['document', 'address'],
    ['document', 'person'],
  ],
  fields: {
    document: f.ref('documents', { required: true, label: 'Document' }),
    position: f.number({ required: true, integer: true, min: 1, max: 50, label: 'Order' }),
    role: f.string({ maxLength: 80, label: 'Role', description: 'E.g. "Customer"; templates name their signers by role.' }),
    name: f.string({ maxLength: 120, search: true, label: 'Name' }),
    address: f.string({ maxLength: 254, search: true, label: 'Mail address' }),
    person: f.person({ label: 'Member' }),
    status: f.enum(SIGNER_STATUSES, { required: true, label: 'Status' }),
    nonce: f.string({ maxLength: 32, label: 'Link version', description: 'A new value makes earlier links stop working.' }),
    linkKey: f.string({ maxLength: 64, sensitive: 'personal', label: 'Link key', description: 'Members only; the app alone reads it.' }),
    byLink: f.boolean({ label: 'Signed by link', description: 'A member who signed through their mailed link, not signed in.' }),
    viewedAt: f.datetime({ label: 'Opened' }),
    signedAt: f.datetime({ label: 'Signed' }),
    declinedAt: f.datetime({ label: 'Declined' }),
    reason: f.string({ maxLength: 500, label: 'Reason for declining' }),
    submission: f.json<Submission>({ label: 'Waiting signature', description: 'What a member submitted, until the app put it into the PDF.' }),
    remindAt: f.datetime({ label: 'Reminder asked for' }),
    mailedKey: f.string({ maxLength: 80, label: 'Last mail' }),
    mailState: f.enum(MAIL_STATES, { label: 'Mail' }),
    codeHash: f.string({ maxLength: 64, sensitive: 'personal', label: 'Code' }),
    codeUntil: f.datetime({ label: 'Code valid until' }),
    codeTries: f.number({ integer: true, min: 0, max: 100, label: 'Wrong codes' }),
  },
})

/**
 * A place on a page a signer fills in. Positions are shares of the page as it
 * is shown (0..1 from the top left), so they fit every zoom.
 */
export const fields = defineCollection({
  label: 'Fields', titles: { de: 'Felder', pl: 'Pola', nb: 'Felt' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['document'] },
  fields: {
    document: f.ref('documents', { required: true, label: 'Document' }),
    signer: f.ref('signers', { label: 'Signer' }),
    type: f.enum(FIELD_TYPES, { required: true, label: 'Type' }),
    page: f.number({ required: true, integer: true, min: 1, max: 2_000, label: 'Page' }),
    x: f.number({ required: true, min: 0, max: 1, label: 'Left' }),
    y: f.number({ required: true, min: 0, max: 1, label: 'Top' }),
    w: f.number({ required: true, min: 0.005, max: 1, label: 'Width' }),
    h: f.number({ required: true, min: 0.005, max: 1, label: 'Height' }),
    required: f.boolean({ label: 'Required' }),
    label: f.string({ maxLength: 120, label: 'Label' }),
    options: f.text({ maxLength: 2_000, label: 'Choices', description: 'Dropdowns: one choice per line.' }),
    value: f.text({ maxLength: 2_000, label: 'Value' }),
    key: f.string({ maxLength: MAX_KEY, label: 'Key', description: 'Value fields of templates: what fills them, as a dotted path such as employee.firstName.' }),
    drawing: f.json<Drawing>({ label: 'Drawing', description: 'A drawn signature or initials as an SVG path.' }),
    filledAt: f.datetime({ label: 'Filled in' }),
  },
})

/** What happened to a document after it was sent: the audit trail of its completion certificate. */
/**
 * A template filled for one person, to look at before it is sent
 * (`signature-request@1` `preview`). Only who asked for it reads it; it is
 * deleted an hour after it was made. A Word template's preview gets its PDF
 * from the OS like a document does.
 */
export const previews = defineCollection({
  label: 'Previews', titles: { de: 'Vorschauen', pl: 'Podglądy', nb: 'Forhåndsvisninger' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'owner', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    owner: f.person({ required: true, label: 'Asked by' }),
    template: f.string({ required: true, maxLength: 40, label: 'Template' }),
    file: f.file({ accept: ['application/pdf'], maxSizeMb: 30, label: 'PDF' }),
    source: f.file({ accept: [DOCX], maxSizeMb: 25, label: 'Filled Word file' }),
    converting: f.string({ maxLength: 100, label: 'Conversion job' }),
    failed: f.boolean({ label: 'Could not be made' }),
  },
})

export const activities = defineCollection({
  label: 'Audit trail', titles: { de: 'Prüfpfad', pl: 'Ścieżka audytu', nb: 'Revisjonsspor' },
  kind: 'journal',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['document'] },
  guarantees: { revision: true },
  fields: {
    document: f.ref('documents', { required: true, onDelete: 'restrict', label: 'Document' }),
    signer: f.ref('signers', { onDelete: 'restrict', label: 'Signer' }),
    kind: f.enum(ACTIVITY_KINDS, { required: true, label: 'What' }),
    actor: f.person({ label: 'Member' }),
    name: f.string({ maxLength: 120, label: 'Name' }),
    address: f.string({ maxLength: 254, label: 'Mail address' }),
    detail: f.string({ maxLength: 500, label: 'Detail' }),
    sha256: f.string({ maxLength: 64, label: 'SHA-256 of the PDF' }),
  },
})

export default defineApp({
  name: 'OpenSignature',
  description:
    'Sign PDFs yourself or send them to several signers, in order or all at once. Signers sign on a page their mail opens, without signing in; the finished PDF carries a digital signature and comes with a completion certificate and audit trail.',
  subtitle: 'Sign documents and collect signatures',
  icon: 'pen',
  color: 'purple',
  category: 'productivity',
  upstream: { repo: 'https://github.com/OpenSignLabs/OpenSign', tag: 'v3.1.1', license: 'AGPL-3.0-only' },
  collections: { settings, keys, documents, signers, fields, previews, activities },
  services: ['mailboxes'],
  surfaces: {
    'record:deal@2': { title: 'Signatures', titles: { de: 'Signaturen', pl: 'Podpisy', nb: 'Signaturer' } },
    'record:organization@1': { title: 'Signatures', titles: { de: 'Signaturen', pl: 'Podpisy', nb: 'Signaturer' } },
  },
  contracts: {
    defines: {
      ...CONTRACTS,
      'deal@2': crmDealContract,
      'organization@1': organizationContract,
      'activity@1': activityContract,
    },
    asks: ['deal@2', 'organization@1', 'activity@1'],
    callsAsApp: ['activity@1'],
    holds: {
      'signature-request@1': {
        collection: 'documents',
        fields: {
          title: 'title',
          message: 'message',
          owner: 'owner',
          order: 'order',
          reference: 'reference',
          signerCount: 'signerCount',
          signedCount: 'signedCount',
          waitingFor: 'waitingFor',
          sentAt: 'sentAt',
          expiresAt: 'expiresAt',
          completedAt: 'completedAt',
          endedAt: 'endedAt',
          reason: 'reason',
          signed: 'signed',
        },
        actions: { templates: 'listTemplates', request: 'sendFromTemplate', cancel: 'cancelRequest', preview: 'previewFromTemplate' },
        states: { sent: ['sent'], completed: ['completed'], declined: ['declined'], cancelled: ['cancelled'], expired: ['expired'] },
      },
    },
  },
})
