import { SVG, VOID, isSlot } from './doc'
import type { DocNode, DocSlot, FormSpec, PageDoc, Question } from './doc'
import { fill, formatRange, formatWhen, publicStrings } from './strings'
import type { Strings } from './strings'
import { purpose, response, type RegistrationMode } from './rsvp'
import type { Translation } from './languages'
import { FONTS } from './fonts'

export type PublicTicket = {
  id: string
  name: string
  description: string | null
  price: string | null
  /** Seats left; null where seats are not counted (pages rendered for search engines). */
  available: number | null
  state: 'open' | 'full' | 'waitlist' | 'ended'
  salesEnd: string | null
}

export type PublicEvent = {
  registrationMode?: RegistrationMode
  id: string
  title: string
  cover?: string | null
  slug: string
  tagline: string | null
  summary: string | null
  startsAt: string
  endsAt: string | null
  timeZone: string | null
  venue: string | null
  address: string | null
  online: boolean
  maxSeats: number
  language: string
  organizer: string | null
  contactEmail: string | null
  privacyUrl: string | null
}

/** Whether guests can reserve: `waitlist` when every ticket is full and the event keeps a waiting list. */
export type PageState = 'open' | 'waitlist' | 'full' | 'closed' | 'past'

export type LandingModel = {
  translations?: Translation[]
  event: PublicEvent
  tickets: PublicTicket[]
  state: PageState
  seatsLeft: number | null
  doc: PageDoc
  /** Pictures the page may show, by asset id, with the stored file they point to. */
  assets: Record<string, { file: string; contentType: string }>
}

export type RenderMode = 'live' | 'static' | 'edit'

export type RenderOptions = {
  mode: RenderMode
  /** The address of a stored file, by file id (not asset id). */
  fileUrl: (fileId: string) => string
  canManage?: boolean
  confirmation?: Extract<ReserveOutcome, { status: string }>
  now?: Date
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]!)
}

const SVG_CASE: Record<string, string> = { lineargradient: 'linearGradient', radialgradient: 'radialGradient' }
const SVG_ATTR_CASE: Record<string, string> = { viewbox: 'viewBox', preserveaspectratio: 'preserveAspectRatio', gradientunits: 'gradientUnits', gradienttransform: 'gradientTransform' }

function fontVars(): string {
  return Object.entries(FONTS)
    .map(([id, f]) => `--ev-font-${id}:${f.stack};`)
    .join('')
}

/**
 * What every page starts from: a reset, the fonts as variables and plain
 * styles for the slots. The agent's CSS comes after it and may restyle all of
 * it, through the `--ev-*` variables or the `ev-*` classes.
 */
