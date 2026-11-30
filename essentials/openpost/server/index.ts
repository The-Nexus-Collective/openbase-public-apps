import { createWorker, defineAction, defineTrigger, OpenBaseError, type ActionContext, type TriggerHandler } from '@openbase/app-sdk/server'
import { f, type AccessInfo, type AppDefinition, type Language } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  channelOrigins,
  KINDS,
  minuteKey,
  NETWORKS,
  nextSlot,
  postState,
  PRIVACY,
  problems,
  problemText,
  SPECS,
  validSlots,
  validTimezone,
  type AccountOption,
  type Channel,
  type ChannelOptions,
  type Kind,
  type Media,
  type MediaRef,
  type Network,
  type OriginState,
  type Post,
  type PostDetail,
  type Privacy,
  type Variant,
  type VariantState,
} from '../shared/openpost'
import { identities, publish, PublishError, RetryLater, type Io, type Outcome } from './networks'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

const MAX_CHANNELS = 20
const MAX_MEDIA = 20
const MAX_RUNS = 400
const OPEN: VariantState[] = ['draft', 'review', 'scheduled', 'failed', 'cancelled']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const notFound = (what: string) => new OpenBaseError(404, 'not_found', `No such ${what}`)
const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)
const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
const conflict = (message: string) => new OpenBaseError(409, 'conflict', message)

const io = (ctx: Ctx): Io => ({ env: ctx.env, connectors: ctx.connectors, http: ctx.http, files: ctx.files })

async function accessOf(ctx: Ctx): Promise<AccessInfo | null> {
  return ctx.access.me().catch(() => null)
}

async function isPublisher(ctx: Ctx): Promise<boolean> {
  const me = await accessOf(ctx)
  return !!me && (me.isAdmin || me.roles.includes('publisher'))
}

/** Assigned publishers and the workspace admins, who hold the role without assignment. */
async function publishersOf(ctx: Ctx): Promise<string[]> {
  const [assigned, people] = await Promise.all([ctx.access.members('publisher').catch(() => []), ctx.people.list({ limit: 200 }).catch(() => [])])
  return [...assigned.map((r) => r.userId), ...people.filter((p) => p.role === 'admin').map((p) => p.id)]
}

async function channelOf(ctx: Ctx, id: string): Promise<Channel> {
  const c = (await ctx.db.collection('channels').get(id)) as unknown as Channel | null
  if (!c) throw notFound('channel')
  return c
}

async function postOf(ctx: Ctx, id: string): Promise<Post> {
  const p = (await ctx.db.collection('posts').get(id)) as unknown as Post | null
  if (!p) throw notFound('post')
  return p
}

async function variantsOf(ctx: Ctx, post: string): Promise<Variant[]> {
  return (await ctx.db.collection('variants').list({ where: { post }, limit: MAX_CHANNELS })) as unknown as Variant[]
}

async function mediaOf(ctx: Ctx, post: string): Promise<Media[]> {
  return (await ctx.db.collection('media').list({ where: { post }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_MEDIA })) as unknown as Media[]
}

async function channelsById(ctx: Ctx, ids: string[]): Promise<Map<string, Channel>> {
  const rows = (await Promise.all([...new Set(ids)].map((id) => ctx.db.collection('channels').get(id)))) as unknown as (Channel | null)[]
  return new Map(rows.filter((c): c is Channel => !!c).map((c) => [c.id, c]))
}

async function detailOf(ctx: Ctx, id: string, known?: Post): Promise<PostDetail> {
  const [post, variants, media] = await Promise.all([known ?? postOf(ctx, id), variantsOf(ctx, id), mediaOf(ctx, id)])
  const channels = await channelsById(ctx, [...new Set([...post.channels, ...variants.map((v) => v.channel)])])
  return { post, variants, media, channels: [...channels.values()] }
}

/** A person manages a workspace channel as publisher, a personal one only as its owner. */
async function requireManage(ctx: Ctx, c: Channel): Promise<void> {
  if (c.scope === 'personal' ? c.addedBy !== ctx.user.id : !(await isPublisher(ctx))) {
    throw forbidden(c.scope === 'personal' ? 'Only the person whose account it is changes this channel' : 'Only publishers change workspace channels')
  }
}

function requirePostOn(ctx: Ctx, c: Channel): void {
  if (c.archived) throw conflict(`${c.name} was removed`)
  if (c.scope === 'personal' && c.addedBy !== ctx.user.id) throw forbidden(`${c.name} is the own account of a colleague; only they post on it`)
}

