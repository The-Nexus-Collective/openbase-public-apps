import { OpenBaseError } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, type RecordOf } from '@openbase/app-sdk'
import { AUTOMATION_MODES, TRIGGER_MATCHES, type automations, type AutomationRule, type AutomationStep, type AutomationTrigger, type AutomationValue, type DatabaseSchema, type ViewFilter } from '../openbase.app'
import { canWrite, editorOf, forbidden, notFound, pageById, refused, type Ctx, type PageState } from './engine'
import { addRow, rowById, rowValues, changeableDatabase, checkValues, cleanFilters, databaseById, matchingRows, rowMatches, schemaOf, setCells, valuesOf, withComputed, zoneOf, type RowValues, type ViewRow } from './database'
import { isComputed } from './computed'
import { FormulaError } from './formula-error'
import { formulaProblemIn, formulaProblemKey } from '../shared/formula-words'
import { dueAt } from './reminders'
import { addressesOf, cleanMail, mailText, sendMail } from './mail'
import { checkSourced, cleanVariables, filledText, sourcedValues, variablesOf, type Source } from './automation-values'

type AutomationRecord = RecordOf<typeof automations>
type Database = { page: PageState; schema: DatabaseSchema }

const AUTOMATIONS_MAX = 20
const STEPS_MAX = 10
const VALUES_MAX = 20
const PEOPLE_MAX = 20
const RELATED_MAX = 50
const TARGETS_MAX = 100
const CHAIN_MAX = 3
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY_MS = 86_400_000
const HOOK_URL_MAX = 2_000
const HOOK_TRIES = 3
const HOOK_WAITS_MS = [60_000, 600_000]
const HOOK_TIMEOUT_MS = 10_000
const SLACK_ROWS = 10
const SLACK_HOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]+$/
export const HOOK_PURPOSE = 'Sends what database automations and their buttons report to the web addresses people give them (webhooks, Slack)'

export type Approval = 'pending' | 'approved' | 'rejected'

export type AutomationState = {
  id: string
  name: string
  on: boolean
  trigger: AutomationTrigger
  also: AutomationTrigger[]
  match: 'any' | 'all'
  conditions: ViewFilter[]
  steps: AutomationStep[]
  approvals: Record<string, Approval>
  secret: string | null
  zone: string
  next: string | null
  lastRun: string | null
  lastStatus: 'done' | 'failed' | null
  lastError: string | null
  by: string | null
}

export type RowEvent = { row: string; database: string; event: 'added' | 'edited' | 'pressed'; changed: string[]; chain: string[]; automation?: string }
export type HookRetry = { automation: string; step: number; key: string; attempt: number; row: string | null }
export type Watched = { row: string; database: string; schema: DatabaseSchema; before: RowValues; chain: string[] }

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const personOf = (ctx: Ctx): string | null => {
  const id = editorOf(ctx)
  return id && id !== APP_ACTOR_ID ? id : null
}

const scheduled = (t: AutomationTrigger) => TIMED.includes(t.kind)
const TIMED: AutomationTrigger['kind'][] = ['daily', 'weekly', 'monthly', 'yearly']
const EVERY_MAX = 99
const DAY = /^\d{4}-\d{2}-\d{2}$/

const isHook = (s: AutomationStep): s is Extract<AutomationStep, { kind: 'webhook' | 'slack' }> => s.kind === 'webhook' || s.kind === 'slack'

const originOf = (url: string) => new URL(url).origin

export const maskedUrl = (url: string) => `${originOf(url)}/…`

const shownStep = (s: AutomationStep): AutomationStep => (isHook(s) ? { ...s, url: maskedUrl(s.url) } : s)

const stateOf = (a: AutomationRecord, approvals: Record<string, Approval> = {}, writable = false): AutomationState => ({
  id: a.id,
  name: a.name,
  on: a.on === true,
  trigger: a.rule?.trigger ?? { kind: 'added' },
  also: a.rule?.also ?? [],
  match: a.rule?.match ?? 'any',
  conditions: a.rule?.conditions ?? [],
  steps: (a.rule?.steps ?? []).map(shownStep),
  approvals: Object.fromEntries((a.rule?.steps ?? []).filter(isHook).map((s) => [originOf(s.url), approvals[originOf(s.url)] ?? 'pending'])),
  secret: writable && (a.rule?.steps ?? []).some((s) => s.kind === 'webhook') ? (a.secret ?? null) : null,
  zone: a.zone ?? 'UTC',
  next: a.timer ? (a.timer.split(':').slice(2).join(':') || null) : null,
  lastRun: a.lastRun ?? null,
  lastStatus: a.lastStatus ?? null,
  lastError: a.lastError ?? null,
  by: a.createdBy ?? null,
})

export function dayIn(zone: string, at: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
  } catch {
    return new Date(at).toISOString().slice(0, 10)
  }
}

const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

const monthsIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const dayOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, Math.min(d, monthsIn(y, m)))).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
const mod = (n: number, m: number) => ((n % m) + m) % m