export const BASE_CSS = `
:root{${fontVars()}--ev-bg:#ffffff;--ev-text:#111111;--ev-muted:#5f5f5f;--ev-accent:#111111;--ev-accent-text:#ffffff;--ev-surface:#f5f5f4;--ev-border:#e5e5e5;--ev-radius:12px;--ev-font-body:var(--ev-font-inter);--ev-font-heading:var(--ev-font-inter);--ev-field-bg:#ffffff;--ev-field-text:var(--ev-text)}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0}
.ev-page{background:var(--ev-bg);color:var(--ev-text);font-family:var(--ev-font-body);line-height:1.55;overflow-wrap:anywhere;min-height:100vh;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
:where(.ev-page) :where(h1,h2,h3,h4,h5){font-family:var(--ev-font-heading);line-height:1.1;hyphens:auto;text-wrap:balance;margin:0 0 .5em}
:where(.ev-page) :where(p){margin:0 0 1em}
:where(.ev-page) :where(img,svg){max-width:100%;height:auto;display:block}
:where(.ev-page) :where(a){color:inherit}
:where(.ev-page nav a){overflow-wrap:normal}
@media(max-width:360px){:where(.ev-page nav){flex-wrap:wrap}:where(.ev-page nav .ev-fact-title){font-size:.875rem}}
.ev-form{display:grid;gap:14px;max-width:560px;width:100%}
.ev-form-title{font-family:var(--ev-font-heading);font-size:1.4em;margin:0}
.ev-row{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
.ev-field{min-width:0;display:grid;gap:6px;font-size:.95em}
.ev-label{font-weight:600}
.ev-help{color:var(--ev-muted);font-size:.85em}
.ev-input{min-width:0;font:inherit;color:var(--ev-field-text);background:var(--ev-field-bg);border:1px solid var(--ev-border);border-radius:calc(var(--ev-radius)*.66);padding:12px 14px;width:100%}
.ev-input:focus{outline:2px solid var(--ev-accent);outline-offset:1px}
textarea.ev-input{min-height:96px;resize:vertical}
.ev-check{display:flex;gap:10px;align-items:flex-start;font-size:.9em}
.ev-check input{margin-top:.25em;accent-color:var(--ev-accent);width:18px;height:18px;flex:none}
.ev-tickets{display:grid;gap:10px}
.ev-ticket{display:flex;gap:12px;align-items:flex-start;border:1px solid var(--ev-border);border-radius:var(--ev-radius);padding:14px 16px;background:var(--ev-surface);cursor:pointer}
.ev-ticket input{margin-top:.3em;accent-color:var(--ev-accent);flex:none}
.ev-ticket:has(input:checked){border-color:var(--ev-accent);box-shadow:0 0 0 1px var(--ev-accent)}
.ev-ticket[data-state="full"],.ev-ticket[data-state="ended"]{opacity:.55;cursor:not-allowed}
.ev-ticket-main{display:grid;gap:2px;flex:1}
.ev-ticket-name{font-weight:650}
.ev-ticket-desc,.ev-ticket-avail{color:var(--ev-muted);font-size:.88em}
.ev-ticket-price{font-weight:650;white-space:nowrap}
.ev-button{font:inherit;font-weight:650;cursor:pointer;border:0;border-radius:var(--ev-radius);padding:14px 22px;background:var(--ev-accent);color:var(--ev-accent-text);transition:transform .15s ease,filter .15s ease}
.ev-button:hover{filter:brightness(1.08)}
.ev-button:active{transform:translateY(1px)}
.ev-button[disabled]{opacity:.6;cursor:progress}
.ev-form [hidden]{display:none!important}
.ev-status{min-height:1.2em;margin:0;font-size:.92em}
.ev-status[data-tone="error"]{color:var(--ev-error,#b42318)}
.ev-invalid{border-color:#d32f2f!important}
.ev-notice{border:1px solid var(--ev-border);border-radius:var(--ev-radius);padding:18px 20px;background:var(--ev-surface)}
.ev-result{display:grid;gap:8px;border-radius:var(--ev-radius);padding:24px;background:var(--ev-surface);border:1px solid var(--ev-border)}
.ev-result-title{font-family:var(--ev-font-heading);font-size:1.5em;margin:0}
.ev-result-code{font-family:var(--ev-font-mono);font-size:1.4em;letter-spacing:.12em;font-weight:700}
.ev-list{display:grid;gap:10px;padding:0;margin:0;list-style:none}
.ev-countdown{display:flex;gap:clamp(10px,3vw,28px);flex-wrap:wrap}
.ev-cd-part{display:grid;justify-items:center;min-width:min(64px,18vw)}
.ev-cd-num{font-family:var(--ev-font-heading);font-size:clamp(2rem,6vw,4rem);font-weight:700;line-height:1;font-variant-numeric:tabular-nums}
.ev-cd-label{color:var(--ev-muted);font-size:.8em;text-transform:uppercase;letter-spacing:.08em}
.ev-resend{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}
.ev-resend .ev-field{flex:1;min-width:220px}
.ev-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.ev-cover{position:relative;overflow:hidden}.ev-cover img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;border-radius:inherit}
.ev-pass{justify-items:center;text-align:center;gap:12px}
.ev-pass .ev-result-title{font:650 1.65rem var(--ev-font-heading)}
.ev-pass p{margin:0}
.ev-rsvp-mark{display:grid;place-items:center;background:var(--ev-accent);color:var(--ev-accent-text);border-radius:50%;width:48px;height:48px}
.ev-rsvp-mark::after{content:"";width:20px;height:10px;border:solid currentColor;border-width:0 0 3px 3px;transform:translateY(-2px) rotate(-45deg)}
.ev-pass .ev-result-code{letter-spacing:.14em;font:700 1.35rem ui-monospace,monospace}
.ev-qr{width:156px;height:156px;border-radius:14px;image-rendering:pixelated;background:#fff}
.ev-form .ev-ticket:has(input:checked){box-shadow:0 0 0 1px var(--ev-accent);background:color-mix(in srgb,var(--ev-accent) 6%,var(--ev-surface))}
.ev-form .ev-ticket input{width:18px;height:18px;flex-shrink:0}
.ev-form .ev-label:has(+ [required])::after{content:" *";color:var(--ev-muted)}
.ev-choices{display:flex;flex-wrap:wrap;gap:8px;margin-top:-6px}
.ev-choices[hidden]{display:none}
.ev-choices button{cursor:pointer;flex:1 1 95px;font:inherit;font-weight:550;min-height:44px;background:var(--ev-field-bg);color:var(--ev-field-text);border:1px solid var(--ev-border);border-radius:10px;padding:8px 12px}
.ev-choices button[aria-pressed=true]{background:var(--ev-accent);color:var(--ev-accent-text);border-color:transparent}
.ev-invalid-text{font-size:.875rem;line-height:1.35;color:var(--ev-error,#b42318)}
.ev-check:has(.ev-invalid-text){flex-wrap:wrap}
.ev-check .ev-invalid-text{flex-basis:100%}
.ev-form .ev-check span:not(.ev-invalid-text){flex:1}
.ev-choices button:focus-visible{outline:3px solid var(--ev-text);outline-offset:3px}
.ev-form :focus-visible,.ev-resend :focus-visible,.ev-page a:focus-visible,.ev-page summary:focus-visible{outline:3px solid currentColor;outline-offset:3px}
.ev-form,.ev-result{scroll-margin:20px}
@media(max-width:600px){.ev-form .ev-input,.ev-resend .ev-input{font-size:16px}.ev-form .ev-button{min-height:48px}}
.ev-edit [data-ref]{cursor:pointer}
.ev-edit [data-ref]:hover{outline:2px dashed rgba(99,102,241,.7);outline-offset:2px}
.ev-edit [data-picked]{outline:3px solid #6366f1!important;outline-offset:2px}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}}
`

