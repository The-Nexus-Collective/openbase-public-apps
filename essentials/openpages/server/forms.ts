import { OpenBaseError } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import { FORM_AUDIENCES, type DatabaseSchema, type FormAudience, type FormQuestion, type forms, type PropertyType } from '../openbase.app'
import { canWrite, notFound, refused, type Ctx } from './engine'
import { addRow, databaseById } from './database'
import { republishSoon } from './publish'

type FormRecord = RecordOf<typeof forms>
export type FormState = { id: string; title: string; description: string; questions: FormQuestion[]; audience: FormAudience; open: boolean }
export type FilledForm = FormState & { writable: boolean }

export const FORM_TYPES: PropertyType[] = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'place']
const QUESTIONS_MAX = 30
const TITLE_QUESTION: FormQuestion = { property: 'title', name: '', type: 'text', required: true, description: '' }

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const isVisitor = (ctx: Ctx) => ctx.user.role === 'visitor'

export const formState = (r: FormRecord): FormState => ({
  id: r.id,
  title: r.title,
  description: r.description ?? '',
  questions: Array.isArray(r.questions?.list) ? r.questions.list : [],
  audience: r.audience,
  open: r.open !== false,
})

export async function formOfView(ctx: Ctx, view: string): Promise<FormState | null> {
  const [r] = await ctx.db.collection('forms').list({ where: { view }, limit: 1 })
  return r ? formState(r) : null
}

export async function ensureForm(ctx: Ctx, view: { id: string; database: string }, title: string): Promise<void> {
  if (await formOfView(ctx, view.id)) return
  await ctx.db.collection('forms').insert({ view: view.id, database: view.database, title: title.slice(0, 200) || 'Form', description: '', questions: { list: [TITLE_QUESTION] }, audience: 'database', members: false, open: true })
}

export async function dropForm(ctx: Ctx, view: string): Promise<void> {
  for (const r of await ctx.db.collection('forms').list({ where: { view }, limit: 10 })) await ctx.db.collection('forms').delete(r.id)
}

function liveQuestions(schema: DatabaseSchema, questions: FormQuestion[]): FormQuestion[] {
  return questions.flatMap((q) => {
    if (q.property === 'title') return [{ ...q, name: '', type: 'text' as const }]
    const p = schema.properties.find((x) => x.id === q.property)
    return p && FORM_TYPES.includes(p.type) ? [{ ...q, name: p.name, type: p.type, ...(p.options ? { options: p.options } : {}) }] : []
  })
}

function cleanQuestions(schema: DatabaseSchema, raw: unknown): FormQuestion[] {
  if (!Array.isArray(raw) || raw.length > QUESTIONS_MAX) throw invalid(`A form asks up to ${QUESTIONS_MAX} questions`, ['questions'])
  const seen = new Set<string>()
  const out: FormQuestion[] = []
  for (const item of raw) {
    const q = (item && typeof item === 'object' ? item : {}) as { property?: unknown; required?: unknown; description?: unknown }
    if (typeof q.property !== 'string' || seen.has(q.property)) throw invalid('Each question asks for a property once', ['questions'])
    seen.add(q.property)
    const description = typeof q.description === 'string' ? q.description.trim().slice(0, 500) : ''
    const required = q.required === true
    if (q.property === 'title') {
      out.push({ ...TITLE_QUESTION, required, description })
      continue
    }
    const p = schema.properties.find((x) => x.id === q.property)
    if (!p) throw notFound('Property')
    if (!FORM_TYPES.includes(p.type)) throw invalid(`${p.name} cannot be asked in a form`, [p.id])
    out.push({ property: p.id, name: p.name, type: p.type, ...(p.options ? { options: p.options } : {}), required, description })
  }
  return out
}

type FormInput = { form: string; title?: string | null; description?: string | null; questions?: unknown; audience?: string | null; open?: boolean | null }

