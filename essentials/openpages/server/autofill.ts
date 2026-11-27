import { OpenBaseError } from '@openbase/app-sdk/server'
import { AI_MODEL, type DatabaseProperty, type DatabaseSchema } from '../openbase.app'
import { isConflict, notFound, pageById, type Ctx, type PageState } from './engine'
import { AI_TYPES, changeableDatabase, databaseById, previewText, rowValues, setCells, unslotted } from './database'
import { slotsOfProperty } from '../shared/property-access'
import { isComputed } from './computed'
import { plain, spendAiCall } from './ai'

const BODY_MAX = 8_000
const ANSWER_MAX = 2_000
const FILL_BATCH = 10
const CANDIDATES = 50
const AUTO_DELAY_MS = 90_000

export const aiFilled = (p: DatabaseProperty): boolean => !!p.ai && AI_TYPES.includes(p.type)

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function systemFor(prop: DatabaseProperty): string {
  const labels = (prop.options ?? []).map((o) => o.label).join(' | ')
  const answer =
    prop.type === 'select'
      ? `Answer with exactly one of these options and nothing else, or with nothing when none fits: ${labels}`
      : prop.type === 'multi'
        ? `Answer with the options that fit, separated by " | ", and nothing else, or with nothing when none fits: ${labels}`
        : 'Answer only with the value as plain text, without a preface or a closing remark, in at most a few sentences.'
  return `You fill in the property "${prop.name}" of a row of a database in a team workspace, from the row's title, its other properties and its page. The people who set the property up asked for this: ${prop.ai?.instruction ?? ''}\n${answer}`
}