export function runDays(trigger: AutomationTrigger, from: string, count = 3): string[] {
  if (!TIMED.includes(trigger.kind) || !('at' in trigger)) return []
  const every = trigger.every ?? 1
  const anchor = trigger.from ?? from
  const start = trigger.from && trigger.from > from ? trigger.from : from
  const out: string[] = []
  const [sy, sm] = start.split('-').map(Number) as [number, number]
  const [ay, am] = anchor.split('-').map(Number) as [number, number]
  if (trigger.kind === 'daily') {
    const first = plusDays(start, mod(-daysBetween(anchor, start), every))
    for (let i = 0; i < count; i++) out.push(plusDays(first, i * every))
  } else if (trigger.kind === 'weekly') {
    const weekOf = (day: string) => plusDays(day, -mod(new Date(`${day}T00:00:00Z`).getUTCDay() - 1, 7))
    let day = plusDays(start, mod(trigger.weekday - new Date(`${start}T00:00:00Z`).getUTCDay(), 7))
    for (let i = 0; i <= EVERY_MAX && out.length < count; i++, day = plusDays(day, 7)) if (mod(daysBetween(weekOf(anchor), weekOf(day)) / 7, every) === 0) out.push(day)
  } else if (trigger.kind === 'monthly') {
    for (let i = 0; i <= (count + 1) * every && out.length < count; i++) {
      const index = sy * 12 + sm - 1 + i
      const y = Math.floor(index / 12)
      const m = (index % 12) + 1
      const day = dayOf(y, m, trigger.day)
      if (mod(index - (ay * 12 + am - 1), every) === 0 && day >= start) out.push(day)
    }
  } else if (trigger.kind === 'yearly') {
    for (let y = sy; y <= sy + (count + 1) * every && out.length < count; y++) {
      const day = dayOf(y, trigger.month, trigger.day)
      if (mod(y - ay, every) === 0 && day >= start) out.push(day)
    }
  }
  return out.filter((d) => !trigger.until || d <= trigger.until)
}

export function nextRun(trigger: AutomationTrigger, zone: string, after: number): number | null {
  if (!TIMED.includes(trigger.kind) || !('at' in trigger)) return null
  const today = dayIn(zone, after)
  for (const day of runDays(trigger, plusDays(today, -1))) {
    const at = dueAt({ date: day, time: trigger.at, remind: 'on', zone })
    if (at !== null && at > after) return at
  }
  return null
}

function storedProperty(schema: DatabaseSchema, id: unknown) {
  const prop = schema.properties.find((p) => p.id === id)
  if (!prop || isComputed(prop)) throw invalid('An automation names a property of the database that is written, not worked out', [String(id)])
  return prop
}

function cleanTrigger(schema: DatabaseSchema, raw: unknown): AutomationTrigger {
  const t = isObject(raw) ? raw : {}
  if (t.kind === 'added') return { kind: 'added' }
  if (t.kind === 'edited') {
    if (t.property === null || t.property === undefined || t.property === '') return { kind: 'edited', property: null }
    const prop = storedProperty(schema, t.property)
    if (t.value === undefined || t.value === null || t.value === '') return { kind: 'edited', property: prop.id }
    const [filter] = cleanFilters(schema, [{ property: prop.id, op: prop.type === 'multi' ? 'has' : 'is', value: t.value }])
    return { kind: 'edited', property: prop.id, value: filter!.value }
  }
  if (t.kind === 'daily' || t.kind === 'weekly' || t.kind === 'monthly' || t.kind === 'yearly') {
    if (typeof t.at !== 'string' || !TIME.test(t.at)) throw invalid('A time of day is written HH:MM', ['trigger'])
    const whole = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
    if (t.every !== undefined && t.every !== null && !whole(t.every, 1, EVERY_MAX)) throw invalid(`Every is 1 to ${EVERY_MAX}`, ['trigger'])
    const day = (v: unknown) => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    if ((t.from !== undefined && t.from !== null && !day(t.from)) || (t.until !== undefined && t.until !== null && !day(t.until))) throw invalid('Start and end are days written YYYY-MM-DD', ['trigger'])
    if (typeof t.from === 'string' && typeof t.until === 'string' && t.until < t.from) throw invalid('The end comes after the start', ['trigger'])
    const repeat = { ...(typeof t.every === 'number' && t.every > 1 ? { every: t.every } : {}), ...(typeof t.from === 'string' ? { from: t.from } : {}), ...(typeof t.until === 'string' ? { until: t.until } : {}) }
    if (t.kind === 'daily') return { kind: 'daily', at: t.at, ...repeat }
    if (t.kind === 'monthly' || t.kind === 'yearly') {
      if (!whole(t.day, 1, 31)) throw invalid('A day of the month is 1 to 31', ['trigger'])
      if (t.kind === 'monthly') return { kind: 'monthly', at: t.at, day: t.day as number, ...repeat }
      if (!whole(t.month, 1, 12)) throw invalid('A month is 1 to 12', ['trigger'])
      return { kind: 'yearly', at: t.at, month: t.month as number, day: t.day as number, ...repeat }
    }
    if (typeof t.weekday !== 'number' || !Number.isInteger(t.weekday) || t.weekday < 0 || t.weekday > 6) throw invalid('A weekday is 0 (Sunday) to 6', ['trigger'])
    return { kind: 'weekly', at: t.at, weekday: t.weekday, ...repeat }
  }
  if (t.kind === 'pressed') return { kind: 'pressed' }
  throw invalid('An automation runs when a row is added, when a property is edited, when a button is pressed, or every day, week, month or year', ['trigger'])
}

const ALSO_MAX = 4
const COMBINED: AutomationTrigger['kind'][] = ['added', 'edited']

function cleanAlso(schema: DatabaseSchema, main: AutomationTrigger, raw: unknown): AutomationTrigger[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > ALSO_MAX) throw invalid(`An automation combines up to ${ALSO_MAX + 1} triggers`, ['also'])
  if (raw.length && !COMBINED.includes(main.kind)) throw invalid('Only a page added and a property edited combine with other triggers', ['also'])
  const out = raw.map((t) => cleanTrigger(schema, t))
  if (out.some((t) => !COMBINED.includes(t.kind))) throw invalid('Only a page added and a property edited combine with other triggers', ['also'])
  return out
}

export type ValueSource = { schema: DatabaseSchema | null; same: boolean; vars: string[] }

const LISTED = ['multi', 'person', 'relation']
const EDIT_MAX = 100

const valueMap = (values: AutomationValue[]) =>
  Object.fromEntries(values.filter((v) => v.mode === 'set' || v.mode === 'add' || v.mode === 'remove').flatMap((v) => [[v.property, v.value], ...(v.end ? [[`${v.property}:end`, v.end]] : [])]))

