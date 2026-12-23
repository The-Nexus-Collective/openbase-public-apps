import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { chatChannelContract, chatMessageContract } from './contract'
import type { SystemEvent } from './shared/system'
import type { ImportPeopleSummary, ImportWaiting, LinkCards, SlackBlocks } from './shared/teams'

export const channels = defineCollection({
  label: 'Channels and direct messages', titles: { de: 'Kanäle und Direktnachrichten', pl: 'Kanały i wiadomości bezpośrednie', nb: 'Kanaler og direktemeldinger' },
  classification: 'personal',
  access: { owner: 'owner', read: ['owner', 'members:public', 'rel:memberships.person', 'app'], write: ['owner', 'rel:memberships.person', 'app'] },
  unique: [['dmKey'], ['slackId']],
  imports: true,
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
    slackId: f.string({ maxLength: 20, label: 'Slack id (C…, D…), kept from an import or made for Slack apps' }),
    huddle: f.people({ label: 'Who is in the conversation’s huddle now' }),
    huddleThread: f.string({ maxLength: 64, label: 'The line of the huddle going on now; its thread is the huddle’s chat' }),
    huddleSession: f.string({ maxLength: 100, label: 'The room’s meeting the huddle running now is, until it ends' }),
    huddleBy: f.person({ label: 'Who started the huddle running now' }),
    huddleAt: f.datetime({ label: 'When the huddle running now started' }),
  },
})

export const memberships = defineCollection({
  label: 'Members', titles: { de: 'Mitglieder', pl: 'Członkowie', nb: 'Medlemmer' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'], inherit: ['channel'] },
  unique: [['channel', 'person']],
  imports: true,
  fields: {
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    person: f.person({ required: true, label: 'Member' }),
    role: f.enum(['admin', 'member'] as const, { required: true, label: 'Admins manage the channel and its members' }),
  },
})

export const messages = defineCollection({
  label: 'Messages', titles: { de: 'Nachrichten', pl: 'Wiadomości', nb: 'Meldinger' },
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['channel'] },
  unique: [['channel', 'ts'], ['channel', 'huddle']],
  imports: true,
  fields: {
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    author: f.person({ required: true, label: 'Written by' }),
    text: f.text({ maxLength: 10000, search: true, label: 'Text in Markdown; mentions as @[Name](person:id)' }),
    kind: f.enum(['message', 'system', 'meeting'] as const, { required: true, label: 'A message, a line about the channel, or a meeting' }),
    event: f.json<SystemEvent>({ label: 'For a line about the channel: what happened, shown in each reader\'s language' }),
    parent: f.ref('messages', { label: 'The message this one answers in a thread' }),
    lastReplyAt: f.datetime({ label: 'Latest reply in its thread' }),
    repliers: f.people({ label: 'Who replied in its thread, most recent first' }),
    followers: f.people({ label: 'Who follows its thread because they replied or were mentioned in it' }),
    reactions: f.json<Record<string, string[]>>({ label: 'Reactions: emoji and who reacted, most recent first' }),
    hasFiles: f.boolean({ label: 'Has attached files' }),
    mentions: f.people({ label: 'People mentioned' }),
    everyone: f.boolean({ label: 'Mentions everyone in the channel' }),
    here: f.boolean({ label: 'Only @here: for the members online when it was sent' }),
    edited: f.boolean({ label: 'Changed after sending' }),
    deleted: f.boolean({ label: 'Deleted; the thread below it stays' }),
    pinned: f.boolean({ label: 'Pinned to the channel' }),
    meeting: f.string({ maxLength: 300, label: 'The meeting, as kept by the app that holds meetings' }),
    meetingUrl: f.string({ maxLength: 500, label: 'Where to join the meeting' }),
    meetingStart: f.datetime({ label: 'When the meeting starts' }),
    huddle: f.string({ maxLength: 100, label: 'For a huddle’s line: the room’s meeting, so each huddle has one line' }),
    key: f.string({ maxLength: 80, label: 'Key of the sending screen, to match the message it showed' }),
    alsoInChannel: f.boolean({ label: 'A thread reply also sent to the conversation' }),
    echo: f.ref('messages', { onDelete: 'nullify', label: 'The thread reply this message shows in the conversation' }),
    echoRoot: f.ref('messages', { onDelete: 'nullify', label: 'The thread the shown reply belongs to' }),
    inThread: f.boolean({ label: 'A reply in a thread' }),
    hasLink: f.boolean({ label: 'Has a web address' }),
    links: f.json<LinkCards>({ label: 'Previews by web address: title, description and site' }),
    linkUrls: f.json<string[]>({ label: 'The web addresses the previews were made for' }),
    bot: f.string({ maxLength: 80, label: 'Name of the integration that posted it; the author connected it' }),
    from: f.string({ maxLength: 80, label: 'Imported author without an account here' }),
    fromSlack: f.string({ maxLength: 40, label: 'Slack id of that author, so the admin can name them later' }),
    slackReactions: f.json<Record<string, string[]>>({ label: 'Reactions of imported people without an account here, by Slack id' }),
    ts: f.string({ maxLength: 20, label: 'Slack timestamp (seconds.micro), unique in the channel' }),
    app: f.ref('slackApps', { onDelete: 'nullify', label: 'The Slack app that posted it, as its bot' }),
    blocks: f.json<SlackBlocks>({ label: 'Block Kit layout of a message from a Slack app' }),
  },
})