async function approvedOrigins(ctx: Ctx): Promise<Map<string, OriginState['status']>> {
  return new Map((await ctx.http.origins.list()).map((o) => [o.origin, o.status]))
}

function originStates(wanted: string[], known: Map<string, OriginState['status']>): OriginState[] {
  return [...new Set(wanted)].map((origin) => ({ origin, status: known.get(origin) ?? 'missing' }))
}

const waitingText = (origins: OriginState[]) =>
  `A workspace admin has to approve requests to ${origins.filter((o) => o.status !== 'approved').map((o) => o.origin).join(', ')} under Admin, Outgoing requests`

const timerKey = (variant: string) => `variant:${variant}`
const triggerFor = (c: Channel) => (c.scope === 'workspace' ? 'publish' : 'publishOwn')

async function stopTimer(ctx: Ctx, v: Variant, c: Channel | undefined): Promise<void> {
  await ctx.timers.cancel({ trigger: c?.scope === 'personal' ? 'publishOwn' : 'publish', key: timerKey(v.id) })
}

async function refreshPost(ctx: Ctx, postId: string): Promise<Post | null> {
  const post = (await ctx.db.collection('posts').get(postId)) as unknown as Post | null
  if (!post) return null
  const variants = await variantsOf(ctx, post.id)
  const state = postState(variants.map((v) => v.state))
  const published = variants.map((v) => v.publishedAt).filter((d): d is string => !!d).sort().pop() ?? null
  if (state === post.state && published === post.publishedAt) return post
  return (await ctx.db.collection('posts').update(post.id, { state, publishedAt: published })) as unknown as Post
}

const NOTICES = {
  review: {
    en: { title: 'A post waits for your approval', body: '{text}' },
    de: { title: 'Ein Beitrag wartet auf deine Freigabe', body: '{text}' },
    nb: { title: 'Et innlegg venter på godkjenningen din', body: '{text}' },
    pl: { title: 'Post czeka na twoją akceptację', body: '{text}' },
  },
  rejected: {
    en: { title: 'Your post was sent back', body: '{text}' },
    de: { title: 'Dein Beitrag wurde zurückgegeben', body: '{text}' },
    nb: { title: 'Innlegget ditt ble sendt tilbake', body: '{text}' },
    pl: { title: 'Twój post został zwrócony', body: '{text}' },
  },
  failed: {
    en: { title: 'A post could not be published on {channel}', body: '{text}' },
    de: { title: 'Ein Beitrag konnte auf {channel} nicht veröffentlicht werden', body: '{text}' },
    nb: { title: 'Et innlegg kunne ikke publiseres på {channel}', body: '{text}' },
    pl: { title: 'Nie udało się opublikować posta na {channel}', body: '{text}' },
  },
} as const

export function noticeText(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : slot))
}

async function tell(ctx: Ctx, to: string[], kind: keyof typeof NOTICES, post: Post, key: string, vars: Record<string, string> = {}): Promise<void> {
  const people = [...new Set(to)].filter((p) => p && p !== ctx.user.id)
  if (!people.length) return
  const fill = (s: string) => noticeText(s, { text: (post.text ?? '').slice(0, 160), ...vars })
  const n = NOTICES[kind]
  const translations = Object.fromEntries((['de', 'nb', 'pl'] as const).map((l) => [l, { title: fill(n[l].title), body: fill(n[l].body) }])) as Partial<Record<Language, { title: string; body?: string }>>
  await ctx.notify({ to: people.slice(0, 500), record: { collection: 'posts', id: post.id }, title: fill(n.en.title), body: fill(n.en.body), path: `/posts/${post.id}`, key, group: `post:${post.id}`, translations })
}

function idList(value: unknown, name: string, max: number): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > max || value.some((v) => typeof v !== 'string' || !UUID.test(v))) throw invalid(`${name} is a list of at most ${max} ids`)
  return [...new Set(value as string[])]
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