export async function cleanValues(ctx: Ctx, schema: DatabaseSchema, raw: unknown, opts: { atTime: boolean; empty: boolean; source?: ValueSource }): Promise<AutomationValue[]> {
  const list = raw === undefined || raw === null ? [] : raw
  if (!Array.isArray(list) || list.length > VALUES_MAX || (!list.length && !opts.empty)) throw invalid(`Set 1 to ${VALUES_MAX} properties`, ['values'])
  const out: AutomationValue[] = []
  for (const v of list) {
    if (!isObject(v)) throw invalid('A value names a property and how to set it', ['values'])
    const prop = storedProperty(schema, v.property)
    if (out.some((o) => o.property === prop.id)) throw invalid(`${prop.name} is set twice`, [prop.id])
    const mode = typeof v.mode === 'string' && (AUTOMATION_MODES as readonly string[]).includes(v.mode) ? (v.mode as AutomationValue['mode']) : null
    if (!mode) throw invalid('A value is set, cleared, set to now or to the person', [prop.id])
    if (mode === 'now' && prop.type !== 'date') throw invalid(`${prop.name} is not a date`, [prop.id])
    if (mode === 'me' && prop.type !== 'person') throw invalid(`${prop.name} does not take people`, [prop.id])
    if (mode === 'me' && opts.atTime) throw invalid('An automation that runs at a time has no person who triggered it', [prop.id])
    if ((mode === 'add' || mode === 'remove') && !LISTED.includes(prop.type)) throw invalid(`${prop.name} does not hold several values`, [prop.id])
    if ((mode === 'add' || mode === 'remove') && (!Array.isArray(v.value) || !v.value.length)) throw invalid(`Say what is added to or taken from ${prop.name}`, [prop.id])
    if (mode === 'set' && (v.value === undefined || v.value === null || v.value === '')) throw invalid(`Give ${prop.name} a value, or clear it`, [prop.id])
    if (mode === 'formula' || mode === 'copy') {
      if (!opts.source) throw invalid('Formulas and copied values are for automations', [prop.id])
      out.push({ property: prop.id, mode, value: checkSourced(opts.source.schema, opts.source.same, prop, mode, v.value, opts.source.vars) })
      continue
    }
    out.push(mode === 'set' || mode === 'add' || mode === 'remove' ? { property: prop.id, mode, value: v.value as AutomationValue['value'], ...(typeof v.end === 'string' && v.end ? { end: v.end } : {}) } : { property: prop.id, mode })
  }
  const set = valueMap(out)
  if (Object.keys(set).length) await checkValues(ctx, schema, set)
  return out
}

function hookUrl(raw: unknown, slack: boolean, before: AutomationStep | undefined): string {
  const given = typeof raw === 'string' ? raw.trim() : ''
  if (before && isHook(before) && before.kind === (slack ? 'slack' : 'webhook') && given === maskedUrl(before.url)) return before.url
  if (given.endsWith('/…')) throw invalid('Give the whole address again', ['url'])
  if (slack) {
    if (!SLACK_HOOK.test(given) || given.length > HOOK_URL_MAX) throw invalid('A Slack notification goes to a Slack webhook address, https://hooks.slack.com/services/…', ['url'])
    return given
  }
  let url: URL
  try {
    url = new URL(given)
  } catch {
    throw invalid('A webhook goes to a web address starting with https://', ['url'])
  }
  if (url.protocol !== 'https:' || url.username || url.password || given.length > HOOK_URL_MAX) throw invalid('A webhook goes to a web address starting with https://, without a user name or password', ['url'])
  url.hash = ''
  return url.toString()
}

