import { OpenBaseError } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, type RecordOf } from '@openbase/app-sdk'
import { AUTOMATION_MODES, type automations, type AutomationStep, type AutomationTrigger, type AutomationValue, type DatabaseSchema, type ViewFilter } from '../openbase.app'
import { canWrite, editorOf, forbidden, notFound, pageById, refused, type Ctx, type PageState } from './engine'
import { addRow, changeableDatabase, checkValues, cleanFilters, databaseById, matchingRows, rowMatches, schemaOf, setCells, valuesOf, withComputed, zoneOf, type RowValues, type ViewRow } from './database'
import { isComputed } from './computed'
import { dueAt } from './reminders'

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

export type AutomationState = {
  id: string
  name: string
  on: boolean
  trigger: AutomationTrigger
  conditions: ViewFilter[]
  steps: AutomationStep[]
  zone: string
  next: string | null
  lastRun: string | null
  lastStatus: 'done' | 'failed' | null
  lastError: string | null
  by: string | null
}

export type RowEvent = { row: string; database: string; event: 'added' | 'edited'; changed: string[]; chain: string[] }
export type Watched = { row: string; database: string; schema: DatabaseSchema; before: RowValues; chain: string[] }

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const personOf = (ctx: Ctx): string | null => {
  const id = editorOf(ctx)
  return id && id !== APP_ACTOR_ID ? id : null
}

const scheduled = (t: AutomationTrigger) => t.kind === 'daily' || t.kind === 'weekly'

const stateOf = (a: AutomationRecord): AutomationState => ({
  id: a.id,
  name: a.name,
  on: a.on === true,
  trigger: a.rule?.trigger ?? { kind: 'added' },
  conditions: a.rule?.conditions ?? [],
  steps: a.rule?.steps ?? [],
  zone: a.zone ?? 'UTC',
  next: a.timer ? (a.timer.split(':').slice(2).join(':') || null) : null,
  lastRun: a.lastRun ?? null,
  lastStatus: a.lastStatus ?? null,
  lastError: a.lastError ?? null,
  by: a.createdBy ?? null,
})

function dayIn(zone: string, at: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
  } catch {
    return new Date(at).toISOString().slice(0, 10)
  }
}

const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

export function nextRun(trigger: AutomationTrigger, zone: string, after: number): number | null {
  if (trigger.kind !== 'daily' && trigger.kind !== 'weekly') return null
  const today = dayIn(zone, after)
  for (let i = -1; i <= 8; i++) {
    const day = plusDays(today, i)
    if (trigger.kind === 'weekly' && new Date(`${day}T00:00:00Z`).getUTCDay() !== trigger.weekday) continue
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
  if (t.kind === 'daily' || t.kind === 'weekly') {
    if (typeof t.at !== 'string' || !TIME.test(t.at)) throw invalid('A time of day is written HH:MM', ['trigger'])
    if (t.kind === 'daily') return { kind: 'daily', at: t.at }
    if (typeof t.weekday !== 'number' || !Number.isInteger(t.weekday) || t.weekday < 0 || t.weekday > 6) throw invalid('A weekday is 0 (Sunday) to 6', ['trigger'])
    return { kind: 'weekly', at: t.at, weekday: t.weekday }
  }
  throw invalid('An automation runs when a row is added, when a property is edited, or every day or week', ['trigger'])
}

const valueMap = (values: AutomationValue[]) =>
  Object.fromEntries(values.filter((v) => v.mode === 'set').flatMap((v) => [[v.property, v.value], ...(v.end ? [[`${v.property}:end`, v.end]] : [])]))

async function cleanValues(ctx: Ctx, schema: DatabaseSchema, raw: unknown, opts: { atTime: boolean; empty: boolean }): Promise<AutomationValue[]> {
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
    if (mode === 'set' && (v.value === undefined || v.value === null || v.value === '')) throw invalid(`Give ${prop.name} a value, or clear it`, [prop.id])
    out.push(mode === 'set' ? { property: prop.id, mode, value: v.value as AutomationValue['value'], ...(typeof v.end === 'string' && v.end ? { end: v.end } : {}) } : { property: prop.id, mode })
  }
  const set = valueMap(out)
  if (Object.keys(set).length) await checkValues(ctx, schema, set)
  return out
}