function assetUrl(model: LandingModel, opts: RenderOptions, id: string): string | null {
  const asset = model.assets[id]
  return asset ? opts.fileUrl(asset.file) : null
}

/** The agent's CSS with picture references turned into addresses. */
export function pageCss(model: LandingModel, opts: RenderOptions): string {
  return model.doc.css.replace(/url\(asset:([0-9a-f-]{36})\)/g, (_m, id: string) => {
    const url = assetUrl(model, opts, id)
    return url ? `url("${url}")` : 'none'
  })
}

type Ctx = { inRegistration?: boolean; model: LandingModel; opts: RenderOptions; s: Strings; locale: string }

function attrs(tag: string, a: Record<string, string> | undefined, ctx: Ctx, ref: string | null): string {
  let out = ''
  if (ref !== null) out += ` data-ref="${ref}"`
  if (!a) return out
  for (const [k, v] of Object.entries(a)) {
    if (k === 'asset') {
      const url = assetUrl(ctx.model, ctx.opts, v)
      if (!url) continue
      out += ` src="${esc(url)}"`
      if (tag === 'img' && !a.loading) out += ' loading="lazy" decoding="async"'
      continue
    }
    if (k === 'style') {
      out += ` style="${esc(
        v.replace(/url\(asset:([0-9a-f-]{36})\)/g, (_m, id: string) => {
          const url = assetUrl(ctx.model, ctx.opts, id)
          return url ? `url('${url}')` : 'none'
        }),
      )}"`
      continue
    }
    const name = SVG_ATTR_CASE[k] ?? k
    out += v === '' && !['alt', 'd'].includes(k) ? ` ${name}` : ` ${name}="${esc(v)}"`
    if (k === 'href' && /^https?:/i.test(v)) out += ' rel="noopener noreferrer" target="_blank"'
  }
  if (tag === 'img' && !('alt' in a)) out += ' alt=""'
  return out
}

