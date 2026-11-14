import { OpenBaseError } from '@openbase/app-sdk/server'
import { IMAGE_MODEL, MODELS } from '../openbase.app'
import { FACTS, SLOTS, cleanDoc, isEmptyDoc, nodeAt, textOf } from '../shared/doc'
import type { DocIssue, PageDoc } from '../shared/doc'
import { FONTS, contrast } from '../shared/fonts'
import { starterDoc } from '../shared/starter'
import { availability, listAll, requireEvent, seatsTaken } from './model'
import type { Ctx, DesignRecord, EventRecord } from './model'

const HISTORY = 6
const MAX_IMAGES = 2
const ASPECTS = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const

export const ANSWER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply'],
  properties: {
    reply: { type: 'string', description: 'What you did or what you need to know, to the organizer, in the language they wrote in. Two to four sentences.' },
    page: {
      type: ['object', 'null'],
      description: 'The whole new page, or null to keep the page as it is (e.g. when you only ask a question).',
      required: ['css', 'body', 'form'],
      properties: {
        css: { type: 'string' },
        body: { type: 'array' },
        form: {
          type: 'object',
          required: ['questions'],
          properties: {
            title: { type: 'string' },
            submit: { type: 'string' },
            success: { type: 'string' },
            questions: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'label', 'type'],
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                  type: { type: 'string', enum: ['text', 'longtext', 'select', 'checkbox'] },
                  options: { type: 'array', items: { type: 'string' } },
                  required: { type: 'boolean' },
                  help: { type: 'string' },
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
        maxSeats: { type: 'integer', minimum: 1, maximum: 10 },
      },
    },
    tickets: {
      type: ['array', 'null'],
      description: 'Tickets to change or add because the organizer asked for it: with id to change one, without to add one.',
      items: {
        type: 'object',
        required: ['name', 'capacity'],
        properties: { id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, price: { type: 'string' }, capacity: { type: 'integer', minimum: 0 }, hidden: { type: 'boolean' } },
      },
    },
    images: {
      type: ['array', 'null'],
      description: `Pictures to make, at most ${MAX_IMAGES}; use them in the page as asset "new:<key>" or url(asset:new:<key>).`,
      items: {
        type: 'object',
        required: ['key', 'prompt', 'aspect'],
        properties: { key: { type: 'string' }, prompt: { type: 'string' }, aspect: { type: 'string', enum: ASPECTS } },
      },
    },
  },
} as const

