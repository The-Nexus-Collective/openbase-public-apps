import { OpenBaseError } from '@openbase/app-sdk/server'
import { BUTTON_VARIABLE_KINDS, TEXTLIKE_TYPES, type AutomationValue, type ButtonSpec, type ButtonStep, type ButtonVariable, type DatabaseSchema } from '../openbase.app'
import { canWrite, forbidden, notFound, pageById, refused, type Ctx, type PageState } from './engine'
import { addRow, cleanFilters, databaseById, matchingRows, ME, previewText, rowById, rowValues, setCells, TODAY, type RowValues } from './database'
import { cleanValues, editRow, noticeAdded, resolved } from './automations'
import { checkSourceFormula, formulaValue, sourcedValues, type Source } from './automation-values'
import { FormulaError } from './formula-error'
import { setLook } from './look'
import { addressesOf, cleanMail, mailText, sendMail, type MailFailure } from './mail'

const STEPS_MAX = 10
const VARIABLES_MAX = 10
const PEOPLE_MAX = 20
const EDIT_MAX = 100
const DATE = /^\d{4}-\d{2}-\d{2}$/
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,29}$/
const ANSWER_MAX = 500

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export type Extras = Pick<ButtonSpec, 'steps' | 'confirm' | 'variables'>

export function cleanVariables(schema: DatabaseSchema, raw: unknown): ButtonVariable[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > VARIABLES_MAX) throw invalid(`A button defines up to ${VARIABLES_MAX} variables`, ['variables'])
  const out: ButtonVariable[] = []
  for (const v of raw) {
    if (!isObject(v) || typeof v.name !== 'string' || !NAME.test(v.name)) throw invalid('A variable is named with letters, digits and _', ['variables'])
    if (out.some((o) => o.name === v.name)) throw invalid(`${v.name} is defined twice`, ['variables'])
    const kind = (BUTTON_VARIABLE_KINDS as readonly unknown[]).includes(v.kind) ? (v.kind as ButtonVariable['kind']) : null
    if (!kind) throw invalid('A variable is asked, today, the person, the title or a property of the row', ['variables'])
    if (kind === 'property') {
      const prop = schema.properties.find((p) => p.id === v.property)
      if (!prop || prop.type === 'button') throw invalid('A variable reads a property of this database', ['variables'])
      out.push({ name: v.name, kind, property: prop.id })
    } else if (kind === 'formula') out.push({ name: v.name, kind, formula: checkSourceFormula(schema, out.map((o) => o.name), v.formula, 'variables') })
    else out.push({ name: v.name, kind })
  }
  return out
}

export type StepSource = { home: string; vars: string[] }

export async function cleanStep(ctx: Ctx, schema: DatabaseSchema, s: unknown, from?: StepSource): Promise<ButtonStep> {
  if (!isObject(s)) throw invalid('Each thing a button does names its kind', ['steps'])
  if (s.kind === 'addRow' || s.kind === 'editRows') {
    if (typeof s.database !== 'string' || !s.database) throw invalid('Name the database', ['database'])
    const into = await databaseById(ctx, s.database)
    if (into.page.status !== 'active') throw invalid('That database is deleted', ['database'])
    if (!(await canWrite(ctx, into.page.id))) throw forbidden('You may not change that database')
    if (s.kind === 'addRow') {
      const title = text(s.title, 300)
      if (!title) throw invalid('A new page needs a title', ['title'])
      return { kind: 'addRow', database: into.page.id, title, values: await cleanValues(ctx, into.schema, s.values, { atTime: false, empty: true, ...(from ? { source: { schema, same: into.page.id === from.home, vars: from.vars } } : {}) }) }
    }
    const filters = s.filters === undefined || s.filters === null ? [] : cleanFilters(into.schema, s.filters)
    return { kind: 'editRows', database: into.page.id, filters, values: await cleanValues(ctx, into.schema, s.values, { atTime: false, empty: false, ...(from ? { source: { schema, same: into.page.id === from.home, vars: from.vars } } : {}) }) }
  }
  if (s.kind === 'icon') {
    const icon = text(s.icon, 16)
    if (!icon || [...icon].length > 8) throw invalid('An icon is one emoji', ['icon'])
    return { kind: 'icon', icon }
  }
  if (s.kind === 'notify') {
    const people = Array.isArray(s.people) ? [...new Set(s.people.filter((p): p is string => typeof p === 'string' && !!p))] : []
    if (mentioned(text(s.message, 500)).length > PEOPLE_MAX) throw invalid(`Mention up to ${PEOPLE_MAX} people`, ['message'])
    if (people.length > PEOPLE_MAX) throw invalid(`Notify up to ${PEOPLE_MAX} people`, ['people'])
    for (const p of people) if (!(await ctx.people.get(p).catch(() => null))) throw invalid('Someone is not a member of the workspace', ['people'])
    const property = s.property ? schema.properties.find((p) => p.id === s.property && p.type === 'person') : null
    if (s.property && !property) throw invalid('Notify the people of a people property of this database', ['property'])
    if (!people.length && !property && !mentioned(text(s.message, 500)).length) throw invalid('Say who is notified', ['people'])
    return { kind: 'notify', people, property: property?.id ?? null, message: text(s.message, 500) }
  }
  if (s.kind === 'mail') return cleanMail(schema, s)
  throw invalid('A button adds a page, edits pages, changes the icon, notifies people or sends mail', ['steps'])
}

