import { createWorker, defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { TEXT_MODELS } from '../openbase.app'
import { BATCH_INTERVALS, BATCH_SIZES, BUILTIN_FIELDS, CAMPAIGN_LIMITS, CARD_KINDS, EDGE_IDS, FORMAT_IDS, LIMITS, LOCALES, placeholdersIn, STYLE_IDS, TONE_IDS, type Locale } from '../shared/catalog'
import { mailStrings } from '../shared/mail-strings'
import { daysUntil, nextOccurrence, yearsOn } from '../shared/occasions'
import { BATCH_TRIGGER, deleteContacts, deleteGroup, importContacts, pause, release, resume, retryFailed, runBatch, runTest, schedule, sendTest, setAudience, setGroupMembers, stop, type BatchData } from './campaigns'
import { drawArtwork, showIfNewest } from './generate'
import { checkSenders, deliver, knownSender, personalMail, senderFor, SENDERS_KEY, SENDERS_TRIGGER } from './mail'
import {
  campaignCard,
  cardContext,
  checkBase,
  describe,
  newToken,
  normalEmail,
  notFound,
  passwordMatches,
  publicationOf,
  requireCampaign,
  requireCard,
  sendsOf,
  sharePath,
  TOKEN,
  versionsOf,
  type CardRecord,
  type Ctx,
} from './model'
import { MESSAGE_SYSTEM, messagePrompt } from './prompts'
import { isOpen, publish } from './publish'
import { planReminder, REMIND_TRIGGER, sendReminder, type ReminderData } from './reminders'

const CARD_ID = { card: f.string({ required: true, maxLength: 40, description: 'Id of the card' }) }
const CAMPAIGN_ID = { campaign: f.string({ required: true, maxLength: 40, description: 'Id of the campaign' }) }
const BASE = { base: f.string({ required: true, maxLength: 300, description: 'The public https address of the app, which links start with; the editor knows it' }) }
const IDS = (description: string) => f.json<string[]>({ description })
const MAIL_TRIGGER = 'mailOut'
type MailData = { card: string; base: string; account?: string; from?: string; subject?: string; text?: string }

function ids(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && v.length <= 40))].slice(0, max)
}

function cardTitle(language: Locale, name: string | null, occasion: string | null): string {
  if (occasion) return occasion
  if (!name) return language === 'de' ? 'Neue Karte' : 'New card'
  return language === 'de' ? `Karte für ${name}` : `Card for ${name}`
}

async function startVersion(ctx: Ctx, card: string, data: { source: 'generated' | 'revised' | 'area' | 'surroundings'; instruction?: string; basedOn?: string; guide?: unknown; mask?: unknown; area?: unknown }) {
  const versions = await versionsOf(ctx, card)
  if (versions.some((v) => v.status === 'working')) throw new OpenBaseError(409, 'busy', 'A version of this card is being made; wait until it is ready')
  const number = (versions.at(-1)?.number ?? 0) + 1
  return ctx.db.collection('artworks').insert({ card, number, status: 'working', ...(data as { source: 'generated' }) })
}

async function shownVersion(ctx: Ctx, card: CardRecord) {
  const shown = card.artwork ? await ctx.db.collection('artworks').get(card.artwork) : null
  if (!shown?.image || shown.status !== 'ready') throw new OpenBaseError(409, 'no_artwork', 'The card has no finished artwork to change yet')
  return shown
}

const version = (v: { number: number; id: string; status: string }) => ({ version: v.number, artwork: v.id, status: v.status })

const createCard = defineAction(
  app,
  {
    description: 'Starts a new card with sensible defaults; it then gets its idea (and reference photos) or its photos, its artwork, its front text and its back',
    effect: 'write',
    input: {
      kind: f.enum(CARD_KINDS, { required: true, description: 'illustration: painted from an idea; photo: own photos in frames' }),
      format: f.enum(FORMAT_IDS, { required: true }),
      edges: f.enum(EDGE_IDS, { description: 'Corners on screen and on the shared page; slightly round without it' }),
      recipient: f.string({ maxLength: 40, description: 'Id of a person in the address book' }),
      occasion: f.string({ maxLength: 40, description: 'Id of an occasion; the card is for it and its person' }),
      title: f.string({ maxLength: LIMITS.title }),
      description: f.text({ maxLength: LIMITS.description, description: 'The idea of the card in the sender\'s words' }),
      style: f.enum(STYLE_IDS),
      tone: f.enum(TONE_IDS),
      language: f.enum(LOCALES),
    },
  },
  async (input, ctx) => {
    const occasion = input.occasion ? await ctx.db.collection('occasions').get(input.occasion) : null
    if (input.occasion && !occasion) throw notFound('Occasion')
    const recipientId = input.recipient ?? occasion?.recipient ?? null
    const recipient = recipientId ? await ctx.db.collection('recipients').get(recipientId) : null
    if (recipientId && !recipient) throw notFound('Recipient')
    const language: Locale = input.language ?? recipient?.language ?? 'de'
    const card = await ctx.db.collection('cards').insert({
      owner: ctx.user.id,
      kind: input.kind,
      format: input.format,
      edges: input.edges ?? 'sm',
      title: input.title?.trim() || cardTitle(language, recipient?.name ?? null, occasion?.title ?? null),
      ...(recipient ? { recipient: recipient.id } : {}),
      ...(occasion ? { occasion: occasion.id } : {}),
      ...(input.description ? { description: input.description } : {}),
      style: input.style ?? (input.kind === 'photo' ? 'watercolor' : 'playful_illustration'),
      tone: input.tone ?? 'warm',
      composition: 'balanced',
      ...(input.kind === 'photo' ? { photoLayout: 'single', photoBackground: 'paper', frameShape: 'rect', frameBorder: 0, paperColor: '#fffdf6' } : {}),
      backEnabled: false,
      backLayout: 'clean',
      backFont: 'handwriting',
      backInk: 'blue',
      backSize: 'medium',
      backPlacement: 'top',
      backAlign: 'left',
      backSpacing: 1,
      language,
      useInterests: !!recipient?.interests,
      scene: 'paper',
    })
    if (recipient) {
      await ctx.db.collection('sends').insert({
        card: card.id,
        recipient: recipient.id,
        name: recipient.name,
        ...(normalEmail(recipient.emailAddress) ? { emailAddress: normalEmail(recipient.emailAddress)! } : {}),
        ...(recipient.address ? { address: recipient.address } : {}),
        token: newToken(),
        status: 'draft',
      })
    }
    return describe(ctx, card)
  },
)

