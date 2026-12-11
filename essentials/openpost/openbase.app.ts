import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONNECTORS, KINDS, NETWORKS, POST_STATES, PRIVACY, SCOPES, VARIANT_STATES } from './shared/openpost'
import { socialPostContract } from './shared/social-post'

export const channels = defineCollection({
  label: 'Channels', titles: { de: 'Kanäle', pl: 'Kanały', nb: 'Kanaler' },
  classification: 'personal',
  access: { read: ['members', 'app'], write: ['role:publisher', 'field:addedBy', 'app'] },
  unique: [['network', 'target']],
  opens: '/channels/:id',
  fields: {
    name: f.string({ required: true, maxLength: 80, search: true, label: 'Name, e.g. Acme on LinkedIn' }),
    network: f.enum(NETWORKS, { required: true, label: 'Network' }),
    account: f.string({ required: true, maxLength: 100, label: 'The connected account posts go out on' }),
    scope: f.enum(SCOPES, { required: true, label: 'personal: one person\'s own account; workspace: granted to the app' }),
    addedBy: f.person({ required: true, label: 'Who added it; for a personal channel the person whose account it is' }),
    subject: f.string({ maxLength: 200, label: 'The identity inside the account requests act as, e.g. a Facebook Page' }),
    target: f.string({ required: true, maxLength: 300, label: 'Who the network shows as the author: profile, page, company page or board id' }),
    handle: f.string({ maxLength: 200, label: 'Name on the network, e.g. @acme' }),
    profileUrl: f.string({ maxLength: 500, label: 'Address of the profile or page' }),
    origin: f.string({ maxLength: 300, label: 'The account\'s own server, for networks that have many (Mastodon, Bluesky)' }),
    slots: f.json({ label: 'Posting times: {"days":[1,3,5],"times":["09:00"]}, 0 is Sunday' }),
    timezone: f.string({ required: true, maxLength: 64, label: 'Time zone of the posting times, e.g. Europe/Berlin' }),
    approval: f.boolean({ label: 'Posts by people without the publisher role wait for a publisher\'s approval' }),
    archived: f.boolean({ label: 'Removed: kept for the posts that went out on it' }),
  },
})

export const posts = defineCollection({
  label: 'Posts', titles: { de: 'Beiträge', pl: 'Posty', nb: 'Innlegg' },
  classification: 'personal',
  access: { owner: 'author', read: ['members', 'app'], write: ['owner', 'role:publisher', 'app'] },
  unique: [['sourceKey']],
  opens: '/posts/:id',
  fields: {
    text: f.text({ maxLength: 63206, search: true, label: 'Text for every channel that has none of its own' }),
    at: f.datetime({ label: 'When it goes out' }),
    state: f.enum(POST_STATES, { required: true, label: 'Where the post stands, from the states of its channels' }),
    channels: f.refs('channels', { label: 'Channels it goes out on' }),
    author: f.person({ required: true, label: 'Written by' }),
    reviewer: f.person({ label: 'The publisher who approved or sent it back' }),
    reviewNote: f.text({ maxLength: 2000, label: 'Why it was sent back' }),
    publishedAt: f.datetime({ label: 'When the last channel published it' }),
    viaAgent: f.boolean({ label: 'Written through an agent acting for the person' }),
    sourceKey: f.string({ maxLength: 200, label: 'What another app handed over as this draft (social-post@1): one draft per key' }),
  },
})

export const variants = defineCollection({
  label: 'Post per channel', titles: { de: 'Beitrag je Kanal', pl: 'Post na kanał', nb: 'Innlegg per kanal' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['post'] },
  unique: [['post', 'channel']],
  fields: {
    post: f.ref('posts', { required: true, label: 'Post' }),
    channel: f.ref('channels', { required: true, label: 'Channel' }),
    text: f.text({ maxLength: 63206, label: 'Text for this channel only; empty: the post\'s text' }),
    kind: f.enum(KINDS, { required: true, label: 'What it becomes there: post, reel, story, video, short or pin' }),
    title: f.string({ maxLength: 100, label: 'Title (YouTube, Pinterest)' }),
    link: f.string({ maxLength: 2000, label: 'Where the pin leads (Pinterest)' }),
    privacy: f.enum(PRIVACY, { label: 'Who sees the video (YouTube, TikTok)' }),
    state: f.enum(VARIANT_STATES, { required: true, label: 'draft, review, scheduled, publishing, published, failed or cancelled' }),
    step: f.json({ label: 'How far publishing got: uploads and containers the network is still processing' }),
    tries: f.number({ integer: true, min: 0, label: 'Runs of publishing so far' }),
    remoteId: f.string({ maxLength: 300, label: 'Id of the post on the network' }),
    url: f.string({ maxLength: 1000, label: 'Address of the published post' }),
    error: f.string({ maxLength: 1000, label: 'Why publishing failed' }),
    publishedAt: f.datetime({ label: 'Published at' }),
  },
})

export const media = defineCollection({
  label: 'Images and videos', titles: { de: 'Bilder und Videos', pl: 'Obrazy i filmy', nb: 'Bilder og videoer' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['post'] },
  fields: {
    post: f.ref('posts', { required: true, label: 'Post' }),
    file: f.file({ maxSizeMb: 1024, accept: ['image/*', 'video/*'], label: 'Image or video' }),
    alt: f.string({ maxLength: 1500, label: 'Description for people who cannot see it' }),
    position: f.number({ required: true, integer: true, min: 0, label: 'Order in the post' }),
  },
})

export default defineApp({
  name: 'OpenPost',
  description: 'Plans and publishes posts on LinkedIn, Facebook, Instagram, Threads, X, Bluesky, Mastodon, TikTok, YouTube and Pinterest: one text with its own version per channel, images and videos, reels, stories and shorts, a calendar, posting times, approvals',
  subtitle: 'Plan and publish social media posts',
  icon: 'send',
  color: 'purple',
  category: 'communication',
  desktop: { name: 'OpenPost' },
  roles: {
    publisher: { label: 'Publisher', titles: { de: 'Herausgeber', pl: 'Wydawca', nb: 'Utgiver' }, description: 'Adds workspace channels and approves posts on channels that need approval', descriptions: { de: 'Fügt Workspace-Kanäle hinzu und gibt Beiträge in Kanälen frei, die eine Freigabe brauchen.', pl: 'Dodaje kanały przestrzeni roboczej i zatwierdza posty w kanałach wymagających zatwierdzenia.', nb: 'Legger til kanaler i arbeidsområdet og godkjenner innlegg i kanaler som krever godkjenning.' }, default: 'admin' },
  },
  collections: { channels, posts, variants, media },
  services: ['http'],
  connectors: CONNECTORS,
  contracts: {
    defines: { 'social-post@1': socialPostContract },
    holds: {
      'social-post@1': {
        collection: 'posts',
        fields: { text: 'text', author: 'author' },
        actions: { draft: 'draftPost' },
      },
    },
  },
})
