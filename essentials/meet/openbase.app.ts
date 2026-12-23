import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { meetingContract } from './contract'

export const rooms = defineCollection({
  label: 'Meetings', titles: { de: 'Meetings', pl: 'Spotkania', nb: 'Møter' },
  classification: 'personal',
  access: { owner: 'host', read: ['owner', 'field:cohosts', 'rel:members.person', 'field:plugins', 'app'], write: ['owner', 'field:cohosts', 'app'] },
  unique: [['code']],
  fields: {
    title: f.string({ required: true, maxLength: 200, label: 'Title' }),
    code: f.string({ required: true, maxLength: 12, label: 'Meeting code, e.g. abc-defg-hij' }),
    host: f.person({ required: true, label: 'Host' }),
    cohosts: f.people({ label: 'Co-hosts: moderate the meeting with the host' }),
    access: f.enum(['workspace', 'invited'] as const, { label: 'Who joins without asking: the whole workspace or only invited people' }),
    lobby: f.boolean({ label: 'Colleagues wait until a host lets them in, too' }),
    guests: f.boolean({ label: 'People outside the workspace may join with the guest link' }),
    recordable: f.boolean({ label: 'Hosts may record the meeting' }),
    start: f.datetime({ label: 'Planned start' }),
    end: f.datetime({ label: 'Planned end' }),
    calendar: f.string({ maxLength: 200, label: 'Calendar of the planned event' }),
    uid: f.string({ maxLength: 300, label: 'UID of the planned event' }),
    link: f.string({ maxLength: 500, label: 'Meeting link, opened in the browser' }),
    guestUrl: f.string({ maxLength: 500, label: 'Guest link' }),
    guestInvite: f.string({ maxLength: 64, label: 'Id of the guest link' }),
    notes: f.text({ maxLength: 5000, label: 'Description' }),
    lastUsed: f.datetime({ label: 'Last meeting started' }),
    inCall: f.number({ label: 'People in the meeting right now' }),
    phase: f.enum(['new', 'idle', 'live'] as const, { backfill: 'new', label: 'Call phase: new until the first call starts, live during a call, idle afterwards' }),
    plugins: f.apps({ label: 'Apps that may read this meeting and receive its contract events' }),
    optOutSession: f.string({ maxLength: 64, label: 'Session id a host opted out of app capture for' }),
    recording: f.file({ accept: ['video/mp4'], maxSizeMb: 5120, label: 'Latest recording' }),
    recordedAt: f.datetime({ label: 'Latest recording made' }),
  },
  lifecycle: {
    field: 'phase',
    initial: 'new',
    transitions: {
      goLive: { from: ['new', 'idle'], to: 'live', label: 'Call started', by: ['app'], sets: ['inCall', 'lastUsed'] },
      goIdle: { from: ['live'], to: 'idle', label: 'Call ended', by: ['app'], sets: ['inCall'] },
    },
  },
})

/** One record per transcript capture of a room's call; transcripts stay while audio follows retention. */
export const captures = defineCollection({
  label: 'Captures', titles: { de: 'Aufzeichnungen', pl: 'Nagrania', nb: 'Opptak' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['field:readers', 'app'], write: ['app'], inherit: ['room'] },
  unique: [['capture']],
  fields: {
    room: f.ref('rooms', { required: true, label: 'Meeting' }),
    session: f.string({ required: true, maxLength: 64, label: 'Call session id' }),
    capture: f.string({ required: true, maxLength: 64, label: 'OS capture id' }),
    status: f.enum(['live', 'ended'] as const, { required: true, label: 'Status' }),
    startedAt: f.datetime({ required: true, label: 'Started at' }),
    endedAt: f.datetime({ label: 'Ended at' }),
    participants: f.json({ label: 'Participants: [{ identity, kind, id, name }]' }),
    transcriptStatus: f.enum(['none', 'recording', 'processing', 'done', 'failed', 'skipped'] as const, { required: true, label: 'Transcript status' }),
    reason: f.enum(['budget', 'residency'] as const, { label: 'Why transcription was skipped' }),
    partial: f.boolean({ label: 'Whether some tracks could not be captured or transcribed' }),
    transcript: f.file({ accept: ['text/plain'], maxSizeMb: 50, label: 'Transcript text' }),
    passages: f.file({ accept: ['application/json'], maxSizeMb: 50, label: 'Speaker passages JSON' }),
    startedBy: f.string({ required: true, maxLength: 80, label: 'Person id or app:<id> that started the capture' }),
    readers: f.apps({ label: 'Apps that may read this capture' }),
  },
})

