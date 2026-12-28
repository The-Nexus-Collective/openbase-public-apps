import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { SURFACE_TITLES } from './shared/surfaces'

export const NOTES_MODEL = 'openbase:standard'

export const MODES = ['off', 'optIn', 'participants', 'always'] as const
export const MEET_ACCESS = ['allowed', 'denied'] as const
export const SHARE_LIMITS = ['host', 'participants', 'workspace'] as const
export const NOTE_STATUSES = ['waiting', 'writing', 'ready', 'skipped', 'failed'] as const
export const NOTE_REASONS = ['budget', 'residency', 'not_allowed', 'error'] as const

export const notes = defineCollection({
  label: 'Meeting notes', titles: { de: 'Meeting-Notizen', pl: 'Notatki ze spotkań', nb: 'Møtenotater' },
  classification: 'personal',
  writes: 'actions',
  // Access comes strictly from the note's own host and viewer list, never from the meeting room.
  access: { owner: 'host', read: ['owner', 'field:viewers', 'app'], write: ['owner', 'app'] },
  unique: [['capture']],
  opens: '/n/:id',
  fields: {
    meeting: f.string({ required: true, maxLength: 300, label: 'Meeting' }),
    meetingTitle: f.string({ maxLength: 200, search: true, label: 'Meeting title' }),
    session: f.string({ required: true, maxLength: 64, label: 'Call session' }),
    capture: f.string({ required: true, maxLength: 64, label: 'Capture id' }),
    host: f.person({ required: true, label: 'Host' }),
    status: f.enum(NOTE_STATUSES, { required: true, label: 'Status' }),
    reason: f.enum(NOTE_REASONS, { label: 'Reason' }),
    startedAt: f.datetime({ required: true, label: 'Started at' }),
    endedAt: f.datetime({ label: 'Ended at' }),
    language: f.string({ maxLength: 35, label: 'Spoken language' }),
    summary: f.text({ maxLength: 20_000, search: true, label: 'Summary' }),
    decisions: f.json({ label: 'Decisions' }),
    questions: f.json({ label: 'Open questions' }),
    transcript: f.file({ accept: ['text/plain'], maxSizeMb: 50, label: 'Transcript' }),
    passages: f.file({ accept: ['application/json'], maxSizeMb: 50, label: 'Speaker passages' }),
    participants: f.json({ label: 'Call participants' }),
    partial: f.boolean({ label: 'Partial capture' }),
    generation: f.string({ required: true, maxLength: 64, label: 'Generation token' }),
    instruction: f.text({ maxLength: 2_000, label: 'Last regenerate instruction' }),
    editedAt: f.datetime({ label: 'Edited at' }),
    viewers: f.people({ label: 'Shared with' }),
    recapSent: f.people({ label: 'Recap mailed to' }),
  },
})

export const noteActions = defineCollection({
  label: 'Action items', titles: { de: 'Aufgaben', pl: 'Zadania', nb: 'Oppgaver' },
  classification: 'personal',
  writes: 'actions',
  // Readers follow the parent note; the host writes via inheritance and an item's owner may tick `done` in tickAction.
  access: { read: ['app'], write: ['field:ownerId', 'app'], inherit: ['note'] },
  fields: {
    note: f.ref('notes', { required: true, label: 'Note' }),
    text: f.string({ required: true, maxLength: 1_000, label: 'Action item' }),
    ownerId: f.person({ label: 'Owner' }),
    ownerName: f.string({ maxLength: 200, label: 'Owner name' }),
    due: f.date({ label: 'Due date' }),
    done: f.boolean({ required: true, label: 'Done' }),
    position: f.number({ required: true, integer: true, min: 0, label: 'Position' }),
  },
})

export const settings = defineCollection({
  label: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'] as const, { required: true, label: 'Scope' }),
    mode: f.enum(MODES, { required: true, label: 'When notes are taken' }),
    limit: f.enum(SHARE_LIMITS, { required: true, label: 'Maximum sharing scope' }),
    instruction: f.text({ maxLength: 2_000, label: 'Additional instruction for notes' }),
    meetAccess: f.enum(MEET_ACCESS, { label: 'Meet permission' }),
  },
})

export const callStates = defineCollection({
  label: 'Meeting call states', titles: { de: 'Anrufstatus der Meetings', pl: 'Stany połączeń spotkań', nb: 'Samtalestatus for møter' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['members', 'app'] },
  unique: [['meeting']],
  fields: {
    meeting: f.string({ required: true, maxLength: 300, label: 'Meeting' }),
    live: f.boolean({ label: 'Call is running' }),
    capturing: f.boolean({ label: 'Notes are being taken for the running call' }),
    captureSession: f.string({ maxLength: 64, label: 'Session currently captured' }),
    optedOut: f.boolean({ label: 'Host switched notes off for the running call' }),
    optOutSession: f.string({ maxLength: 64, label: 'Session the host opted out of' }),
  },
})

export default defineApp({
  name: 'Notetaker',
  subtitle: 'Meeting notes and action items from your calls',
  description:
    'A plugin for OpenMeet that turns speaker-labelled meeting transcripts into structured notes with summaries, decisions, action items with owners and due dates, and open questions.',
  icon: 'note',
  color: 'amber',
  category: 'communication',
  services: ['ai', 'mailboxes'],
  models: [NOTES_MODEL],
  collections: { notes, noteActions, settings, callStates },
  contracts: {
    asks: ['meeting@1'],
    callsAsApp: ['meeting@1'],
  },
  surfaces: {
    'record:meeting@1': { title: SURFACE_TITLES.meeting.en, titles: SURFACE_TITLES.meeting },
  },
})