const findChannels = defineAction(
  app,
  {
    description: 'Lists the accounts of a network the person can post on and who each can post as (profile, pages, company pages, boards); asks a workspace admin to approve requests to the network if that is still missing',
    effect: 'write',
    input: { network: f.enum(NETWORKS, { required: true }) },
  },
  async (input, ctx): Promise<ChannelOptions> => {
    const network = input.network as Network
    const spec = SPECS[network]
    const accounts = await ctx.connectors.accounts(spec.connector)
    const wanted = [...new Set([...spec.origins, ...(spec.origins.length ? [] : accounts.flatMap((a) => a.origins.slice(0, 1)))])]
    let known = await approvedOrigins(ctx)
    const missing = wanted.filter((o) => !known.has(o))
    for (const origin of missing) await ctx.http.origins.request({ origin, purpose: `Publishes the posts people plan in OpenPost on ${spec.name}` })
    if (missing.length) known = await approvedOrigins(ctx)
    const out: AccountOption[] = []
    for (const a of accounts) {
      const needed = originStates(channelOrigins(network, a.origins[0] ?? null), known)
      const option: AccountOption = { id: a.id, label: a.label, scope: a.scope, origins: a.origins, identities: null }
      if (needed.every((o) => o.status === 'approved')) {
        try {
          option.identities = await identities(io(ctx), network, a)
        } catch (err) {
          option.error = err instanceof PublishError || err instanceof RetryLater ? err.message : 'The network could not be reached'
        }
      }
      out.push(option)
    }
    return { network, accounts: out, origins: originStates(wanted, known) }
  },
)

const addChannel = defineAction(
  app,
  {
    description: 'Adds a channel: one account of a network and who it posts as there (the profile, a Page, a company page, a board). Workspace accounts are added by publishers, a person\'s own account only by them',
    effect: 'write',
    input: {
      network: f.enum(NETWORKS, { required: true }),
      account: f.string({ required: true, maxLength: 100, description: 'Account id from findChannels' }),
      identity: f.string({ required: true, maxLength: 300, description: 'Id of who it posts as, from findChannels' }),
      name: f.string({ maxLength: 80 }),
      approval: f.boolean({ description: 'Workspace channels: posts by people without the publisher role wait for approval' }),
      timezone: f.string({ maxLength: 64, description: 'Time zone of the posting times, e.g. Europe/Berlin' }),
    },
  },
  async (input, ctx) => {
    const network = input.network as Network
    const spec = SPECS[network]
    const account = (await ctx.connectors.accounts(spec.connector)).find((a) => a.id === input.account)
    if (!account) throw conflict('The account is not connected, or not open to you')
    if (account.scope === 'workspace' && !(await isPublisher(ctx))) throw forbidden('Only publishers add workspace channels')
    const needed = originStates(channelOrigins(network, account.origins[0] ?? null), await approvedOrigins(ctx))
    if (needed.some((o) => o.status !== 'approved')) throw conflict(waitingText(needed))
    let found
    try {
      found = await identities(io(ctx), network, account)
    } catch (err) {
      throw conflict(err instanceof Error ? err.message : 'The network could not be reached')
    }
    const who = found.find((i) => i.id === input.identity)
    if (!who) throw notFound(`profile, page or board ${input.identity} on this account`)
    const timezone = input.timezone && validTimezone(input.timezone) ? input.timezone : 'UTC'
    const data = {
      name: input.name?.trim() || `${who.name} · ${spec.name}`.slice(0, 80),
      network,
      account: account.id,
      scope: account.scope,
      addedBy: ctx.user.id,
      subject: who.subject ?? null,
      target: who.id,
      handle: who.handle ?? null,
      profileUrl: who.url ?? null,
      origin: spec.origins.length ? null : account.origins[0] ?? null,
      timezone,
      approval: account.scope === 'workspace' && input.approval ? true : null,
      archived: null,
    }
    const removed = ((await ctx.db.collection('channels').list({ where: { network, target: who.id, archived: true }, limit: 1 })) as unknown as Channel[])[0]
    if (removed) return ctx.db.collection('channels').update(removed.id, data, { expectedVersion: removed.version })
    return ctx.db.collection('channels').insert(data)
  },
)

const updateChannel = defineAction(
  app,
  {
    description: 'Renames a channel or changes its posting times, time zone or whether posts need approval; publishers for workspace channels, the owner for their own',
    effect: 'write',
    input: {
      id: f.string({ required: true }),
      name: f.string({ maxLength: 80 }),
      approval: f.boolean(),
      slots: f.json({ description: 'Posting times: {"days":[1,3,5],"times":["09:00","17:30"]}, days 0 (Sunday) to 6; null clears them' }),
      timezone: f.string({ maxLength: 64 }),
    },
  },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    await requireManage(ctx, c)
    if (c.archived) throw conflict('The channel was removed')
    if (input.approval && c.scope === 'personal') throw invalid('A person\'s own channel needs no approval')
    if (input.timezone != null && !validTimezone(input.timezone)) throw invalid('Unknown time zone')
    const slots = input.slots === undefined ? undefined : input.slots === null ? null : validSlots(input.slots)
    if (slots === null && input.slots !== null && input.slots !== undefined) throw invalid('Posting times are weekdays 0 to 6 and times such as 09:00, at most 24')
    const patch = {
      ...(input.name != null ? { name: input.name.trim() || c.name } : {}),
      ...(input.approval != null ? { approval: input.approval ? true : null } : {}),
      ...(slots !== undefined ? { slots } : {}),
      ...(input.timezone != null ? { timezone: input.timezone } : {}),
    }
    return ctx.db.collection('channels').update(c.id, patch, { expectedVersion: c.version })
  },
)