export const attachments = defineCollection({
  label: 'Attachments', titles: { de: 'Anhänge', pl: 'Załączniki', nb: 'Vedlegg' },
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
  label: 'Read state and settings per channel', titles: { de: 'Lesestand und Einstellungen je Kanal', pl: 'Stan przeczytania i ustawienia kanału', nb: 'Lesestatus og innstillinger per kanal' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['person', 'channel']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    lastRead: f.string({ maxLength: 64, label: 'Newest message the person has seen' }),
    lastReadAt: f.datetime({ label: 'When that message was written' }),
    readCount: f.number({ integer: true, label: 'How many of the messages counted for the person they have read' }),
    readMentions: f.number({ integer: true, label: 'How many of the mentions counted for the person they have read' }),
    muted: f.boolean({ label: 'Muted: no notifications, shown quietly' }),
    starred: f.boolean({ label: 'Starred: shown first' }),
    notify: f.enum(['all', 'mentions', 'nothing'] as const, { label: 'Notify about every message, mentions only, or nothing' }),
    huddleDismissed: f.string({ maxLength: 100, label: 'The huddle the person answered with Not now, so it rings no more' }),
  },
})

export const unread = defineCollection({
  label: 'Unread messages and mentions', titles: { de: 'Ungelesene Nachrichten und Erwähnungen', pl: 'Nieprzeczytane wiadomości i wzmianki', nb: 'Uleste meldinger og omtaler' },
  kind: 'journal',
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    channel: f.ref('channels', { required: true, onDelete: 'restrict', label: 'Channel' }),
    count: f.number({ required: true, integer: true, label: 'Messages: +1 when one arrives; older entries also take off what was read' }),
    mentions: f.number({ required: true, integer: true, label: 'Of these, mentions of the person' }),
    thread: f.string({ maxLength: 64, label: 'The thread the replies are in' }),
    replies: f.number({ integer: true, label: 'Replies in a followed thread: +1 when one arrives' }),
  },
  amounts: ['count', 'mentions', 'replies'],
})

export const threadReads = defineCollection({
  label: 'Read state per thread', titles: { de: 'Lesestand je Thread', pl: 'Stan przeczytania wątku', nb: 'Lesestatus per tråd' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'thread']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    thread: f.string({ required: true, maxLength: 64, label: 'The thread' }),
    replies: f.number({ required: true, integer: true, label: 'How many of the replies counted for the person they have read' }),
  },
})

export const drafts = defineCollection({
  label: 'Drafts', titles: { de: 'Entwürfe', pl: 'Szkice', nb: 'Utkast' },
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
  label: 'Saved for later', titles: { de: 'Für später gespeichert', pl: 'Zapisane na później', nb: 'Lagret til senere' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'message']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    message: f.ref('messages', { onDelete: 'nullify', label: 'Message' }),
    channel: f.ref('channels', { onDelete: 'nullify', label: 'Channel' }),
  },
})