const generateArtwork = defineAction(
  app,
  {
    description: 'Has the AI paint a new version of an illustration from the card\'s idea, reference photos, style, tone and composition; ready after about a minute',
    effect: 'write',
    input: { ...CARD_ID, description: f.text({ maxLength: LIMITS.description, description: 'A new idea for the card, saved before painting; without it the saved idea is painted' }) },
  },
  async (input, ctx) => {
    const found = await requireCard(ctx, input.card)
    const card = input.description !== undefined && input.description !== found.description ? await ctx.db.collection('cards').update(found.id, { description: input.description }) : found
    if (card.kind !== 'illustration') throw new OpenBaseError(422, 'photo_card', 'A photo card gets its surroundings with paintSurroundings')
    if ((card.description ?? '').trim().length < 3) throw new OpenBaseError(422, 'no_idea', 'Describe the idea of the card first')
    return version(await startVersion(ctx, card.id, { source: 'generated' }))
  },
)

const reviseArtwork = defineAction(
  app,
  {
    description: 'Has the AI change the whole artwork the card shows as asked (e.g. "warmer colours, calmer sky"), keeping everything else; a new version is ready after about a minute',
    effect: 'write',
    input: { ...CARD_ID, instruction: f.text({ required: true, maxLength: LIMITS.instruction, description: 'The change, in the sender\'s words' }) },
  },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    const instruction = input.instruction.trim()
    if (!instruction) throw new OpenBaseError(422, 'no_instruction', 'Say what should change')
    const shown = await shownVersion(ctx, card)
    return version(await startVersion(ctx, card.id, { source: 'revised', instruction, basedOn: shown.id }))
  },
)

const repaintArea = defineAction(
  app,
  {
    description: 'Has the AI repaint only an area the sender painted over on the shown artwork; everything outside the area stays exactly as it is. The editor uploads the area (white on black) and a guide (the artwork with the area tinted)',
    effect: 'write',
    input: {
      ...CARD_ID,
      instruction: f.text({ required: true, maxLength: LIMITS.instruction, description: 'What should be in the area' }),
      mask: f.file({ required: true, accept: ['image/png'], maxSizeMb: 10, description: 'The area, uploaded for artworks.mask' }),
      guide: f.file({ required: true, accept: ['image/png', 'image/jpeg'], maxSizeMb: 20, description: 'The artwork with the area tinted orange, uploaded for artworks.guide' }),
      left: f.number({ required: true, min: 0, max: 1 }),
      top: f.number({ required: true, min: 0, max: 1 }),
      right: f.number({ required: true, min: 0, max: 1 }),
      bottom: f.number({ required: true, min: 0, max: 1 }),
    },
  },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    const instruction = input.instruction.trim()
    if (instruction.length < 3) throw new OpenBaseError(422, 'no_instruction', 'Say what should be in the area')
    if (input.right <= input.left || input.bottom <= input.top) throw new OpenBaseError(422, 'no_area', 'Paint over the area to change first')
    const shown = await shownVersion(ctx, card)
    const area = { left: input.left, top: input.top, right: input.right, bottom: input.bottom }
    return version(await startVersion(ctx, card.id, { source: 'area', instruction, basedOn: shown.id, mask: input.mask, guide: input.guide, area }))
  },
)

const finishArea = defineAction(
  app,
  {
    description: 'Takes the artwork an area change ends with: the version it changes with the painted area set in; the editor makes it',
    effect: 'write',
    input: {
      artwork: f.string({ required: true, maxLength: 40, description: 'Id of the version waiting in compose' }),
      image: f.file({ required: true, accept: ['image/png', 'image/jpeg'], maxSizeMb: 30, description: 'The finished picture, uploaded for artworks.image' }),
    },
  },
  async (input, ctx) => {
    const art = await ctx.db.collection('artworks').get(input.artwork)
    if (!art) throw notFound('Version')
    if (art.status !== 'compose') throw new OpenBaseError(409, 'not_compose', 'This version does not wait for its area')
    const done = await ctx.db.collection('artworks').update(art.id, { status: 'ready', image: input.image })
    await showIfNewest(ctx, done)
    return version(done)
  },
)

const paintSurroundings = defineAction(
  app,
  {
    description: 'Has the AI paint illustrated surroundings around the frames of a photo card in its style; the photos stay untouched and are set into the frames afterwards. The editor uploads the layout of the frames as the guide',
    effect: 'write',
    input: { ...CARD_ID, guide: f.file({ required: true, accept: ['image/png'], maxSizeMb: 20, description: 'The card with its frames in flat magenta, uploaded for artworks.guide' }) },
  },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    if (card.kind !== 'photo') throw new OpenBaseError(422, 'not_photo_card', 'Only a photo card has frames to paint around')
    if (card.photoBackground !== 'illustrated') await ctx.db.collection('cards').update(card.id, { photoBackground: 'illustrated' })
    return version(await startVersion(ctx, card.id, { source: 'surroundings', guide: input.guide }))
  },
)

