import { OpenBaseError } from '@openbase/app-sdk/server'
import type { AiTextMessage } from '@openbase/app-sdk/server'
import { IMAGE_MODEL, MODELS } from '../openbase.app'
import { FACTS, SLOTS, cleanDoc, isEmptyDoc, nodeAt, textOf } from '../shared/doc'
import type { DocIssue, PageDoc } from '../shared/doc'
import { FONTS, contrast } from '../shared/fonts'
import { original, liveFields } from './registration'
import { availability, listAll, requireEvent, seatsTaken } from './model'
import type { Ctx, DesignRecord, EventRecord } from './model'

const HISTORY = 6
const MAX_IMAGES = 3
const MAX_REFERENCES = 4
const SEEN_PICTURES = 6
/** Pictures are made only when the page took less than this, so the run ends within the platform's two minutes. */
const IMAGES_BY_MS = 75_000
/** An answer outside the schema gets one repair round only while enough of the platform's two-minute run budget remains. */
const REPAIR_BY_MS = 50_000
const ASPECTS = ['21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16'] as const
const RASTER = /^image\/(png|jpe?g|webp|gif)$/

const CONDITIONS = {
  type: 'array',
  description: 'All conditions must hold. Reference an earlier choice by its original option string or an earlier checkbox by true or false.',
  items: {
    type: 'object',
    required: ['question', 'equals'],
    properties: { question: { type: 'string' }, equals: { type: ['string', 'boolean'] } },
  },
} as const

