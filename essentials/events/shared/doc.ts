/**
 * The page of an event as the designer agent writes it: a tree of a fixed set
 * of HTML elements, free CSS, and slots the app fills with working parts (the
 * reservation form, ticket availability, a countdown, facts of the event).
 * The tree is data, never HTML: `cleanDoc` keeps what is allowed and the
 * renderer escapes every value, so no answer of a model can put a script on a
 * public page.
 */

import { readScope, readVariants, type Variant } from './variants'
import { readRules, type Condition, type OptionRule } from './conditions'
import { PURPOSES, type Purpose } from './rsvp'

export type Answers = Record<string, string | boolean>

export const QUESTION_TYPES = ['text', 'longtext', 'select', 'checkbox'] as const

export type Question = {
  id: string
  label: string
  type: (typeof QUESTION_TYPES)[number]
  variants?: string[]
  purpose?: Purpose
  options?: string[]
  showIf?: Condition[]
  optionRules?: OptionRule[]
  required?: boolean
  help?: string
}

export type FormSpec = {
  splitName?: boolean
  noEmail?: boolean
  hideAvailability?: boolean
  variants?: Variant[]
  title?: string
  submit?: string
  success?: string
  questions: Question[]
}

/** A design request still "working" after this long lost its run (the platform ends a trigger run after two minutes). */
export const DESIGN_STALE_MS = 4 * 60_000

export const SLOTS = ['cover', 'registration', 'tickets', 'countdown', 'fact', 'map', 'resend'] as const
export type SlotName = (typeof SLOTS)[number]
export const FACTS = ['title', 'tagline', 'summary', 'date', 'time', 'datetime', 'venue', 'address', 'organizer', 'seatsLeft'] as const
export type FactName = (typeof FACTS)[number]

export type DocElement = { t: string; c?: string; id?: string; a?: Record<string, string>; k?: DocNode[] }
export type DocSlot = { s: SlotName; c?: string; f?: FactName; label?: string }
export type DocNode = string | DocElement | DocSlot

export type PageDoc = {
  v: 1
  css: string
  body: DocNode[]
  form: FormSpec
}

const TEXT_TAGS = ['section', 'header', 'footer', 'nav', 'main', 'article', 'aside', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'p', 'a', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'mark', 'sup', 'sub', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'blockquote', 'cite', 'q', 'time', 'details', 'summary', 'address', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'caption'] as const
const VOID_TAGS = ['img', 'br', 'hr'] as const
const SVG_TAGS = ['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop'] as const

export const TAGS: ReadonlySet<string> = new Set<string>([...TEXT_TAGS, ...VOID_TAGS, ...SVG_TAGS])
export const VOID: ReadonlySet<string> = new Set<string>(VOID_TAGS)
export const SVG: ReadonlySet<string> = new Set<string>(SVG_TAGS)

const COMMON_ATTRS = ['title', 'lang', 'role', 'aria-label', 'aria-hidden', 'aria-describedby', 'style', 'dir']
const ATTRS: Record<string, string[]> = {
  a: ['href'],
  img: ['asset', 'alt', 'loading', 'width', 'height'],
  time: ['datetime'],
  details: ['open'],
  ol: ['start', 'reversed'],
  th: ['colspan', 'rowspan', 'scope'],
  td: ['colspan', 'rowspan'],
  svg: ['viewbox', 'fill', 'stroke', 'stroke-width', 'width', 'height', 'preserveaspectratio', 'xmlns'],
  g: ['fill', 'stroke', 'stroke-width', 'transform', 'opacity'],
  path: ['d', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'transform', 'opacity', 'fill-rule'],
  circle: ['cx', 'cy', 'r', 'fill', 'stroke', 'stroke-width', 'opacity'],
  ellipse: ['cx', 'cy', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'opacity'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'opacity', 'transform'],
  line: ['x1', 'y1', 'x2', 'y2', 'stroke', 'stroke-width', 'stroke-linecap', 'opacity'],
  polyline: ['points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'],
  polygon: ['points', 'fill', 'stroke', 'stroke-width', 'opacity'],
  lineargradient: ['id', 'x1', 'y1', 'x2', 'y2', 'gradientunits', 'gradienttransform'],
  radialgradient: ['id', 'cx', 'cy', 'r', 'fx', 'fy', 'gradientunits'],
  stop: ['offset', 'stop-color', 'stop-opacity'],
}
const BOOLEAN_ATTRS = new Set(['open', 'reversed'])