export const reports = defineCollection({
  label: 'Reported messages', titles: { de: 'Gemeldete Nachrichten', pl: 'Zgłoszone wiadomości', nb: 'Rapporterte meldinger' },
  classification: 'personal',
  access: { owner: 'reporter', read: ['owner', 'admin', 'app'], write: ['owner', 'app'] },
  unique: [['reporter', 'message']],
  fields: {
    reporter: f.person({ required: true, label: 'Reported by' }),
    author: f.person({ required: true, label: 'Written by' }),
    message: f.ref('messages', { onDelete: 'nullify', label: 'Message' }),
    channel: f.ref('channels', { onDelete: 'nullify', label: 'Channel' }),
    reason: f.text({ maxLength: 500, label: 'Why, in the words of the person who reported it' }),
  },
})

export const blocks = defineCollection({
  label: 'Blocked people', titles: { de: 'Blockierte Personen', pl: 'Zablokowane osoby', nb: 'Blokkerte personer' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner'] },
  unique: [['person', 'blocked']],
  fields: {
    person: f.person({ required: true, label: 'Who blocked' }),
    blocked: f.person({ required: true, label: 'Whose messages and notifications they no longer get' }),
  },
})

export const imports = defineCollection({
  label: 'Imports from another chat tool', titles: { de: 'Importe aus einem anderen Chat-Tool', pl: 'Importy z innego narzędzia czatu', nb: 'Importer fra et annet chatverktøy' },
  classification: 'personal',
  access: { owner: 'owner', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    owner: f.person({ required: true, label: 'The workspace admin who runs it' }),
    source: f.enum(['slack'] as const, { required: true, label: 'Where the export comes from' }),
    file: f.file({ maxSizeMb: 25, label: 'The export, removed when the import is done' }),
    name: f.string({ maxLength: 200, label: 'File name of the export' }),
    status: f.enum(['ready', 'running', 'done'] as const, { required: true, label: 'Ready to start, running or done' }),
    conversations: f.json<Record<string, number>>({ label: 'Public, private and direct conversations in the export' }),
    fileLinks: f.number({ integer: true, label: 'Files the export names with an address to fetch them from' }),
    step: f.number({ integer: true, label: 'The next conversation to bring over' }),
    stepMessages: f.number({ integer: true, label: 'Messages of that conversation already brought over' }),
    report: f.json<Record<string, number>>({ label: 'What was brought over and left out' }),
    // Imports started before their people were records of their own (importPeople) kept them here; they move there on first read.
    mapping: f.json<Record<string, string | null>>({ label: 'Earlier imports: people of the export and who they are here' }),
    decisions: f.json<Record<string, 'keep' | 'drop'>>({ label: 'Earlier imports: keep under their Slack name or leave out' }),
    people: f.json<ImportPeopleSummary>({ label: 'Earlier imports: the people of the export' }),
    waiting: f.json<Record<string, ImportWaiting>>({ label: 'Earlier imports: channels and reactions of people kept under their Slack name' }),
  },
})

/** One person of an import's export: one record each, so an export of any size fits. */
export const importPeople = defineCollection({
  label: 'People of an import', titles: { de: 'Personen eines Imports', pl: 'Osoby z importu', nb: 'Personer i en import' },
  classification: 'personal',
  access: { owner: 'owner', read: ['owner', 'app'], write: ['owner', 'app'] },
  unique: [['import', 'key']],
  imports: true,
  fields: {
    owner: f.person({ required: true, label: 'The workspace admin who runs the import' }),
    import: f.string({ required: true, maxLength: 64, label: 'The import the person belongs to' }),
    key: f.string({ required: true, maxLength: 40, label: 'Slack id of the person (U…, B…)' }),
    name: f.string({ required: true, maxLength: 80, label: 'Name in Slack' }),
    email: f.string({ maxLength: 320, label: 'E-mail address in Slack' }),
    bot: f.boolean({ label: 'An app, not a person' }),
    written: f.number({ integer: true, label: 'Messages they wrote in the export' }),
    conversations: f.json<string[]>({ label: 'Some of the conversations they wrote in' }),
    person: f.person({ label: 'Who they are here; empty when they have no account' }),
    decision: f.enum(['keep', 'drop'] as const, { label: 'Without an account: keep under their Slack name or leave out' }),
    waiting: f.json<ImportWaiting>({ label: 'Kept under their Slack name: channels and reactions that move to them once named' }),
  },
})

/** Kept apart from the messages because the address carries the export's access token. */
export const importFiles = defineCollection({
  label: 'Files of an import still to fetch from Slack', titles: { de: 'Dateien eines Imports, die noch aus Slack geholt werden', pl: 'Pliki importu do pobrania ze Slacka', nb: 'Filer i en import som ennå skal hentes fra Slack' },
  classification: 'personal',
  access: { owner: 'owner', read: ['owner', 'app'], write: ['owner', 'app'] },
  imports: true,
  fields: {
    owner: f.person({ required: true, label: 'The workspace admin who runs the import' }),
    import: f.string({ required: true, maxLength: 64, label: 'The import that brought the message over' }),
    message: f.ref('messages', { onDelete: 'nullify', label: 'The message the file belongs to' }),
    channel: f.ref('channels', { onDelete: 'nullify', label: 'Its conversation' }),
    name: f.string({ required: true, maxLength: 200, label: 'File name, as noted in the message' }),
    url: f.string({ required: true, maxLength: 2000, label: 'Where the export says the file is' }),
    status: f.enum(['waiting', 'done', 'failed'] as const, { required: true, label: 'Waiting, attached to the message, or not fetched' }),
  },
})

/** Who someone is in the Slack API: kept from an import or made on first use. */
export const slackUsers = defineCollection({
  label: 'Slack ids of people', titles: { de: 'Slack-IDs von Personen', pl: 'Identyfikatory Slack osób', nb: 'Slack-ID-er for personer' },
  classification: 'personal',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['person'], ['slackId']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    slackId: f.string({ required: true, maxLength: 20, label: 'Slack user id (U…)' }),
  },
})