const removeChannel = defineAction(
  app,
  { description: 'Removes a channel; posts planned on it are no longer published there, published ones stay listed', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    await requireManage(ctx, c)
    const waiting = (await ctx.db.collection('variants').list({ where: { channel: c.id, state: { in: ['scheduled', 'review'] } }, limit: 500 })) as unknown as Variant[]
    for (const v of waiting) {
      await stopTimer(ctx, v, c)
      await ctx.db.collection('variants').update(v.id, { state: 'cancelled' })
    }
    for (const post of new Set(waiting.map((v) => v.post))) await refreshPost(ctx, post)
    await ctx.db.collection('channels').update(c.id, { archived: true }, { expectedVersion: c.version })
    return { removed: true, cancelled: waiting.length }
  },
)

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------

type MediaInput = { file: MediaRef; alt?: string | null }
type VariantInput = { channel: string; text?: string | null; kind?: Kind; title?: string | null; link?: string | null; privacy?: Privacy | null }

function mediaInput(value: unknown): MediaInput[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.length > MAX_MEDIA) throw invalid(`media is a list of at most ${MAX_MEDIA} files`)
  return value.map((m, i) => {
    const file = (m as { file?: Partial<MediaRef> } | null)?.file
    if (!file || typeof file.id !== 'string' || typeof file.name !== 'string' || typeof file.size !== 'number' || typeof file.contentType !== 'string') throw invalid(`media.${i}.file is a file as upload returned it`)
    const alt = (m as { alt?: unknown }).alt
    if (alt != null && (typeof alt !== 'string' || alt.length > 1500)) throw invalid(`media.${i}.alt is a text of at most 1500 characters`)
    return { file: { id: file.id, name: file.name, size: file.size, contentType: file.contentType }, alt: (alt as string | null | undefined) ?? null }
  })
}

function variantInput(value: unknown): VariantInput[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > MAX_CHANNELS) throw invalid(`variants is a list of at most ${MAX_CHANNELS}`)
  return value.map((v, i) => {
    const r = (v ?? {}) as Record<string, unknown>
    const text = (k: string, max: number) => {
      const x = r[k]
      if (x == null) return null
      if (typeof x !== 'string' || x.length > max) throw invalid(`variants.${i}.${k} is a text of at most ${max} characters`)
      return x
    }
    if (typeof r.channel !== 'string' || !UUID.test(r.channel)) throw invalid(`variants.${i}.channel is a channel id`)
    if (r.kind != null && !KINDS.includes(r.kind as Kind)) throw invalid(`variants.${i}.kind is one of ${KINDS.join(', ')}`)
    if (r.privacy != null && !PRIVACY.includes(r.privacy as Privacy)) throw invalid(`variants.${i}.privacy is one of ${PRIVACY.join(', ')}`)
    const link = text('link', 2000)
    if (link && !/^https?:\/\//.test(link)) throw invalid(`variants.${i}.link is a web address`)
    return { channel: r.channel, text: text('text', 63206), title: text('title', 100), link, ...(r.kind ? { kind: r.kind as Kind } : {}), privacy: (r.privacy as Privacy | null | undefined) ?? null }
  })
}

