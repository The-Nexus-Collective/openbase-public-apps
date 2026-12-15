import { createWorker, defineAction, defineTrigger, OpenBaseError, widget } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { LOCALES } from '../openbase.app'
import { guestFields } from '../shared/guest-list'
import { linkLabels, withButtonLabels } from '../shared/buttons'
import { cleanForm, DESIGN_STALE_MS } from '../shared/doc'
import type { Answers, FormSpec } from '../shared/doc'
import { formFor, seatLimit } from '../shared/variants'
import { translatedText } from '../shared/languages'
import { publicStrings } from '../shared/strings'
import { withoutCounts } from '../shared/render'
import { parseSenders } from '../shared/settings'
import { starterDoc, THEMES, type Theme } from '../shared/starter'
import { backfillLanguages, editTranslations, queueLanguages, translatePage, translationTicket } from './languages'
import { runDesign } from './designer'
import { sendReminder, syncMail } from './mail'
import { SLUG, TOKEN, conflict, invalid, isUnique, requireOrganizer, landingModel, listAll, loadSettings, normalizeEmail, notFound, requireEvent, slugify } from './model'
import type { Ctx, EventRecord, ReservationRecord } from './model'
import { backfillGuestFields, requireTeam, setEventAccess, syncGuestFields } from './team'
import { toCsv, viewCsv, type ExportView } from './csv'
import { admission, expireRegistrationCode, liveFields, original, requestRegistrationCode, sendRegistrationCode, setRegistrationAccess } from './registration'
import { pages } from './pages'
import { ATTEMPTS, byToken, cancelReservation, fillFromWaitlist, guestsOf, reserve, versionConflict } from './reserve'

const REMINDER_HOURS = 24
const REMINDER_BATCH = 50
const MAX_PICTURES = 12
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']

async function publishedEvent(ctx: Ctx, id: string): Promise<EventRecord> {
  const event = await ctx.db.collection('events').get(id)
  if (!event || (ctx.user.role === 'visitor' && !event.published)) throw notFound('Event')
  return event
}

async function nextVersion(ctx: Ctx, event: string): Promise<number> {
  const [last] = await ctx.db.collection('designs').list({ where: { event }, orderBy: { field: 'number', direction: 'desc' }, limit: 1 })
  return (last?.number ?? 0) + 1
}

async function insertDesign(ctx: Ctx, data: { event: string; instruction: string; focus?: string | null; status: 'working' | 'ready'; doc?: EventRecord['page'] | null; reply?: string | null }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const number = await nextVersion(ctx, data.event)
    try {
      return await ctx.db.collection('designs').insert({ ...data, number })
    } catch (err) {
      if (!isUnique(err) || attempt === 2) throw err
    }
  }
  throw conflict('Could not number the version')
}

// ---------------------------------------------------------------------------
// What visitors may do

const page = defineAction(
  app,
  { description: 'The page of a published event, with its tickets and seats left', effect: 'read', public: true, input: { slug: f.string({ required: true, maxLength: 80 }), entry: f.string({ maxLength: 64 }), proof: f.string({ maxLength: 20 }), email: f.string({ maxLength: 254 }) } },
  async (input, ctx) => {
    const [event] = await ctx.db.collection('events').list({ where: { slug: input.slug, ...(ctx.user.role === 'visitor' ? { published: true } : {}) }, limit: 1 })
    if (!event) throw notFound('Event')
    const grant = await admission(ctx, event, input)
    if (!grant) return { locked: true }
    const model = await landingModel(ctx, { ...event, maxSeats: grant.maxSeats }, new Date(), { doc: grant.doc })
    return { model: grant.doc.form.hideAvailability ? withoutCounts(model) : model }
  },
)

const reserveAction = defineAction(
  app,
  {
    description: 'Reserves seats for a guest of an event, or puts them on the waiting list',
    effect: 'write',
    public: true,
    input: {
      event: f.string({ required: true, maxLength: 40 }),
      ticket: f.string({ required: true, maxLength: 40 }),
      name: f.string({ maxLength: 120 }),
      firstName: f.string({ maxLength: 60 }), lastName: f.string({ maxLength: 59 }),
      entry: f.string({ maxLength: 64 }), proof: f.string({ maxLength: 20 }),
      email: f.string({ maxLength: 254, description: 'Required unless the selected form has noEmail enabled.' }),
      seats: f.number({ integer: true, min: 1, max: 10 }),
      answers: f.json<Answers>({ description: 'Answers to the questions of the event\'s form, by question id (see the page action: doc.form.questions); text and choice answers are strings, checkboxes true. Use original options, respect showIf and optionRules, omit hidden answers, e.g. {"diet": "Vegetarian", "newsletter": true}.' }),
      consent: f.boolean(),
      locale: f.string({ maxLength: 20 }),
    },
  },
  async (input, ctx) => {
    const r = await reserve(ctx, input)
    return { status: r.status, code: r.code, token: r.token, again: r.again }
  },
)