export async function cleanExtras(ctx: Ctx, schema: DatabaseSchema, given: Record<string, unknown>, home?: string): Promise<Extras> {
  const out: Extras = {}
  const variables = cleanVariables(schema, given.variables)
  if (given.steps !== undefined && given.steps !== null) {
    if (!Array.isArray(given.steps) || given.steps.length > STEPS_MAX) throw invalid(`A button does up to ${STEPS_MAX} more things`, ['steps'])
    const steps: ButtonStep[] = []
    for (const s of given.steps) steps.push(await cleanStep(ctx, schema, s, home ? { home, vars: variables.map((v) => v.name) } : undefined))
    if (steps.length) out.steps = steps
  }
  const confirm = text(given.confirm, 300)
  if (confirm) out.confirm = confirm
  if (variables.length) out.variables = variables
  return out
}

const MENTION = /@\[([^\]]{1,100})\]\(person:([A-Za-z0-9_-]{1,64})\)/g

export const mentioned = (message: string): string[] => [...new Set([...message.matchAll(MENTION)].map((m) => m[2]!))]

const unmentioned = (message: string) => message.replace(MENTION, (_all, name: string) => `@${name}`)

export type Vars = Record<string, string>

export const fillIn = (s: string, vars: Vars) => s.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g, (all, name: string) => vars[name] ?? all)

async function variablesOf(ctx: Ctx, spec: ButtonSpec, schema: DatabaseSchema, row: PageState, values: RowValues, today: string, answers: Record<string, unknown>): Promise<Vars> {
  const out: Vars = {}
  for (const v of spec.variables ?? []) {
    if (v.kind === 'ask') {
      const given = answers[v.name]
      if (typeof given !== 'string' && typeof given !== 'number') throw invalid(`Answer ${v.name}`, [v.name])
      out[v.name] = String(given).trim().slice(0, ANSWER_MAX)
    } else if (v.kind === 'today') out[v.name] = today
    else if (v.kind === 'me') out[v.name] = (await ctx.people.get(ctx.user.id).catch(() => null))?.name ?? ''
    else if (v.kind === 'title') out[v.name] = row.title
    else if (v.kind === 'formula') {
      try {
        const got = formulaValue({ schema, row: { id: row.id, title: row.title, values }, vars: out }, v.formula ?? '')
        out[v.name] = got === null ? '' : String(got)
      } catch (err) {
        throw invalid(`${v.name}: ${err instanceof Error ? err.message : 'the formula failed'}`, [v.name, ...(err instanceof FormulaError ? [err.key(v.name)] : [])])
      }
    } else {
      const prop = schema.properties.find((p) => p.id === v.property)
      const raw = prop ? (values[prop.id] ?? null) : null
      const people = prop?.type === 'person' && Array.isArray(raw) ? (raw as string[]) : []
      const names = new Map((people.length ? await ctx.people.list({ ids: people }) : []).map((p) => [p.id, p.name]))
      out[v.name] = prop ? previewText(prop, raw, {}, names) : ''
    }
  }
  return out
}

const TEXTLIKE = new Set<string>(TEXTLIKE_TYPES)

function valuesFor(ctx: Ctx, schema: DatabaseSchema, values: AutomationValue[], today: string, vars: Vars, current: Record<string, unknown> = {}): Record<string, unknown> {
  const out = resolved(ctx, values, 'UTC', current)
  for (const v of values) {
    if (v.mode === 'now') out[v.property] = today
    const prop = schema.properties.find((p) => p.id === v.property)
    if (v.mode === 'set' && prop && TEXTLIKE.has(prop.type) && typeof v.value === 'string') out[v.property] = fillIn(v.value, vars)
  }
  return out
}

const people = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [])

export type Done = { added: string[]; edited: number; notified: number; mailed: number; mailFailed: MailFailure | null; touched: string[] }

export type StepsRun = { vars: Vars; today: string; record: string; title: string; label: string; key: (i: number) => string; values: () => Promise<RowValues>; source?: () => Promise<Source> }