const savePost = defineAction(
  app,
  {
    description: 'Writes a new post or changes one that is not out yet, as a draft: its text, channels, time, images and videos, and per channel its own text, kind (post, reel, story, video, short, pin), title, link and audience. A planned post goes back to draft',
    effect: 'write',
    input: {
      id: f.string({ description: 'The post to change; empty for a new one' }),
      text: f.text({ maxLength: 63206 }),
      channels: f.json({ required: true, description: 'Channel ids, e.g. ["…"]' }),
      at: f.datetime({ description: 'When it should go out' }),
      media: f.json({ description: 'Images and videos in order: [{ "file": <as upload returned it>, "alt": "…" }]; leave out to keep them' }),
      variants: f.json({ description: 'Per channel: [{ "channel": "…", "text": "…", "kind": "reel", "title": "…", "link": "…", "privacy": "public" }]' }),
    },
  },
  async (input, ctx) => {
    const channelIds = idList(input.channels, 'channels', MAX_CHANNELS)
    const media = mediaInput(input.media)
    const perChannel = new Map(variantInput(input.variants).map((v) => [v.channel, v]))
    for (const id of perChannel.keys()) if (!channelIds.includes(id)) throw invalid('variants name only channels of the post')
    const channels = await channelsById(ctx, channelIds)
    for (const id of channelIds) {
      const c = channels.get(id)
      if (!c) throw notFound('channel')
      requirePostOn(ctx, c)
    }
    let post: Post
    if (input.id) {
      post = await postOf(ctx, input.id)
      const variants = await variantsOf(ctx, post.id)
      if (variants.some((v) => v.state === 'publishing' || v.state === 'published')) throw conflict('The post is out on some channels already; write a new post')
      const known = await channelsById(ctx, variants.map((v) => v.channel))
      for (const v of variants) {
        if (!channelIds.includes(v.channel)) {
          await stopTimer(ctx, v, known.get(v.channel))
          await ctx.db.collection('variants').delete(v.id)
        }
      }
      post = (await ctx.db.collection('posts').update(post.id, { text: input.text ?? post.text, channels: channelIds, at: input.at === undefined ? post.at : input.at, state: 'draft', reviewNote: null }, { expectedVersion: post.version })) as unknown as Post
    } else {
      post = (await ctx.db.collection('posts').insert({ text: input.text ?? '', channels: channelIds, at: input.at ?? null, state: 'draft', author: ctx.user.id, ...(ctx.user.agent ? { viaAgent: true } : {}) })) as unknown as Post
    }
    const existing = new Map((await variantsOf(ctx, post.id)).map((v) => [v.channel, v]))
    for (const id of channelIds) {
      const c = channels.get(id)!
      const given = perChannel.get(id)
      const v = existing.get(id)
      const kind = given?.kind ?? v?.kind ?? SPECS[c.network].kinds[0]!
      const fields = given
        ? { text: given.text?.trim() ? given.text : null, kind, title: given.title ?? null, link: given.link ?? null, privacy: given.privacy ?? null }
        : { kind }
      if (v) {
        await stopTimer(ctx, v, c)
        await ctx.db.collection('variants').update(v.id, { ...fields, state: 'draft', step: null, error: null, tries: 0 })
      } else {
        await ctx.db.collection('variants').insert({ post: post.id, channel: id, state: 'draft', ...fields })
      }
    }
    if (media) {
      const before = await mediaOf(ctx, post.id)
      const keep = new Set(media.map((m) => m.file.id))
      for (const m of before) if (!keep.has(m.file.id)) await ctx.db.collection('media').delete(m.id)
      for (const [position, m] of media.entries()) {
        const row = before.find((b) => b.file.id === m.file.id)
        if (row) await ctx.db.collection('media').update(row.id, { alt: m.alt ?? null, position })
        else await ctx.db.collection('media').insert({ post: post.id, file: m.file, alt: m.alt ?? null, position })
      }
    }
    return detailOf(ctx, post.id, post)
  },
)

async function plan(ctx: Ctx, post: Post, variants: Variant[], at: Date, channels: Map<string, Channel>, states: VariantState[]): Promise<{ review: number; scheduled: number }> {
  const publisher = await isPublisher(ctx)
  let review = 0
  let scheduled = 0
  for (const v of variants) {
    if (!states.includes(v.state)) continue
    const c = channels.get(v.channel)!
    requirePostOn(ctx, c)
    if (c.scope === 'workspace' && c.approval && !publisher) {
      await stopTimer(ctx, v, c)
      await ctx.db.collection('variants').update(v.id, { state: 'review', error: null })
      review++
      continue
    }
    await ctx.db.collection('variants').update(v.id, { state: 'scheduled', error: null, step: null, tries: 0 })
    await ctx.timers.set({ trigger: triggerFor(c), key: timerKey(v.id), at, data: { variant: v.id } })
    scheduled++
  }
  return { review, scheduled }
}

function checkPublishable(post: Post, variants: Variant[], media: Media[], channels: Map<string, Channel>): void {
  const issues = variants.flatMap((v) => {
    const c = channels.get(v.channel)
    if (!c) return []
    const text = v.text?.trim() ? v.text : post.text ?? ''
    return problems(c.network, { kind: v.kind, text, title: v.title }, media.map((m) => m.file)).map((p) => `${c.name}: ${problemText(p)}`)
  })
  if (issues.length) throw invalid('The post does not fit every channel yet', issues)
}

