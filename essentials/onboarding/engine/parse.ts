// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/shared-copies.mjs.
import { isDay } from './deadlines'
import {
  DEADLINE_UNITS,
  DEFAULT_REMINDERS,
  ITEM_TYPES,
  MAIL_MODES,
  RELATIVE_ROLES,
  type Deadline,
  type DeadlineUnit,
  type Item,
  type Mail,
  type Reminders,
  type Responsible,
  type TemplateRule,
  type TemplateStep,
  type Texts,
} from './types'

/**
 * Checks of what HR sends when saving steps, groups and templates. Each answers the
 * value it understood and the issues found, as `path: what is wrong`, so the action
 * refuses the save with all of them at once.
 */
export type Parsed<T> = { value: T; issues: string[] }

const KEY = /^[A-Za-z0-9_-]{1,80}$/
const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

/** One text per language, at least one non-empty, each at most `max` characters. */
export function parseTexts(v: unknown, path: string, max = 200): Parsed<Texts> {
  const issues: string[] = []
  const value: Texts = {}
  if (!isObj(v)) return { value, issues: [`${path}: texts by language, e.g. { "en": "…" }`] }
  for (const [locale, text] of Object.entries(v)) {
    if (!LOCALE.test(locale)) issues.push(`${path}.${locale}: not a language code`)
    else if (!str(text, max)) issues.push(`${path}.${locale}: text of at most ${max} characters`)
    else if (text.trim()) value[locale] = text.trim()
  }
  if (!Object.keys(value).length && !issues.length) issues.push(`${path}: a text in at least one language`)
  return { value, issues }
}

export function parseItems(v: unknown, path = 'items'): Parsed<Item[]> {
  const issues: string[] = []
  const value: Item[] = []
  if (v === undefined || v === null) return { value, issues }
  if (!Array.isArray(v) || v.length > 50) return { value, issues: [`${path}: a list of at most 50 items`] }
  const keys = new Set<string>()
  v.forEach((raw, i) => {
    const p = `${path}[${i}]`
    if (!isObj(raw)) return issues.push(`${p}: an item`)
    const key = raw.key
    const type = raw.type
    if (!str(key, 80) || !KEY.test(key)) issues.push(`${p}.key: letters, digits, - or _, at most 80`)
    else if (keys.has(key)) issues.push(`${p}.key: ${key} is used twice`)
    if (!(ITEM_TYPES as readonly unknown[]).includes(type)) issues.push(`${p}.type: one of ${ITEM_TYPES.join(', ')}`)
    const label = parseTexts(raw.label, `${p}.label`)
    issues.push(...label.issues)
    const body = raw.body === undefined ? null : parseTexts(raw.body, `${p}.body`, 10_000)
    if (body) issues.push(...body.issues)
    const options: { key: string; label: Texts }[] = []
    if (raw.options !== undefined) {
      if (!Array.isArray(raw.options) || raw.options.length > 30) issues.push(`${p}.options: at most 30 options`)
      else
        raw.options.forEach((o, j) => {
          if (!isObj(o) || !str(o.key, 80) || !KEY.test(o.key)) return issues.push(`${p}.options[${j}].key: letters, digits, - or _`)
          const l = parseTexts(o.label, `${p}.options[${j}].label`)
          issues.push(...l.issues)
          options.push({ key: o.key, label: l.value })
        })
    }
    if (raw.target !== undefined && raw.target !== null && !str(raw.target, 300)) issues.push(`${p}.target: at most 300 characters`)
    if (typeof key === 'string') keys.add(key)
    value.push({
      key: String(key),
      type: type as Item['type'],
      label: label.value,
      ...(body ? { body: body.value } : {}),
      ...(raw.required === true ? { required: true } : {}),
      ...(raw.multiline === true ? { multiline: true } : {}),
      ...(options.length ? { options } : {}),
      ...(typeof raw.target === 'string' ? { target: raw.target } : {}),
    })
  })
  return { value, issues }
}

