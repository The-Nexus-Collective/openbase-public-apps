import { OpenBaseError } from '@openbase/app-sdk/server'
import { AI_MODEL, STATUS_GROUPS, type DatabaseProperty, type StatusGroup } from '../openbase.app'
import { archivePage, editPage, pageById, refused, type Ctx } from './engine'
import { addProperty, addRow, createDatabase, createView, databaseById, setDefaultTemplate, updateView } from './database'
import { setTemplate } from './templates'
import { spendAiCall } from './ai'
import { makeDatabase, makeRow, titleText, type Planned } from './notion'
import { BadArchive, parseCsv, textOf } from './archive'

export const SETUP_TYPES = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'person'] as const
export const SETUP_VIEWS = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline'] as const
type SetupType = (typeof SETUP_TYPES)[number]
type SetupViewType = (typeof SETUP_VIEWS)[number]
export type SetupProperty = { name: string; type: SetupType; options?: { label: string; group?: StatusGroup }[] }
export type SetupView = { name: string; type: SetupViewType; by?: string }
export type Setup = { properties: SetupProperty[]; views: SetupView[]; template?: { title: string; body: string } }

const PROPERTIES_MAX = 20
const VIEWS_MAX = 6
const OPTIONS_MAX = 20
const DESCRIPTION_MAX = 1_000
const CSV_ROWS = 200
const CSV_COLUMNS = 40

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function cleanSetup(raw: unknown): Setup {
  if (!isObject(raw)) throw invalid('A setup lists properties and views', ['setup'])
  const props = Array.isArray(raw.properties) ? raw.properties : []
  if (props.length > PROPERTIES_MAX) throw invalid(`A setup has up to ${PROPERTIES_MAX} properties`, ['setup'])
  const properties: SetupProperty[] = []
  for (const p of props) {
    if (!isObject(p)) continue
    const name = text(p.name, 100)
    const type = (SETUP_TYPES as readonly unknown[]).includes(p.type) ? (p.type as SetupType) : null
    if (!name || !type || properties.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue
    const options = (Array.isArray(p.options) ? p.options : [])
      .map((o) => (typeof o === 'string' ? { label: o } : isObject(o) ? { label: o.label, group: o.group } : null))
      .filter((o): o is { label: unknown; group?: unknown } => !!o)
      .map((o) => ({ label: text(o.label, 100), ...((STATUS_GROUPS as readonly unknown[]).includes(o.group) ? { group: o.group as StatusGroup } : {}) }))
      .filter((o) => o.label)
      .slice(0, OPTIONS_MAX)
    properties.push({ name, type, ...(options.length && (type === 'select' || type === 'multi' || type === 'status') ? { options } : {}) })
  }
  const views: SetupView[] = []
  for (const v of (Array.isArray(raw.views) ? raw.views : []).slice(0, VIEWS_MAX)) {
    if (!isObject(v)) continue
    const type = (SETUP_VIEWS as readonly unknown[]).includes(v.type) ? (v.type as SetupViewType) : null
    const name = text(v.name, 100)
    if (!type || !name) continue
    const by = text(v.by, 100)
    views.push({ name, type, ...(by ? { by } : {}) })
  }
  const tpl = isObject(raw.template) ? { title: text(raw.template.title, 300), body: text(raw.template.body, 20_000) } : null
  return { properties, views, ...(tpl?.title ? { template: tpl } : {}) }
}

function statusOptions(options: { label: string; group?: StatusGroup }[]): { label: string; group: StatusGroup }[] {
  if (options.every((o) => o.group)) return options as { label: string; group: StatusGroup }[]
  return options.map((o, i) => ({ label: o.label, group: o.group ?? (i === 0 ? 'todo' : i === options.length - 1 ? 'done' : 'progress') }))
}

export async function applySetup(ctx: Ctx, database: string, view: string, setup: Setup): Promise<void> {
  const made: DatabaseProperty[] = []
  for (const p of setup.properties) {
    const options = p.options?.length ? (p.type === 'status' ? statusOptions(p.options) : p.options.map((o) => ({ label: o.label }))) : undefined
    made.push(await addProperty(ctx, { database, name: p.name, type: p.type, ...(options ? { options } : {}) }))
  }
  const byName = (name: string | undefined, types: string[]) => made.find((p) => !!name && p.name.toLowerCase() === name.toLowerCase() && types.includes(p.type)) ?? made.find((p) => types.includes(p.type)) ?? null
  for (const [i, v] of setup.views.entries()) {
    const grouped = v.type === 'board' ? byName(v.by, ['status', 'select', 'person', 'checkbox']) : null
    const dated = v.type === 'calendar' || v.type === 'timeline' ? byName(v.by, ['date']) : null
    const fields = { name: v.name, type: v.type, ...(grouped ? { groupBy: grouped.id } : {}), ...(dated ? { dateBy: dated.id } : {}) }
    if (i === 0) await updateView(ctx, { view, ...fields })
    else await createView(ctx, { database, ...fields })
  }
  if (setup.template) {
    const row = await addRow(ctx, { database, title: setup.template.title, blank: true })
    const page = await pageById(ctx, row.id)
    if (!page) return
    const written = setup.template.body ? await editPage(ctx, page, { body: setup.template.body }) : page
    await setTemplate(ctx, written, true)
    await setDefaultTemplate(ctx, { database, template: row.id })
  }
}

export async function createWithSetup(ctx: Ctx, input: { parent: string; title: string; setup: unknown }): Promise<{ id: string; view: string }> {
  const setup = cleanSetup(input.setup)
  const made = await createDatabase(ctx, { parent: input.parent, title: input.title })
  try {
    await applySetup(ctx, made.id, made.view, setup)
  } catch (err) {
    const left = await pageById(ctx, made.id)
    if (left?.status === 'active') await archivePage(ctx, left).catch(() => null)
    throw err
  }
  return made
}

const PROPOSE_SYSTEM = `You design a database for a team workspace from what someone wants to build. Answer only with JSON, no prose, in this shape:
{"title": "...", "properties": [{"name": "...", "type": "text|number|date|select|multi|status|checkbox|url|email|phone|person", "options": ["..."]}], "views": [{"name": "...", "type": "table|board|list|gallery|calendar|timeline", "by": "property name"}]}
Use 3 to 8 properties that fit; options only for select, multi and status (status options go from not started to done). The first view is a table. A board names the status or select property it groups by, a calendar or timeline the date property. Write names in the language of the description. Do not add a title property: every row has a title.`

function jsonOf(answer: string): unknown {
  const start = answer.indexOf('{')
  const end = answer.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(answer.slice(start, end + 1))
  } catch {
    return null
  }
}