function renderNodes(nodes: DocNode[] | undefined, ctx: Ctx, prefix: string): string {
  if (!nodes) return ''
  return nodes.map((n, i) => renderNode(n, ctx, prefix ? `${prefix}.${i}` : String(i))).join('')
}

// Older designs sometimes promise an emailed admission code beside the form.
// Leave the saved page and its translations intact if the host switches back.
function promisesCode(text: string): boolean {
  const code = /\b(?:code|kod(?:e|en|em)?|qr[ -]?code|qr[ -]?kod|einlasscode|buchungscode|inngangskode)\b/i
  return code.test(text) && /(?:confirm|bestätigung|potwierdzen|bekreftelse)/i.test(text) && /(?:mail|e-post)/i.test(text)
}

function renderNode(node: DocNode, ctx: Ctx, path: string): string {
  if (typeof node === 'string') return esc(ctx.inRegistration && promisesCode(node) ? ctx.s.simpleHint : node)
  const ref = ctx.opts.mode === 'edit' ? path : null
  if (isSlot(node)) return renderSlot(node, ctx, ref)
  // Legacy designs group the resend slot with its own heading.
  if (ctx.model.doc.form.noEmail && node.k?.length === 2) {
    const [heading, slot] = node.k
    if (slot && typeof slot !== 'string' && isSlot(slot) && slot.s === 'resend' &&
        heading && typeof heading !== 'string' && !isSlot(heading) && ['summary', 'strong', 'h2', 'h3'].includes(heading.t) &&
        heading.k?.every(child => typeof child === 'string')) return ''
  }
  const tag = node.t
  const open = `<${SVG_CASE[tag] ?? tag}${node.id ? ` id="${esc(node.id)}"` : ''}${node.c ? ` class="${esc(node.c)}"` : ''}${attrs(tag, node.a, ctx, SVG.has(tag) && tag !== 'svg' ? null : ref)}`
  if (VOID.has(tag)) return `${open}>`
  const inner = node.id === 'register' && (ctx.model.event.registrationMode === 'simple' || ctx.model.doc.form.noEmail) ? { ...ctx, inRegistration: true } : ctx
  return `${open}>${renderNodes(node.k, inner, path)}</${SVG_CASE[tag] ?? tag}>`
}

function wrap(tag: string, cls: string, slot: DocSlot, ref: string | null, inner: string, extra = ''): string {
  return `<${tag} class="${cls}${slot.c ? ` ${esc(slot.c)}` : ''}"${ref !== null ? ` data-ref="${ref}"` : ''}${extra}>${inner}</${tag}>`
}