/**
 * Mixed audio of a capture, kept in its own child collection so retention can
 * delete and purge the audio bytes without removing the capture's transcript.
 */
export const captureSounds = defineCollection({
  label: 'Capture audio', titles: { de: 'Ton der Aufzeichnungen', pl: 'Dźwięk nagrań', nb: 'Lyd fra opptak' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['capture'] },
  unique: [['capture']],
  fields: {
    capture: f.ref('captures', { required: true, label: 'Capture' }),
    sound: f.file({ accept: ['audio/ogg'], maxSizeMb: 200, label: 'Mixed meeting audio' }),
    capturedAt: f.datetime({ required: true, label: 'When the capture finished, for retention' }),
  },
})

/** Workspace admin settings for meeting plugins: apps allowed to transcribe (`callers` of meeting@1) and audio retention. */
export const transcribers = defineCollection({
  label: 'Transcribing apps', titles: { de: 'Transkribierende Apps', pl: 'Aplikacje transkrybujące', nb: 'Apper som transkriberer' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  fields: {
    apps: f.apps({ label: 'Apps that may transcribe meetings' }),
    soundDays: f.number({ integer: true, min: 0, max: 365, label: 'Days to keep meeting audio (0 deletes right after transcription)' }),
  },
})

export const members = defineCollection({
  label: 'Invited colleagues', titles: { de: 'Eingeladene Kolleg:innen', pl: 'Zaproszeni współpracownicy', nb: 'Inviterte kolleger' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['app'], inherit: ['room'] },
  unique: [['room', 'person']],
  fields: {
    room: f.ref('rooms', { required: true, label: 'Meeting' }),
    person: f.person({ required: true, label: 'Person' }),
  },
})

export const requests = defineCollection({
  label: 'Requests to join', titles: { de: 'Beitrittsanfragen', pl: 'Prośby o dołączenie', nb: 'Forespørsler om å bli med' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['app'], inherit: ['room'] },
  unique: [['room', 'person']],
  fields: {
    room: f.ref('rooms', { required: true, label: 'Meeting' }),
    person: f.person({ required: true, label: 'Person asking' }),
    code: f.string({ required: true, maxLength: 12, label: 'Meeting code they used' }),
    link: f.string({ maxLength: 500, label: 'Guest link they used' }),
    status: f.enum(['pending', 'declined'] as const, { required: true, label: 'Status' }),
  },
})

export const prefs = defineCollection({
  label: 'Meeting preferences', titles: { de: 'Meeting-Einstellungen', pl: 'Preferencje spotkań', nb: 'Møteinnstillinger' },
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    camera: f.boolean({ label: 'Camera on when joining' }),
    microphone: f.boolean({ label: 'Microphone on when joining' }),
    layout: f.enum(['grid', 'speaker'] as const, { label: 'Layout' }),
    skipPreview: f.boolean({ label: 'Join without the preview' }),
  },
})

const meetingActions = {
  schedule: 'scheduleMeeting',
  reschedule: 'rescheduleMeeting',
  cancel: 'cancelMeeting',
  join: 'joinMeeting',
  participantSession: 'participantSession',
  capture: 'captureMeeting',
  occurrence: 'meetingOccurrence',
}

export default defineApp({
  name: 'Meet',
  description: 'Video meetings for the workspace: start one at once, plan one in the calendar, let guests in by link or phone, record',
  icon: 'video',
  color: 'green',
  category: 'communication',
  desktop: { name: 'Meet', program: true, targets: ['macos-universal', 'windows-x64'] },
  ios: { url: 'https://apps.apple.com/app/id6844612792' },
  services: ['meetings', 'calendars', 'contacts', 'mailboxes', 'ai'],
  collections: { rooms, members, requests, prefs, captures, captureSounds, transcribers },
  contracts: {
    defines: { 'meeting@1': meetingContract },
    holds: {
      'meeting@1': {
        collection: 'rooms',
        fields: { title: 'title', host: 'host', start: 'start', end: 'end', joinUrl: 'link', guestUrl: 'guestUrl', calendar: 'calendar', event: 'uid' },
        actions: meetingActions,
        states: { idle: ['idle'], live: ['live'] },
        callers: 'transcribers.apps',
      },
    },
  },
})