export async function runSteps(ctx: Ctx, steps: ButtonStep[], run: StepsRun): Promise<Done> {
  const { vars, today } = run
  const done: Done = { added: [], edited: 0, notified: 0, mailed: 0, mailFailed: null, touched: [] }
  const sourced = async (values: AutomationValue[], into: DatabaseSchema) => {
    if (!values.some((v) => v.mode === 'formula' || v.mode === 'copy') || !run.source) return {}
    try {
      return sourcedValues(values, into, await run.source())
    } catch (err) {
      throw invalid(err instanceof Error ? err.message : 'A formula of the button failed', err instanceof FormulaError ? [err.key()] : [])
    }
  }
  for (const [i, step] of steps.entries()) {
    const key = run.key(i)
    if (step.kind === 'addRow') {
      const { schema: into } = await databaseById(ctx, step.database)
      const made = await addRow(ctx, { database: step.database, title: fillIn(step.title, vars).slice(0, 300), values: { ...valuesFor(ctx, into, step.values, today, vars), ...(await sourced(step.values, into)) } })
      await noticeAdded(ctx, step.database, made.id)
      done.added.push(made.id)
      done.touched.push(step.database)
    } else if (step.kind === 'editRows') {
      const { schema: into } = await databaseById(ctx, step.database)
      for (const target of await matchingRows(ctx, step.database, step.filters, null, EDIT_MAX)) {
        const page = await pageById(ctx, target.id)
        if (!page || page.locked || !(await canWrite(ctx, page.id))) continue
        await editRow(ctx, page.id, { ...valuesFor(ctx, into, step.values, today, vars, target.values), ...(await sourced(step.values, into)) }, [])
        done.edited++
        if (!done.touched.includes(step.database)) done.touched.push(step.database)
      }
    } else if (step.kind === 'icon') {
      await setLook(ctx, (await pageById(ctx, run.record))!, { icon: step.icon })
    } else if (step.kind === 'notify') {
      const now = await run.values()
      const named = mentioned(step.message)
      const members = named.length ? new Set((await ctx.people.list({ ids: named })).map((p) => p.id)) : new Set<string>()
      const to = [...new Set([...step.people, ...(step.property ? people(now[step.property]) : []), ...named.filter((id) => members.has(id))])]
      if (to.length) {
        await ctx.notify({ to, record: { collection: 'pages', id: run.record }, title: `${run.label}: ${run.title}`.slice(0, 200), ...(step.message ? { body: unmentioned(fillIn(step.message, vars)) } : {}), path: `/pages/${run.record}`, key, group: `page:${run.record}` })
        done.notified += to.length
      }
    } else if (step.kind === 'mail') {
      const to = addressesOf(step, await run.values())
      const failed = await sendMail(ctx, { to, subject: fillIn(step.subject, vars), text: mailText(fillIn(step.message, vars), run.title), key })
      if (failed) done.mailFailed = failed
      else done.mailed += to.length
    }
  }
  return done
}

export type Pressed = { values: RowValues; url: string | null; page: string | null; automation: string | null; added: string[]; edited: number; notified: number; mailed: number; mailFailed: MailFailure | null; touched: string[] }

export async function pressButton(ctx: Ctx, input: { row: string; property: string; today?: string | null; confirmed?: boolean; answers?: Record<string, unknown> | null; press?: string | null }): Promise<Pressed> {
  const row = await rowById(ctx, input.row)
  if (row.status !== 'active') throw refused('page_archived', 'The row is deleted')
  const { schema } = await databaseById(ctx, row.parent!)
  const prop = schema.properties.find((p) => p.id === input.property)
  if (!prop) throw notFound('Property')
  if (prop.type !== 'button' || !prop.button) throw invalid(`${prop.name} is not a button`, [prop.id])
  const spec = prop.button
  if (spec.confirm && input.confirmed !== true) throw new OpenBaseError(409, 'confirm', spec.confirm, ['confirmed'])
  const today = typeof input.today === 'string' && DATE.test(input.today) ? input.today : new Date().toISOString().slice(0, 10)
  const vars = await variablesOf(ctx, spec, schema, row, await rowValues(ctx, schema, row), today, input.answers ?? {})
  const set = Object.entries(spec.set ?? {}).filter(([id]) => schema.properties.some((p) => p.id === id.replace(/:end$/, '')))
  if (set.length) {
    await setCells(ctx, {
      row: row.id,
      values: Object.fromEntries(set.map(([id, v]) => {
        const target = schema.properties.find((p) => p.id === id)
        return [id, v === ME ? [ctx.user.id] : v === TODAY ? today : target && TEXTLIKE.has(target.type) && typeof v === 'string' ? fillIn(v, vars) : v]
      })),
    })
  }
  const press = typeof input.press === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(input.press) ? input.press : crypto.randomUUID()
  const done = await runSteps(ctx, spec.steps ?? [], { vars, today, record: row.id, title: row.title, label: prop.name, key: (i) => `button:${row.id}:${prop.id}:${press}:${i}`, values: () => rowValues(ctx, schema, row), source: async () => ({ schema, row: { id: row.id, title: row.title, values: await rowValues(ctx, schema, (await pageById(ctx, row.id)) ?? row) }, vars }) })
  const page = spec.page && (await pageById(ctx, spec.page))?.status === 'active' ? spec.page : null
  const fresh = (await pageById(ctx, row.id)) ?? row
  return { values: await rowValues(ctx, schema, fresh), url: spec.url ?? null, page, automation: spec.automation ?? null, ...done }
}