function factText(slot: DocSlot, ctx: Ctx): string {
  const e = ctx.model.event
  switch (slot.f) {
    case 'title':
      return e.title
    case 'tagline':
      return e.tagline ?? ''
    case 'summary':
      return e.summary ?? ''
    case 'date':
      return formatWhen(e.startsAt, ctx.locale, e.timeZone, 'date')
    case 'time':
      return e.endsAt && formatWhen(e.startsAt, ctx.locale, e.timeZone, 'date') === formatWhen(e.endsAt, ctx.locale, e.timeZone, 'date')
        ? `${formatWhen(e.startsAt, ctx.locale, e.timeZone, 'time')} – ${formatWhen(e.endsAt, ctx.locale, e.timeZone, 'time')}`
        : formatWhen(e.startsAt, ctx.locale, e.timeZone, 'time')
    case 'datetime':
      return formatRange(e.startsAt, e.endsAt, ctx.locale, e.timeZone)
    case 'venue':
      return e.venue ?? (e.online ? ctx.s.online : '')
    case 'address':
      return e.address ?? ''
    case 'organizer':
      return e.organizer ?? ''
    case 'seatsLeft':
      return availabilityText(ctx.model.state, ctx.model.seatsLeft, ctx.s)
    default:
      return ''
  }
}

function availabilityText(state: PageState, left: number | null, s: Strings): string {
  if (state === 'past') return s.past
  if (state === 'closed') return s.closed
  if (state === 'waitlist') return s.waitlistOpen
  if (state === 'full') return s.soldOut
  if (left === null) return ''
  return left === 1 ? s.oneLeft : fill(s.seatsLeft, { n: left })
}

function ticketAvailability(t: PublicTicket, ctx: Ctx): string {
  if (t.state === 'ended') return ctx.s.closed
  if (t.state === 'full') return ctx.s.soldOut
  if (t.state === 'waitlist') return ctx.s.waitlistOpen
  if (t.available === null) return t.salesEnd ? fill(ctx.s.until, { date: formatWhen(t.salesEnd, ctx.locale, ctx.model.event.timeZone, 'datetime') }) : ''
  const left = t.available === 1 ? ctx.s.oneLeft : fill(ctx.s.seatsLeft, { n: t.available })
  return t.salesEnd ? `${left} · ${fill(ctx.s.until, { date: formatWhen(t.salesEnd, ctx.locale, ctx.model.event.timeZone, 'datetime') })}` : left
}

function hasTicketList(node: DocNode): boolean {
  if (typeof node === 'string') return false
  return isSlot(node) ? node.s === 'tickets' : !!node.k?.some(hasTicketList)
}

function ticketList(ctx: Ctx, choose: boolean): string {
  const tickets = ctx.model.tickets
  if (choose && tickets.length === 1) {
    const summary = ctx.model.doc.body.some(hasTicketList) ? '' : ticketList(ctx, false)
    return `<input type="hidden" name="ticket" value="${esc(tickets[0]!.id)}">${summary}`
  }
  if (ctx.model.event.registrationMode === 'simple' && tickets.length === 1 && !tickets[0]!.price && !tickets[0]!.description) {
    const hint = ticketAvailability(tickets[0]!, ctx)
    return hint ? `<span class="ev-ticket-avail">${esc(hint)}</span>` : ''
  }
  const first = tickets.find(t => t.state === 'open') ?? tickets.find(t => t.state === 'waitlist')
  return `<div class="ev-tickets"${choose ? ` role="radiogroup" aria-label="${esc(ctx.s.ticket)}"` : ''}>${tickets
    .map((t) => {
      const disabled = t.state === 'full' || t.state === 'ended'
      const input = choose ? `<input type="radio" name="ticket" value="${esc(t.id)}"${t === first ? ' checked' : ''}${disabled ? ' disabled' : ''}>` : ''
      return `<${choose ? 'label' : 'div'} class="ev-ticket" data-state="${t.state}">${input}<span class="ev-ticket-main"><span class="ev-ticket-name">${esc(t.name)}</span>${
        t.description ? `<span class="ev-ticket-desc">${esc(t.description)}</span>` : ''
      }${(() => {
        const avail = ticketAvailability(t, ctx)
        return avail ? `<span class="ev-ticket-avail">${esc(avail)}</span>` : ''
      })()}</span>${t.price ? `<span class="ev-ticket-price">${esc(t.price)}</span>` : ''}</${choose ? 'label' : 'div'}>`
    })
    .join('')}</div>`
}