async function takenSlots(ctx: Ctx, channel: string, except: string): Promise<Set<string>> {
  const waiting = (await ctx.db.collection('variants').list({ where: { channel, state: { in: ['scheduled', 'review'] } }, limit: 500 })) as unknown as Variant[]
  const posts = await Promise.all([...new Set(waiting.map((v) => v.post))].filter((p) => p !== except).map((p) => ctx.db.collection('posts').get(p)))
  return new Set(posts.flatMap((p) => ((p as unknown as Post | null)?.at ? [minuteKey((p as unknown as Post).at!)] : [])))
}

const schedulePost = defineAction(
  app,
  {
    description: 'Plans a post: at a time (when "at"), right away ("now") or at the next free posting time of its channels ("queue"). On channels that need approval a post by someone without the publisher role waits for a publisher',
    effect: 'write',
    input: {
      id: f.string({ required: true }),
      when: f.enum(['at', 'now', 'queue'] as const, { required: true }),
      at: f.datetime({ description: 'For "at"; defaults to the post\'s time' }),
    },
  },
  async (input, ctx) => {
    const post = await postOf(ctx, input.id)
    const [variants, media] = await Promise.all([variantsOf(ctx, post.id), mediaOf(ctx, post.id)])
    const pending = variants.filter((v) => OPEN.includes(v.state))
    if (!pending.length) throw conflict(variants.length ? 'The post is out or on its way already' : 'Choose at least one channel')
    const channels = await channelsById(ctx, variants.map((v) => v.channel))
    for (const v of pending) requirePostOn(ctx, channels.get(v.channel)!)
    checkPublishable(post, pending, media, channels)
    const now = Date.now()
    let at: Date
    if (input.when === 'now') at = new Date(now)
    else if (input.when === 'at') {
      const when = input.at ?? post.at
      if (!when) throw invalid('Choose when the post goes out')
      at = new Date(when)
      if (at.getTime() < now - 60_000) throw invalid('The time is in the past; choose a later one or publish now')
    } else {
      const slotted = pending.map((v) => channels.get(v.channel)!).find((c) => validSlots(c.slots))
      if (!slotted) throw conflict('None of the channels has posting times; set them on a channel or choose a time')
      const next = nextSlot(validSlots(slotted.slots)!, slotted.timezone, new Date(now + 60_000), await takenSlots(ctx, slotted.id, post.id))
      if (!next) throw conflict('No free posting time in the next 60 days')
      at = next
    }
    const counts = await plan(ctx, post, pending, at, channels, OPEN)
    await ctx.db.collection('posts').update(post.id, { at: at.toISOString(), reviewNote: null })
    const updated = (await refreshPost(ctx, post.id))!
    if (counts.review) {
      await tell(ctx, await publishersOf(ctx), 'review', updated, `review:${post.id}:${updated.version}`)
    }
    return { state: updated.state, at: updated.at, ...counts }
  },
)

const unschedulePost = defineAction(
  app,
  { description: 'Takes a planned post or one waiting for approval back to draft', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const post = await postOf(ctx, input.id)
    const variants = (await variantsOf(ctx, post.id)).filter((v) => v.state === 'scheduled' || v.state === 'review')
    if (!variants.length) throw conflict('Nothing of the post is planned')
    const channels = await channelsById(ctx, variants.map((v) => v.channel))
    for (const v of variants) {
      const c = channels.get(v.channel)
      if (c?.scope === 'personal' && c.addedBy !== ctx.user.id) throw forbidden(`${c.name} is the own account of a colleague; only they change what goes out on it`)
    }
    for (const v of variants) {
      await stopTimer(ctx, v, channels.get(v.channel))
      await ctx.db.collection('variants').update(v.id, { state: 'draft' })
    }
    return refreshPost(ctx, post.id)
  },
)

const approvePost = defineAction(
  app,
  { description: 'Approves a post waiting for approval, so it goes out at its time (or now if that passed); for publishers', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    if (!(await isPublisher(ctx))) throw forbidden('Only publishers approve posts')
    const post = await postOf(ctx, input.id)
    const variants = (await variantsOf(ctx, post.id)).filter((v) => v.state === 'review')
    if (!variants.length) throw conflict('The post does not wait for approval')
    const channels = await channelsById(ctx, variants.map((v) => v.channel))
    const at = new Date(Math.max(Date.now(), post.at ? new Date(post.at).getTime() : 0))
    const counts = await plan(ctx, post, variants, at, channels, ['review'])
    await ctx.db.collection('posts').update(post.id, { reviewer: ctx.user.id, reviewNote: null })
    const updated = await refreshPost(ctx, post.id)
    return { state: updated?.state, at: at.toISOString(), ...counts }
  },
)