const chooseArtwork = defineAction(
  app,
  {
    description: 'Shows an earlier finished version of the artwork on the card again',
    effect: 'write',
    input: { ...CARD_ID, version: f.number({ required: true, integer: true, min: 1, description: 'Version number, as describeCard lists them' }) },
  },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    const [chosen] = await ctx.db.collection('artworks').list({ where: { card: card.id, number: input.version }, limit: 1 })
    if (!chosen) throw notFound('Version')
    if (chosen.status !== 'ready') throw new OpenBaseError(409, 'not_ready', 'Only a finished version can be shown')
    await ctx.db.collection('cards').update(card.id, { artwork: chosen.id })
    return { version: chosen.number, artwork: chosen.id }
  },
)

const suggestMessage = defineAction(
  app,
  {
    description: 'Drafts the message for the back in the card\'s language and tone, from its idea and what the sender saved about the person; for a campaign with placeholders; returns it without saving',
    effect: 'read',
    input: { ...CARD_ID, wish: f.string({ maxLength: 300, description: 'What the message should say or how it should sound, e.g. "shorter" or "mention our trip"' }) },
  },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    const context = await cardContext(ctx, card)
    const campaign = card.campaign ? await ctx.db.collection('campaigns').get(card.campaign) : null
    const current = campaign ? campaign.template : card.backMessage
    const res = await ctx.ai.text({
      model: [...TEXT_MODELS],
      system: MESSAGE_SYSTEM,
      prompt: messagePrompt(context, {
        language: card.language ?? 'de',
        ...(card.signature ? { signature: card.signature } : {}),
        ...(input.wish ? { hint: input.wish } : {}),
        ...(current ? { current } : {}),
        ...(campaign ? { placeholders: [...BUILTIN_FIELDS.filter((k) => k !== 'EMAIL')] } : {}),
      }),
      maxTokens: 800,
    })
    return { message: res.text.trim().slice(0, LIMITS.backMessage) }
  },
)

const describeCard = defineAction(
  app,
  { description: 'A card as it stands: settings, artwork versions, front elements, recipients with their links, whether it is published, and what is left to do', effect: 'read', input: { ...CARD_ID } },
  async (input, ctx) => describe(ctx, await requireCard(ctx, input.card)),
)

const duplicateCard = defineAction(
  app,
  { description: 'Makes a copy of a personal card with its shown artwork, front, photos and back, without its recipients and links', effect: 'write', input: { ...CARD_ID } },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    if (card.campaign) throw new OpenBaseError(422, 'campaign_card', 'A campaign card is copied with its campaign')
    const copyFile = async (id: string, collection: 'artworks' | 'photos' | 'references', field: string) => {
      const { file, bytes } = await ctx.files.read(id)
      return ctx.files.upload({ collection, field, name: file.name, contentType: file.contentType }, bytes)
    }
    const { id: _id, createdAt: _c, updatedAt: _u, createdBy: _b, version: _v, artwork: _a, print: _p, owner: _o, ...settings } = card as CardRecord & { createdBy?: string; version?: number }
    const copy = await ctx.db.collection('cards').insert({ ...settings, owner: ctx.user.id, title: `${card.title ?? ''} (2)`.trim().slice(0, LIMITS.title) })
    const shown = card.artwork ? await ctx.db.collection('artworks').get(card.artwork) : null
    if (shown?.image && shown.status === 'ready') {
      const image = await copyFile(shown.image.id, 'artworks', 'image')
      const art = await ctx.db.collection('artworks').insert({ card: copy.id, number: 1, source: shown.source, status: 'ready', image, ...(shown.concept ? { concept: shown.concept } : {}) })
      await ctx.db.collection('cards').update(copy.id, { artwork: art.id })
    }
    for (const e of await ctx.db.collection('elements').list({ where: { card: card.id }, limit: 20 })) {
      const { id: _e, createdAt: _ec, updatedAt: _eu, createdBy: _eb, version: _ev, card: _ecard, ...rest } = e
      await ctx.db.collection('elements').insert({ ...rest, card: copy.id } as never)
    }
    for (const p of await ctx.db.collection('photos').list({ where: { card: card.id }, limit: 8 })) {
      await ctx.db.collection('photos').insert({ card: copy.id, slot: p.slot, image: await copyFile(p.image.id, 'photos', 'image'), ...(p.zoom ? { zoom: p.zoom } : {}), ...(p.offsetX ? { offsetX: p.offsetX } : {}), ...(p.offsetY ? { offsetY: p.offsetY } : {}) })
    }
    for (const r of await ctx.db.collection('references').list({ where: { card: card.id }, limit: 4 })) {
      await ctx.db.collection('references').insert({ card: copy.id, role: r.role, image: await copyFile(r.image.id, 'references', 'image'), ...(r.note ? { note: r.note } : {}) })
    }
    return { card: copy.id }
  },
)

const publishCard = defineAction(
  app,
  {
    description: 'Publishes the card for its links: the front as the editor drew it and the back as it is now; anyone with a recipient\'s secret link opens it without signing in. Publishing again keeps every link',
    effect: 'write',
    input: {
      ...CARD_ID,
      front: f.file({ required: true, accept: ['image/png', 'image/jpeg'], maxSizeMb: 20, description: 'Picture of the front, uploaded for publications.front' }),
      password: f.string({ maxLength: LIMITS.password.max, description: 'A password every link asks for; at least 8 characters' }),
      removePassword: f.boolean({ description: 'Links open without a password again' }),
    },
  },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    if (card.campaign) {
      const campaign = await ctx.db.collection('campaigns').get(card.campaign)
      if (campaign?.status === 'draft') throw new OpenBaseError(409, 'not_released', 'A campaign card is published when its links are released')
    }
    const p = await publish(ctx, card, { front: input.front, ...(input.removePassword ? { password: null } : input.password ? { password: input.password } : {}) })
    const sends = await sendsOf(ctx, card.id)
    return { published: p.publishedAt, password: !!p.passwordHash, links: sends.map((s) => ({ id: s.id, name: s.name ?? null, path: sharePath(s.token) })) }
  },
)