function questionField(q: Question & { optionLabels?: string[] }, s: Strings): string {
  const name = `q_${q.id}`
  const quick = q.type === 'select' && q.options?.length === 2
  const req = q.required || purpose(q) === 'attendance' ? ' required' : ''
  const label = esc(q.label)
  const help = q.help ? `<span class="ev-help">${esc(q.help)}</span>` : ''
  if (q.type === 'checkbox') return `<label class="ev-check"><input type="checkbox" name="${name}"${req}><span>${label}${help ? `<br>${help}` : ''}</span></label>`
  let input: string
  if (q.type === 'longtext') input = `<textarea class="ev-input" name="${name}" maxlength="1000"${req}></textarea>`
  else if (q.type === 'select')
    input = `<select${quick ? ' hidden' : ''} class="ev-input" name="${name}"${req}><option value="">${esc(s.choose)}</option>${(q.options ?? []).map((o, i) => `<option value="${esc(o)}">${esc(q.optionLabels?.[i] ?? o)}</option>`).join('')}</select>`
  else input = `<input class="ev-input" type="text" name="${name}" maxlength="300"${req}>`
  const choices = quick && q.options
    ? `<div class="ev-choices" role="group" aria-label="${label}">${q.options.map((o, i) => `<button type="button" data-choice="${i+1}" aria-pressed="false">${esc(q.optionLabels?.[i] ?? o)}</button>`).join('')}</div>` : ''
  return `<label class="ev-field"><span class="ev-label">${label}</span>${input}${help}</label>${choices}`
}

function registration(slot: DocSlot, ctx: Ctx, ref: string | null): string {
  const { model, s } = ctx
  if (ctx.opts.confirmation) return renderOutcome(model, ctx.opts.confirmation, ctx.opts.canManage)
  const form: FormSpec = model.doc.form
  const reply = response(form.questions, {})
  if (model.state === 'past' || model.state === 'closed' || (model.state === 'full' && !reply.hasAttendance) || ctx.opts.mode === 'static') {
    const notice = `<p class="ev-notice">${esc(availabilityText(model.state, model.seatsLeft, s))}</p>`
    const inner = ctx.opts.mode === 'static' && model.state !== 'past' && model.state !== 'closed' ? `${form.title ? `<h3 class="ev-form-title">${esc(form.title)}</h3>` : ''}${ticketList(ctx, false)}` : notice
    return wrap('div', 'ev-registration', slot, ref, inner)
  }
  const e = model.event
  const seats =
    !reply.hasCompanion && e.maxSeats > 1
      ? `<label class="ev-field"><span class="ev-label">${esc(s.seats)}</span><select class="ev-input" name="seats">${Array.from({ length: e.maxSeats }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}</select></label>`
      : ''
  const privacy = e.privacyUrl && /^https?:\/\//i.test(e.privacyUrl) ? ` <a href="${esc(e.privacyUrl)}" target="_blank" rel="noopener noreferrer">${esc(s.privacy)}</a>` : ''
  const submit = model.state === 'waitlist' ? s.submitWaitlist : (form.submit ?? (e.registrationMode === 'simple' && reply.hasAttendance ? s.reply : s.submit))
  const email = form.noEmail ? '' : `<label class="ev-field"><span class="ev-label">${esc(s.email)}</span><input class="ev-input" type="email" name="email" autocomplete="email" autocapitalize="off" spellcheck="false" maxlength="254" required></label>`
  const inner = [
    form.title ? `<h3 class="ev-form-title">${esc(form.title)}</h3>` : '',
    ticketList(ctx, true),
    form.splitName
      ? `<div class="ev-row"><label class="ev-field"><span class="ev-label">${esc(s.firstName)}</span><input class="ev-input" name="firstName" autocomplete="given-name" maxlength="60" required></label><label class="ev-field"><span class="ev-label">${esc(s.lastName)}</span><input class="ev-input" name="lastName" autocomplete="family-name" maxlength="59" required></label></div>`
      : `<div class="ev-row"><label class="ev-field"><span class="ev-label">${esc(s.name)}</span><input class="ev-input" name="name" autocomplete="name" maxlength="120" required></label>${email}</div>`,
    form.splitName && email ? `<div class="ev-row">${email}</div>` : '',
    seats,
    form.questions.map(q => questionField(q, s)).join(''),
    `<label class="ev-check"><input type="checkbox" name="consent" required><span>${esc(form.noEmail ? s.consentNoEmail : s.consent)}${privacy}</span></label>`,
    `<button class="ev-button" type="submit" data-label="${esc(submit)}">${esc(submit)}</button>`,
    `<p class="ev-status" role="status" aria-live="polite">${ctx.opts.mode === 'edit' ? esc(s.previewOnly) : ''}</p>`,
  ].join('')
  return wrap('form', 'ev-form', slot, ref, inner, ' data-ev="register" novalidate')
}