const rejectPost = defineAction(
  app,
  { description: 'Sends a post waiting for approval back to its author as a draft, with a note why; for publishers', effect: 'write', input: { id: f.string({ required: true }), note: f.text({ maxLength: 2000 }) } },
  async (input, ctx) => {
    if (!(await isPublisher(ctx))) throw forbidden('Only publishers send posts back')
    const post = await postOf(ctx, input.id)
    const variants = (await variantsOf(ctx, post.id)).filter((v) => v.state === 'review')
    if (!variants.length) throw conflict('The post does not wait for approval')
    for (const v of variants) await ctx.db.collection('variants').update(v.id, { state: 'draft' })
    await ctx.db.collection('posts').update(post.id, { reviewer: ctx.user.id, reviewNote: input.note?.trim() || null })
    const updated = (await refreshPost(ctx, post.id))!
    await tell(ctx, [post.author], 'rejected', updated, `rejected:${post.id}:${updated.version}`)
    return updated
  },
)

const retryPost = defineAction(
  app,
  { description: 'Publishes a post again right away on the channels where it failed', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const post = await postOf(ctx, input.id)
    const [variants, media] = await Promise.all([variantsOf(ctx, post.id), mediaOf(ctx, post.id)])
    const failed = variants.filter((v) => v.state === 'failed')
    if (!failed.length) throw conflict('The post failed nowhere')
    const channels = await channelsById(ctx, failed.map((v) => v.channel))
    checkPublishable(post, failed, media, channels)
    const counts = await plan(ctx, post, failed, new Date(), channels, ['failed'])
    const updated = await refreshPost(ctx, post.id)
    return { state: updated?.state, ...counts }
  },
)

const deletePost = defineAction(
  app,
  { description: 'Deletes a post here; what was published stays on the networks. For its author and publishers', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const post = await postOf(ctx, input.id)
    if (post.author !== ctx.user.id && !(await isPublisher(ctx))) throw forbidden('Only the author and publishers delete a post')
    const variants = await variantsOf(ctx, post.id)
    if (variants.some((v) => v.state === 'publishing')) throw conflict('The post is being published right now; try again in a minute')
    const channels = await channelsById(ctx, variants.map((v) => v.channel))
    for (const v of variants) {
      await stopTimer(ctx, v, channels.get(v.channel))
      await ctx.db.collection('variants').delete(v.id)
    }
    for (const m of await mediaOf(ctx, post.id)) await ctx.db.collection('media').delete(m.id)
    await ctx.db.collection('posts').delete(post.id)
    return { deleted: true }
  },
)

const draftPost = defineAction(
  app,
  {
    description: 'Keeps text another app hands over (social-post@1) as a draft of the caller, with no channels yet. The same sourceKey always gives the same draft',
    effect: 'write',
    input: {
      text: f.text({ required: true, maxLength: 50000 }),
      sourceKey: f.string({ required: true, maxLength: 200, description: 'What was handed over, as the sending app names it' }),
    },
  },
  async (input, ctx) => {
    const sourceKey = input.sourceKey.trim()
    if (!sourceKey) throw invalid('sourceKey names what was handed over')
    const [existing] = await ctx.db.collection('posts').list({ where: { sourceKey }, limit: 1 })
    if (existing) return { id: existing.id }
    try {
      const post = await ctx.db.collection('posts').insert({ text: input.text, channels: [], state: 'draft', author: ctx.user.id, sourceKey, ...(ctx.user.agent ? { viaAgent: true } : {}) })
      return { id: post.id }
    } catch (err) {
      if (!(err instanceof OpenBaseError) || err.code !== 'conflict') throw err
      const [again] = await ctx.db.collection('posts').list({ where: { sourceKey }, limit: 1 })
      if (!again) throw conflict('A draft for this handover was deleted; it is not made again')
      return { id: again.id }
    }
  },
)

const postDetail = defineAction(
  app,
  { description: 'A post with its version per channel (state, address once published, error), its images and videos and its channels', effect: 'read', input: { id: f.string({ required: true }) } },
  async (input, ctx) => detailOf(ctx, input.id),
)

