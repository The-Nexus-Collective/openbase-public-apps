import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { meetingContract } from './contract'

export const rooms = defineCollection({
  label: 'Meetings',
  classification: 'personal',
  access: { owner: 'host', read: ['owner', 'field:cohosts', 'rel:members.person', 'app'], write: ['owner', 'field:cohosts', 'app'] },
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
    link: f.string({ maxLength: 500, label: 'Link for colleagues' }),
    guestUrl: f.string({ maxLength: 500, label: 'Guest link' }),
    guestInvite: f.string({ maxLength: 64, label: 'Id of the guest link' }),
    notes: f.text({ maxLength: 5000, label: 'Description' }),
    lastUsed: f.datetime({ label: 'Last meeting started' }),
    inCall: f.number({ label: 'People in the meeting right now' }),
    recording: f.file({ accept: ['video/mp4'], maxSizeMb: 5120, label: 'Latest recording' }),
    recordedAt: f.datetime({ label: 'Latest recording made' }),
  },
})

export const members = defineCollection({
  label: 'Invited colleagues',
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['app'], inherit: ['room'] },
  unique: [['room', 'person']],
  fields: {
    room: f.ref('rooms', { required: true, label: 'Meeting' }),
    person: f.person({ required: true, label: 'Person' }),
  },
})

export const requests = defineCollection({
  label: 'Requests to join',
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['app'], inherit: ['room'] },
  unique: [['room', 'person']],
  fields: {
    room: f.ref('rooms', { required: true, label: 'Meeting' }),
    person: f.person({ required: true, label: 'Person asking' }),
    code: f.string({ required: true, maxLength: 12, label: 'Meeting code they used' }),
    status: f.enum(['pending', 'declined'] as const, { required: true, label: 'Status' }),
  },
})

export const prefs = defineCollection({
  label: 'Meeting preferences',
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

export default defineApp({
  name: 'OpenMeet',
  description: 'Video meetings for the workspace: start one at once, plan one in the calendar, let guests in by link or phone, record',
  icon: 'video',
  color: 'green',
  category: 'communication',
  desktop: { name: 'OpenMeet', program: true, targets: ['macos-universal'] },
  services: ['meetings', 'calendars', 'contacts', 'mailboxes'],
  collections: { rooms, members, requests, prefs },
  contracts: {
    defines: { 'meeting@1': meetingContract },
    holds: {
      'meeting@1': {
        collection: 'rooms',
        fields: { title: 'title', host: 'host', start: 'start', end: 'end', joinUrl: 'link', guestUrl: 'guestUrl', calendar: 'calendar', event: 'uid' },
        actions: { schedule: 'scheduleMeeting', reschedule: 'rescheduleMeeting', cancel: 'cancelMeeting', join: 'joinMeeting' },
      },
    },
  },
})