async function cleanSteps(ctx: Ctx, db: Database, raw: unknown, atTime: boolean, before: AutomationStep[] = []): Promise<AutomationStep[]> {
  if (!Array.isArray(raw) || !raw.length || raw.length > STEPS_MAX) throw invalid(`An automation does 1 to ${STEPS_MAX} things`, ['steps'])
  const out: AutomationStep[] = []
  const vars: string[] = []
  const page = atTime ? null : db.schema
  const from = (into: string): ValueSource => ({ schema: page, same: into === db.page.id, vars: [...vars] })
  for (const [i, s] of raw.entries()) {
    if (!isObject(s)) throw invalid('Each thing an automation does names its kind', ['steps'])
    if (s.kind === 'variables') {
      const defined = cleanVariables(page, s.variables, vars)
      vars.push(...defined.map((v) => v.name))
      out.push({ kind: 'variables', variables: defined })
    } else if (s.kind === 'edit') {
      out.push({ kind: 'edit', values: await cleanValues(ctx, db.schema, s.values, { atTime, empty: false, source: { schema: db.schema, same: true, vars: [...vars] } }) })
    } else if (s.kind === 'addRow') {
      const target = typeof s.database === 'string' && s.database ? s.database : db.page.id
      if (atTime && target !== db.page.id) throw invalid('An automation that runs at a time adds rows to its own database only', ['database'])
      const into = target === db.page.id ? db : await databaseById(ctx, target)
      if (into.page.status !== 'active') throw invalid('That database is deleted', ['database'])
      if (!(await canWrite(ctx, into.page.id))) throw forbidden('You may not add rows to that database')
      const title = typeof s.title === 'string' ? s.title.trim().slice(0, 300) : ''
      const template = typeof s.template === 'string' && s.template ? await pageById(ctx, s.template) : null
      if (s.template && (!template || template.kind !== 'row' || template.parent !== into.page.id || !template.template || template.status !== 'active')) throw invalid('A new row comes from a template of the database it goes into', ['template'])
      if (!title && !template) throw invalid('A new row needs a title', ['title'])
      out.push({ kind: 'addRow', database: into.page.id, title, values: await cleanValues(ctx, into.schema, s.values, { atTime, empty: true, source: from(into.page.id) }), ...(template ? { template: template.id } : {}) })
    } else if (s.kind === 'notify') {
      const people = Array.isArray(s.people) ? [...new Set(s.people.filter((p): p is string => typeof p === 'string' && !!p))] : []
      if (people.length > PEOPLE_MAX) throw invalid(`Notify up to ${PEOPLE_MAX} people`, ['people'])
      for (const p of people) if (!(await ctx.people.get(p).catch(() => null))) throw invalid('Someone is not a member of the workspace', ['people'])
      const property = s.property ? db.schema.properties.find((p) => p.id === s.property && p.type === 'person') : null
      if (s.property && !property) throw invalid('Notify the people of a people property of this database', ['property'])
      if (!people.length && !property) throw invalid('Say who is notified', ['people'])
      const message = typeof s.message === 'string' ? s.message.trim().slice(0, 500) : ''
      out.push({ kind: 'notify', people, property: property?.id ?? null, message })
    } else if (s.kind === 'editRelated') {
      if (atTime) throw invalid('An automation that runs at a time edits rows of its own database only', ['relation'])
      const relation = db.schema.properties.find((p) => p.id === s.relation && p.type === 'relation')
      if (!relation?.relation) throw invalid('Name a relation property of this database', ['relation'])
      const into = await databaseById(ctx, relation.relation)
      if (!(await canWrite(ctx, into.page.id))) throw forbidden('You may not change the related database')
      out.push({ kind: 'editRelated', relation: relation.id, values: await cleanValues(ctx, into.schema, s.values, { atTime: false, empty: false, source: from(into.page.id) }) })
    } else if (s.kind === 'editRows') {
      if (typeof s.database !== 'string' || !s.database) throw invalid('Name the database whose pages are edited', ['database'])
      const into = s.database === db.page.id ? db : await databaseById(ctx, s.database)
      if (into.page.status !== 'active') throw invalid('That database is deleted', ['database'])
      if (!(await canWrite(ctx, into.page.id))) throw forbidden('You may not change that database')
      const filters = s.filters === undefined || s.filters === null ? [] : cleanFilters(into.schema, s.filters)
      out.push({ kind: 'editRows', database: into.page.id, filters, values: await cleanValues(ctx, into.schema, s.values, { atTime, empty: false, source: from(into.page.id) }) })
    } else if (s.kind === 'webhook') {
      out.push({ kind: 'webhook', url: hookUrl(s.url, false, before[i]) })
    } else if (s.kind === 'slack') {
      const message = typeof s.message === 'string' ? s.message.trim().slice(0, 500) : ''
      out.push({ kind: 'slack', url: hookUrl(s.url, true, before[i]), message })
    } else if (s.kind === 'mail') {
      out.push(cleanMail(db.schema, s))
    } else throw invalid('An automation defines variables, edits the row, adds a row, notifies people, edits the related rows or the pages of a database, sends a webhook, a Slack notification or mail', ['steps'])
  }
  return out
}

async function automationById(ctx: Ctx, id: string): Promise<AutomationRecord> {
  const a = await ctx.db.collection('automations').get(id)
  if (!a) throw notFound('Automation')
  return a
}

async function arm(ctx: Ctx, a: AutomationRecord, after = Date.now()): Promise<AutomationRecord> {
  const trigger = a.rule?.trigger ?? { kind: 'added' }
  const at = a.on === true ? nextRun(trigger, a.zone ?? 'UTC', after) : null
  const key = at === null ? null : `due:${a.id}:${new Date(at).toISOString()}`
  if (key === (a.timer ?? null)) return a
  if (key) await ctx.timers.set({ trigger: 'automationDue', key, at: new Date(at!), data: { automation: a.id, key } })
  if (a.timer) await ctx.timers.cancel({ trigger: 'automationDue', key: a.timer })
  return ctx.db.collection('automations').update(a.id, { timer: key })
}

async function approvalsOf(ctx: Ctx, list: AutomationRecord[]): Promise<Record<string, Approval>> {
  if (!list.some((a) => (a.rule?.steps ?? []).some(isHook))) return {}
  return Object.fromEntries((await ctx.http.origins.list()).map((o) => [o.origin, o.status]))
}

const newSecret = () => `whsec_${[...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('')}`

async function askForOrigins(ctx: Ctx, steps: AutomationStep[]): Promise<void> {
  for (const origin of new Set(steps.filter(isHook).map((s) => originOf(s.url)))) await ctx.http.origins.request({ origin, purpose: HOOK_PURPOSE })
}

