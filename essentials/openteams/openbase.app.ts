import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import type { LinkCards } from './shared/teams'

export const channels = defineCollection({
  label: 'Channels and direct messages',
  classification: 'personal',
  access: { owner: 'owner', read: ['owner', 'members:public', 'rel:memberships.person', 'app'], write: ['owner', 'rel:memberships.person', 'app'] },
  unique: [['dmKey']],
  fields: {
    name: f.string({ maxLength: 80, label: 'Name of a channel, e.g. vertrieb' }),
    topic: f.string({ maxLength: 250, label: 'Topic shown in the header' }),
    purpose: f.text({ maxLength: 1000, label: 'What the channel is for' }),
    kind: f.enum(['channel', 'direct'] as const, { required: true, label: 'A channel or a direct message' }),
    public: f.boolean({ label: 'Everyone in the workspace finds and joins it' }),
    owner: f.person({ required: true, label: 'Created by' }),
    archived: f.boolean({ label: 'Archived: kept to read, no new messages' }),
    mandatory: f.boolean({ label: 'Everyone in the workspace is a member and nobody leaves' }),
    lastMessageAt: f.datetime({ label: 'Latest message' }),
    dmKey: f.string({ maxLength: 400, label: 'The people of a direct message, sorted' }),
  },
})

export const memberships = defineCollection({
  label: 'Members',
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'], inherit: ['channel'] },
  unique: [['channel', 'person']],
  fields: {
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    person: f.person({ required: true, label: 'Member' }),
    role: f.enum(['admin', 'member'] as const, { required: true, label: 'Admins manage the channel and its members' }),
  },
})

export const messages = defineCollection({
  label: 'Messages',
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['channel'] },
  fields: {
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    author: f.person({ required: true, label: 'Written by' }),
    text: f.text({ maxLength: 10000, search: true, label: 'Text in Markdown; mentions as @[Name](person:id)' }),
    kind: f.enum(['message', 'system', 'meeting'] as const, { required: true, label: 'A message, a line about the channel, or a meeting' }),
    parent: f.ref('messages', { label: 'The message this one answers in a thread' }),
    lastReplyAt: f.datetime({ label: 'Latest reply in its thread' }),
    repliers: f.people({ label: 'Who replied in its thread, most recent first' }),
    reactions: f.json<Record<string, string[]>>({ label: 'Reactions: emoji and who reacted, most recent first' }),
    hasFiles: f.boolean({ label: 'Has attached files' }),
    mentions: f.people({ label: 'People mentioned' }),
    everyone: f.boolean({ label: 'Mentions everyone in the channel' }),
    edited: f.boolean({ label: 'Changed after sending' }),
    deleted: f.boolean({ label: 'Deleted; the thread below it stays' }),
    pinned: f.boolean({ label: 'Pinned to the channel' }),
    meeting: f.string({ maxLength: 300, label: 'The meeting, as kept by the app that holds meetings' }),
    meetingUrl: f.string({ maxLength: 500, label: 'Where to join the meeting' }),
    meetingStart: f.datetime({ label: 'When the meeting starts' }),
    key: f.string({ maxLength: 80, label: 'Key of the sending screen, to match the message it showed' }),
    alsoInChannel: f.boolean({ label: 'A thread reply also sent to the conversation' }),
    echo: f.ref('messages', { onDelete: 'nullify', label: 'The thread reply this message shows in the conversation' }),
    echoRoot: f.ref('messages', { onDelete: 'nullify', label: 'The thread the shown reply belongs to' }),
    inThread: f.boolean({ label: 'A reply in a thread' }),
    hasLink: f.boolean({ label: 'Has a web address' }),
    links: f.json<LinkCards>({ label: 'Previews by web address: title, description and site' }),
    linkUrls: f.json<string[]>({ label: 'The web addresses the previews were made for' }),
    bot: f.string({ maxLength: 80, label: 'Name of the integration that posted it; the author connected it' }),
  },
})

export const attachments = defineCollection({
  label: 'Attachments',
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['message', 'draft'] },
  fields: {
    message: f.ref('messages', { label: 'Message' }),
    draft: f.ref('drafts', { onDelete: 'restrict', label: 'The draft it waits in until the message is sent' }),
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    file: f.file({ maxSizeMb: 1024, label: 'File' }),
  },
})

export const states = defineCollection({
  label: 'Read state and settings per channel',
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['person', 'channel']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    lastRead: f.string({ maxLength: 64, label: 'Newest message the person has seen' }),
    lastReadAt: f.datetime({ label: 'When that message was written' }),
    muted: f.boolean({ label: 'Muted: no notifications, shown quietly' }),
    starred: f.boolean({ label: 'Starred: shown first' }),
    notify: f.enum(['all', 'mentions', 'nothing'] as const, { label: 'Notify about every message, mentions only, or nothing' }),
  },
})

export const unread = defineCollection({
  label: 'Unread messages and mentions',
  kind: 'journal',
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    channel: f.ref('channels', { required: true, onDelete: 'restrict', label: 'Channel' }),
    count: f.number({ required: true, integer: true, label: 'Messages: +1 when one arrives, minus the balance when the person reads' }),
    mentions: f.number({ required: true, integer: true, label: 'Of these, mentions of the person' }),
  },
  amounts: ['count', 'mentions'],
})

export const drafts = defineCollection({
  label: 'Drafts',
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'key']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    key: f.string({ required: true, maxLength: 80, label: 'Channel or thread it is written in' }),
    value: f.text({ maxLength: 10000, label: 'Text' }),
  },
})

export const saved = defineCollection({
  label: 'Saved for later',
  classification: 'personal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'message']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    message: f.ref('messages', { onDelete: 'nullify', label: 'Message' }),
    channel: f.ref('channels', { onDelete: 'nullify', label: 'Channel' }),
  },
})

export default defineApp({
  name: 'OpenTeams',
  description: 'Channels, direct messages and threads for the workspace, with mentions, reactions, files, search and meetings',
  subtitle: 'Chat for your workspace',
  icon: 'message',
  color: 'purple',
  category: 'communication',
  collections: { channels, memberships, messages, attachments, states, unread, drafts, saved },
  formats: { asks: ['meeting@1'] },
  services: ['web'],
  desktop: { name: 'OpenTeams', program: true },
})