export async function proposeDatabase(ctx: Ctx, input: { description: string }): Promise<{ title: string; setup: Setup }> {
  const description = input.description.trim().slice(0, DESCRIPTION_MAX)
  if (!description) throw invalid('Describe what you want to build', ['description'])
  await spendAiCall(ctx)
  const answer = await ctx.ai.text({ model: AI_MODEL, system: PROPOSE_SYSTEM, prompt: `What to build:\n${description}`, maxTokens: 1_500 })
  const raw = jsonOf(answer.text)
  if (!isObject(raw)) throw refused('ai_unclear', 'The model gave no database; describe it in other words')
  const setup = cleanSetup(raw)
  if (!setup.properties.length) throw refused('ai_unclear', 'The model gave no properties; describe it in other words')
  if (!setup.views.length || setup.views[0]!.type !== 'table') setup.views.unshift({ name: 'Table', type: 'table' })
  return { title: text(raw.title, 300) || description.slice(0, 60), setup: { ...setup, views: setup.views.slice(0, VIEWS_MAX) } }
}

async function readCsv(ctx: Ctx, id: string): Promise<{ name: string; columns: string[]; body: string[][] }> {
  const file = await ctx.drive.file(id)
  const name = file.name
  const csv = textOf(file.bytes)
  let table: string[][]
  try {
    table = parseCsv(csv, { rows: CSV_ROWS + 1, columns: CSV_COLUMNS, cellChars: 2_000, lineChars: 200_000 })
  } catch (err) {
    if (err instanceof BadArchive) throw refused('csv_too_large', `${name} has more than ${CSV_ROWS} rows or ${CSV_COLUMNS} columns`)
    throw err
  }
  const [head, ...body] = table
  if (!head?.length || !head.some((c) => c.trim())) throw refused('empty_file', `${name} has no columns to bring in`)
  return { name, columns: head.map((c) => c.trim()), body }
}

export async function importCsv(ctx: Ctx, input: { parent: string; file: string }): Promise<{ id: string; rows: number }> {
  const { name, columns, body } = await readCsv(ctx, input.file)
  const rows: Planned[] = body.map((r, i) => ({ key: String(i), kind: 'row', title: titleText(r[0] ?? ''), parent: null, md: null, dir: '', values: Object.fromEntries(columns.map((c, j) => [c, r[j] ?? ''])) }))
  const title = titleText(name.replace(/\.csv$/i, '') || name)
  const id = await makeDatabase(ctx, { key: 'csv', kind: 'database', title, parent: null, md: null, dir: '', columns }, input.parent, rows)
  for (const row of rows) await makeRow(ctx, row, id)
  return { id, rows: rows.length }
}

export async function mergeCsv(ctx: Ctx, input: { database: string; file: string }): Promise<{ rows: number; matched: string[]; skipped: string[] }> {
  const { schema } = await databaseById(ctx, input.database)
  const { columns, body } = await readCsv(ctx, input.file)
  const named = (column: string) => schema.properties.find((p) => p.name.toLowerCase() === column.toLowerCase())
  const rest = columns.slice(1).filter((c) => c)
  const matched = rest.filter((c) => named(c))
  for (const r of body) {
    const values = Object.fromEntries(rest.flatMap((c) => {
      const p = named(c)
      return p ? [[p.name, r[columns.indexOf(c)] ?? '']] : []
    }))
    await makeRow(ctx, { key: '', kind: 'row', title: titleText(r[0] ?? ''), parent: null, md: null, dir: '', values }, input.database)
  }
  return { rows: body.length, matched, skipped: rest.filter((c) => !named(c)) }
}