const stopSharing = defineAction(
  app,
  { description: 'Closes every link of the card: whoever opens one afterwards sees nothing', effect: 'write', input: { ...CARD_ID } },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    const p = await publicationOf(ctx, card.id)
    if (p?.active) await ctx.db.collection('publications').update(p.id, { active: false })
    return { shared: false }
  },
)

const addRecipients = defineAction(
  app,
  {
    description: 'Adds people of the address book to a personal card: each gets their own link, and the card can be mailed to those with an address',
    effect: 'write',
    input: { ...CARD_ID, recipients: IDS('Ids of people in the address book'), name: f.string({ maxLength: LIMITS.name, description: 'A name for a recipient who is not in the address book' }), emailAddress: f.string({ maxLength: 254 }) },
  },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    if (card.campaign) throw new OpenBaseError(422, 'campaign_card', 'A campaign gets its recipients with setAudience')
    const existing = await sendsOf(ctx, card.id)
    const wanted = ids(input.recipients, 100)
    if (existing.length + wanted.length > 100) throw new OpenBaseError(422, 'too_many', 'A personal card goes to at most 100 people; make a campaign for more')
    let added = 0
    for (const id of wanted) {
      if (existing.some((s) => s.recipient === id)) continue
      const r = await ctx.db.collection('recipients').get(id)
      if (!r) continue
      const email = normalEmail(r.emailAddress)
      await ctx.db.collection('sends').insert({ card: card.id, recipient: r.id, name: r.name, ...(email ? { emailAddress: email } : {}), ...(r.address ? { address: r.address } : {}), token: newToken(), status: 'draft' })
      added++
    }
    const name = input.name?.trim()
    if (name || input.emailAddress) {
      const email = input.emailAddress ? normalEmail(input.emailAddress) : null
      if (input.emailAddress && !email) throw new OpenBaseError(422, 'bad_email', 'That email address is not valid')
      await ctx.db.collection('sends').insert({ card: card.id, name: name ?? '', ...(email ? { emailAddress: email } : {}), token: newToken(), status: 'draft' })
      added++
    }
    return { added }
  },
)

const updateRecipient = defineAction(
  app,
  {
    description: 'Changes one recipient of a personal card: their name, address, postal address or own message on the back (empty takes the card\'s message)',
    effect: 'write',
    input: {
      send: f.string({ required: true, maxLength: 40 }),
      name: f.string({ maxLength: LIMITS.name }),
      emailAddress: f.string({ maxLength: 254 }),
      address: f.text({ maxLength: LIMITS.address }),
      message: f.text({ maxLength: LIMITS.backMessage }),
    },
  },
  async (input, ctx) => {
    const s = await ctx.db.collection('sends').get(input.send)
    if (!s) throw notFound('Recipient')
    const card = await requireCard(ctx, s.card)
    if (card.campaign) {
      const campaign = await ctx.db.collection('campaigns').get(card.campaign)
      if (campaign && campaign.status !== 'draft') throw new OpenBaseError(409, 'released', 'The links of this campaign are released')
      if (input.emailAddress != null || input.name != null) throw new OpenBaseError(422, 'campaign_card', 'A campaign recipient\'s name and address come from the contact')
    }
    const email = input.emailAddress == null ? undefined : input.emailAddress.trim() ? normalEmail(input.emailAddress) : null
    if (input.emailAddress?.trim() && !email) throw new OpenBaseError(422, 'bad_email', 'That email address is not valid')
    const updated = await ctx.db.collection('sends').update(s.id, {
      ...(input.name != null ? { name: input.name.trim() } : {}),
      ...(email !== undefined ? { emailAddress: email } : {}),
      ...(input.address != null ? { address: input.address } : {}),
      ...(input.message != null ? { message: input.message } : {}),
    })
    return { id: updated.id, link: sharePath(updated.token) }
  },
)