export async function automationsOf(ctx: Ctx, database: string): Promise<{ automations: AutomationState[]; writable: boolean }> {
  const { page } = await databaseById(ctx, database)
  const list = await ctx.db.collection('automations').list({ where: { database: page.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: AUTOMATIONS_MAX })
  const writable = page.status === 'active' && !page.locked && (await canWrite(ctx, page.id))
  const approvals = await approvalsOf(ctx, list)
  return { automations: list.map((a) => stateOf(a, approvals, writable)), writable }
}

export async function saveAutomation(ctx: Ctx, input: { id?: string | null; database?: string | null; name: string; trigger: unknown; conditions?: unknown; steps: unknown; zone?: string | null; on?: boolean | null; also?: unknown; match?: string | null }): Promise<AutomationState> {
  const existing = input.id ? await automationById(ctx, input.id) : null
  const database = existing?.database ?? input.database
  if (!database) throw invalid('Name the database', ['database'])
  const db = await changeableDatabase(ctx, database)
  const col = ctx.db.collection('automations')
  if (!existing && (await col.count({ database: db.page.id })) >= AUTOMATIONS_MAX) throw refused('too_many_automations', `A database has at most ${AUTOMATIONS_MAX} automations`)
  const name = input.name.trim().slice(0, 100)
  if (!name) throw invalid('The automation needs a name', ['name'])
  const trigger = cleanTrigger(db.schema, input.trigger)
  const also = cleanAlso(db.schema, trigger, input.also)
  if (input.match && !(TRIGGER_MATCHES as readonly string[]).includes(input.match)) throw invalid('Triggers combine as any of them or all of them', ['match'])
  const match: AutomationRule['match'] = input.match === 'all' ? 'all' : 'any'
  const conditions = input.conditions === undefined || input.conditions === null ? [] : cleanFilters(db.schema, input.conditions)
  const steps = await cleanSteps(ctx, db, input.steps, scheduled(trigger), existing?.rule?.steps ?? [])
  const zone = zoneOf(input.zone) ?? existing?.zone ?? 'UTC'
  await askForOrigins(ctx, steps)
  const secret = existing?.secret ?? (steps.some((s) => s.kind === 'webhook') ? newSecret() : null)
  const fields = { name, rule: { trigger, conditions, steps, ...(also.length ? { also, match } : {}) }, zone, on: input.on ?? existing?.on ?? true, ...(secret ? { secret } : {}) }
  const saved = existing ? await col.update(existing.id, fields) : await col.insert({ database: db.page.id, ...fields })
  const armed = await arm(ctx, saved)
  return stateOf(armed, await approvalsOf(ctx, [armed]), true)
}

export async function setAutomation(ctx: Ctx, input: { id: string; on: boolean }): Promise<AutomationState> {
  const a = await automationById(ctx, input.id)
  await changeableDatabase(ctx, a.database)
  const armed = await arm(ctx, await ctx.db.collection('automations').update(a.id, { on: input.on }))
  return stateOf(armed, await approvalsOf(ctx, [armed]), true)
}

export async function deleteAutomation(ctx: Ctx, id: string): Promise<{ deleted: string }> {
  const a = await automationById(ctx, id)
  await changeableDatabase(ctx, a.database)
  if (a.timer) await ctx.timers.cancel({ trigger: 'automationDue', key: a.timer })
  await ctx.db.collection('automations').delete(a.id)
  return { deleted: a.id }
}

async function rowAutomations(ctx: Ctx, database: string): Promise<boolean> {
  const list = await ctx.db.collection('automations').list({ where: { database, on: true }, limit: AUTOMATIONS_MAX })
  return list.some((a) => a.rule?.trigger && !scheduled(a.rule.trigger) && a.rule.trigger.kind !== 'pressed')
}

async function storedRow(ctx: Ctx, schema: DatabaseSchema, row: string): Promise<{ values: RowValues; at: string | null; template: boolean }> {
  const [[cell], [rel]] = await Promise.all([ctx.db.collection('cells').list({ where: { page: row }, limit: 1 }), ctx.db.collection('relationCells').list({ where: { page: row }, limit: 1 })])
  const times = [cell?.updatedAt, rel?.updatedAt].filter((t): t is string => typeof t === 'string').sort()
  return { values: valuesOf(schema, cell ?? null, rel ?? null), at: times.at(-1) ?? null, template: cell?.template === true }
}

export async function watchRow(ctx: Ctx, row: string, chain: string[] = []): Promise<Watched | null> {
  if (!personOf(ctx) || chain.length >= CHAIN_MAX) return null
  const page = await pageById(ctx, row)
  if (!page || page.kind !== 'row' || !page.parent) return null
  const [watching, database] = await Promise.all([rowAutomations(ctx, page.parent), ctx.db.collection('pages').get(page.parent)])
  if (!watching) return null
  const schema = schemaOf(database)
  return { row, database: page.parent, schema, before: (await storedRow(ctx, schema, row)).values, chain }
}

export async function noticeEdit(ctx: Ctx, watched: Watched | null, written: Record<string, unknown> | null = null): Promise<void> {
  if (!watched) return
  const now = await storedRow(ctx, watched.schema, watched.row)
  if (now.template) return
  const changed = watched.schema.properties.filter((p) => !isComputed(p) && (!written || p.id in written) && JSON.stringify(watched.before[p.id] ?? null) !== JSON.stringify(now.values[p.id] ?? null)).map((p) => p.id)
  if (!changed.length) return
  const data: RowEvent = { row: watched.row, database: watched.database, event: 'edited', changed, chain: watched.chain }
  await ctx.timers.set({ trigger: 'automate', key: `automate:${watched.row}:${crypto.randomUUID()}`, at: now.at ? new Date(now.at) : new Date(), data })
}

export async function noticeAdded(ctx: Ctx, database: string, row: string, chain: string[] = []): Promise<void> {
  if (!personOf(ctx) || chain.length >= CHAIN_MAX || !(await rowAutomations(ctx, database))) return
  const [cell] = await ctx.db.collection('cells').list({ where: { page: row }, limit: 1 })
  if (cell?.template === true) return
  const data: RowEvent = { row, database, event: 'added', changed: [], chain }
  await ctx.timers.set({ trigger: 'automate', key: `automate:${row}:added`, at: cell ? new Date(cell.createdAt) : new Date(), data })
}

export async function noticePressed(ctx: Ctx, row: string, automation: string): Promise<void> {
  const a = await ctx.db.collection('automations').get(automation)
  const page = await pageById(ctx, row)
  if (!a || a.on !== true || a.rule?.trigger.kind !== 'pressed' || !page || page.parent !== a.database) return
  const data: RowEvent = { row, database: a.database, event: 'pressed', changed: [], chain: [], automation: a.id }
  await ctx.timers.set({ trigger: 'automate', key: `pressed:${row}:${a.id}:${crypto.randomUUID()}`, at: new Date(), data })
}

function triggered(a: AutomationRecord, rule: AutomationRule, event: RowEvent, schema: DatabaseSchema, row: ViewRow, zone: string): boolean {
  const all = [rule.trigger, ...(rule.also ?? [])]
  const one = (t: AutomationTrigger) => fires(a, t, event) && reachedValue(t, schema, row, zone)
  return rule.match === 'all' && all.length > 1 ? all.every(one) : all.some(one)
}

function firesAny(a: AutomationRecord, rule: AutomationRule, event: RowEvent): boolean {
  return [rule.trigger, ...(rule.also ?? [])].some((t) => fires(a, t, event))
}

function fires(a: AutomationRecord, trigger: AutomationTrigger, event: RowEvent): boolean {
  if (event.event === 'pressed') return trigger.kind === 'pressed' && event.automation === a.id
  if (trigger.kind === 'added') return event.event === 'added'
  if (trigger.kind !== 'edited' || event.event !== 'edited') return false
  return trigger.property === null ? event.changed.length > 0 : event.changed.includes(trigger.property)
}

function reachedValue(trigger: AutomationTrigger, schema: DatabaseSchema, row: ViewRow, zone: string): boolean {
  if (trigger.kind !== 'edited' || !trigger.property || trigger.value === undefined || trigger.value === null) return true
  const prop = schema.properties.find((p) => p.id === trigger.property)
  return !!prop && rowMatches(schema, [{ property: prop.id, op: prop.type === 'multi' ? 'has' : 'is', value: trigger.value }], row, zone)
}

export function resolved(ctx: Ctx, values: AutomationValue[], zone: string, current: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const v of values) {
    const now = Array.isArray(current[v.property]) ? (current[v.property] as string[]) : []
    const given = Array.isArray(v.value) ? (v.value as string[]) : []
    if (v.mode === 'formula' || v.mode === 'copy') continue
    if (v.mode === 'add') out[v.property] = [...new Set([...now, ...given])]
    else if (v.mode === 'remove') out[v.property] = now.filter((x) => !given.includes(x))
    else if (v.mode === 'clear') out[v.property] = null
    else if (v.mode === 'now') out[v.property] = dayIn(zone, Date.now())
    else if (v.mode === 'me') {
      const me = personOf(ctx)
      if (!me) throw refused('no_person', 'No person triggered this automation')
      out[v.property] = [me]
    } else {
      out[v.property] = v.value
      if (v.end) out[`${v.property}:end`] = v.end
    }
  }
  return out
}