export const slackApps = defineCollection({
  label: 'Slack apps', titles: { de: 'Slack-Apps', pl: 'Aplikacje Slack', nb: 'Slack-apper' },
  classification: 'personal',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['botId'], ['keyId']],
  fields: {
    name: f.string({ required: true, maxLength: 80, label: 'Name shown on its messages' }),
    description: f.string({ maxLength: 300, label: 'What it does' }),
    color: f.string({ maxLength: 7, label: 'Background colour of its icon, e.g. #4a154b' }),
    appId: f.string({ required: true, maxLength: 20, label: 'Slack app id (A…)' }),
    botId: f.string({ required: true, maxLength: 20, label: 'Slack bot id (B…)' }),
    botUser: f.string({ required: true, maxLength: 20, label: 'Slack user id of its bot (U…)' }),
    scopes: f.json<string[]>({ label: 'Bot scopes it was granted, e.g. chat:write' }),
    events: f.json<string[]>({ label: 'Bot events it subscribed to, e.g. app_mention' }),
    eventsUrl: f.string({ maxLength: 500, label: 'Where events go (https)' }),
    interactivityUrl: f.string({ maxLength: 500, label: 'Where clicks and forms go (https)' }),
    keyId: f.string({ maxLength: 64, label: 'The server key that is its bot token' }),
    installedBy: f.person({ required: true, label: 'The workspace admin who added it; its messages are written in their name' }),
    verifiedAt: f.datetime({ label: 'When its events address answered the challenge' }),
    disabled: f.boolean({ label: 'Switched off: no events, its token is revoked' }),
    problem: f.string({ maxLength: 300, label: 'Why the last event did not arrive, until one arrives again' }),
    problemAt: f.datetime({ label: 'When an event last did not arrive' }),
    openbaseApp: f.apps({ label: 'The OpenBase.one app it stands for, granted the chat contracts' }),
  },
})