const removeRecipient = defineAction(
  app,
  { description: 'Takes a recipient off a personal card; their link stops working', effect: 'write', input: { send: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const s = await ctx.db.collection('sends').get(input.send)
    if (!s) throw notFound('Recipient')
    const card = await requireCard(ctx, s.card)
    if (card.campaign) throw new OpenBaseError(422, 'campaign_card', 'A campaign changes its recipients with setAudience')
    if (s.status === 'scheduled') await ctx.timers.cancel({ trigger: MAIL_TRIGGER, key: `mail:${s.id}` })
    await ctx.db.collection('sends').delete(s.id)
    return { removed: true }
  },
)

const mailSenders = defineAction(
  app,
  { description: 'The shared mailboxes cards go out from: the ones an admin made the app a member of, as the app last saw them', effect: 'read', input: {} },
  async (_input, ctx) => {
    const all = await ctx.db.collection('senders').list({ limit: 50 })
    return {
      accounts: all.map((a) => ({ id: a.account, name: a.name, addresses: a.addresses ?? [], primary: a.primary ?? a.addresses?.[0] ?? '' })),
      checkedAt: all.reduce<string | null>((latest, a) => (!latest || a.checkedAt > latest ? a.checkedAt : latest), null),
    }
  },
)

const checkMailSenders = defineAction(
  app,
  { description: 'Has the app look again which shared mailboxes it may send from, e.g. after an admin added it to one', effect: 'write', input: {} },
  async (_input, ctx) => {
    await ctx.timers.set({ trigger: SENDERS_TRIGGER, key: SENDERS_KEY, at: new Date().toISOString(), data: {} })
    return { checking: true }
  },
)

const mailCard = defineAction(
  app,
  {
    description: 'Mails a published personal card to its recipients with an address (or the ones named), each with their own link, now or at a later time, from a shared mailbox of the app',
    effect: 'write',
    input: {
      ...CARD_ID,
      ...BASE,
      sends: IDS('Ids of recipients; without them every recipient with an address who has not got it yet'),
      at: f.datetime({ description: 'When the mail leaves; now without it' }),
      subject: f.string({ maxLength: CAMPAIGN_LIMITS.subject }),
      text: f.text({ maxLength: 2000, description: 'A note in the mail above the button' }),
      account: f.string({ maxLength: 80, description: 'Id of the shared mailbox to send from; the first one without it' }),
      from: f.string({ maxLength: 254, description: 'Address of that mailbox the mail comes from' }),
    },
  },
  async (input, ctx) => {
    const base = checkBase(input.base)
    const card = await requireCard(ctx, input.card)
    if (card.campaign) throw new OpenBaseError(422, 'campaign_card', 'A campaign mails with scheduleCampaign')
    if (!isOpen(await publicationOf(ctx, card.id))) throw new OpenBaseError(409, 'not_published', 'Publish the card first')
    const sender = await knownSender(ctx, input.account, input.from)
    const chosen = ids(input.sends, 100)
    const all = await sendsOf(ctx, card.id)
    const targets = all.filter((s) => normalEmail(s.emailAddress) && (chosen.length ? chosen.includes(s.id) : s.status === 'draft' || s.status === 'failed'))
    if (!targets.length) throw new OpenBaseError(422, 'no_recipients', 'No recipient has an email address to send to')
    const at = input.at ? Date.parse(input.at) : Date.now()
    if (!Number.isFinite(at) || at < Date.now() - 60_000) throw new OpenBaseError(422, 'past', 'The time is in the past')
    const when = new Date(Math.max(at, Date.now())).toISOString()
    const data: MailData = { card: card.id, base, account: sender.account, ...(input.from ? { from: input.from } : {}), ...(input.subject ? { subject: input.subject } : {}), ...(input.text ? { text: input.text } : {}) }
    for (const s of targets) {
      await ctx.db.collection('sends').update(s.id, { status: 'scheduled', scheduledAt: when, error: null })
      await ctx.timers.set({ trigger: MAIL_TRIGGER, key: `mail:${s.id}`, at: when, data: { ...data, send: s.id } })
    }
    return { scheduled: targets.length, at: when }
  },
)

const cancelMail = defineAction(
  app,
  { description: 'Stops a planned mail of a personal card before it leaves', effect: 'write', input: { send: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const s = await ctx.db.collection('sends').get(input.send)
    if (!s) throw notFound('Recipient')
    if (s.status !== 'scheduled') throw new OpenBaseError(409, 'not_scheduled', 'No mail is planned for this recipient')
    await ctx.timers.cancel({ trigger: MAIL_TRIGGER, key: `mail:${s.id}` })
    await ctx.db.collection('sends').update(s.id, { status: 'draft', scheduledAt: null })
    return { cancelled: true }
  },
)

const sharedCard = defineAction(
  app,
  {
    description: 'A shared card by the secret of its link: the front picture, the back as published with this recipient\'s message, and the look of the page. A card with a password answers locked until the password is given',
    effect: 'read',
    public: true,
    input: { token: f.string({ required: true, maxLength: 64 }), password: f.string({ maxLength: LIMITS.password.max }) },
  },
  async (input, ctx) => {
    const [send] = TOKEN.test(input.token) ? await ctx.db.collection('sends').list({ where: { token: input.token }, limit: 1 }) : []
    const publication = send ? await publicationOf(ctx, send.card) : null
    if (!send || !isOpen(publication)) throw notFound('Card')
    if (publication.passwordHash) {
      if (!input.password) return { locked: true as const, face: { page: (publication.face as { page?: unknown }).page ?? null } }
      if (!(await passwordMatches(publication.passwordHash, input.password))) throw new OpenBaseError(403, 'wrong_password', 'The password is not right')
    }
    const face = publication.face as Record<string, unknown>
    const [front, logo] = await Promise.all([ctx.files.link(publication.front.id), publication.logo ? ctx.files.link(publication.logo.id) : null])
    const message = send.message?.trim() ? send.message : ((face.message as string | undefined) ?? '')
    return { locked: false as const, face: { ...face, message }, front: front.url, logo: logo?.url ?? null, name: send.name ?? null, publishedAt: publication.publishedAt ?? null }
  },
)

const unsubscribe = defineAction(
  app,
  { description: 'Asks for no more campaign cards by mail to the address a link was sent to; the card itself stays open', effect: 'write', public: true, input: { token: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const [send] = TOKEN.test(input.token) ? await ctx.db.collection('sends').list({ where: { token: input.token }, limit: 1 }) : []
    const email = normalEmail(send?.emailAddress)
    if (!send || !email) throw notFound('Link')
    const [known] = await ctx.db.collection('optOuts').list({ where: { emailAddress: email }, limit: 1 })
    if (!known) await ctx.db.collection('optOuts').insert({ emailAddress: email, at: new Date().toISOString() })
    return { unsubscribed: true }
  },
)

const deleteCard = defineAction(
  app,
  { description: 'Deletes a personal card with its versions, front, photos and recipients, and closes its links', effect: 'write', input: { ...CARD_ID } },
  async (input, ctx) => {
    const card = await requireCard(ctx, input.card)
    if (card.campaign) throw new OpenBaseError(422, 'campaign_card', 'A campaign card is deleted with its campaign')
    await removeCard(ctx, card)
    return { deleted: true }
  },
)

async function removeCard(ctx: Ctx, card: CardRecord): Promise<void> {
  for (const s of await sendsOf(ctx, card.id)) {
    if (s.status === 'scheduled') await ctx.timers.cancel({ trigger: MAIL_TRIGGER, key: `mail:${s.id}` })
    await ctx.db.collection('sends').delete(s.id)
  }
  const p = await publicationOf(ctx, card.id)
  if (p) await ctx.db.collection('publications').delete(p.id)
  for (const c of ['elements', 'references', 'photos'] as const) {
    for (const r of await ctx.db.collection(c).list({ where: { card: card.id }, limit: 50 })) await ctx.db.collection(c).delete(r.id)
  }
  if (card.artwork) await ctx.db.collection('cards').update(card.id, { artwork: null })
  for (const v of (await versionsOf(ctx, card.id)).reverse()) await ctx.db.collection('artworks').delete(v.id)
  await ctx.db.collection('cards').delete(card.id)
}

const upcomingOccasions = defineAction(
  app,
  {
    description: 'The sender\'s occasions in the coming days, soonest first, with the person and the cards already made for each',
    effect: 'read',
    input: { days: f.number({ integer: true, min: 1, max: 366, description: 'How far ahead; default 60' }) },
  },
  async (input, ctx) => {
    const now = new Date()
    const horizon = input.days ?? 60
    const [all, recipients, cards] = await Promise.all([
      ctx.db.collection('occasions').list({ where: { owner: ctx.user.id }, limit: 500 }),
      ctx.db.collection('recipients').list({ where: { owner: ctx.user.id }, limit: 1000 }),
      ctx.db.collection('cards').list({ where: { owner: ctx.user.id }, limit: 1000 }),
    ])
    const people = new Map(recipients.map((p) => [p.id, p.name]))
    const items = all
      .map((o) => ({ o, on: nextOccurrence(o, now) }))
      .filter((x): x is { o: typeof x.o; on: string } => !!x.on && daysUntil(x.on, now) <= horizon)
      .sort((a, b) => a.on.localeCompare(b.on))
      .map(({ o, on }) => ({
        id: o.id,
        title: o.title,
        kind: o.kind,
        on,
        inDays: daysUntil(on, now),
        years: o.yearly ? yearsOn(o, on) : null,
        recipient: o.recipient ? { id: o.recipient, name: people.get(o.recipient) ?? null } : null,
        cards: cards.filter((c) => c.occasion === o.id).map((c) => ({ id: c.id, title: c.title ?? null })),
      }))
    return { items }
  },
)

const createCampaign = defineAction(
  app,
  {
    description: 'Starts a campaign with its card: one design for many contacts, a message template with placeholders, a mail and a plan in batches',
    effect: 'write',
    input: { name: f.string({ required: true, maxLength: 120 }), format: f.enum(FORMAT_IDS), language: f.enum(LOCALES) },
  },
  async (input, ctx) => {
    const name = input.name.trim()
    if (!name) throw new OpenBaseError(422, 'no_name', 'Give the campaign a name')
    const language: Locale = input.language ?? 'de'
    const m = mailStrings(language)
    const campaign = await ctx.db.collection('campaigns').insert({
      owner: ctx.user.id,
      name,
      status: 'draft',
      availabilityDays: CAMPAIGN_LIMITS.availabilityDays,
      batchSize: 25,
      intervalMinutes: 15,
      subject: m.campaignSubject,
      body: m.campaignBody,
      button: m.button,
      accent: '#b85338',
      template: '',
      fallbacks: {},
    })
    const card = await ctx.db.collection('cards').insert({
      owner: ctx.user.id,
      campaign: campaign.id,
      title: name,
      kind: 'illustration',
      format: input.format ?? 'din_lang_landscape',
      edges: 'sm',
      style: 'playful_illustration',
      tone: 'warm',
      composition: 'balanced',
      backEnabled: true,
      backLayout: 'clean',
      backFont: 'sans',
      backInk: 'black',
      backSize: 'medium',
      backPlacement: 'top',
      backAlign: 'left',
      backSpacing: 1,
      backLogo: true,
      language,
      scene: 'paper',
      senderName: name,
    })
    return { campaign: campaign.id, card: card.id }
  },
)

const setCampaignAudience = defineAction(
  app,
  {
    description: 'Sets who gets a draft campaign: contacts and members of groups, each once (at most 1000); their values are taken as they are now',
    effect: 'write',
    input: { ...CAMPAIGN_ID, contacts: IDS('Ids of contacts'), groups: IDS('Ids of contact groups') },
  },
  async (input, ctx) => setAudience(ctx, await requireCampaign(ctx, input.campaign), { contacts: ids(input.contacts, CAMPAIGN_LIMITS.recipients), groups: ids(input.groups, 100) }),
)

const releaseCampaign = defineAction(
  app,
  {
    description: 'Releases the links of a campaign: the card is published as drawn, every recipient\'s back gets the template filled with their values, and the links close after the campaign\'s days. No mail leaves yet; card, audience and messages are frozen',
    effect: 'write',
    input: { ...CAMPAIGN_ID, ...BASE, front: f.file({ required: true, accept: ['image/png', 'image/jpeg'], maxSizeMb: 20, description: 'Picture of the front, uploaded for publications.front' }) },
  },
  async (input, ctx) => release(ctx, await requireCampaign(ctx, input.campaign), { front: input.front, base: input.base }),
)

const sendTestMail = defineAction(
  app,
  { description: 'Sends the campaign mail of the first recipient to the sending mailbox itself, marked as a test; where it went shows on the campaign', effect: 'write', input: { ...CAMPAIGN_ID, ...BASE } },
  async (input, ctx) => sendTest(ctx, await requireCampaign(ctx, input.campaign), input.base),
)

const scheduleCampaign = defineAction(
  app,
  {
    description: 'Plans the campaign mails in batches; only after the sender confirms every recipient agreed to get mail from the company. Recipients without an address, marked "no mail" or unsubscribed get none',
    effect: 'write',
    input: {
      ...CAMPAIGN_ID,
      startAt: f.datetime({ description: 'When the first batch leaves; now without it' }),
      batchSize: f.enum(BATCH_SIZES.map(String) as [string, ...string[]], { required: true }),
      intervalMinutes: f.enum(BATCH_INTERVALS.map(String) as [string, ...string[]], { required: true }),
      consent: f.boolean({ required: true, description: 'The sender confirms the recipients agreed to get mail from the company' }),
    },
  },
  async (input, ctx) => {
    if (!input.consent) throw new OpenBaseError(422, 'no_consent', 'Confirm that the recipients agreed to get mail first')
    return schedule(ctx, await requireCampaign(ctx, input.campaign), { ...(input.startAt ? { startAt: input.startAt } : {}), batchSize: Number(input.batchSize), intervalMinutes: Number(input.intervalMinutes) })
  },
)

const pauseCampaign = defineAction(app, { description: 'Holds the batches still to come; mails already sent stay sent', effect: 'write', input: { ...CAMPAIGN_ID } }, async (input, ctx) => pause(ctx, await requireCampaign(ctx, input.campaign)))
const resumeCampaign = defineAction(app, { description: 'Sends the held batches from now on, at the same interval', effect: 'write', input: { ...CAMPAIGN_ID } }, async (input, ctx) => resume(ctx, await requireCampaign(ctx, input.campaign)))
const stopCampaign = defineAction(app, { description: 'Cancels every mail still waiting; links stay open until they close', effect: 'write', input: { ...CAMPAIGN_ID } }, async (input, ctx) => stop(ctx, await requireCampaign(ctx, input.campaign)))
const retryCampaign = defineAction(app, { description: 'Sends the mails that failed again, in one batch now', effect: 'write', input: { ...CAMPAIGN_ID } }, async (input, ctx) => retryFailed(ctx, await requireCampaign(ctx, input.campaign)))

const campaignSummary = defineAction(
  app,
  { description: 'Where a campaign stands: recipients by mail state, placeholders its texts use and which recipients lack values for them', effect: 'read', input: { ...CAMPAIGN_ID } },
  async (input, ctx) => {
    const campaign = await requireCampaign(ctx, input.campaign)
    const card = await campaignCard(ctx, campaign.id)
    const sends = await sendsOf(ctx, card.id)
    const counts: Record<string, number> = {}
    for (const s of sends) counts[s.status] = (counts[s.status] ?? 0) + 1
    const fields = placeholdersIn(`${campaign.template ?? ''} ${campaign.subject ?? ''} ${campaign.body ?? ''}`)
    const missing = fields
      .map((key) => ({ key, recipients: sends.filter((s) => key !== 'EMAIL' && !(s.values?.[key] ?? '').trim()).length, fallback: campaign.fallbacks?.[key] ?? null }))
      .filter((m) => m.recipients > 0)
    return { status: campaign.status, card: card.id, recipients: sends.length, counts, fields, missing, expiresAt: campaign.expiresAt ?? null }
  },
)

const deleteCampaign = defineAction(
  app,
  { description: 'Deletes a campaign with its card and recipients; links close and mails still waiting are cancelled', effect: 'write', input: { ...CAMPAIGN_ID } },
  async (input, ctx) => {
    const campaign = await requireCampaign(ctx, input.campaign)
    if (campaign.status === 'sending' || campaign.status === 'paused') await stop(ctx, campaign)
    const [card] = await ctx.db.collection('cards').list({ where: { campaign: campaign.id }, limit: 1 })
    if (card) await removeCard(ctx, card)
    await ctx.db.collection('campaigns').delete(campaign.id)
    return { deleted: true }
  },
)

const importContactsAction = defineAction(
  app,
  {
    description: 'Adds business contacts from a CSV file (comma, semicolon or tab): email, first and last name, company, language, personal line, groups separated by |, and own fields from further columns; known addresses are skipped',
    effect: 'write',
    input: {
      csv: f.text({ maxLength: 100_000, description: 'The rows as text, up to 100 000 characters; larger lists come as a file' }),
      file: f.file({ accept: ['text/csv', 'text/plain', 'application/vnd.ms-excel'], maxSizeMb: 1, description: 'Or the file, uploaded for imports.file' }),
      group: f.string({ maxLength: 80, description: 'A group every imported contact joins' }),
    },
  },
  async (input, ctx) => {
    const text = input.file ? new TextDecoder().decode((await ctx.files.read(input.file.id)).bytes) : input.csv
    if (!text?.trim()) throw new OpenBaseError(422, 'empty', 'Give the contacts as a file or as text')
    const result = await importContacts(ctx, text, input.group?.trim() || undefined)
    if (input.file) await ctx.db.collection('imports').insert({ owner: ctx.user.id, file: input.file, created: result.created, skipped: result.skipped, invalid: result.invalidRows.length })
    return result
  },
)

const arrangeElement = defineAction(
  app,
  {
    description: 'Moves a front element one layer forward or back, or to the very front or back',
    effect: 'write',
    input: { element: f.string({ required: true, maxLength: 40 }), move: f.enum(['forward', 'backward', 'front', 'back'], { required: true }) },
  },
  async (input, ctx) => {
    const element = await ctx.db.collection('elements').get(input.element)
    if (!element) throw notFound('Element')
    await requireCard(ctx, element.card)
    const layers = (await ctx.db.collection('elements').list({ where: { card: element.card }, limit: 50 })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt.localeCompare(b.createdAt))
    const from = layers.findIndex((l) => l.id === element.id)
    const to = input.move === 'front' ? layers.length - 1 : input.move === 'back' ? 0 : Math.min(layers.length - 1, Math.max(0, from + (input.move === 'forward' ? 1 : -1)))
    const [moved] = layers.splice(from, 1)
    layers.splice(to, 0, moved!)
    for (const [i, l] of layers.entries()) if (l.order !== i) await ctx.db.collection('elements').update(l.id, { order: i })
    return { order: to }
  },
)

const deleteContactsAction = defineAction(app, { description: 'Deletes business contacts and their group memberships; campaigns keep what they took', effect: 'write', input: { contacts: IDS('Ids of contacts') } }, async (input, ctx) =>
  deleteContacts(ctx, ids(input.contacts, CAMPAIGN_LIMITS.contacts)),
)

const setGroupMembersAction = defineAction(
  app,
  { description: 'Adds contacts to a group and takes others out', effect: 'write', input: { group: f.string({ required: true, maxLength: 40 }), add: IDS('Ids of contacts to add'), remove: IDS('Ids of contacts to take out') } },
  async (input, ctx) => setGroupMembers(ctx, input.group, { add: ids(input.add, CAMPAIGN_LIMITS.contacts), remove: ids(input.remove, CAMPAIGN_LIMITS.contacts) }),
)

const deleteGroupAction = defineAction(app, { description: 'Deletes a contact group; its contacts stay', effect: 'write', input: { group: f.string({ required: true, maxLength: 40 }) } }, async (input, ctx) => deleteGroup(ctx, input.group))

const artwork = defineTrigger(app, { on: { collection: 'artworks', event: 'created' }, as: 'actor', description: 'Paints a new version of a card\'s artwork' }, async (event, ctx) => {
  if (event.kind === 'record') await drawArtwork(ctx, event.recordId)
})

async function plan(ctx: Ctx, id: string): Promise<void> {
  const occasion = await ctx.db.collection('occasions').get(id)
  if (occasion) await planReminder(ctx, occasion)
}

const planOnCreate = defineTrigger(app, { on: { collection: 'occasions', event: 'created' }, as: 'actor', description: 'Plans the reminder before a new occasion' }, async (event, ctx) => {
  if (event.kind === 'record') await plan(ctx, event.recordId)
})

const planOnUpdate = defineTrigger(app, { on: { collection: 'occasions', event: 'updated' }, as: 'actor', description: 'Moves the reminder when an occasion changes' }, async (event, ctx) => {
  if (event.kind === 'record') await plan(ctx, event.recordId)
})

const planOnDelete = defineTrigger(app, { on: { collection: 'occasions', event: 'deleted' }, as: 'actor', description: 'Drops the reminder of a deleted occasion' }, async (event, ctx) => {
  if (event.kind === 'record') await ctx.timers.cancel({ trigger: REMIND_TRIGGER, key: `remind:${event.recordId}` })
})

const remind = defineTrigger(app, { on: { timer: true }, as: 'actor', description: 'Reminds the sender of an occasion some days before it' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const data = event.data as Partial<ReminderData> | null
  if (data?.occasion && data.on) await sendReminder(ctx, { occasion: data.occasion, on: data.on })
})

const sendBatch = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Sends one batch of campaign mails, or the test mail' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const data = event.data as Partial<BatchData> | null
  if (data?.campaign && data.test) await runTest(ctx, data.campaign)
  else if (data?.campaign && typeof data.batch === 'number') await runBatch(ctx, { campaign: data.campaign, batch: data.batch })
})

const mailOut = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Mails a personal card to one recipient at the planned time' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const data = event.data as (Partial<MailData> & { send?: string }) | null
  if (!data?.send || !data.card || !data.base) return
  const s = await ctx.db.collection('sends').get(data.send)
  const card = await ctx.db.collection('cards').get(data.card)
  const email = normalEmail(s?.emailAddress)
  if (!s || !card || s.status !== 'scheduled') return
  if (!email || !isOpen(await publicationOf(ctx, card.id))) {
    await ctx.db.collection('sends').update(s.id, { status: 'failed', error: email ? 'The card is no longer published' : 'No valid address' })
    return
  }
  const sender = await senderFor(ctx, data.account, data.from).catch(() => null)
  const state = sender ? await deliver(ctx, sender, email, personalMail(card, s, data.base, { ...(data.subject ? { subject: data.subject } : {}), ...(data.text ? { text: data.text } : {}) }), `card:${s.id}:${s.scheduledAt ?? ''}`) : 'not_set_up'
  if (state === 'limit') {
    const later = new Date(Date.now() + 15 * 60_000).toISOString()
    await ctx.db.collection('sends').update(s.id, { scheduledAt: later })
    await ctx.timers.set({ trigger: MAIL_TRIGGER, key: `mail:${s.id}`, at: later, data })
    return
  }
  await ctx.db.collection('sends').update(s.id, state === 'sent' ? { status: 'sent', sentAt: new Date().toISOString(), error: null } : state === 'suppressed' ? { status: 'suppressed' } : { status: 'failed', error: state === 'not_set_up' ? 'There is no mailbox to send from' : 'The mail could not be sent' })
})