/** `extraRoles` are the app's own roles (O6); anything else is refused. */
export function parseResponsible(v: unknown, path: string, extraRoles: readonly string[] = []): Parsed<Responsible[]> {
  const issues: string[] = []
  const value: Responsible[] = []
  if (v === undefined || v === null) return { value, issues }
  if (!Array.isArray(v) || v.length > 10) return { value, issues: [`${path}: a list of at most 10`] }
  v.forEach((raw, i) => {
    const p = `${path}[${i}]`
    if (!isObj(raw)) return issues.push(`${p}: a role, team, group or person`)
    const role = raw.role
    if ((RELATIVE_ROLES as readonly unknown[]).includes(role)) return value.push({ role: role as (typeof RELATIVE_ROLES)[number] })
    if (role === 'extra') {
      if (typeof raw.name === 'string' && extraRoles.includes(raw.name)) return value.push({ role: 'extra', name: raw.name })
      return issues.push(`${p}.name: one of ${extraRoles.join(', ') || '(none)'}`)
    }
    if (role === 'team' || role === 'group' || role === 'named') {
      if (str(raw.ref, 300) && raw.ref.trim()) return value.push({ role, ref: raw.ref })
      return issues.push(`${p}.ref: the ${role === 'named' ? 'person' : role}`)
    }
    issues.push(`${p}.role: one of ${[...RELATIVE_ROLES, ...(extraRoles.length ? ['extra'] : []), 'team', 'group', 'named'].join(', ')}`)
  })
  return { value, issues }
}

/** `anchors` are the app's names for its days (Onboarding: start, firstWork, hired). Offsets reach about 400 days, as timers do. */
export function parseDeadline(v: unknown, path: string, anchors: readonly string[]): Parsed<Deadline> {
  const fallback: Deadline = { anchor: anchors[0] ?? 'start', offset: 0, unit: 'days' }
  if (!isObj(v)) return { value: fallback, issues: [`${path}: { anchor, offset, unit } or { fixed }`] }
  if ('fixed' in v) return isDay(v.fixed) ? { value: { fixed: v.fixed }, issues: [] } : { value: fallback, issues: [`${path}.fixed: a day as YYYY-MM-DD`] }
  const issues: string[] = []
  if (!anchors.includes(v.anchor as string)) issues.push(`${path}.anchor: one of ${anchors.join(', ')}`)
  if (!(DEADLINE_UNITS as readonly unknown[]).includes(v.unit)) issues.push(`${path}.unit: one of ${DEADLINE_UNITS.join(', ')}`)
  const offset = v.offset
  const limit = v.unit === 'months' ? 13 : v.unit === 'weeks' ? 57 : v.unit === 'workingDays' ? 280 : 400
  if (typeof offset !== 'number' || !Number.isInteger(offset) || Math.abs(offset) > limit) issues.push(`${path}.offset: a whole number from -${limit} to ${limit}`)
  return issues.length ? { value: fallback, issues } : { value: { anchor: v.anchor as string, offset: offset as number, unit: v.unit as DeadlineUnit }, issues }
}

export function parseMail(v: unknown, path: string, extraRoles: readonly string[] = []): Parsed<Mail | null> {
  if (v === undefined || v === null) return { value: null, issues: [] }
  if (!isObj(v)) return { value: null, issues: [`${path}: { mode, subject, body, to, from }`] }
  const issues: string[] = []
  if (!(MAIL_MODES as readonly unknown[]).includes(v.mode)) issues.push(`${path}.mode: one of ${MAIL_MODES.join(', ')}`)
  const subject = parseTexts(v.subject, `${path}.subject`, 300)
  const body = parseTexts(v.body, `${path}.body`, 20_000)
  const to = parseResponsible(v.to, `${path}.to`, extraRoles)
  issues.push(...subject.issues, ...body.issues, ...to.issues)
  if (v.from !== undefined && v.from !== null && !str(v.from, 100)) issues.push(`${path}.from: a mailbox id`)
  const from = typeof v.from === 'string' && v.from ? { from: v.from } : {}
  return { value: issues.length ? null : { mode: v.mode as Mail['mode'], subject: subject.value, body: body.value, to: to.value, ...from }, issues }
}