/** A slash command of a Slack app, with the address it goes to. */
export const slackCommands = defineCollection({
  label: 'Slash commands of Slack apps', titles: { de: 'Slash-Befehle von Slack-Apps', pl: 'Polecenia ukośnikowe aplikacji Slack', nb: 'Skråstrekkommandoer for Slack-apper' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  fields: {
    app: f.ref('slackApps', { required: true, label: 'Slack app' }),
    command: f.string({ required: true, maxLength: 33, label: 'The command, e.g. /deploy' }),
    url: f.string({ required: true, maxLength: 500, label: 'Where it goes (https)' }),
    description: f.string({ maxLength: 200, label: 'What it does' }),
    usageHint: f.string({ maxLength: 200, label: 'What to type after it' }),
  },
})

/** An event on its way to a Slack app, kept until its address took it or the retries ran out. */
export const slackDeliveries = defineCollection({
  label: 'Events on their way to Slack apps', titles: { de: 'Ereignisse unterwegs an Slack-Apps', pl: 'Zdarzenia w drodze do aplikacji Slack', nb: 'Hendelser på vei til Slack-apper' },
  classification: 'internal',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  fields: {
    app: f.ref('slackApps', { required: true, label: 'Slack app' }),
    type: f.string({ required: true, maxLength: 60, label: 'Event type, e.g. message' }),
    body: f.text({ required: true, maxLength: 100000, label: 'The event as JSON, as it is signed and sent' }),
    attempt: f.number({ required: true, label: 'Retries so far' }),
    problem: f.string({ maxLength: 300, label: 'What the last attempt answered' }),
    nextAt: f.datetime({ label: 'When it is tried again' }),
    sweep: f.boolean({ label: 'Waits for the hourly round, because its timer would have gone too deep' }),
  },
})

/** The signing secret is kept apart so that only workspace admins and the app itself read it. */
export const slackSecrets = defineCollection({
  label: 'Signing secrets of Slack apps', titles: { de: 'Signaturgeheimnisse von Slack-Apps', pl: 'Sekrety podpisu aplikacji Slack', nb: 'Signeringshemmeligheter for Slack-apper' },
  classification: 'internal',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  unique: [['app']],
  fields: {
    app: f.ref('slackApps', { required: true, label: 'Slack app' }),
    secret: f.string({ required: true, maxLength: 200, label: 'Signing secret its requests are checked with' }),
  },
})

/** A Slack app in a channel, after someone of the channel invited it. */
export const appChannels = defineCollection({
  label: 'Slack apps in channels', titles: { de: 'Slack-Apps in Kanälen', pl: 'Aplikacje Slack w kanałach', nb: 'Slack-apper i kanaler' },
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['channel'] },
  unique: [['app', 'channel']],
  fields: {
    app: f.ref('slackApps', { required: true, label: 'Slack app' }),
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    addedBy: f.person({ required: true, label: 'Who invited it' }),
  },
})

/** Only one person sees these: answers of a Slack app to them alone. Kept apart from the messages because access only ever adds readers. */
export const ephemerals = defineCollection({
  label: 'Messages only one person sees', titles: { de: 'Nachrichten, die nur eine Person sieht', pl: 'Wiadomości widoczne dla jednej osoby', nb: 'Meldinger bare én person ser' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'The one person who sees it' }),
    channel: f.ref('channels', { required: true, label: 'Conversation it is shown in' }),
    parent: f.ref('messages', { onDelete: 'nullify', label: 'The thread it is shown in' }),
    app: f.ref('slackApps', { onDelete: 'nullify', label: 'The Slack app that sent it' }),
    text: f.text({ maxLength: 10000, label: 'Text in Markdown' }),
    blocks: f.json<SlackBlocks>({ label: 'Block Kit layout' }),
    ts: f.string({ maxLength: 20, label: 'Slack timestamp' }),
  },
})