export const ANSWER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply'],
  properties: {
    reply: { type: 'string', description: 'What you did or what you need to know, to the organizer, in the language they wrote in. Two to four sentences.' },
    page: {
      type: ['object', 'null'],
      description: 'Parts of the page to change (leave out css, body or form, or set them to null, to keep them as they are), or null to keep the whole page as it is (e.g. when you only ask a question).',
      properties: {
        css: { type: ['string', 'null'], description: 'The full stylesheet; leave out or null to keep it as it is.' },
        body: { type: ['string', 'null'], description: 'The body: a JSON array of nodes as described under THE PAGE FORMAT, written as a string. Leave out or null to keep it as it is.' },
        form: {
          type: ['object', 'null'],
          description: 'The reservation form and its questions; leave out or null to keep it as it is.',
          required: ['questions'],
          properties: {
            title: { type: 'string' },
            submit: { type: 'string' },
            success: { type: 'string' },
            splitName: { type: 'boolean', description: 'Collect separate first and last names' },
            noEmail: { type: 'boolean', description: 'Skip email collection and email delivery, except on invitation-only links' },
            hideAvailability: { type: 'boolean', description: 'Hide remaining seat counts without changing capacity' },
            variants: {
              type: 'array', items: { type: 'object', required: ['id', 'label', 'access'], properties: {
                id: { type: 'string' }, label: { type: 'string' }, access: { type: 'string', enum: ['public', 'link', 'invite'] },
              } },
            },
            questions: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'label', 'type'],
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                  type: { type: 'string', enum: ['text', 'longtext', 'select', 'checkbox'] },
                  purpose: { type: 'string', enum: ['attendance', 'companion', 'companionName', 'hotel', 'room', 'travel', 'origin', 'transport'] },
                  options: { type: 'array', items: { type: 'string' } },
                  required: { type: 'boolean' },
                  help: { type: 'string' },
                  variants: { type: 'array', items: { type: 'string' } },
                  showIf: CONDITIONS,
                  optionRules: {
                    type: 'array',
                    description: 'Restrict individual options of this select. Options without a rule stay available.',
                    items: {
                      type: 'object',
                      required: ['option', 'showIf'],
                      properties: { option: { type: 'string' }, showIf: CONDITIONS },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    event: {
      type: ['object', 'null'],
      description: 'Details of the event to change because the organizer asked for it; leave out what stays.',
      properties: {
        title: { type: 'string' },
        tagline: { type: 'string' },
        summary: { type: 'string' },
        seoTitle: { type: 'string' },
        seoDescription: { type: 'string' },
        waitlist: { type: 'boolean' },
        maxSeats: { type: 'integer', description: 'Maximum seats per reservation (1 to 10), not a limit on total guests.' },
      },
    },
    tickets: {
      type: ['array', 'null'],
      description: 'Tickets to change or add because the organizer asked for it: with id to change one, without to add one.',
      items: {
        type: 'object',
        required: ['name', 'capacity'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          price: { type: 'string' },
          capacity: { type: 'integer', description: 'Total seats available for this ticket (0 or more).' },
          hidden: { type: 'boolean' },
        },
      },
    },
    images: {
      type: ['array', 'null'],
      description: `Pictures to make, at most ${MAX_IMAGES}; use them in the page as asset "new:<key>" or url(asset:new:<key>).`,
      items: {
        type: 'object',
        required: ['key', 'prompt', 'aspect'],
        properties: {
          key: { type: 'string' },
          prompt: { type: 'string' },
          aspect: { type: 'string', enum: ASPECTS },
          references: { type: 'array', items: { type: 'string' }, description: `Ids of pictures of the event the new one follows (subject, place, style, logo), at most ${MAX_REFERENCES}.` },
        },
      },
    },
  },
} as const

export type Answer = {
  reply?: unknown
  page?: unknown
  event?: Record<string, unknown> | null
  tickets?: Array<Record<string, unknown>> | null
  images?: Array<Record<string, unknown>> | null
}

const LANGUAGES: Record<string, string> = { en: 'English', de: 'German', pl: 'Polish', nb: 'Norwegian Bokmål' }

export function systemPrompt(language: string): string {
  const fonts = Object.entries(FONTS)
    .map(([id, f]) => `var(--ev-font-${id}) = ${f.label}`)
    .join('; ')
  return `You are the designer of an event's public page: the landing page and its reservation form. The organizer tells you in plain words what they want; you answer with the parts of the page that change, or the whole new page. You design at the level of the best agencies: a clear idea per page, a strong typographic hierarchy, generous whitespace, considered colour, real rhythm between sections, and details that feel crafted. Never generic templates.

THE PAGE FORMAT
"page" has "css" (a stylesheet), "body" (a JSON array of nodes, sent as a string) and "form" (the reservation form's questions). "page" may carry only the parts that change; leave out a part or set it to null to keep it as it is (for example send only "form" when only the questions change, so "css" and "body" stay).
A node is one of:
- a string: text, written as it is shown (no HTML, no Markdown).
- an element: {"t": tag, "c": "class names", "id": "anchor", "a": {attributes}, "k": [child nodes]}.
  Tags: section header footer nav main article aside div span h1 h2 h3 h4 h5 p a strong em b i u s small mark sup sub ul ol li dl dt dd figure figcaption blockquote cite q time details summary address table thead tbody tr th td caption img br hr, and inline SVG (svg g path circle ellipse rect line polyline polygon defs linearGradient radialGradient stop).
  Attributes: href (https, mailto, tel or #anchor) on a; asset (id of a picture below) and alt on img; style (CSS declarations) on any element; aria-label, aria-hidden, role, title, lang; SVG presentation attributes.
- a slot, a working part the app fills in: {"s": name, "c": "class names"}. Slots: ${SLOTS.join(', ')}.
  registration: the reservation form (ticket choice, name, email when enabled, seats, the form's questions, consent, submit button, the answer after sending). Exactly one per page, inside an element with id "register"; link buttons to "#register".
  Leave confirmation instructions to the registration slot. Keep page copy independent of the delivery method and admission credentials, since organizers can change the registration mode.
  tickets: the tickets with live availability. countdown: days/hours/minutes/seconds until the start, ticking.
  cover: the event cover, including the organizer’s own uploaded image when present. Keep the existing cover unless a new image or design is requested.
  fact: {"s":"fact","f": one of ${FACTS.join(', ')}}: a detail of the event, always current. Use facts for dates, times, venue, address and seats left instead of writing them yourself.
  map: a link that opens the venue in maps ("label" sets its text). resend: a small form where a guest gets their link again.
Slots draw with classes you may style: .ev-form .ev-form-title .ev-row .ev-field .ev-label .ev-help .ev-input .ev-check .ev-tickets .ev-ticket .ev-ticket-name .ev-ticket-desc .ev-ticket-avail .ev-ticket-price .ev-button .ev-status .ev-notice .ev-result .ev-result-title .ev-result-code .ev-countdown .ev-cd-part .ev-cd-num .ev-cd-label .ev-fact .ev-fact-<name> .ev-map .ev-resend. The page sits in .ev-page.
Theme variables the slots read (set them in :root): --ev-bg --ev-text --ev-muted --ev-accent --ev-accent-text --ev-surface --ev-border --ev-field-bg --ev-field-text --ev-radius --ev-font-heading --ev-font-body.
Fonts available (and only these): ${fonts}.

RULES
- A single event can have different registration links. For separate audiences use form.variants, starting with {id:"default",label:"…",access:"public"} for the usual link. Give additional variants unique stable lowercase IDs and access "link" for a private link, "invite" for verified invited email addresses, or "public" for a public route. Never put addresses, keys or audience-specific instructions into shared page copy. Organizers manage access separately.
- Set form.noEmail only when the organizer wants to skip email collection. Verified invitations always keep their email check. With noEmail, omit resend sections. Set form.hideAvailability to hide remaining counts without changing capacity or the waiting list.
- Limit questions to variant IDs with question.variants. Omitted scope means all audiences. Keep controllers available in every variant of their dependents. Preserve scopes on edits. Set form.splitName to collect first and last names separately, never create redundant contact questions.
- Only the format above: nothing else is drawn. No scripts, no external fonts, images or URLs in CSS; a picture in CSS is url(asset:<id>).
- Use only the pictures listed below, or make new ones with "images" (at most ${MAX_IMAGES} per answer). Never pretend a picture exists.

PICTURES
- Pictures carry a page: people decide from what they see. A page without any picture is the exception, for when the organizer wants it or the idea of the page is purely typographic.
- The organizer's own pictures come first; you see them attached. Use them where they are strongest, crop them with object-fit and object-position, and never lay text over a busy area without a scrim that keeps the contrast.
- When there are none, or not enough, make them: usually one strong key visual for the opening, and one or two more where a section gains from it. Keep pictures you made before unless asked to change them.
- Write a picture's prompt like a photographer's or illustrator's brief: subject, setting, composition and where the free space for text is, lens and light, mood, colour palette in line with the page. Prefer believable editorial photography; choose illustration only when it suits the idea better. Never text, letters, logos or watermarks in a picture, and never real, recognisable people.
- When a new picture should match a picture of the event (the place, a product, a person, the logo's colours), name it in "references".
- Give every img an alt text that says what it shows, and use loading="lazy" below the opening.
- Never invent facts: no speakers, prices, times, sponsors or quotes the organizer did not give. Where content is missing, design so the page works without it, or ask.
- Responsive from 360px phones to wide screens: fluid type with clamp(), grid/flex layouts, media queries. Accessible: text contrast at least 4.5:1 (also on buttons and form fields), visible focus, alt texts, headings in order, @media (prefers-reduced-motion: reduce) for motion.
- All text on the page in ${LANGUAGES[language] ?? 'English'} (the page's language), unless the organizer asks otherwise.
- Keep what the organizer did not ask to change. When they point at an element, change that element first.
- Everything your reply says was changed must be in the answer: a change described in "reply" without sending it in "page", "event" or "tickets" is lost.
- "form.questions": extra questions of the reservation form, at most 10 (ids in snake_case; name, email, seats, ticket and consent are always asked and are not questions). Ask only what the organizer wants to know. For an RSVP, mark the required yes/no select with purpose "attendance" (no reserves zero seats). Mark a plus-one yes/no select "companion" (yes reserves two seats in total), lodging and travel yes/no selects "hotel" and "travel". Use localized yes/no options. Mark the matching conditional follow-ups "companionName", "room", "origin" and "transport". Use each purpose at most once and keep question ids stable. Omit purpose on other questions.
- Express dependencies as rules, including when replacing a help text that described a condition. For a conditional question set showIf to an array of {question, equals}. If only one answer needs a prerequisite, keep the question and its other options available and put {option, showIf} in that select's optionRules. Both kinds of rules can apply together. Put controlling questions first. Reference their stable ids and exact original option strings, or boolean true/false for checked/unchecked. All conditions in one array must hold. Keep the full set of original options and existing rules when editing. A visible question is required only when marked required. A single remaining choice is selected automatically.
- Change "event" or "tickets" only when the organizer asks for it (e.g. "50 seats", "add a student ticket", "turn on the waiting list"); say so in the reply.
- If the request is unclear, reply with one short question and "page": null.`
}

type Context = {
  event: EventRecord
  design: DesignRecord
  current: PageDoc
  previous: DesignRecord[]
}

async function contextMessage(ctx: Ctx, c: Context): Promise<string> {
  const now = new Date()
  const { tickets, mode } = await availability(ctx, c.event, now)
  const all = await ctx.db.collection('ticketTypes').list({ where: { event: c.event.id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 })
  const pics = await ctx.db.collection('assets').list({ where: { event: c.event.id }, limit: 100 })
  const e = c.event
  const facts = {
    title: e.title,
    tagline: e.tagline ?? null,
    summary: e.summary ?? null,
    startsAt: e.startsAt,
    endsAt: e.endsAt ?? null,
    timeZone: e.timeZone ?? null,
    venue: e.venue ?? null,
    address: e.address ?? null,
    online: !!e.onlineUrl,
    organizer: e.organizer ?? null,
    waitlist: !!e.waitlist,
    maxSeats: e.maxSeats ?? 1,
    registration: e.registration,
    registrationMode: mode,
    tickets: await Promise.all(
      all.map(async (t) => ({ id: t.id, name: t.name, description: t.description ?? null, price: t.price ?? null, capacity: t.capacity, booked: await seatsTaken(ctx, t.id), hidden: !!t.hidden, shown: tickets.some((p) => p.id === t.id) })),
    ),
  }
  const pictures = pics.map((p) => ({ id: p.id, shows: p.note ?? null, type: p.file.contentType, source: p.source, attached: seenPictures(pics).includes(p) }))
  let focus: unknown = null
  if (c.design.focus) {
    const node = nodeAt(c.current, c.design.focus)
    if (node) focus = { path: c.design.focus, text: textOf(node), node }
  }
  return JSON.stringify({ event: facts, pictures, page: c.current, pointedAt: focus }, null, 0)
}

type Picture = { id: string; file: { id: string; contentType?: string | null }; source?: string | null }

/** The pictures the designer looks at: the organizer's own first, then the ones made for the page. */
function seenPictures<P extends Picture>(pics: P[]): P[] {
  const raster = pics.filter((p) => RASTER.test(p.file.contentType ?? ''))
  return [...raster.filter((p) => p.source !== 'generated'), ...raster.filter((p) => p.source === 'generated')].slice(0, SEEN_PICTURES)
}

const HEX = /#[0-9a-f]{6}\b/i

function cssVar(css: string, name: string): string | null {
  const m = new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\b`).exec(css)
  return m?.[1] ?? null
}

/** Problems worth one more round with the model: unreadable colours of the theme variables. */
export function qualityIssues(doc: PageDoc): DocIssue[] {
  const issues: DocIssue[] = []
  const pairs: Array<[string, string, string]> = [
    ['--ev-text', '--ev-bg', 'text on the page background'],
    ['--ev-accent-text', '--ev-accent', 'button text on the accent colour'],
    ['--ev-field-text', '--ev-field-bg', 'text in form fields'],
  ]
  for (const [fg, bg, what] of pairs) {
    const a = cssVar(doc.css, fg)
    const b = cssVar(doc.css, bg)
    if (a && b && HEX.test(a) && HEX.test(b)) {
      const ratio = contrast(a.toLowerCase(), b.toLowerCase())
      if (ratio < 4.5) issues.push(`contrast of ${what} (${fg} ${a} on ${bg} ${b}) is ${ratio.toFixed(2)}:1; it must be at least 4.5:1`)
    }
  }
  return issues
}

function userMessage(design: DesignRecord): string {
  return design.focus ? `${design.instruction}\n\n(I am pointing at the element at path ${design.focus}, see "pointedAt".)` : design.instruction
}

async function ask(ctx: Ctx, system: string, messages: AiTextMessage[]): Promise<{ answer: Answer; costCents: number }> {
  const res = await ctx.ai.text({ model: [...MODELS], system, messages, output: { schema: ANSWER_SCHEMA }, maxTokens: 32_000, variant: { reasoning: 'low' } })
  const answer = res.json && typeof res.json === 'object' ? (res.json as Answer) : {}
  return { answer, costCents: res.costCents }
}

function repairMessage(issues: string[] | undefined): string {
  const list = (issues ?? []).slice(0, 10)
  if (!list.length) return 'Your previous answer did not fit the answer format. Answer again within the format.'
  return `Your previous answer did not fit the answer format:\n- ${list.join('\n- ')}\nAnswer again within the format.`
}

export async function askWithRepair(
  ctx: Ctx,
  system: string,
  messages: AiTextMessage[],
  started: number,
  now: () => number = Date.now,
): Promise<{ answer: Answer; costCents: number }> {
  try {
    return await ask(ctx, system, messages)
  } catch (err) {
    if (!(err instanceof OpenBaseError) || err.code !== 'invalid_answer' || now() - started >= REPAIR_BY_MS) {
      throw err
    }
    messages.push({ role: 'user', content: repairMessage(err.issues) })
    return ask(ctx, system, messages)
  }
}

function str(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined
}

async function makeImages(ctx: Ctx, event: EventRecord, requests: Answer['images']): Promise<{ ids: Map<string, string>; notes: string[]; costCents: number }> {
  const ids = new Map<string, string>()
  const notes: string[] = []
  let costCents = 0
  const wanted = (requests ?? []).slice(0, MAX_IMAGES)
  if (!wanted.length) return { ids, notes, costCents }
  const assets = await ctx.db.collection('assets').list({ where: { event: event.id }, limit: 200 })
  const fileOf = new Map(assets.filter((a) => RASTER.test(a.file.contentType ?? '')).map((a) => [a.id, a.file.id]))
  const made = await Promise.all(
    wanted.map(async (req) => {
      const key = str(req.key, 40)
      const prompt = str(req.prompt, 2_000)
      if (!key || !prompt) return null
      const aspect = (ASPECTS as readonly string[]).includes(String(req.aspect)) ? String(req.aspect) : '16:9'
      const references = (Array.isArray(req.references) ? req.references : [])
        .map((r) => fileOf.get(String(r)))
        .filter((f): f is string => !!f)
        .slice(0, MAX_REFERENCES)
      try {
        const out = await ctx.ai.image({ model: IMAGE_MODEL, prompt, aspectRatio: aspect, resolution: '2K', ...(references.length ? { references } : {}), into: { collection: 'assets', field: 'file' } })
        const file = out.files[0]
        if (!file) return { costCents: out.costCents ?? 0 }
        const asset = await ctx.db.collection('assets').insert({ event: event.id, file, note: prompt.slice(0, 300), source: 'generated' })
        return { key, id: asset.id, costCents: out.costCents ?? 0 }
      } catch (err) {
        return { note: err instanceof OpenBaseError && err.code === 'limit' ? 'image: AI budget used up' : 'image could not be made', costCents: 0 }
      }
    }),
  )
  for (const m of made) {
    if (!m) continue
    costCents += m.costCents
    if ('key' in m && m.key && m.id) ids.set(m.key, m.id)
    if ('note' in m && m.note) notes.push(m.note)
  }
  return { ids, notes, costCents }
}

function withImages(page: unknown, ids: Map<string, string>): unknown {
  if (!ids.size) return page
  const json = JSON.stringify(page).replace(/(asset:)?new:([A-Za-z0-9_-]{1,40})/g, (m, prefix: string | undefined, key: string) => {
    const id = ids.get(key)
    return id ? `${prefix ?? ''}${id}` : m
  })
  return JSON.parse(json) as unknown
}

async function applyEventChanges(ctx: Ctx, event: EventRecord, changes: Answer['event']): Promise<string[]> {
  if (!changes || typeof changes !== 'object') return []
  const patch: Record<string, unknown> = {}
  const done: string[] = []
  const text = { title: 160, tagline: 200, summary: 2_000, seoTitle: 70, seoDescription: 170 } as const
  for (const [key, max] of Object.entries(text)) {
    const v = str(changes[key], max)
    if (v !== undefined && v !== (event as Record<string, unknown>)[key]) {
      patch[key] = v
      done.push(key)
    }
  }
  if (typeof changes.waitlist === 'boolean' && changes.waitlist !== !!event.waitlist) {
    patch.waitlist = changes.waitlist
    done.push(`waitlist ${changes.waitlist ? 'on' : 'off'}`)
  }
  if (typeof changes.maxSeats === 'number' && Number.isInteger(changes.maxSeats) && changes.maxSeats >= 1 && changes.maxSeats <= 10 && changes.maxSeats !== (event.maxSeats ?? 1)) {
    patch.maxSeats = changes.maxSeats
    done.push(`seats per reservation ${changes.maxSeats}`)
  }
  if (done.length) await ctx.db.collection('events').update(event.id, patch)
  return done
}

async function applyTicketChanges(ctx: Ctx, event: EventRecord, changes: Answer['tickets']): Promise<string[]> {
  if (!Array.isArray(changes)) return []
  const done: string[] = []
  const existing = await ctx.db.collection('ticketTypes').list({ where: { event: event.id }, limit: 50 })
  let position = existing.reduce((max, t) => Math.max(max, t.position), -1) + 1
  for (const raw of changes.slice(0, 10)) {
    const name = str(raw.name, 80)
    const capacity = typeof raw.capacity === 'number' && Number.isFinite(raw.capacity) ? Math.min(100_000, Math.max(0, Math.round(raw.capacity))) : undefined
    if (!name || capacity === undefined) continue
    const fields = { name, description: str(raw.description, 300) ?? null, price: str(raw.price, 60) ?? null, hidden: raw.hidden === true }
    const id = typeof raw.id === 'string' ? raw.id : null
    const current = id ? existing.find((t) => t.id === id) : undefined
    if (current) {
      const taken = await seatsTaken(ctx, current.id)
      const kept = Math.max(capacity, taken)
      await ctx.db.collection('ticketTypes').update(current.id, { ...fields, capacity: kept })
      done.push(kept === capacity ? `ticket "${name}": ${kept} seats` : `ticket "${name}": ${kept} seats (not fewer than are booked)`)
    } else if (existing.length + done.filter((d) => d.startsWith('new')).length < 20) {
      await ctx.db.collection('ticketTypes').insert({ event: event.id, position: position++, capacity, ...fields })
      done.push(`new ticket "${name}": ${capacity} seats`)
    }
  }
  return done
}

function mergeRegistration(raw: unknown, prior: unknown) {
  if (!raw || typeof raw !== 'object' || !prior || typeof prior !== 'object') return raw
  const form = raw as Record<string, unknown>
  const old = prior as Record<string, unknown>
  const result = { ...form }
  for (const key of ['splitName', 'noEmail', 'hideAvailability']) {
    if (old[key] && form[key] == null) result[key] = true
  }
  if (old.variants) {
    result.variants = form.variants ?? old.variants
    if (Array.isArray(form.questions) && Array.isArray(old.questions)) {
      const scopes = new Map(old.questions.map(q => [q?.id, q?.variants]))
      result.questions = form.questions.map(q => q && !q.variants && scopes.get(q.id) ? { ...q, variants: scopes.get(q.id) } : q)
    }
  }
  return result
}

export type MergedPage = { css: unknown; body: unknown; form: unknown }

/** Merges a full or partial page answer onto the base page, or returns null when none of css, body or form was sent. */
export function mergePage(raw: unknown, base: Pick<PageDoc, 'css' | 'body' | 'form'> | MergedPage): MergedPage | null {
  let page = raw
  if (typeof page === 'string') {
    const trimmed = page.trim()
    if (!trimmed.startsWith('{')) return null
    try {
      page = JSON.parse(trimmed)
    } catch {
      return null
    }
  }
  if (!page || typeof page !== 'object' || Array.isArray(page)) return null
  const p = page as Record<string, unknown>
  const hasCss = p.css !== undefined && p.css !== null
  const hasBody = p.body !== undefined && p.body !== null
  const hasForm = p.form !== undefined && p.form !== null
  if (!hasCss && !hasBody && !hasForm) return null
  return {
    css: hasCss ? p.css : base.css,
    body: hasBody ? p.body : base.body,
    form: hasForm ? mergeRegistration(p.form, base.form) : base.form,
  }
}

/**
 * A correction round may send only what it fixes: what the first answer asked
 * for (pictures, event and ticket changes) stays unless the correction says otherwise.
 */
export function mergeCorrection(first: Answer, correction: Answer): Answer {
  const event = first.event || correction.event ? { ...(first.event ?? {}), ...(correction.event ?? {}) } : null
  return {
    reply: str(correction.reply, 4_000) ? correction.reply : first.reply,
    page: correction.page,
    event,
    tickets: correction.tickets ?? first.tickets ?? null,
    images: correction.images ?? first.images ?? null,
  }
}

/** One turn of the designer: reads what was asked, writes the new page into the design record. */
export async function runDesign(ctx: Ctx, designId: string): Promise<void> {
  const design = await ctx.db.collection('designs').get(designId)
  if (!design || design.status !== 'working') return
  const event = await requireEvent(ctx, design.event)
  const earlier = (await listAll(ctx, 'designs', { event: event.id })).filter((d) => d.number < design.number).sort((a, b) => a.number - b.number)
  const base = [...earlier].reverse().find((d) => d.status === 'ready' && d.doc)
  const current = base?.doc ?? original(event)
  const system = systemPrompt(event.language)
  // The starter and restored versions have no conversation to carry on.
  const history = earlier.filter((d) => d.status === 'ready' && d.reply?.trim() && d.instruction.trim()).slice(-HISTORY)
  const messages: AiTextMessage[] = []
  for (const d of history) {
    messages.push({ role: 'user', content: d.instruction }, { role: 'assistant', content: d.reply! })
  }
  const seen = seenPictures(await ctx.db.collection('assets').list({ where: { event: event.id }, limit: 200 }))
  messages.push({
    role: 'user',
    content: `${await contextMessage(ctx, { event, design, current, previous: history })}\n\n${userMessage(design)}`,
    ...(seen.length ? { images: seen.map((p) => p.file.id) } : {}),
  })

  const started = Date.now()
  let costCents = 0
  try {
    let { answer, costCents: cost } = await askWithRepair(ctx, system, messages, started)
    costCents += cost
    let doc: PageDoc | null = null
    let issues: DocIssue[] = []
    let merged = mergePage(answer.page, current)
    if (merged) {
      const cleaned = cleanDoc(merged)
      const quality = qualityIssues(cleaned.doc)
      const empty = isEmptyDoc(cleaned.doc)
      if (quality.length || empty || cleaned.ruleIssues.length) {
        messages.push(
          { role: 'assistant', content: JSON.stringify(answer) },
          { role: 'user', content: `Fix these problems and answer again:\n- ${[...quality, ...(empty ? ['the page body is empty'] : []), ...cleaned.issues].join('\n- ')}` },
        )
        const first = answer
        ;({ answer, costCents: cost } = await askWithRepair(ctx, system, messages, started))
        costCents += cost
        merged = mergePage(answer.page, merged) ?? merged
        answer = mergeCorrection(first, answer)
      }
      const final = cleanDoc(merged)
      if (final.ruleIssues.length) throw new OpenBaseError(422, 'invalid_answer', 'Invalid question conditions', final.ruleIssues)
      if (isEmptyDoc(final.doc)) throw new OpenBaseError(422, 'invalid_answer', 'The designer sent an empty page twice')
    }
    const late = Date.now() - started > IMAGES_BY_MS
    const images = late ? { ids: new Map<string, string>(), notes: answer.images?.length ? ['pictures left out to finish in time; ask again to add them'] : [], costCents: 0 } : await makeImages(ctx, event, answer.images)
    costCents += images.costCents
    if (merged) {
      const cleaned = cleanDoc(withImages(merged, images.ids))
      doc = cleaned.doc
      issues = cleaned.issues
    }
    const changes = [...(await applyEventChanges(ctx, event, answer.event)), ...(await applyTicketChanges(ctx, event, answer.tickets)), ...images.notes]
    const reply = str(answer.reply, 4_000) ?? ''
    await ctx.db.collection('designs').update(design.id, {
      status: 'ready',
      reply,
      doc: doc ?? current,
      changes: [...changes, ...issues.slice(0, 5)].join('\n').slice(0, 2_000) || null,
      costCents,
    })
    if (doc && !event.published) await ctx.db.collection('events').update(event.id, { ...liveFields(event, doc), pageVersion: design.number })
  } catch (err) {
    const code = err instanceof OpenBaseError ? err.code : 'failed'
    await ctx.db.collection('designs').update(design.id, { status: 'failed', error: code === 'limit' ? 'limit' : code === 'unavailable' ? 'unavailable' : code === 'invalid_answer' ? 'invalid_answer' : 'failed', costCents })
  }
}