const LIMITS = { css: 80_000, nodes: 4_000, depth: 30, text: 8_000, questions: 10, options: 20 }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CLASS = /^[A-Za-z_][\w-]*$/
const ID = /^[A-Za-z][\w-]{0,60}$/
const ROLES = new Set(['presentation', 'img', 'list', 'listitem', 'region', 'banner', 'contentinfo', 'navigation', 'note', 'separator'])

export type DocIssue = string

function str(v: unknown, max: number): string | undefined {
  return typeof v === 'string' ? v.slice(0, max) : undefined
}

/** `#anchor`, https, http, mailto and tel; anything else is dropped. */
export function safeHref(v: string): string | null {
  const s = v.trim()
  if (/^#[A-Za-z][\w-]*$/.test(s) || s === '#') return s
  if (/^(https?:\/\/|mailto:|tel:)[^\s"'<>`]+$/i.test(s)) return s
  return null
}

/**
 * CSS with what could reach outside the page taken out: imports, fonts of
 * other origins, `url()` other than `url(asset:<id>)` (a picture of the
 * event), escapes and markup. Everything else stays as the agent wrote it.
 */
export function cleanCss(css: string, issues: DocIssue[] = []): string {
  let s = css.slice(0, LIMITS.css)
  if (css.length > LIMITS.css) issues.push(`css longer than ${LIMITS.css} characters was cut`)
  s = s.replace(/\/\*[\s\S]*?\*\//g, '')
  if (/[\\<]/.test(s)) issues.push('backslashes and "<" are not allowed in css')
  s = s.replace(/[\\<]/g, '')
  s = s.replace(/@(import|charset|namespace|font-face|document)\b[^;{}]*(;|\{[^}]*\})?/gi, (m) => {
    issues.push(`css ${m.split(/[\s;{]/)[0]} is not allowed`)
    return ''
  })
  s = s.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (_m, _q, target: string) => {
    const id = /^asset:([0-9a-f-]{36})$/i.exec(target.trim())?.[1]
    if (id && UUID.test(id)) return `url(asset:${id.toLowerCase()})`
    issues.push('css url() may only name pictures as url(asset:<id>)')
    return 'none'
  })
  s = s.replace(/(expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:)/gi, () => {
    issues.push('css expressions and bindings are not allowed')
    return ''
  })
  return s
}

function cleanStyle(v: string, issues: DocIssue[]): string {
  return cleanCss(v.slice(0, 2_000), issues).replace(/[{}@]/g, '')
}

function cleanClass(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const names = v.split(/\s+/).filter((n) => CLASS.test(n) && n.length <= 60).slice(0, 12)
  return names.length ? names.join(' ') : undefined
}

function cleanAttrs(tag: string, raw: unknown, issues: DocIssue[]): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const allowed = new Set([...COMMON_ATTRS, ...(ATTRS[tag] ?? [])])
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = name.toLowerCase()
    if (!allowed.has(key)) {
      if (key.startsWith('on')) issues.push(`event handler ${key} dropped`)
      continue
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue
    let v = String(value).slice(0, key === 'd' || key === 'points' ? 20_000 : 500)
    if (BOOLEAN_ATTRS.has(key)) {
      if (value === false || v === 'false') continue
      v = ''
    } else if (key === 'href') {
      const href = safeHref(v)
      if (!href) {
        issues.push(`link ${v.slice(0, 60)} dropped`)
        continue
      }
      v = href
    } else if (key === 'asset') {
      if (!UUID.test(v)) {
        issues.push(`${key} must be the id of a picture of the event`)
        continue
      }
      v = v.toLowerCase()
    } else if (key === 'style') {
      v = cleanStyle(v, issues)
    } else if (key === 'role') {
      if (!ROLES.has(v)) continue
    } else if (key === 'id' && !ID.test(v)) {
      continue
    } else if (/[<>"`]/.test(v) && key !== 'd') {
      v = v.replace(/[<>"`]/g, '')
    }
    out[key] = v
  }
  return Object.keys(out).length ? out : undefined
}

type Walk = { nodes: number; issues: DocIssue[]; slots: Map<SlotName, number> }

function cleanNode(raw: unknown, depth: number, w: Walk, inSvg: boolean): DocNode | null {
  if (++w.nodes > LIMITS.nodes) return null
  if (typeof raw === 'string') return raw.slice(0, LIMITS.text)
  if (typeof raw === 'number') return String(raw)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.s === 'string') {
    if (!(SLOTS as readonly string[]).includes(r.s)) {
      w.issues.push(`unknown slot ${r.s.slice(0, 30)}`)
      return null
    }
    const slot: DocSlot = { s: r.s as SlotName }
    const c = cleanClass(r.c)
    if (c) slot.c = c
    if (slot.s === 'fact') {
      if (!(FACTS as readonly string[]).includes(String(r.f))) {
        w.issues.push(`unknown fact ${String(r.f).slice(0, 30)}`)
        return null
      }
      slot.f = r.f as FactName
    }
    const label = str(r.label, 120)
    if (label) slot.label = label
    w.slots.set(slot.s, (w.slots.get(slot.s) ?? 0) + 1)
    return slot
  }
  if (typeof r.t !== 'string') return null
  let tag = r.t.toLowerCase()
  if (!TAGS.has(tag) || (SVG.has(tag) && tag !== 'svg' && !inSvg)) {
    w.issues.push(`element ${tag.slice(0, 20)} is not allowed; drawn as div`)
    tag = 'div'
  }
  const el: DocElement = { t: tag }
  const c = cleanClass(r.c)
  if (c) el.c = c
  if (typeof r.id === 'string' && ID.test(r.id)) el.id = r.id
  const a = cleanAttrs(tag, r.a, w.issues)
  if (a) el.a = a
  if (tag === 'img' && !a?.asset) return null
  if (!VOID.has(tag) && Array.isArray(r.k)) {
    if (depth >= LIMITS.depth) {
      w.issues.push('the page nests too deep')
      return el
    }
    const kids = r.k.map((k) => cleanNode(k, depth + 1, w, inSvg || tag === 'svg')).filter((k): k is DocNode => k !== null)
    if (kids.length) el.k = kids
  }
  return el
}

function cleanQuestion(raw: unknown, seen: Set<string>): Question | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = str(r.id, 40)?.replace(/[^a-z0-9_]/gi, '').toLowerCase()
  const label = str(r.label, 200)
  if (!id || !label || seen.has(id) || ['name', 'email', 'seats', 'ticket', 'consent'].includes(id)) return null
  const type = (QUESTION_TYPES as readonly string[]).includes(String(r.type)) ? (r.type as Question['type']) : 'text'
  const q: Question = { id, label, type }
  if (type === 'select') {
    const options = Array.isArray(r.options) ? r.options.filter((o): o is string => typeof o === 'string' && o.trim() !== '').map((o) => o.slice(0, 120)).slice(0, LIMITS.options) : []
    if (!options.length) return null
    q.options = options
  }
  if (PURPOSES.includes(r.purpose as Purpose)) q.purpose = r.purpose as Purpose
  if (r.required === true) q.required = true
  const help = str(r.help, 300)
  if (help) q.help = help
  seen.add(id)
  return q
}

export function cleanForm(raw: unknown, issues: string[] = []): FormSpec {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const seen = new Set<string>()
  const variants = readVariants(r.variants, issues)
  const questions: Question[] = []
  for (const item of Array.isArray(r.questions) ? r.questions : []) {
    const q = cleanQuestion(item, seen)
    if (!q || questions.length >= LIMITS.questions) {
      if (item?.showIf || item?.optionRules) issues.push('Conditions need a valid question within the form limit')
      continue
    }
    readRules(item, q, questions, issues)
    readScope(item.variants, variants, q, questions, issues)
    questions.push(q)
  }
  const form: FormSpec = { questions }
  if (variants) form.variants = variants
  if (r.splitName === true) form.splitName = true
  if (r.noEmail === true) form.noEmail = true
  if (r.hideAvailability === true) form.hideAvailability = true
  const title = str(r.title, 120)
  const submit = str(r.submit, 60)
  const success = str(r.success, 400)
  if (title) form.title = title
  if (submit) form.submit = submit
  if (success) form.success = success
  return form
}

/**
 * The agent's page with everything outside the format left out, and what was
 * left out. A page always keeps one reservation form: without one the slot
 * is added at the end.
 */
export function cleanDoc(raw: unknown): { doc: PageDoc; issues: DocIssue[]; ruleIssues: string[] } {
  const parsed = parseJson(raw)
  const r = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  const w: Walk = { nodes: 0, issues: [], slots: new Map() }
  const rawBody = parseJson(r.body)
  const body = (Array.isArray(rawBody) ? rawBody : []).map((n) => cleanNode(n, 0, w, false)).filter((n): n is DocNode => n !== null)
  if (w.nodes > LIMITS.nodes) w.issues.push(`the page has more than ${LIMITS.nodes} elements; the rest was left out`)
  const css = cleanCss(typeof r.css === 'string' ? r.css : '', w.issues)
  if (!w.slots.get('registration')) {
    w.issues.push('the page had no registration slot; one was added at the end')
    body.push({ t: 'section', id: 'register', c: 'ev-auto-register', k: [{ s: 'registration' }] })
  }
  const rules: string[] = []
  const form = cleanForm(r.form, rules)
  return { doc: { v: 1, css, body, form }, issues: [...rules, ...w.issues], ruleIssues: rules }
}

/** Models sometimes send a nested part of the page as a JSON string. */
function parseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v
  const s = v.trim()
  if (!s.startsWith('{') && !s.startsWith('[')) return v
  try {
    return JSON.parse(s)
  } catch {
    return v
  }
}

/** True when the page has nothing but the registration form that `cleanDoc` adds. */
export function isEmptyDoc(doc: PageDoc): boolean {
  return doc.body.every((n) => typeof n === 'object' && 't' in n && n.c === 'ev-auto-register')
}

export function isSlot(n: DocNode): n is DocSlot {
  return typeof n === 'object' && 's' in n
}

/** The node at a path such as `0.2.1` (body index, then child indexes). */
export function nodeAt(doc: PageDoc, ref: string): DocNode | null {
  const parts = ref.split('.').map(Number)
  let list: DocNode[] | undefined = doc.body
  let node: DocNode | null = null
  for (const i of parts) {
    if (!list || !Number.isInteger(i) || i < 0 || i >= list.length) return null
    node = list[i]!
    list = typeof node === 'object' && 't' in node ? node.k : undefined
  }
  return node
}

/** Plain text of a node, for naming what the organizer pointed at. */
export function textOf(node: DocNode, max = 120): string {
  if (typeof node === 'string') return node.slice(0, max)
  if (isSlot(node)) return node.s === 'fact' ? `[${node.f}]` : `[${node.s}]`
  return (node.k ?? []).map((k) => textOf(k, max)).join(' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** Ids of the pictures a page uses. */
export function assetIds(doc: PageDoc): string[] {
  const ids = new Set<string>()
  for (const m of doc.css.matchAll(/url\(asset:([0-9a-f-]{36})\)/g)) ids.add(m[1]!)
  const walk = (nodes: DocNode[]) => {
    for (const n of nodes) {
      if (typeof n !== 'object' || isSlot(n)) continue
      if (n.a?.asset) ids.add(n.a.asset)
      if (n.a?.style) for (const m of n.a.style.matchAll(/url\(asset:([0-9a-f-]{36})\)/g)) ids.add(m[1]!)
      if (n.k) walk(n.k)
    }
  }
  walk(doc.body)
  return [...ids]
}