const calendar = defineAction(
  app,
  {
    description: 'Posts planned or published between two times, with the channels each goes out on and how far it got there',
    effect: 'read',
    input: { from: f.datetime({ required: true }), to: f.datetime({ required: true }) },
  },
  async (input, ctx) => {
    if (new Date(input.to).getTime() - new Date(input.from).getTime() > 100 * 86_400_000) throw invalid('At most 100 days at once')
    const posts = (await ctx.db.collection('posts').list({ where: { at: { gte: input.from, lt: input.to } }, orderBy: { field: 'at', direction: 'asc' }, limit: 500 })) as unknown as Post[]
    const variants = posts.length ? ((await ctx.db.collection('variants').list({ where: { post: { in: posts.map((p) => p.id) } }, limit: 5000 })) as unknown as Variant[]) : []
    return posts.map((post) => ({ post, variants: variants.filter((v) => v.post === post.id).map((v) => ({ id: v.id, channel: v.channel, state: v.state, url: v.url })) }))
  },
)

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------

async function publishRun(trigger: 'publish' | 'publishOwn', event: Parameters<TriggerHandler<never>>[0], ctx: Ctx): Promise<void> {
  if (event.kind !== 'timer') return
  const id = (event.data as { variant?: unknown } | null)?.variant
  if (typeof id !== 'string') return
  const v = (await ctx.db.collection('variants').get(id)) as unknown as Variant | null
  if (!v || (v.state !== 'scheduled' && v.state !== 'publishing')) return
  const [post, channel] = await Promise.all([
    ctx.db.collection('posts').get(v.post) as unknown as Promise<Post | null>,
    ctx.db.collection('channels').get(v.channel) as unknown as Promise<Channel | null>,
  ])
  if (!post) return
  const fail = async (message: string) => {
    await ctx.db.collection('variants').update(v.id, { state: 'failed', error: message.slice(0, 1000), step: null })
    const updated = (await refreshPost(ctx, post.id)) ?? post
    await tell(ctx, [post.author, ...(channel ? [channel.addedBy] : [])], 'failed', updated, `failed:${v.id}:${v.tries ?? 0}`, { channel: channel?.name ?? '' })
  }
  if (!channel || channel.archived) return fail('The channel was removed')
  const tries = (v.tries ?? 0) + 1
  if (tries > MAX_RUNS) return fail('Publishing took too long; the network is still processing the media')
  const needed = originStates(channelOrigins(channel.network, channel.origin), await approvedOrigins(ctx))
  if (needed.some((o) => o.status !== 'approved')) return fail(waitingText(needed))
  await ctx.db.collection('variants').update(v.id, { state: 'publishing', tries })
  if (v.state === 'scheduled') await refreshPost(ctx, post.id)
  const media = await mediaOf(ctx, post.id)
  const text = v.text?.trim() ? v.text : post.text ?? ''
  const again = (seconds: number, step: unknown) =>
    ctx.timers.set({ trigger, key: timerKey(v.id), at: new Date(Date.now() + Math.max(0, seconds) * 1000), data: { variant: v.id, run: tries } })
      .then(() => ctx.db.collection('variants').update(v.id, { step: step ?? null }))
  let outcome: Outcome
  try {
    outcome = await publish({ io: io(ctx), channel, variant: { ...v, tries }, text, media, step: (v.step as Record<string, unknown> | null) ?? null })
  } catch (err) {
    if (err instanceof RetryLater) {
      await again(err.seconds, v.step)
      await ctx.db.collection('variants').update(v.id, { error: err.message.slice(0, 1000) })
      return
    }
    return fail(err instanceof PublishError ? err.message : `Publishing stopped: ${err instanceof Error ? err.message : 'unknown error'}`)
  }
  if ('wait' in outcome) {
    await again(outcome.wait, outcome.step)
    return
  }
  await ctx.db.collection('variants').update(v.id, { state: 'published', remoteId: outcome.done.remoteId.slice(0, 300), url: outcome.done.url?.slice(0, 1000) ?? null, publishedAt: new Date().toISOString(), step: null, error: null })
  await refreshPost(ctx, post.id)
}

const publishTrigger = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Publishes a post on a workspace channel when its time came, step by step for large videos' }, (event, ctx) => publishRun('publish', event, ctx as Ctx))
const publishOwn = defineTrigger(app, { on: { timer: true }, as: 'actor', description: 'Publishes a post on a person\'s own channel as that person when its time came' }, (event, ctx) => publishRun('publishOwn', event, ctx as Ctx))

export default createWorker(app, {
  actions: {
    findChannels,
    addChannel,
    updateChannel,
    removeChannel,
    savePost,
    schedulePost,
    unschedulePost,
    approvePost,
    rejectPost,
    retryPost,
    deletePost,
    draftPost,
    postDetail,
    calendar,
  },
  triggers: { publish: publishTrigger, publishOwn },
})