async function readRow(ctx: Ctx, schema: DatabaseSchema, page: PageState): Promise<ViewRow> {
  const { values } = await storedRow(ctx, schema, page.id)
  const [row] = await withComputed(ctx, schema, [{ id: page.id, title: page.title, icon: page.icon ?? null, values }])
  return row!
}

async function currentValues(ctx: Ctx, id: string): Promise<RowValues> {
  const page = await rowById(ctx, id)
  return rowValues(ctx, (await databaseById(ctx, page.parent!)).schema, page)
}

export async function editRow(ctx: Ctx, row: string, values: Record<string, unknown> | ((before: RowValues) => Record<string, unknown>), chain: string[]): Promise<void> {
  const watched = await watchRow(ctx, row, chain)
  const before = typeof values === 'function' ? (watched?.before ?? (await currentValues(ctx, row))) : null
  const written = typeof values === 'function' ? values(before ?? {}) : values
  await setCells(ctx, { row, values: written })
  await noticeEdit(ctx, watched, written)
}

const people = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [])

async function tell(ctx: Ctx, a: AutomationRecord, step: Extract<AutomationStep, { kind: 'notify' }>, about: { id: string; title: string }, to: string[], key: string): Promise<void> {
  const unique = [...new Set(to)]
  if (!unique.length) return
  await ctx.notify({
    to: unique,
    record: { collection: 'pages', id: about.id },
    title: `${a.name}: ${about.title}`.slice(0, 200),
    ...(step.message ? { body: step.message } : {}),
    path: `/pages/${about.id}`,
    key,
    group: `page:${about.id}`,
  })
}

type HookTarget = { db: { id: string; title: string }; schema: DatabaseSchema; rows: ViewRow[] }