export async function setForm(ctx: Ctx, input: FormInput): Promise<FormState> {
  const r = await ctx.db.collection('forms').get(input.form)
  if (!r) throw notFound('Form')
  const { page, schema } = await databaseById(ctx, r.database)
  if (page.status !== 'active') throw refused('page_archived', 'The database is deleted')
  if (!(await canWrite(ctx, page.id))) throw new OpenBaseError(403, 'forbidden', 'You may not change this form')
  if (page.locked) throw refused('locked', 'The database is locked')
  const patch: Partial<FormRecord> = {}
  if (input.title !== undefined && input.title !== null) {
    if (!input.title.trim()) throw invalid('The form needs a title', ['title'])
    patch.title = input.title.trim().slice(0, 200)
  }
  if (input.description !== undefined && input.description !== null) patch.description = input.description.slice(0, 2_000)
  if (input.questions !== undefined && input.questions !== null) patch.questions = { list: cleanQuestions(schema, input.questions) }
  if (input.audience) {
    if (!(FORM_AUDIENCES as readonly string[]).includes(input.audience)) throw invalid('A form is for readers of the database, the workspace or anyone with the link', ['audience'])
    patch.audience = input.audience as FormAudience
    patch.members = input.audience !== 'database'
  }
  if (typeof input.open === 'boolean') patch.open = input.open
  return formState(await ctx.db.collection('forms').update(r.id, patch as never))
}

async function readable(ctx: Ctx, id: string): Promise<FormRecord> {
  const r = await ctx.db.collection('forms').get(id)
  if (!r || (isVisitor(ctx) && r.audience !== 'anyone')) throw notFound('Form')
  return r
}

export async function filledForm(ctx: Ctx, id: string): Promise<FilledForm> {
  const r = await readable(ctx, id)
  const db = await databaseById(ctx, r.database).catch(() => null)
  if (db && db.page.status !== 'active') throw notFound('Form')
  const state = formState(r)
  return { ...state, questions: db ? liveQuestions(db.schema, state.questions) : state.questions, writable: !isVisitor(ctx) && !!db && (await canWrite(ctx, r.database)) }
}

const empty = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)

export function checkAnswers(questions: FormQuestion[], raw: unknown): { title: string; values: Record<string, unknown> } {
  const answers = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const asked = new Map(questions.map((q) => [q.property, q]))
  for (const key of Object.keys(answers)) if (!asked.has(key.replace(/:end$/, ''))) throw invalid('An answer is to a question the form does not ask', [key])
  const missing = questions.filter((q) => q.required && empty(answers[q.property])).map((q) => q.property)
  if (missing.length) throw invalid('Answer every required question', missing)
  const title = typeof answers.title === 'string' ? answers.title.trim().slice(0, 300) : ''
  const values = Object.fromEntries(Object.entries(answers).filter(([k, v]) => k !== 'title' && !empty(v)))
  return { title, values }
}

export type Submitted = { id: string | null; sent: true }

async function formRow(ctx: Ctx, input: { database: string; title: string; values: Record<string, unknown>; by: string | null }): Promise<{ id: string }> {
  const made = await addRow(ctx, { database: input.database, title: input.title, values: input.values, blank: true })
  if (input.by && input.by !== ctx.user.id) {
    const [cell] = await ctx.db.collection('cells').list({ where: { page: made.id }, limit: 1 })
    if (cell) await ctx.db.collection('cells').update(cell.id, { editedBy: input.by })
  }
  await republishSoon(ctx, input.database)
  return made
}

export async function submitForm(
  ctx: Ctx,
  input: { form: string; answers: unknown },
): Promise<Submitted> {
  const r = await readable(ctx, input.form)
  if (r.open === false) throw refused('form_closed', 'This form takes no more answers')
  const filled = await filledForm(ctx, r.id)
  const { title, values } = checkAnswers(filled.questions, input.answers)
  const name = title || r.title
  if (isVisitor(ctx)) {
    await formRow(ctx, { database: r.database, title: name, values, by: null })
    return { id: null, sent: true }
  }
  if (filled.writable) return { id: (await formRow(ctx, { database: r.database, title: name, values, by: ctx.user.id })).id, sent: true }
  const answer = await ctx.db.collection('responses').insert({ form: r.id, person: ctx.user.id, title: name, answers: values })
  await ctx.timers.set({ trigger: 'automationDue', key: `formAnswer:${answer.id}`, at: new Date(), data: { response: answer.id } })
  return { id: null, sent: true }
}

export async function rowFromResponse(ctx: Ctx, id: string): Promise<void> {
  const answer = await ctx.db.collection('responses').get(id)
  if (!answer) return
  const r = answer.form ? await ctx.db.collection('forms').get(answer.form) : null
  if (r && r.open !== false) {
    try {
      await formRow(ctx, { database: r.database, title: answer.title || r.title, values: answer.answers ?? {}, by: answer.person })
    } catch (err) {
      if (!(err instanceof OpenBaseError) || err.status >= 500) throw err
    }
  }
  await ctx.db.collection('responses').delete(answer.id)
}