const RULE_KEYS = ['legalEntity', 'country', 'relationship', 'location', 'team'] as const

export function parseRules(v: unknown, path = 'rules'): Parsed<TemplateRule[]> {
  if (v === undefined || v === null) return { value: [], issues: [] }
  if (!Array.isArray(v) || v.length > 20) return { value: [], issues: [`${path}: a list of at most 20 rules`] }
  const issues: string[] = []
  const value: TemplateRule[] = []
  v.forEach((raw, i) => {
    if (!isObj(raw)) return issues.push(`${path}[${i}]: { legalEntity, country, relationship, location, team }`)
    const rule: TemplateRule = {}
    for (const [k, val] of Object.entries(raw)) {
      if (!(RULE_KEYS as readonly string[]).includes(k)) issues.push(`${path}[${i}].${k}: rules name ${RULE_KEYS.join(', ')}`)
      else if (val !== null && !str(val, 300)) issues.push(`${path}[${i}].${k}: a text`)
      else if (k === 'country' && typeof val === 'string' && !/^[A-Za-z]{2}$/.test(val)) issues.push(`${path}[${i}].country: two letters`)
      else if (typeof val === 'string' && val) rule[k as (typeof RULE_KEYS)[number]] = k === 'country' ? val.toUpperCase() : val
    }
    value.push(rule)
  })
  return { value, issues }
}

export function parseTemplateSteps(v: unknown, opts: { anchors: readonly string[]; extraRoles?: readonly string[] }, path = 'steps'): Parsed<TemplateStep[]> {
  if (!Array.isArray(v) || v.length > 100) return { value: [], issues: [`${path}: a list of at most 100 steps`] }
  const issues: string[] = []
  const value: TemplateStep[] = []
  const keys = new Set<string>()
  v.forEach((raw, i) => {
    const p = `${path}[${i}]`
    if (!isObj(raw)) return issues.push(`${p}: { key, step, responsible, deadline }`)
    if (!str(raw.key, 80) || !KEY.test(raw.key)) issues.push(`${p}.key: letters, digits, - or _, at most 80`)
    else if (keys.has(raw.key)) issues.push(`${p}.key: ${raw.key} is used twice`)
    if (!str(raw.step, 80) || !raw.step) issues.push(`${p}.step: a step of the library`)
    const responsible = parseResponsible(raw.responsible, `${p}.responsible`, opts.extraRoles)
    const deadline = parseDeadline(raw.deadline, `${p}.deadline`, opts.anchors)
    issues.push(...responsible.issues, ...deadline.issues)
    const after = raw.after === undefined || raw.after === null ? [] : raw.after
    if (!Array.isArray(after) || after.some((a) => typeof a !== 'string')) issues.push(`${p}.after: keys of steps of this template`)
    if (typeof raw.key === 'string') keys.add(raw.key)
    value.push({
      key: String(raw.key),
      step: String(raw.step),
      responsible: responsible.value,
      deadline: deadline.value,
      ...(Array.isArray(after) && after.length ? { after: after as string[] } : {}),
      ...(raw.blocks === true ? { blocks: true } : {}),
    })
  })
  return { value, issues }
}

export function parseReminders(v: unknown, path = 'reminders'): Parsed<Reminders> {
  if (v === undefined || v === null) return { value: DEFAULT_REMINDERS, issues: [] }
  const ok = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
  if (!isObj(v) || !ok(v.lead, 0, 60) || !ok(v.every, 1, 60)) return { value: DEFAULT_REMINDERS, issues: [`${path}: { lead: 0–60, every: 1–60 } days`] }
  return { value: { lead: v.lead as number, every: v.every as number }, issues: [] }
}