const lookup = defineAction(
  app,
  { description: "A guest's reservation, by the secret of their link", effect: 'read', public: true, input: { token: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = TOKEN.test(input.token) ? await byToken(ctx, input.token) : null
    if (!r) throw notFound('Reservation')
    const [event, ticket] = await Promise.all([requireEvent(ctx, r.event), ctx.db.collection('ticketTypes').get(r.ticketType)])
    return {
      reservation: { name: r.name, seats: r.seats, status: r.status, code: event.registrationMode === 'simple' || r.status === 'cancelled' || r.status === 'declined' ? null : r.code, ticket: ticket && event.registrationMode !== 'simple' ? translatedText(event.translations, event.language, r.locale, ticket.name) : null, checkedIn: !!r.checkedInAt, locale: r.locale },
      event: { title: translatedText(event.translations, event.language, r.locale, event.title), slug: event.slug, startsAt: event.startsAt, endsAt: event.endsAt ?? null, timeZone: event.timeZone ?? null, venue: event.venue ?? null, address: event.address ?? null, language: event.language, past: new Date(event.endsAt ?? event.startsAt).getTime() < Date.now() },
    }
  },
)

const cancel = defineAction(
  app,
  { description: 'Cancels a reservation by the secret of the guest’s link; freed seats go to the waiting list', effect: 'write', public: true, input: { token: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = TOKEN.test(input.token) ? await byToken(ctx, input.token) : null
    if (!r) throw notFound('Reservation')
    if (r.checkedInAt) throw new OpenBaseError(409, 'checked_in', 'A checked-in reservation cannot be cancelled')
    const updated = await cancelReservation(ctx, r, 'guest')
    return { status: updated.status }
  },
)

const resendLink = defineAction(
  app,
  {
    description: 'Sends a guest their reservation link again; answers the same whether the address has a reservation or not',
    effect: 'write',
    public: true,
    input: { event: f.string({ required: true, maxLength: 40 }), email: f.string({ required: true, maxLength: 254 }) },
  },
  async (input, ctx) => {
    const event = await publishedEvent(ctx, input.event)
    const [r] = await ctx.db.collection('reservations').list({ where: { event: event.id, email: normalizeEmail(input.email) }, limit: 1 })
    if (r && r.status !== 'cancelled') await ctx.db.collection('reservations').update(r.id, { resentAt: new Date().toISOString() })
    return { ok: true }
  },
)

// ---------------------------------------------------------------------------
// What organizers do

const createEvent = defineAction(
  app,
  {
    description: 'Creates an event with one ticket and a first page; with a brief the designer agent starts on the page at once',
    effect: 'write',
    input: {
      title: f.string({ required: true, maxLength: 160 }),
      startsAt: f.datetime({ required: true }),
      endsAt: f.datetime(),
      timeZone: f.string({ maxLength: 60 }),
      venue: f.string({ maxLength: 160 }),
      address: f.text({ maxLength: 500 }),
      language: f.enum(LOCALES, { required: true }),
      capacity: f.number({ integer: true, min: 0, max: 100_000 }),
      organizer: f.string({ maxLength: 160 }),
      brief: f.text({ maxLength: 4_000 }),
      theme: f.enum(THEMES),
      registrationMode: f.enum(['simple', 'ticket']),
    },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    if (input.endsAt && new Date(input.endsAt).getTime() < new Date(input.startsAt).getTime()) throw invalid('The event ends before it starts', ['endsAt: after startsAt'])
    const mode = input.registrationMode ?? 'ticket'
    const page = starterDoc(input.language, input.theme ?? undefined)
    if (mode === 'simple') {
      const s = publicStrings(input.language)
      page.form.questions.push({ id: 'attendance', purpose: 'attendance', label: s.attendance, type: 'select', options: [s.yes, s.no], required: true })
      page.form.submit = s.reply
    }
    const base = slugify(input.title)
    let event: EventRecord | null = null
    for (let n = 1; !event && n < 50; n++) {
      const slug = n === 1 ? base : `${base.slice(0, 56)}-${n}`
      try {
        event = await ctx.db.collection('events').insert({
          title: input.title,
          slug,
          startsAt: input.startsAt,
          endsAt: input.endsAt ?? null,
          timeZone: input.timeZone ?? 'Europe/Berlin',
          venue: input.venue ?? null,
          address: input.address ?? null,
          language: input.language,
          organizer: input.organizer ?? null,
          registration: 'open',
          waitlist: true,
          maxSeats: 1,
          published: false,
          registrationMode: mode,
          page,
          pageVersion: 1,
        })
      } catch (err) {
        if (!isUnique(err)) throw err
      }
    }
    if (!event) throw conflict('No free address for this title')
    await Promise.all([
      ctx.db.collection('ticketTypes').insert({ event: event.id, position: 0, name: { en: 'Admission', de: 'Eintritt', pl: 'Wstęp', nb: 'Inngang' }[input.language], capacity: input.capacity ?? 100 }),
      insertDesign(ctx, { event: event.id, instruction: '—', status: 'ready', doc: page, reply: null }),
    ])
    const brief = input.brief?.trim()
    if (brief) await insertDesign(ctx, { event: event.id, instruction: brief, status: 'working' })
    return { id: event.id, slug: event.slug }
  },
)

const FOCUS = /^\d+(\.\d+){0,40}$/

async function pointerOf(ctx: Ctx, event: string) {
  const [pointer] = await ctx.db.collection('pointers').list({ where: { event, person: ctx.user.id }, limit: 1 })
  return pointer ?? null
}

const ask = defineAction(
  app,
  {
    description:
      "Gives the designer agent of an event's public page a request in plain words (look, wording, sections, questions for guests, which pictures to use or make). It makes a new version of the page in the background, within about two minutes, aimed at the element the organizer points at in the editor.",
    effect: 'write',
    reversible: true,
    input: {
      event: f.string({ required: true, maxLength: 40, description: 'Id of the event.' }),
      instruction: f.text({ required: true, maxLength: 4_000, description: "The organizer's request, in their words and with everything they said about it." }),
      focus: f.string({ maxLength: 300, description: 'Path of an element of the page to aim at, e.g. 0.2.1; without it the element the organizer points at in the editor, if any.' }),
    },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const instruction = input.instruction.trim()
    if (!instruction) throw invalid('Say what the page should be like', ['instruction: required'])
    const working = await ctx.db.collection('designs').list({ where: { event: event.id, status: 'working' }, limit: 20 })
    const stale = working.filter((d) => Date.now() - new Date(d.createdAt).getTime() > DESIGN_STALE_MS)
    for (const d of stale) await ctx.db.collection('designs').update(d.id, { status: 'failed', error: 'timeout' })
    if (working.length > stale.length) throw new OpenBaseError(409, 'busy', 'The designer is still working on the last request')
    const pointer = input.focus ? null : await pointerOf(ctx, event.id)
    const focus = input.focus && FOCUS.test(input.focus) ? input.focus : pointer?.focus ?? null
    const design = await insertDesign(ctx, { event: event.id, instruction, focus, status: 'working' })
    if (pointer) await ctx.db.collection('pointers').delete(pointer.id)
    return {
      version: design.number,
      status: 'working',
      ...(pointer ? { pointedAt: pointer.text ?? pointer.focus } : {}),
      _widget: widget('design', { event: event.id, version: design.number }),
    }
  },
)

const designResult = defineAction(
  app,
  {
    description:
      "How a request to the designer of an event's page turned out: still working, ready with the designer's answer (questions it asks, what it changed) or failed. Without version, the newest request.",
    effect: 'read',
    input: { event: f.string({ required: true, maxLength: 40, description: 'Id of the event.' }), version: f.number({ integer: true, min: 1 }) },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const [d] = await ctx.db.collection('designs').list({
      where: { event: event.id, ...(input.version ? { number: input.version } : {}) },
      orderBy: { field: 'number', direction: 'desc' },
      limit: 1,
    })
    if (!d) throw notFound('Version')
    const status = d.status === 'working' && Date.now() - new Date(d.createdAt).getTime() > DESIGN_STALE_MS ? 'failed' : d.status
    return {
      version: d.number,
      status,
      reply: d.reply ?? null,
      changes: d.changes ?? null,
      error: status === 'failed' ? (d.error ?? 'timeout') : null,
      live: event.published && event.pageVersion === d.number,
      _widget: widget('design', { event: event.id, version: d.number }),
    }
  },
)

const addPicture = defineAction(
  app,
  {
    description: "Adds a picture to an event, e.g. one the organizer attached or one made for it, so the designer can use it on the page. Say what it shows; the designer reads that.",
    effect: 'write',
    reversible: true,
    input: {
      event: f.string({ required: true, maxLength: 40, description: 'Id of the event.' }),
      picture: f.document({ required: true, formats: ['image'], label: 'Picture', description: 'The picture, as a stored file.' }),
      shows: f.string({ required: true, maxLength: 300, label: 'What it shows', description: 'e.g. "our logo, dark on transparent" or "the venue at night".' }),
    },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const count = await ctx.db.collection('assets').count({ event: event.id, source: 'upload' })
    if (count >= MAX_PICTURES) throw invalid(`An event keeps at most ${MAX_PICTURES} pictures of its own`, ['picture: too many'])
    const opened = await ctx.files.openDocument(input.picture)
    const contentType = opened.file.contentType ?? ''
    if (!PICTURE_TYPES.includes(contentType)) throw invalid('Only JPEG, PNG, WebP or SVG pictures can be used', ['picture: image'])
    const file = await ctx.files.upload({ collection: 'assets', field: 'file', name: opened.file.name ?? 'picture', contentType }, opened.bytes)
    const asset = await ctx.db.collection('assets').insert({ event: event.id, file, note: input.shows.trim().slice(0, 300), source: 'upload' })
    return { picture: asset.id }
  },
)

const point = defineAction(
  app,
  {
    description: "Points at an element of an event's page, as clicking it in the editor's preview does, or stops pointing; the next request to the designer aims at it.",
    effect: 'write',
    reversible: true,
    input: {
      event: f.string({ required: true, maxLength: 40, description: 'Id of the event.' }),
      focus: f.string({ maxLength: 300, description: 'Path of the element, e.g. 0.2.1; empty to stop pointing.' }),
      text: f.string({ maxLength: 120, description: 'The beginning of its text.' }),
    },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const pointer = await pointerOf(ctx, event.id)
    const focus = input.focus?.trim() ?? ''
    if (!focus) {
      if (pointer) await ctx.db.collection('pointers').delete(pointer.id)
      return { pointing: false }
    }
    if (!FOCUS.test(focus)) throw invalid('Not an element of the page', ['focus: path like 0.2.1'])
    const text = input.text?.trim().slice(0, 120) || null
    if (pointer) await ctx.db.collection('pointers').update(pointer.id, { focus, text })
    else await ctx.db.collection('pointers').insert({ event: event.id, person: ctx.user.id, focus, text })
    return { pointing: true }
  },
)

const versionInput = { event: f.string({ required: true, maxLength: 40 }), version: f.number({ required: true, integer: true, min: 1 }) }

function checkRules(form: FormSpec | undefined) {
  const issues: string[] = []
  cleanForm(form, issues)
  if (issues.length) throw invalid('Invalid question conditions', issues)
}

const editRegistration = defineAction(app, {
  description: 'Save a new page draft with the specified registration form and variants',
  effect: 'write', input: { ...versionInput, form: f.json<FormSpec>({
    required: true,
    description: 'Full form with questions, splitName, noEmail, hideAvailability and variants [{id,label,access}] starting with public default, then public, link or invite. Invitations still require email. Questions can specify variant IDs, showIf and optionRules.',
  }) },
}, async (input, ctx) => {
  await requireOrganizer(ctx)
  const event = await requireEvent(ctx, input.event)
  const [base] = await ctx.db.collection('designs').list({ where: { event: event.id, status: 'ready' }, orderBy: { field: 'number', direction: 'desc' }, limit: 1 })
  if (!base?.doc || base.number !== input.version) throw conflict('Load the latest draft')
  if (!input.form) throw invalid('Registration form required')
  checkRules(input.form)
  const form = cleanForm(input.form)
  if (!Array.isArray(input.form.questions) || form.questions.length !== input.form.questions.length) throw invalid('Check the questions')
  const doc = { ...base.doc, form }
  const design = await insertDesign(ctx, { event: event.id, instruction: '✎ ' + input.version, status: 'ready', doc })
  if (!event.published) await ctx.db.collection('events').update(event.id, { ...liveFields(event, doc), pageVersion: design.number }, { expectedVersion: event.version })
  return { version: design.number }
})

async function copyVersion(ctx: Ctx, input: { event: string; version: number }, labels?: { link?: string; submit?: string }, theme?: Theme) {
  await requireOrganizer(ctx)
  const [old] = await ctx.db.collection('designs').list({ where: { event: input.event, number: input.version }, limit: 1 })
  if (!old?.doc || old.status !== 'ready') throw notFound('Version')
  const event = await requireEvent(ctx, input.event)
  const themed = theme && { ...starterDoc(event.language, theme), form: old.doc.form }
  const doc = themed ? withButtonLabels(themed, linkLabels(old.doc)[0]) : labels ? withButtonLabels(old.doc, labels.link, labels.submit) : old.doc
  checkRules(doc.form)
  const instruction = theme ? `✦ ${input.version}` : labels ? `✎ ${input.version}` : `↺ ${input.version}`
  const design = await insertDesign(ctx, { event: event.id, instruction, status: 'ready', doc, reply: null })
  if (!event.published) await ctx.db.collection('events').update(event.id, { ...liveFields(event, doc), pageVersion: design.number })
  return { design: design.id, version: design.number }
}

const applyTheme = defineAction(
  app,
  {
    description: 'Creates a themed page draft preserving the registration form and button text',
    effect: 'write',
    reversible: true,
    input: { ...versionInput, theme: f.enum(THEMES, { required: true }) },
  },
  (input, ctx) => copyVersion(ctx, input, undefined, input.theme),
)

const restore = defineAction(
  app,
  { description: 'Makes an earlier version of the page the newest one again', effect: 'write', reversible: true, input: versionInput },
  (input, ctx) => copyVersion(ctx, input),
)

const editButtons = defineAction(
  app,
  {
    description: 'Changes the wording of links to the reservation form or its submit button in a new draft of a page version',
    effect: 'write',
    reversible: true,
    input: { ...versionInput, link: f.string({ maxLength: 60 }), submit: f.string({ maxLength: 60 }) },
  },
  async (input, ctx) => {
    const link = input.link?.trim()
    const submit = input.submit?.trim()
    if (!link && !submit) throw invalid('A button label is required')
    return copyVersion(ctx, input, { link, submit })
  },
)

const goLive = defineAction(
  app,
  {
    description: 'Puts a version of the page live and publishes the event, or takes the event offline',
    effect: 'write',
    input: { event: f.string({ required: true, maxLength: 40 }), version: f.number({ integer: true, min: 1 }), published: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    if (!input.published) {
      await ctx.db.collection('events').update(event.id, { published: false })
      return { published: false, version: event.pageVersion ?? null }
    }
    let patch: { published: boolean; pageVersion?: number } & Partial<ReturnType<typeof liveFields>> = { published: true }
    if (input.version) {
      const [d] = await ctx.db.collection('designs').list({ where: { event: event.id, number: input.version }, limit: 1 })
      if (!d?.doc || d.status !== 'ready') throw notFound('Version')
      checkRules(d.doc.form)
      patch = { ...patch, ...liveFields(event, d.doc), pageVersion: d.number }
    }
    if (!input.version) checkRules(original(event).form)
    if (!SLUG.test(event.slug)) throw invalid('The address of the event is not valid', ['slug: lowercase letters, digits and hyphens'])
    const updated = await ctx.db.collection('events').update(event.id, patch, { expectedVersion: event.version })
    if (event.registrationForm || updated.registrationForm) await syncGuestFields(ctx, updated)
    return { published: true, version: patch.pageVersion ?? event.pageVersion ?? null }
  },
)

const preview = defineAction(
  app,
  { description: 'The page of an event as a version of it would look now, for the editor', effect: 'read', input: { event: f.string({ required: true, maxLength: 40 }), version: f.number({ integer: true, min: 1 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const [event, designs] = await Promise.all([
      requireEvent(ctx, input.event),
      input.version ? ctx.db.collection('designs').list({ where: { event: input.event, number: input.version }, limit: 1 }) : Promise.resolve([]),
    ])
    let doc = original(event)
    const [d] = designs
    if (d?.doc) doc = d.doc
    const form = formFor(doc.form)
    const maxSeats = seatLimit(doc.form, form, event.maxSeats ?? 1)
    return { model: await landingModel(ctx, { ...event, maxSeats }, new Date(), { doc: { ...doc, form } }), variants: !!doc.form.variants }
  },
)

function guestRow(r: ReservationRecord, tickets: Map<string, string>, simple: boolean) {
  return {
    id: r.id,
    name: r.name,
    variantId: r.variantId ?? '',
    variantLabel: r.variantLabel ?? null,
    email: r.email ?? '',
    seats: r.seats,
    status: r.status,
    code: simple || r.status === 'declined' ? '' : r.code,
    ticket: tickets.get(r.ticketType) ?? '',
    answers: r.answers ?? {},
    checkedInAt: r.checkedInAt ?? null,
    mailState: r.mailState ?? null,
    createdAt: r.createdAt,
  }
}

const guests = defineAction(
  app,
  { description: 'The guests of an event with the seats booked, waiting and checked in', effect: 'read', input: { event: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const team = await requireTeam(ctx, input.event, false)
    const event = await requireEvent(ctx, input.event)
    const [all, ticketList] = await Promise.all([
      guestsOf(ctx, event.id),
      ctx.db.collection('ticketTypes').list({ where: { event: event.id }, limit: 50 }),
    ])
    const tickets = new Map(ticketList.map((t) => [t.id, t.name]))
    const occupied = new Map<string, number>()
    for (const r of all) if (r.status === 'confirmed') occupied.set(r.ticketType, (occupied.get(r.ticketType) ?? 0) + r.seats)
    const seats = (status: ReservationRecord['status']) => all.filter((r) => r.status === status).reduce((n, r) => n + r.seats, 0)
    return {
      guests: all.map((r) => guestRow(r, tickets, event.registrationMode === 'simple')),
      totals: {
        confirmed: seats('confirmed'),
        waitlisted: seats('waitlisted'),
        cancelled: seats('cancelled'),
        declined: all.filter((r) => r.status === 'declined').length,
        checkedIn: all.filter((r) => r.status === 'confirmed' && r.checkedInAt).reduce((n, r) => n + r.seats, 0),
        capacity: ticketList.filter((t) => !t.hidden).reduce((n, t) => n + t.capacity, 0),
        notMailed: all.filter((r) => r.mailState && r.mailState !== 'sent' && r.mailState !== 'pending').length,
      },
      tickets: ticketList.map((t) => ({ id: t.id, name: t.name, capacity: t.capacity, hidden: !!t.hidden, available: t.hidden ? null : Math.max(0, t.capacity - (occupied.get(t.id) ?? 0)) })),
      ...(team?.guestFields?.variants.length ? team.guestFields : guestFields(original(event).form)),
    }
  },
)

async function organizerReservation(ctx: Ctx, id: string): Promise<ReservationRecord> {
  const r = await ctx.db.collection('reservations').get(id)
  if (!r) throw notFound('Reservation')
  await requireTeam(ctx, r.event)
  return r
}

const organizerCancel = defineAction(
  app,
  { description: "Cancels a reservation and emails the guest if they provided an address", effect: 'write', input: { reservation: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const r = await cancelReservation(ctx, await organizerReservation(ctx, input.reservation), 'organizer')
    return { status: r.status }
  },
)

const resendConfirmation = defineAction(
  app,
  { description: 'Sends a guest the mail of their reservation again', effect: 'write', input: { reservation: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const r = await organizerReservation(ctx, input.reservation)
    if (!r.email) throw invalid('This reservation has no email address')
    if (r.status === 'cancelled') throw invalid('The reservation is cancelled')
    await ctx.db.collection('reservations').update(r.id, { resentAt: new Date().toISOString() })
    return { ok: true }
  },
)

const checkIn = defineAction(
  app,
  {
    description: 'Checks a guest in at the entrance by the code of their reservation',
    effect: 'write',
    input: { event: f.string({ required: true, maxLength: 40 }), code: f.string({ required: true, maxLength: 20 }) },
  },
  async (input, ctx) => {
    await requireTeam(ctx, input.event)
    if ((await requireEvent(ctx, input.event)).registrationMode === 'simple') {
      return { result: 'not_found' as const, name: null, seats: null, ticket: null, checkedInAt: null, reservation: null }
    }
    const raw = input.code.toUpperCase().replace(/[^A-Z0-9]/g, '')
    const code = raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : input.code.trim().toUpperCase()
    for (let attempt = 0; ; attempt++) {
      const [r] = await ctx.db.collection('reservations').list({ where: { code }, limit: 1 })
      if (!r || r.event !== input.event) return { result: 'not_found' as const, name: null, seats: null, ticket: null, checkedInAt: null, reservation: null }
      const ticket = await ctx.db.collection('ticketTypes').get(r.ticketType)
      const base = { name: r.name, seats: r.seats, ticket: ticket?.name ?? null, reservation: r.id }
      if (r.status !== 'confirmed') return { result: r.status, ...base, checkedInAt: null }
      if (r.checkedInAt) return { result: 'already' as const, ...base, checkedInAt: r.checkedInAt }
      const at = new Date().toISOString()
      try {
        await ctx.db.collection('reservations').update(r.id, { checkedInAt: at }, { expectedVersion: r.version })
        return { result: 'ok' as const, ...base, checkedInAt: at }
      } catch (err) {
        // The mail triggers write the same reservation; read it again rather than refuse the guest at the door.
        if (!versionConflict(err) || attempt >= ATTEMPTS - 1) throw err
      }
    }
  },
)

const undoCheckIn = defineAction(
  app,
  { description: 'Takes back a check-in made by mistake', effect: 'write', input: { reservation: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const r = await organizerReservation(ctx, input.reservation)
    await ctx.db.collection('reservations').update(r.id, { checkedInAt: null })
    return { ok: true }
  },
)


const exportGuests = defineAction(
  app,
  { description: 'Exports the guest list of an event as a CSV file for the person asking', effect: 'write', input: {
    event: f.string({ required: true, maxLength: 40 }),
    view: f.json<ExportView>({ description: 'Visible columns in order and current guest filters. Omit for the full list.' }),
  } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const all = await guestsOf(ctx, event.id)
    const ticketList = await ctx.db.collection('ticketTypes').list({ where: { event: event.id }, limit: 50 })
    const tickets = new Map(ticketList.map((t) => [t.id, t.name]))
    const { questions, variants, splitName } = original(event).form
    const ticketed = event.registrationMode !== 'simple'
    function fullCsv() {
      const split = splitName || all.some(r => r.firstName)
      const groups = variants || all.some(r => r.variantId)
      const header = ['Name', ...(split ? ['First name', 'Last name'] : []), ...(groups ? ['Registration variant'] : []), 'Email', 'Ticket', 'Seats', 'Status', ...(ticketed ? ['Code', 'Checked in'] : []), 'Reserved', ...questions.map((q) => q.label)]
      const rows = all.map((r) => [r.name, ...(split ? [r.firstName ?? '', r.lastName ?? ''] : []), ...(groups ? [r.variantLabel ?? ''] : []), r.email ?? '', tickets.get(r.ticketType) ?? '', r.seats, r.status, ...(ticketed ? [r.status === 'declined' ? '' : r.code, r.checkedInAt ?? ''] : []), r.createdAt, ...questions.map((q) => r.answers?.[q.id] ?? '')])
      return toCsv([header, ...rows])
    }
    const csv = input.view != null
      ? viewCsv(input.view, guestFields(original(event).form), all.map(r => guestRow(r, tickets, !ticketed)))
      : fullCsv()
    const file = await ctx.files.upload({ collection: 'exports', field: 'file', name: `${event.slug}-guests.csv`, contentType: 'text/csv' }, new TextEncoder().encode(csv))
    const record = await ctx.db.collection('exports').insert({ event: event.id, file, requestedBy: ctx.user.id })
    return { id: record.id, file }
  },
)

const settingsAction = defineAction(
  app,
  { description: 'The settings of the app and the shared mailboxes it found it can send from', effect: 'read' },
  async (_input, ctx) => {
    const settings = await loadSettings(ctx)
    return { settings, mailboxes: parseSenders(settings?.senders), checkedAt: settings?.checkedAt ?? null }
  },
)

const checkMail = defineAction(
  app,
  { description: 'Has the app check again which shared mailboxes it can send from', effect: 'write' },
  async (_input, ctx) => {
    await requireOrganizer(ctx)
    const settings = await loadSettings(ctx)
    if (settings) await ctx.db.collection('settings').update(settings.id, { checkedAt: null })
    else await ctx.db.collection('settings').insert({ scope: 'site', checkedAt: null })
    return { checking: true }
  },
)

// ---------------------------------------------------------------------------
// What the app does on its own

/** Only the app sees the shared mailboxes it is a member of, so it looks itself when a check is due. */
async function checkSenders(ctx: Ctx, id: string): Promise<void> {
  const settings = await ctx.db.collection('settings').get(id)
  if (!settings || settings.checkedAt) return
  let senders: string[] = []
  try {
    senders = (await ctx.mailboxes.accounts()).filter((a) => a.kind === 'shared' && a.canSend).map((a) => `${a.name.replace(/[:\n]/g, ' ')}: ${a.addresses.join(', ')}`)
  } catch {
    senders = []
  }
  await ctx.db.collection('settings').update(settings.id, { senders: senders.join('\n') || null, checkedAt: new Date().toISOString() })
}

const sendersOnCreate = defineTrigger(app, { on: { collection: 'settings', event: 'created' }, as: 'app', description: 'Notes which shared mailboxes the app can send from' }, async (event, ctx) => {
  if (event.kind === 'record') await checkSenders(ctx, event.recordId)
})

const sendersOnUpdate = defineTrigger(app, { on: { collection: 'settings', event: 'updated' }, as: 'app', description: 'Checks the shared mailboxes again when a check is due' }, async (event, ctx) => {
  if (event.kind === 'record') await checkSenders(ctx, event.recordId)
})

const design = defineTrigger(app, { on: { collection: 'designs', event: 'created' }, as: 'app', description: 'The designer agent works on a new request' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  await runDesign(ctx, event.recordId)
})

const mailOnCreate = defineTrigger(app, { on: { collection: 'reservations', event: 'created' }, as: 'app', description: 'Mails a new reservation and tells the organizers' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const settings = loadSettings(ctx)
  const { reservation: r, event: read } = await syncMail(ctx, event.recordId, settings)
  const notify = (await settings)?.notify
  if (!r?.team || !notify?.length) return
  const e = read ?? (await ctx.db.collection('events').get(r.event))
  if (!e) return
  await ctx.notify({
    to: notify,
    record: { collection: 'eventTeams', id: r.team },
    title: e.title,
    body: `${r.status === 'confirmed' ? '+' : r.status === 'declined' ? '−' : '…'} ${r.seats} · ${r.name}`,
    path: `/events/${e.id}?view=guests`,
    key: `reservation:${r.id}`,
    group: `event:${e.id}`,
    quiet: true,
  })
})

const mailOnUpdate = defineTrigger(app, { on: { collection: 'reservations', event: 'updated' }, as: 'app', description: 'Mails a guest when their reservation changes' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  await syncMail(ctx, event.recordId)
})

const waitlist = defineTrigger(app, { on: { collection: 'ticketTypes', event: 'updated' }, as: 'app', description: 'Gives seats added to a ticket to the waiting list' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  await fillFromWaitlist(ctx, event.recordId)
})

const schedule = defineTrigger(app, { on: { collection: 'events', event: 'updated' }, as: 'app', description: 'Plans the reminder mail a day before the event' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const e = await ctx.db.collection('events').get(event.recordId)
  const key = `remind:${event.recordId}`
  if (!e || !e.published) {
    await ctx.timers.cancel({ trigger: 'remind', key })
    return
  }
  const at = new Date(new Date(e.startsAt).getTime() - REMINDER_HOURS * 3_600_000)
  await Promise.all([queueLanguages(ctx, e.id), at.getTime() > Date.now() ? ctx.timers.set({ trigger: 'remind', key, at, data: { event: e.id, startsAt: e.startsAt } }) : null])
})

const remind = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Reminds confirmed guests a day before the event' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const data = event.data as { event?: string; startsAt?: string; round?: number } | null
  if (!data?.event || !data.startsAt) return
  const e = await ctx.db.collection('events').get(data.event)
  if (!e || !e.published || e.startsAt !== data.startsAt || new Date(e.startsAt).getTime() < Date.now()) return
  const due = (await listAll(ctx, 'reservations', { event: e.id, status: 'confirmed' })).filter((r) => r.email && r.remindedFor !== e.startsAt)
  for (const r of due.slice(0, REMINDER_BATCH)) {
    const state = await sendReminder(ctx, r, e.startsAt)
    if (state === 'sent' || state === 'suppressed') await ctx.db.collection('reservations').update(r.id, { remindedFor: e.startsAt })
  }
  const round = (data.round ?? 0) + 1
  if (due.length > REMINDER_BATCH && round < 100) {
    await ctx.timers.set({ trigger: 'remind', key: `remind:${e.id}:${round}`, at: new Date(Date.now() + 60_000), data: { ...data, round } })
  }
})

export default createWorker(app, {
  actions: {
    page,
    reserve: reserveAction, editRegistration, setRegistrationAccess, requestRegistrationCode,
    lookup,
    cancel,
    resendLink,
    createEvent,
    ask,
    designResult,
    addPicture,
    point,
    restore,
    applyTheme,
    editButtons,
    editTranslations,
    goLive,
    preview,
    guests,
    setEventAccess,
    organizerCancel,
    resendConfirmation,
    checkIn,
    undoCheckIn,
    exportGuests,
    settings: settingsAction,
    checkMail,
  },
  triggers: {
    expireRegistrationCode, registrationCreated: sendRegistrationCode('created'), registrationUpdated: sendRegistrationCode('updated'),
    backfillGuestFields, backfillLanguages, translatePage, ticketCreated: translationTicket('created'), ticketUpdated: translationTicket('updated'),
    sendersOnCreate, sendersOnUpdate, design, mailOnCreate, mailOnUpdate, waitlist, schedule, remind,
  },
  pages,
})