class HookFailure extends Error {
  constructor(message: string, readonly again: boolean) {
    super(message)
  }
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')

export async function hookSignature(secret: string, at: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return `t=${at},v1=${hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${at}.${body}`)))}`
}

const slackText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function hookBody(a: { id: string; name: string }, step: Extract<AutomationStep, { kind: 'webhook' | 'slack' }>, target: HookTarget, delivery: string): string {
  if (step.kind === 'slack') {
    const titles = target.rows.slice(0, SLACK_ROWS).map((r) => `• ${slackText(r.title || 'Untitled')}`)
    const more = target.rows.length > SLACK_ROWS ? [`+${target.rows.length - SLACK_ROWS}`] : []
    return JSON.stringify({ text: [`*${slackText(a.name)}* · ${slackText(target.db.title)}`, ...(step.message ? [slackText(step.message)] : []), ...titles, ...more].join('\n') })
  }
  const shown = target.schema.properties.filter((p) => p.type !== 'button')
  return JSON.stringify({
    delivery,
    automation: { id: a.id, name: a.name },
    database: { id: target.db.id, title: target.db.title },
    rows: target.rows.map((r) => ({ id: r.id, title: r.title, properties: Object.fromEntries(shown.map((p) => [p.name, r.values[p.id] ?? null])) })),
    sentAt: new Date().toISOString(),
  })
}

async function post(ctx: Ctx, a: AutomationRecord, step: Extract<AutomationStep, { kind: 'webhook' | 'slack' }>, target: HookTarget, delivery: string): Promise<void> {
  const origin = originOf(step.url)
  const body = hookBody(a, step, target, delivery)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (step.kind === 'webhook') {
    headers['x-openpages-delivery'] = delivery
    if (a.secret) headers['x-openpages-signature'] = await hookSignature(a.secret, String(Math.floor(Date.now() / 1000)), body)
  }
  let status: number
  try {
    status = (await ctx.http.fetch({ method: 'POST', url: step.url, headers, body, timeoutMs: HOOK_TIMEOUT_MS })).status
  } catch (err) {
    const code = isObject(err) ? err.code : null
    if (code === 'forbidden') throw new HookFailure(`A workspace admin has not approved ${origin} for OpenPages yet (Admin, Outgoing requests)`, false)
    if (code === 'unavailable' || code === 'rate_limited') throw new HookFailure(`${origin} did not answer`, true)
    if (code === 'invalid') throw new HookFailure(`${origin} may not be called`, false)
    throw err
  }
  if (status >= 200 && status < 300) return
  throw new HookFailure(`${origin} answered ${status}`, status === 408 || status === 429 || status >= 500)
}

async function deliver(ctx: Ctx, a: AutomationRecord, i: number, step: Extract<AutomationStep, { kind: 'webhook' | 'slack' }>, target: HookTarget, key: string, attempt: number, row: string | null): Promise<string | null> {
  try {
    await post(ctx, a, step, target, `${key}:${i}`)
    return null
  } catch (err) {
    if (!(err instanceof HookFailure)) throw err
    if (!err.again || attempt >= HOOK_TRIES) return err.message
    const retry: HookRetry = { automation: a.id, step: i, key, attempt: attempt + 1, row }
    await ctx.timers.set({ trigger: 'automationDue', key: `hook:${key}:${i}:${attempt + 1}`, at: new Date(Date.now() + HOOK_WAITS_MS[attempt - 1]!), data: retry })
    return `${err.message}; trying again`
  }
}

const failedWith = (failures: string[]) => {
  if (failures.length) throw new Error(failures.join('; '))
}

const sourcing = (values: AutomationValue[]) => values.some((v) => v.mode === 'formula' || v.mode === 'copy')

async function schemaFor(ctx: Ctx, values: AutomationValue[], database: string, own: Database['schema'], ownId: string): Promise<DatabaseSchema> {
  if (!sourcing(values) || database === ownId) return own
  return (await databaseById(ctx, database)).schema
}

async function runOnRow(ctx: Ctx, a: AutomationRecord, row: ViewRow, chain: string[], key: string, target: Omit<HookTarget, 'rows'>): Promise<void> {
  const zone = a.zone ?? 'UTC'
  const failures: string[] = []
  const source: Source = { schema: target.schema, row, vars: {} }
  const fillText = (text: string) => filledText(text, source)
  for (const [i, step] of (a.rule?.steps ?? []).entries()) {
    if (step.kind === 'variables') source.vars = variablesOf(source, step.variables)
    else if (step.kind === 'edit') await editRow(ctx, row.id, { ...resolved(ctx, step.values, zone, row.values), ...sourcedValues(step.values, target.schema, source) }, chain)
    else if (step.kind === 'addRow') {
      const into = await schemaFor(ctx, step.values, step.database, target.schema, target.db.id)
      const made = await addRow(ctx, { database: step.database, title: fillText(step.title), values: { ...resolved(ctx, step.values, zone), ...sourcedValues(step.values, into, source) }, ...(step.template ? { template: step.template } : {}) })
      await noticeAdded(ctx, step.database, made.id, chain)
    } else if (step.kind === 'notify') {
      await tell(ctx, a, { ...step, message: fillText(step.message) }, row, [...step.people, ...(step.property ? people(row.values[step.property]) : [])], `automation:${a.id}:${key}:${i}`)
    } else if (step.kind === 'editRelated') {
      const related = target.schema.properties.find((p) => p.id === step.relation)?.relation ?? ''
      const into = sourcing(step.values) ? (await databaseById(ctx, related)).schema : target.schema
      const extra = sourcedValues(step.values, into, source)
      for (const id of people(row.values[step.relation]).slice(0, RELATED_MAX)) await editRow(ctx, id, (before) => ({ ...resolved(ctx, step.values, zone, before), ...extra }), chain)
    } else if (step.kind === 'editRows') {
      const extra = sourcedValues(step.values, await schemaFor(ctx, step.values, step.database, target.schema, target.db.id), source)
      for (const target of await matchingRows(ctx, step.database, step.filters, zone, EDIT_MAX)) {
        const page = await pageById(ctx, target.id)
        if (!page || page.locked || !(await canWrite(ctx, page.id))) continue
        await editRow(ctx, page.id, { ...resolved(ctx, step.values, zone, target.values), ...extra }, chain)
      }
    } else if (step.kind === 'mail') {
      const failed = await sendMail(ctx, { to: addressesOf(step, row.values), subject: fillText(step.subject), text: mailText(fillText(step.message), row.title), key: `automation:${a.id}:${key}:${i}` })
      if (failed) failures.push(failed)
    } else if (isHook(step)) {
      const page = await pageById(ctx, row.id)
      const failed = page ? await deliver(ctx, a, i, step.kind === 'slack' ? { ...step, message: fillText(step.message) } : step, { ...target, rows: [await readRow(ctx, target.schema, page)] }, key, 1, row.id) : null
      if (failed) failures.push(failed)
    }
  }
  failedWith(failures)
}

async function mark(ctx: Ctx, a: AutomationRecord, err: unknown): Promise<void> {
  const found = formulaProblemIn(err)
  const formula = err instanceof FormulaError ? err.key() : found ? formulaProblemKey(found) : null
  const error = err === null ? null : (formula && formula.length <= 500 ? formula : (err instanceof Error && err.message ? err.message : 'The automation stopped').slice(0, 500))
  if (err !== null) console.error('openpages: an automation failed', a.id, err)
  await ctx.db.collection('automations').update(a.id, { lastRun: new Date().toISOString(), lastStatus: error === null ? 'done' : 'failed', lastError: error }).catch(() => null)
}

export async function automate(ctx: Ctx, event: RowEvent, key: string): Promise<string[]> {
  const page = await pageById(ctx, event.row)
  if (!page || page.status !== 'active' || page.kind !== 'row' || page.parent !== event.database) return []
  const list = (await ctx.db.collection('automations').list({ where: { database: event.database, on: true }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: AUTOMATIONS_MAX })).filter((a) => a.rule?.trigger && !event.chain.includes(a.id) && firesAny(a, a.rule, event))
  if (!list.length) return []
  const { page: db, schema } = await databaseById(ctx, event.database)
  if (db.status !== 'active' || (db.locked && event.event !== 'pressed')) return []
  const row = await readRow(ctx, schema, page)
  const ran: string[] = []
  for (const a of list) {
    const zone = a.zone ?? 'UTC'
    if (!a.rule || !triggered(a, a.rule, event, schema, row, zone) || !rowMatches(schema, a.rule.conditions ?? [], row, zone, ctx.user.id)) continue
    try {
      await runOnRow(ctx, a, row, [...event.chain, a.id], key, { db: { id: db.id, title: db.title }, schema })
      await mark(ctx, a, null)
    } catch (err) {
      await mark(ctx, a, err)
    }
    ran.push(a.id)
  }
  return ran
}

export async function runDue(ctx: Ctx, id: string, key: string): Promise<boolean> {
  const a = await ctx.db.collection('automations').get(id)
  if (!a || a.timer !== key || a.on !== true || !a.rule?.trigger) return false
  const slot = Date.parse(key.split(':').slice(2).join(':'))
  await arm(ctx, a, Math.max(Date.now(), Number.isNaN(slot) ? 0 : slot) + 1_000)
  const db = await ctx.db.collection('pages').get(a.database)
  if (!db || db.kind !== 'database' || db.status !== 'active') return false
  if (db.locked) return true
  const zone = a.zone ?? 'UTC'
  const steps = a.rule.steps ?? []
  const schema = schemaOf(db)
  const source: Source = { schema, row: null, vars: {} }
  const fillText = (text: string, row: ViewRow | null = null) => filledText(text, { ...source, row })
  const conditions = a.rule.conditions ?? []
  try {
    const needsRows = conditions.length > 0 || steps.some((s) => s.kind === 'edit' || ((s.kind === 'notify' || s.kind === 'mail') && s.property) || isHook(s))
    const rows = needsRows ? await matchingRows(ctx, db.id, conditions, zone, TARGETS_MAX) : []
    if (conditions.length && !rows.length) {
      await mark(ctx, a, null)
      return true
    }
    const failures: string[] = []
    for (const [i, step] of steps.entries()) {
      if (step.kind === 'variables') {
        source.vars = variablesOf(source, step.variables)
      } else if (step.kind === 'edit') {
        for (const row of rows) await setCells(ctx, { row: row.id, values: { ...resolved(ctx, step.values, zone, row.values), ...sourcedValues(step.values, schema, { ...source, row }) } })
      } else if (step.kind === 'editRows') {
        const extra = sourcedValues(step.values, await schemaFor(ctx, step.values, step.database, schema, db.id), source)
        for (const target of await matchingRows(ctx, step.database, step.filters, zone, EDIT_MAX)) await setCells(ctx, { row: target.id, values: { ...resolved(ctx, step.values, zone, target.values), ...extra } })
      } else if (step.kind === 'addRow') {
        await addRow(ctx, { database: db.id, title: fillText(step.title), values: { ...resolved(ctx, step.values, zone), ...sourcedValues(step.values, schema, source) }, ...(step.template ? { template: step.template } : {}) })
      } else if (step.kind === 'notify') {
        if (step.people.length) await tell(ctx, a, { ...step, message: fillText(step.message) }, { id: db.id, title: db.title }, step.people, `automation:${key}:${i}`)
        if (step.property) for (const row of rows) await tell(ctx, a, { ...step, message: fillText(step.message, row) }, row, people(row.values[step.property]), `automation:${key}:${i}:${row.id}`)
      } else if (step.kind === 'mail') {
        const sent = [await sendMail(ctx, { to: step.to, subject: fillText(step.subject), text: mailText(fillText(step.message), db.title), key: `automation:${key}:${i}` })]
        if (step.property) for (const row of rows) sent.push(await sendMail(ctx, { to: addressesOf({ ...step, to: [] }, row.values), subject: fillText(step.subject, row), text: mailText(fillText(step.message, row), row.title), key: `automation:${key}:${i}:${row.id}` }))
        failures.push(...new Set(sent.filter((f): f is NonNullable<typeof f> => f !== null)))
      } else if (isHook(step)) {
        const failed = await deliver(ctx, a, i, step.kind === 'slack' ? { ...step, message: fillText(step.message) } : step, { db: { id: db.id, title: db.title }, schema, rows: await matchingRows(ctx, db.id, conditions, zone, TARGETS_MAX) }, key, 1, null)
        if (failed) failures.push(failed)
      }
    }
    failedWith(failures)
    await mark(ctx, a, null)
  } catch (err) {
    await mark(ctx, a, err)
  }
  return true
}

export async function retryHook(ctx: Ctx, data: HookRetry): Promise<void> {
  const a = await ctx.db.collection('automations').get(data.automation)
  const step = a?.rule?.steps?.[data.step]
  if (!a || a.on !== true || !step || !isHook(step)) return
  const db = await ctx.db.collection('pages').get(a.database)
  if (!db || db.kind !== 'database' || db.status !== 'active') return
  const schema = schemaOf(db)
  let rows: ViewRow[]
  if (data.row) {
    const page = await pageById(ctx, data.row)
    if (!page || page.status !== 'active' || page.parent !== db.id) return
    rows = [await readRow(ctx, schema, page)]
  } else rows = await matchingRows(ctx, db.id, a.rule?.conditions ?? [], a.zone ?? 'UTC', TARGETS_MAX)
  const failed = await deliver(ctx, a, data.step, step, { db: { id: db.id, title: db.title }, schema, rows }, data.key, data.attempt, data.row)
  await mark(ctx, a, failed === null ? null : new Error(failed))
}