/** A slash command, click or form of a person for a Slack app. The person does not read it: it holds the address the app answers at, which posts in the app's name. */
export const slackInteractions = defineCollection({
  label: 'Commands and clicks for Slack apps', titles: { de: 'Befehle und Klicks für Slack-Apps', pl: 'Polecenia i kliknięcia dla aplikacji Slack', nb: 'Kommandoer og klikk for Slack-apper' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['admin', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Who typed or clicked' }),
    app: f.ref('slackApps', { onDelete: 'nullify', label: 'Slack app; empty once it was removed' }),
    kind: f.enum(['command', 'block_actions', 'view_submission', 'view_closed'] as const, { required: true, label: 'What it is' }),
    channel: f.ref('channels', { onDelete: 'nullify', label: 'Conversation it happened in' }),
    input: f.json<Record<string, unknown>>({ label: 'What the person entered or chose' }),
    responseUrl: f.string({ maxLength: 500, label: 'Where the app answers later, for 30 minutes' }),
    triggerId: f.string({ maxLength: 80, label: 'Lets the app open a form for the person once' }),
    triggerUsed: f.boolean({ label: 'The app opened a form with it' }),
    status: f.enum(['waiting', 'sent', 'failed'] as const, { required: true, label: 'Waiting, taken by the app, or not taken' }),
    problem: f.string({ maxLength: 300, label: 'Why the app did not take it' }),
  },
})

/** A form (modal) a Slack app opened for one person; forms opened on top of it point to it. */
export const slackViews = defineCollection({
  label: 'Forms of Slack apps', titles: { de: 'Formulare von Slack-Apps', pl: 'Formularze aplikacji Slack', nb: 'Skjemaer fra Slack-apper' },
  classification: 'personal',
  writes: 'actions',
  unique: [['viewId']],
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Who sees it' }),
    app: f.ref('slackApps', { onDelete: 'nullify', label: 'Slack app; empty once it was removed' }),
    channel: f.ref('channels', { onDelete: 'nullify', label: 'Conversation it was opened from' }),
    viewId: f.string({ required: true, maxLength: 20, label: 'Slack view id (V…)' }),
    rootViewId: f.string({ required: true, maxLength: 20, label: 'The first form of the stack' }),
    previousViewId: f.string({ maxLength: 20, label: 'The form below it' }),
    externalId: f.string({ maxLength: 255, label: 'Id the app gave it' }),
    hash: f.string({ required: true, maxLength: 40, label: 'Changes with every update' }),
    view: f.json<Record<string, unknown>>({ required: true, label: 'The form as the app sent it (Block Kit)' }),
    values: f.json<Record<string, unknown>>({ label: 'What the person entered, by block and action' }),
    errors: f.json<Record<string, string>>({ label: 'What the app said is wrong, by block' }),
    status: f.enum(['open', 'submitting', 'closed'] as const, { required: true, label: 'Open, sent to the app, or closed' }),
    problem: f.string({ maxLength: 300, label: 'Why the app did not take it' }),
  },
})

export default defineApp({
  name: 'Teams',
  description: 'Channels, direct messages and threads for the workspace, with mentions, reactions, files, search, huddles and meetings',
  subtitle: 'Chat for your workspace',
  icon: 'message',
  color: 'purple',
  category: 'communication',
  collections: { channels, memberships, messages, attachments, states, unread, threadReads, drafts, saved, reports, blocks, imports, importPeople, importFiles, slackUsers, slackApps, slackCommands, slackSecrets, appChannels, ephemerals, slackDeliveries, slackInteractions, slackViews },
  contracts: {
    asks: ['meeting@1'],
    defines: { 'chat-channel@1': chatChannelContract, 'chat-message@1': chatMessageContract },
    holds: {
      'chat-channel@1': { collection: 'channels', fields: { name: 'name', topic: 'topic' }, actions: { list: 'chatChannels' }, callers: 'slackApps.openbaseApp' },
      'chat-message@1': { collection: 'messages', fields: { text: 'text', author: 'author' }, actions: { post: 'chatPost', update: 'chatUpdate', delete: 'chatDelete' }, callers: 'slackApps.openbaseApp' },
    },
  },
  services: ['web', 'http', 'meetings'],
  desktop: { name: 'Teams', program: true },
  ios: { url: 'https://apps.apple.com/app/id6844612629' },
})