function countdown(slot: DocSlot, ctx: Ctx, ref: string | null): string {
  const at = new Date(ctx.model.event.startsAt).getTime()
  const now = (ctx.opts.now ?? new Date()).getTime()
  let left = Math.max(0, Math.floor((at - now) / 1000))
  const parts: Array<[number, string, string]> = []
  const d = Math.floor(left / 86_400)
  left -= d * 86_400
  const h = Math.floor(left / 3_600)
  left -= h * 3_600
  const m = Math.floor(left / 60)
  parts.push([d, ctx.s.days, 'd'], [h, ctx.s.hours, 'h'], [m, ctx.s.minutes, 'm'], [left - m * 60, ctx.s.seconds, 's'])
  const inner = parts.map(([n, label, unit]) => `<span class="ev-cd-part"><span class="ev-cd-num" data-unit="${unit}">${String(n).padStart(2, '0')}</span><span class="ev-cd-label">${esc(label)}</span></span>`).join('')
  return wrap('div', 'ev-countdown', slot, ref, inner, ` data-ev="countdown" data-at="${esc(ctx.model.event.startsAt)}" role="timer"`)
}

function renderSlot(slot: DocSlot, ctx: Ctx, ref: string | null): string {
  const e = ctx.model.event
  switch (slot.s) {
    case 'cover': {
      const file = e.cover ? ctx.opts.fileUrl(e.cover) : null
      return wrap('div', 'ev-cover', slot, ref, file ? `<img alt="" src="${esc(file)}">` : '', ' aria-hidden="true"')
    }
    case 'registration':
      return registration(slot, ctx, ref)
    case 'tickets':
      return wrap('div', 'ev-ticket-list', slot, ref, ticketList(ctx, false))
    case 'countdown':
      return countdown(slot, ctx, ref)
    case 'fact':
      return wrap('span', `ev-fact ev-fact-${slot.f}`, slot, ref, esc(factText(slot, ctx)))
    case 'map': {
      const where = [e.venue, e.address].filter(Boolean).join(', ')
      if (!where) return ''
      const href = `https://www.openstreetmap.org/search?query=${encodeURIComponent(where)}`
      return wrap('a', 'ev-map', slot, ref, esc(slot.label ?? ctx.s.map), ` href="${esc(href)}" target="_blank" rel="noopener noreferrer"`)
    }
    case 'resend':
      if (ctx.model.doc.form.noEmail || ctx.opts.mode === 'static') return ''
      return wrap(
        'form',
        'ev-resend',
        slot,
        ref,
        `<label class="ev-field"><span class="ev-label">${esc(slot.label ?? ctx.s.resendText)}</span><input class="ev-input" type="email" name="email" autocomplete="email" autocapitalize="off" spellcheck="false" required></label><button class="ev-button" type="submit">${esc(
          ctx.s.resendButton,
        )}</button><p class="ev-status" role="status" aria-live="polite"></p>`,
        ' data-ev="resend" novalidate',
      )
  }
}