const senderCheck = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Notes which shared mailboxes the app may send from' }, async (event, ctx) => {
  if (event.kind === 'timer') await checkSenders(ctx)
})

export default createWorker(app, {
  actions: {
    createCard,
    generateArtwork,
    reviseArtwork,
    repaintArea,
    finishArea,
    paintSurroundings,
    chooseArtwork,
    suggestMessage,
    describeCard,
    duplicateCard,
    publishCard,
    stopSharing,
    addRecipients,
    updateRecipient,
    removeRecipient,
    mailSenders,
    checkMailSenders,
    mailCard,
    cancelMail,
    sharedCard,
    unsubscribe,
    deleteCard,
    upcomingOccasions,
    createCampaign,
    setCampaignAudience,
    releaseCampaign,
    sendTestMail,
    scheduleCampaign,
    pauseCampaign,
    resumeCampaign,
    stopCampaign,
    retryCampaign,
    campaignSummary,
    deleteCampaign,
    importContacts: importContactsAction,
    deleteContacts: deleteContactsAction,
    setGroupMembers: setGroupMembersAction,
    deleteGroup: deleteGroupAction,
    arrangeElement,
  },
  triggers: { artwork, planOnCreate, planOnUpdate, planOnDelete, [REMIND_TRIGGER]: remind, [BATCH_TRIGGER]: sendBatch, [MAIL_TRIGGER]: mailOut, [SENDERS_TRIGGER]: senderCheck },
})