const bare = (text: string) => text.trim().replace(/^["'“”]+|["'“”.]+$/g, '').trim()

function valueFrom(prop: DatabaseProperty, answer: string): unknown {
  const options = prop.options ?? []
  const pick = (label: string) => options.find((o) => o.label.toLowerCase() === bare(label).toLowerCase())?.id ?? null
  if (prop.type === 'select') return pick(answer)
  if (prop.type === 'multi') return [...new Set(answer.split(/[|,\n]/).map(pick).filter((id): id is string => !!id))]
  const text = answer.trim().replace(/^["“]+([^"“”]*)["”]+$/, '$1').trim().slice(0, ANSWER_MAX)
  return text || null
}

async function inputOf(ctx: Ctx, schema: DatabaseSchema, prop: DatabaseProperty, row: PageState): Promise<string> {
  const values = await rowValues(ctx, schema, row)
  const { policies } = await databaseById(ctx, row.parent!)
  const read = schema.properties.filter((p) => p.id !== prop.id && !aiFilled(p) && !isComputed(p) && !unslotted(p) && p.type !== 'relation' && !slotsOfProperty(p).some((s) => policies[s]))
  const people = [...new Set(read.filter((p) => p.type === 'person').flatMap((p) => (Array.isArray(values[p.id]) ? (values[p.id] as string[]) : [])))]
  const names = new Map((people.length ? await ctx.people.list({ ids: people }) : []).map((p) => [p.id, p.name]))
  const lines = read.map((p) => {
    const text = previewText(p, values[p.id] ?? null, {}, names)
    return text ? `${p.name}: ${text}` : ''
  })
  const body = plain(row.body).trim().slice(0, BODY_MAX)
  return [`Title: ${row.title}`, ...lines, body ? `Page:\n${body}` : ''].filter(Boolean).join('\n')
}

async function keepInput(ctx: Ctx, row: PageState, prop: DatabaseProperty, input: string): Promise<void> {
  const col = ctx.db.collection('aiFills')
  const find = async () => (await col.list({ where: { page: row.id, property: prop.id }, limit: 1 }))[0] ?? null
  const held = await find()
  if (held) {
    await col.update(held.id, { input })
    return
  }
  try {
    await col.insert({ page: row.id, database: row.parent!, property: prop.id, input })
  } catch (err) {
    const raced = isConflict(err) ? await find() : null
    if (!raced) throw err
    await col.update(raced.id, { input })
  }
}

async function fillOne(ctx: Ctx, schema: DatabaseSchema, prop: DatabaseProperty, rowId: string, charge: string, force: boolean): Promise<boolean> {
  const row = await pageById(ctx, rowId)
  if (!row || row.kind !== 'row' || row.status !== 'active') return false
  const input = await inputOf(ctx, schema, prop, row)
  const fingerprint = await digest([prop.type, prop.ai?.instruction ?? '', (prop.options ?? []).map((o) => o.id).join(','), input].join('\n'))
  if (!force) {
    const [held] = await ctx.db.collection('aiFills').list({ where: { page: row.id, property: prop.id }, limit: 1 })
    if (held?.input === fingerprint) return false
  }
  await spendAiCall(ctx, charge)
  const answer = await ctx.ai.text({ model: AI_MODEL, system: systemFor(prop), prompt: input, maxTokens: 800 })
  await setCells(ctx, { row: row.id, values: { [prop.id]: valueFrom(prop, answer.text) } })
  await keepInput(ctx, row, prop, fingerprint)
  return true
}

function aiProperty(schema: DatabaseSchema, id: string): DatabaseProperty {
  const prop = schema.properties.find((p) => p.id === id)
  if (!prop) throw notFound('Property')
  if (!aiFilled(prop)) throw invalid(`${prop.name} is not filled by AI`, [prop.id])
  return prop
}

export async function fillWithAi(ctx: Ctx, input: { database: string; property: string; row?: string | null }): Promise<{ filled: number; more: boolean }> {
  const { page: db, schema } = await changeableDatabase(ctx, input.database, true)
  const prop = aiProperty(schema, input.property)
  if (input.row) {
    const row = await pageById(ctx, input.row)
    if (!row || row.kind !== 'row' || row.parent !== db.id) throw notFound('Row')
    return { filled: (await fillOne(ctx, schema, prop, row.id, ctx.user.id, true)) ? 1 : 0, more: false }
  }
  const empty = await ctx.db.collection('cells').list({ where: { database: db.id, status: 'active', template: null, [prop.slot]: { empty: true } } as never, orderBy: { field: 'position', direction: 'asc' }, limit: CANDIDATES + 1 })
  let filled = 0
  let tried = 0
  for (const cell of empty.slice(0, CANDIDATES)) {
    if (filled >= FILL_BATCH) break
    tried += 1
    if (await fillOne(ctx, schema, prop, cell.page, ctx.user.id, false)) filled += 1
  }
  return { filled, more: empty.length > tried }
}

export async function fillLater(ctx: Ctx, row: string, by: string, database?: string): Promise<void> {
  const [page, held] = await Promise.all([pageById(ctx, row), database ? databaseById(ctx, database).catch(() => null) : null])
  if (!page || page.kind !== 'row' || !page.parent) return
  const { schema } = held && held.page.id === page.parent ? held : await databaseById(ctx, page.parent)
  if (!schema.properties.some((p) => aiFilled(p) && p.ai?.auto)) return
  await ctx.timers.set({ trigger: 'aiFill', key: `aiFill:${row}`, at: new Date(Date.now() + AUTO_DELAY_MS), data: { row, by } })
}

export async function fillAuto(ctx: Ctx, work: { row: string; by: string }): Promise<number> {
  const row = await pageById(ctx, work.row)
  if (!row || row.kind !== 'row' || !row.parent || row.status !== 'active') return 0
  const { page: db, schema } = await databaseById(ctx, row.parent)
  if (db.status !== 'active' || db.locked || row.locked) return 0
  let filled = 0
  for (const prop of schema.properties.filter((p) => aiFilled(p) && p.ai?.auto)) {
    try {
      if (await fillOne(ctx, schema, prop, row.id, work.by, false)) filled += 1
    } catch (err) {
      if (err instanceof OpenBaseError && err.issues?.includes('ai_limit')) return filled
      throw err
    }
  }
  return filled
}