type Answer = {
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
  return `You are the designer of an event's public page: the landing page and its reservation form. The organizer tells you in plain words what they want; you answer with the whole new page. You design at the level of the best agencies: a clear idea per page, a strong typographic hierarchy, generous whitespace, considered colour, real rhythm between sections, and details that feel crafted. Never generic templates.

THE PAGE FORMAT
"page" has "css" (a stylesheet), "body" (a list of nodes) and "form" (the reservation form's questions).
A node is one of:
- a string: text, written as it is shown (no HTML, no Markdown).
- an element: {"t": tag, "c": "class names", "id": "anchor", "a": {attributes}, "k": [child nodes]}.
  Tags: section header footer nav main article aside div span h1 h2 h3 h4 h5 p a strong em b i u s small mark sup sub ul ol li dl dt dd figure figcaption blockquote cite q time details summary address table thead tbody tr th td caption img br hr, and inline SVG (svg g path circle ellipse rect line polyline polygon defs linearGradient radialGradient stop).
  Attributes: href (https, mailto, tel or #anchor) on a; asset (id of a picture below) and alt on img; style (CSS declarations) on any element; aria-label, aria-hidden, role, title, lang; SVG presentation attributes.
- a slot, a working part the app fills in: {"s": name, "c": "class names"}. Slots: ${SLOTS.join(', ')}.
  registration: the reservation form (ticket choice, name, email, seats, the form's questions, consent, submit button, the answer after sending). Exactly one per page, inside an element with id "register"; link buttons to "#register".
  tickets: the tickets with live availability. countdown: days/hours/minutes/seconds until the start, ticking.
  fact: {"s":"fact","f": one of ${FACTS.join(', ')}}: a detail of the event, always current. Use facts for dates, times, venue, address and seats left instead of writing them yourself.
  map: a link that opens the venue in maps ("label" sets its text). resend: a small form where a guest gets their link again.
Slots draw with classes you may style: .ev-form .ev-form-title .ev-row .ev-field .ev-label .ev-help .ev-input .ev-check .ev-tickets .ev-ticket .ev-ticket-name .ev-ticket-desc .ev-ticket-avail .ev-ticket-price .ev-button .ev-status .ev-notice .ev-result .ev-result-title .ev-result-code .ev-countdown .ev-cd-part .ev-cd-num .ev-cd-label .ev-fact .ev-fact-<name> .ev-map .ev-resend. The page sits in .ev-page.
Theme variables the slots read (set them in :root): --ev-bg --ev-text --ev-muted --ev-accent --ev-accent-text --ev-surface --ev-border --ev-field-bg --ev-field-text --ev-radius --ev-font-heading --ev-font-body.
Fonts available (and only these): ${fonts}.

RULES
- Only the format above: nothing else is drawn. No scripts, no external fonts, images or URLs in CSS; a picture in CSS is url(asset:<id>).
- Use only the pictures listed below, or make new ones with "images" (at most ${MAX_IMAGES} per answer, only when the page clearly gains from it or the organizer asks). Never pretend a picture exists.
- Never invent facts: no speakers, prices, times, sponsors or quotes the organizer did not give. Where content is missing, design so the page works without it, or ask.
- Responsive from 360px phones to wide screens: fluid type with clamp(), grid/flex layouts, media queries. Accessible: text contrast at least 4.5:1 (also on buttons and form fields), visible focus, alt texts, headings in order, @media (prefers-reduced-motion: reduce) for motion.
- All text on the page in ${LANGUAGES[language] ?? 'English'} (the page's language), unless the organizer asks otherwise.
- Keep what the organizer did not ask to change. When they point at an element, change that element first.
- "form.questions": extra questions of the reservation form, at most 10 (ids in snake_case; name, email, seats, ticket and consent are always asked and are not questions). Ask only what the organizer wants to know.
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
  const { tickets } = await availability(ctx, c.event, now)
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
    tickets: await Promise.all(
      all.map(async (t) => ({ id: t.id, name: t.name, description: t.description ?? null, price: t.price ?? null, capacity: t.capacity, booked: await seatsTaken(ctx, t.id), hidden: !!t.hidden, shown: tickets.some((p) => p.id === t.id) })),
    ),
  }
  const pictures = pics.map((p) => ({ id: p.id, shows: p.note ?? null, type: p.file.contentType, source: p.source }))
  let focus: unknown = null
  if (c.design.focus) {
    const node = nodeAt(c.current, c.design.focus)
    if (node) focus = { path: c.design.focus, text: textOf(node), node }
  }
  return JSON.stringify({ event: facts, pictures, page: c.current, pointedAt: focus }, null, 0)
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

async function ask(ctx: Ctx, system: string, messages: Array<{ role: 'user' | 'assistant'; content: string }>): Promise<{ answer: Answer; costCents: number }> {
  const res = await ctx.ai.text({ model: [...MODELS], system, messages, output: { schema: ANSWER_SCHEMA }, maxTokens: 32_000, variant: { reasoning: 'low' } })
  const answer = res.json && typeof res.json === 'object' ? (res.json as Answer) : {}
  return { answer, costCents: res.costCents }
}

function str(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined
}

async function makeImages(ctx: Ctx, event: EventRecord, requests: Answer['images']): Promise<{ ids: Map<string, string>; notes: string[]; costCents: number }> {
  const ids = new Map<string, string>()
  const notes: string[] = []
  let costCents = 0
  for (const req of (requests ?? []).slice(0, MAX_IMAGES)) {
    const key = str(req.key, 40)
    const prompt = str(req.prompt, 2_000)
    if (!key || !prompt) continue
    const aspect = (ASPECTS as readonly string[]).includes(String(req.aspect)) ? String(req.aspect) : '16:9'
    try {
      const out = await ctx.ai.image({ model: IMAGE_MODEL, prompt, aspectRatio: aspect, into: { collection: 'assets', field: 'file' } })
      costCents += out.costCents ?? 0
      const file = out.files[0]
      if (!file) continue
      const asset = await ctx.db.collection('assets').insert({ event: event.id, file, note: prompt.slice(0, 300), source: 'generated' })
      ids.set(key, asset.id)
    } catch (err) {
      notes.push(err instanceof OpenBaseError && err.code === 'limit' ? 'image: AI budget used up' : 'image could not be made')
    }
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

/** One turn of the designer: reads what was asked, writes the new page into the design record. */
function hasPage(page: unknown): boolean {
  return (!!page && typeof page === 'object') || (typeof page === 'string' && page.trim().startsWith('{'))
}

export async function runDesign(ctx: Ctx, designId: string): Promise<void> {
  const design = await ctx.db.collection('designs').get(designId)
  if (!design || design.status !== 'working') return
  const event = await requireEvent(ctx, design.event)
  const earlier = (await listAll(ctx, 'designs', { event: event.id })).filter((d) => d.number < design.number).sort((a, b) => a.number - b.number)
  const base = [...earlier].reverse().find((d) => d.status === 'ready' && d.doc)
  const current = base?.doc ?? event.page ?? starterDoc(event.language)
  const system = systemPrompt(event.language)
  // The starter and restored versions have no conversation to carry on.
  const history = earlier.filter((d) => d.status === 'ready' && d.reply?.trim() && d.instruction.trim()).slice(-HISTORY)
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = []
  for (const d of history) {
    messages.push({ role: 'user', content: d.instruction }, { role: 'assistant', content: d.reply! })
  }
  messages.push({ role: 'user', content: `${await contextMessage(ctx, { event, design, current, previous: history })}\n\n${userMessage(design)}` })

  let costCents = 0
  try {
    let { answer, costCents: cost } = await ask(ctx, system, messages)
    costCents += cost
    let doc: PageDoc | null = null
    let issues: DocIssue[] = []
    if (hasPage(answer.page)) {
      const cleaned = cleanDoc(answer.page)
      const quality = qualityIssues(cleaned.doc)
      const empty = isEmptyDoc(cleaned.doc)
      if (quality.length || empty) {
        messages.push(
          { role: 'assistant', content: JSON.stringify(answer) },
          { role: 'user', content: `Fix these problems and answer again with the whole page:\n- ${[...quality, ...(empty ? ['the page body is empty'] : []), ...cleaned.issues].join('\n- ')}` },
        )
        ;({ answer, costCents: cost } = await ask(ctx, system, messages))
        costCents += cost
      }
      if (hasPage(answer.page) && isEmptyDoc(cleanDoc(answer.page).doc)) throw new OpenBaseError(422, 'invalid_answer', 'The designer sent an empty page twice')
    }
    const images = await makeImages(ctx, event, answer.images)
    costCents += images.costCents
    if (hasPage(answer.page)) {
      const cleaned = cleanDoc(withImages(answer.page, images.ids))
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
    if (doc && !event.published) await ctx.db.collection('events').update(event.id, { page: doc, pageVersion: design.number })
  } catch (err) {
    const code = err instanceof OpenBaseError ? err.code : 'failed'
    await ctx.db.collection('designs').update(design.id, { status: 'failed', error: code === 'limit' ? 'limit' : code === 'unavailable' ? 'unavailable' : code === 'invalid_answer' ? 'invalid_answer' : 'failed', costCents })
  }
}