async function cleanSteps(ctx: Ctx, db: Database, raw: unknown, atTime: boolean): Promise<AutomationStep[]> {
  if (!Array.isArray(raw) || !raw.length || raw.length > STEPS_MAX) throw invalid(`An automation does 1 to ${STEPS_MAX} things`, ['steps'])
  const out: AutomationStep[] = []
  for (const s of raw) {
    if (!isObject(s)) throw invalid('Each thing an automation does names its kind', ['steps'])
    if (s.kind === 'edit') {
      out.push({ kind: 'edit', values: await cleanValues(ctx, db.schema, s.values, { atTime, empty: false }) })
    } else if (s.kind === 'addRow') {
      const target = typeof s.database === 'string' && s.database ? s.database : db.page.id
      if (atTime && target !== db.page.id) throw invalid('An automation that runs at a time adds rows to its own database only', ['database'])
      const into = target === db.page.id ? db : await databaseById(ctx, target)
      if (into.page.status !== 'active') throw invalid('That database is deleted', ['database'])
      if (!(await canWrite(ctx, into.page.id))) throw forbidden('You may not add rows to that database')
      const title = typeof s.title === 'string' ? s.title.trim().slice(0, 300) : ''
      if (!title) throw invalid('A new row needs a title', ['title'])
      out.push({ kind: 'addRow', database: into.page.id, title, values: await cleanValues(ctx, into.schema, s.values, { atTime, empty: true }) })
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
      out.push({ kind: 'editRelated', relation: relation.id, values: await cleanValues(ctx, into.schema, s.values, { atTime: false, empty: false }) })
    } else throw invalid('An automation edits the row, adds a row, notifies people or edits the related rows', ['steps'])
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

export async function automationsOf(ctx: Ctx, database: string): Promise<{ automations: AutomationState[]; writable: boolean }> {
  const { page } = await databaseById(ctx, database)
  const list = await ctx.db.collection('automations').list({ where: { database: page.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: AUTOMATIONS_MAX })
  return { automations: list.map(stateOf), writable: page.status === 'active' && !page.locked && (await canWrite(ctx, page.id)) }
}

export async function saveAutomation(ctx: Ctx, input: { id?: string | null; database?: string | null; name: string; trigger: unknown; conditions?: unknown; steps: unknown; zone?: string | null; on?: boolean | null }): Promise<AutomationState> {
  const existing = input.id ? await automationById(ctx, input.id) : null
  const database = existing?.database ?? input.database
  if (!database) throw invalid('Name the database', ['database'])
  const db = await changeableDatabase(ctx, database)
  const col = ctx.db.collection('automations')
  if (!existing && (await col.count({ database: db.page.id })) >= AUTOMATIONS_MAX) throw refused('too_many_automations', `A database has at most ${AUTOMATIONS_MAX} automations`)
  const name = input.name.trim().slice(0, 100)
  if (!name) throw invalid('The automation needs a name', ['name'])
  const trigger = cleanTrigger(db.schema, input.trigger)
  const conditions = input.conditions === undefined || input.conditions === null ? [] : cleanFilters(db.schema, input.conditions)
  const steps = await cleanSteps(ctx, db, input.steps, scheduled(trigger))
  const zone = zoneOf(input.zone) ?? existing?.zone ?? 'UTC'
  const fields = { name, rule: { trigger, conditions, steps }, zone, on: input.on ?? existing?.on ?? true }
  const saved = existing ? await col.update(existing.id, fields) : await col.insert({ database: db.page.id, ...fields })
  return stateOf(await arm(ctx, saved))
}

export async function setAutomation(ctx: Ctx, input: { id: string; on: boolean }): Promise<AutomationState> {
  const a = await automationById(ctx, input.id)
  await changeableDatabase(ctx, a.database)
  return stateOf(await arm(ctx, await ctx.db.collection('automations').update(a.id, { on: input.on })))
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
  return list.some((a) => a.rule?.trigger && !scheduled(a.rule.trigger))
}

async function storedRow(ctx: Ctx, schema: DatabaseSchema, row: string): Promise<{ values: RowValues; stamp: string; at: string | null; template: boolean }> {
  const [cell] = await ctx.db.collection('cells').list({ where: { page: row }, limit: 1 })
  const [rel] = await ctx.db.collection('relationCells').list({ where: { page: row }, limit: 1 })
  const times = [cell?.updatedAt, rel?.updatedAt].filter((t): t is string => typeof t === 'string').sort()
  return { values: valuesOf(schema, cell ?? null, rel ?? null), stamp: `${cell?.version ?? 0}.${rel?.version ?? 0}`, at: times.at(-1) ?? null, template: cell?.template === true }
}

export async function watchRow(ctx: Ctx, row: string, chain: string[] = []): Promise<Watched | null> {
  if (!personOf(ctx) || chain.length >= CHAIN_MAX) return null
  const page = await pageById(ctx, row)
  if (!page || page.kind !== 'row' || !page.parent || !(await rowAutomations(ctx, page.parent))) return null
  const schema = schemaOf(await ctx.db.collection('pages').get(page.parent))
  return { row, database: page.parent, schema, before: (await storedRow(ctx, schema, row)).values, chain }
}

export async function noticeEdit(ctx: Ctx, watched: Watched | null): Promise<void> {
  if (!watched) return
  const now = await storedRow(ctx, watched.schema, watched.row)
  if (now.template) return
  const changed = watched.schema.properties.filter((p) => !isComputed(p) && JSON.stringify(watched.before[p.id] ?? null) !== JSON.stringify(now.values[p.id] ?? null)).map((p) => p.id)
  if (!changed.length) return
  const data: RowEvent = { row: watched.row, database: watched.database, event: 'edited', changed, chain: watched.chain }
  await ctx.timers.set({ trigger: 'automate', key: `automate:${watched.row}:${now.stamp}`, at: now.at ? new Date(now.at) : new Date(), data })
}

export async function noticeAdded(ctx: Ctx, database: string, row: string, chain: string[] = []): Promise<void> {
  if (!personOf(ctx) || chain.length >= CHAIN_MAX || !(await rowAutomations(ctx, database))) return
  const [cell] = await ctx.db.collection('cells').list({ where: { page: row }, limit: 1 })
  if (cell?.template === true) return
  const data: RowEvent = { row, database, event: 'added', changed: [], chain }
  await ctx.timers.set({ trigger: 'automate', key: `automate:${row}:added`, at: cell ? new Date(cell.createdAt) : new Date(), data })
}

function fires(trigger: AutomationTrigger, event: RowEvent): boolean {
  if (trigger.kind === 'added') return event.event === 'added'
  if (trigger.kind !== 'edited' || event.event !== 'edited') return false
  return trigger.property === null ? event.changed.length > 0 : event.changed.includes(trigger.property)
}

function reachedValue(trigger: AutomationTrigger, schema: DatabaseSchema, row: ViewRow, zone: string): boolean {
  if (trigger.kind !== 'edited' || !trigger.property || trigger.value === undefined || trigger.value === null) return true
  const prop = schema.properties.find((p) => p.id === trigger.property)
  return !!prop && rowMatches(schema, [{ property: prop.id, op: prop.type === 'multi' ? 'has' : 'is', value: trigger.value }], row, zone)
}

function resolved(ctx: Ctx, values: AutomationValue[], zone: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const v of values) {
    if (v.mode === 'clear') out[v.property] = null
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

async function editRow(ctx: Ctx, row: string, values: Record<string, unknown>, chain: string[]): Promise<void> {
  const watched = await watchRow(ctx, row, chain)
  await setCells(ctx, { row, values })
  await noticeEdit(ctx, watched)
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

async function runOnRow(ctx: Ctx, a: AutomationRecord, row: ViewRow, chain: string[], key: string): Promise<void> {
  const zone = a.zone ?? 'UTC'
  for (const [i, step] of (a.rule?.steps ?? []).entries()) {
    if (step.kind === 'edit') await editRow(ctx, row.id, resolved(ctx, step.values, zone), chain)
    else if (step.kind === 'addRow') {
      const made = await addRow(ctx, { database: step.database, title: step.title, values: resolved(ctx, step.values, zone) })
      await noticeAdded(ctx, step.database, made.id, chain)
    } else if (step.kind === 'notify') {
      await tell(ctx, a, step, row, [...step.people, ...(step.property ? people(row.values[step.property]) : [])], `automation:${a.id}:${key}:${i}`)
    } else if (step.kind === 'editRelated') {
      for (const id of people(row.values[step.relation]).slice(0, RELATED_MAX)) await editRow(ctx, id, resolved(ctx, step.values, zone), chain)
    }
  }
}

async function mark(ctx: Ctx, a: AutomationRecord, err: unknown): Promise<void> {
  const error = err === null ? null : (err instanceof Error && err.message ? err.message : 'The automation stopped').slice(0, 500)
  if (err !== null) console.error('openpages: an automation failed', a.id, err)
  await ctx.db.collection('automations').update(a.id, { lastRun: new Date().toISOString(), lastStatus: error === null ? 'done' : 'failed', lastError: error }).catch(() => null)
}

export async function automate(ctx: Ctx, event: RowEvent, key: string): Promise<string[]> {
  const page = await pageById(ctx, event.row)
  if (!page || page.status !== 'active' || page.kind !== 'row' || page.parent !== event.database) return []
  const list = (await ctx.db.collection('automations').list({ where: { database: event.database, on: true }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: AUTOMATIONS_MAX })).filter((a) => a.rule?.trigger && !event.chain.includes(a.id) && fires(a.rule.trigger, event))
  if (!list.length) return []
  const { page: db, schema } = await databaseById(ctx, event.database)
  if (db.status !== 'active') return []
  const row = await readRow(ctx, schema, page)
  const ran: string[] = []
  for (const a of list) {
    const zone = a.zone ?? 'UTC'
    if (!a.rule || !reachedValue(a.rule.trigger, schema, row, zone) || !rowMatches(schema, a.rule.conditions ?? [], row, zone, ctx.user.id)) continue
    try {
      await runOnRow(ctx, a, row, [...event.chain, a.id], key)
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
  const zone = a.zone ?? 'UTC'
  const steps = a.rule.steps ?? []
  const conditions = a.rule.conditions ?? []
  try {
    const needsRows = conditions.length > 0 || steps.some((s) => s.kind === 'edit' || (s.kind === 'notify' && s.property))
    const rows = needsRows ? await matchingRows(ctx, db.id, conditions, zone, TARGETS_MAX) : []
    if (conditions.length && !rows.length) {
      await mark(ctx, a, null)
      return true
    }
    for (const [i, step] of steps.entries()) {
      if (step.kind === 'edit') {
        for (const row of rows) await setCells(ctx, { row: row.id, values: resolved(ctx, step.values, zone) })
      } else if (step.kind === 'addRow') {
        await addRow(ctx, { database: db.id, title: step.title, values: resolved(ctx, step.values, zone) })
      } else if (step.kind === 'notify') {
        if (step.people.length) await tell(ctx, a, step, { id: db.id, title: db.title }, step.people, `automation:${key}:${i}`)
        if (step.property) for (const row of rows) await tell(ctx, a, step, row, people(row.values[step.property]), `automation:${key}:${i}:${row.id}`)
      }
    }
    await mark(ctx, a, null)
  } catch (err) {
    await mark(ctx, a, err)
  }
  return true
}