export function withoutCounts(model: LandingModel): LandingModel {
  if (model.seatsLeft === null && model.tickets.every(t => t.available === null)) return model
  return { ...model, seatsLeft: null, tickets: model.tickets.map(t => ({ ...t, available: null })) }
}

/** The page as HTML and CSS: `css` is the base plus the agent's, `html` the body. */
export function renderPage(model: LandingModel, opts: RenderOptions): { html: string; css: string } {
  if (model.doc.form.hideAvailability) model = withoutCounts(model)
  const locale = model.event.language
  const ctx: Ctx = { model, opts, s: publicStrings(locale), locale }
  const html = `<div class="ev-page${opts.mode === 'edit' ? ' ev-edit' : ''}" lang="${esc(locale)}">${renderNodes(model.doc.body, ctx, '')}</div>`
  return { html, css: `${BASE_CSS}\n${pageCss(model, opts)}` }
}

export type ReserveOutcome =
  | { status: 'confirmed' | 'waitlisted' | 'declined'; code: string; email: string; again?: boolean }
  | { error: 'full' | 'invalid' | 'option' | 'limit' | 'generic'; fields?: string[] }

/** What the reservation form turns into once it is sent. */
export function renderOutcome(model: LandingModel, outcome: ReserveOutcome, canManage = false): string {
  const s = publicStrings(model.event.language)
  if ('error' in outcome) return ''
  if (outcome.status === 'declined') return `<div class="ev-result" role="status" tabindex="-1"><p class="ev-result-title">${esc(s.declinedTitle)}</p><p>${esc(s.declinedText)}</p></div>`
  if (outcome.again) return `<div class="ev-result" role="status" tabindex="-1"><p class="ev-result-title">${esc(s.resendTitle)}</p><p>${esc(s.sentAgain)}</p></div>`
  const confirmed = outcome.status === 'confirmed'
  const simple = model.event.registrationMode === 'simple' || !outcome.code
  const success = model.doc.form.success
  const title = confirmed ? (success && !((simple || model.doc.form.noEmail) && promisesCode(success)) ? success : s.confirmedTitle) : s.waitlistedTitle
  const text = model.doc.form.noEmail ? (confirmed ? s.savedNoEmail : s.waitingNoEmail)
    : simple ? (confirmed ? s.simpleConfirmed : s.simpleWaiting)
    : fill(confirmed ? s.confirmedText : s.waitlistedText, { email: outcome.email, code: outcome.code })
  const qr = confirmed && !simple ? `<canvas width="232" height="232" class="ev-qr" role="img" aria-label="${esc(s.admissionCode)}"></canvas>` : ''
  const actions = canManage ? `<button class="ev-button" type="button" data-ev="manage">${esc(s.openReservation)}</button>` : ''
  return `<div class="ev-result ev-pass" role="status" tabindex="-1">
    ${simple && confirmed ? '<span class="ev-rsvp-mark" aria-hidden="true"></span>' : ''}
    <p class="ev-result-title">${esc(title)}</p>
    <strong>${esc(model.event.title)}</strong>
    <div>${esc(formatRange(model.event.startsAt, model.event.endsAt, model.event.language, model.event.timeZone))}</div>
    ${qr}${simple ? '' : `<p class="ev-result-code">${esc(outcome.code)}</p>`}<p>${esc(text)}</p>${actions}
  </div>`
}

export function errorText(model: LandingModel, error: 'full' | 'invalid' | 'option' | 'limit' | 'generic'): string {
  const s = publicStrings(model.event.language)
  return { full: s.errorFull, invalid: s.errorInvalid, option: s.errorOption, limit: s.errorLimit, generic: s.errorGeneric }[error]
}
