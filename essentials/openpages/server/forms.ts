import { OpenBaseError } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import type { FileRef } from '@openbase/app-sdk'
import { FORM_ACCESS, FORM_AUDIENCES, type DatabaseSchema, type FormAudience, type FormLook, type FormQuestion, type forms, type PropertyType } from '../openbase.app'
import { canWrite, notFound, refused, type Ctx } from './engine'
import { requireDesign } from './access'
import { addRow, databaseById } from './database'
import { mayPublish, republishSoon } from './publish'
import { shownQuestions } from '../shared/forms'
import { copyLanguage, scheduleCopy, scheduleCopyCheck } from './form-copy'

type FormRecord = RecordOf<typeof forms>
export type FormState = { id: string; title: string; description: string; questions: FormQuestion[]; audience: FormAudience; open: boolean; look: FormLook; cover: FileRef | null }
export type FilledForm = FormState & { writable: boolean }

export const FORM_TYPES: PropertyType[] = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'place', 'person', 'relation']
const MEMBERS_ONLY: PropertyType[] = ['person', 'relation']
const CHOOSING: PropertyType[] = ['select', 'multi', 'status']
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
  look: r.look ?? {},
  cover: r.cover ?? null,
})

const LABEL_MAX = 60
const DONE_MAX = 500

function cleanLook(raw: unknown): FormLook {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('look is an object', ['look'])
  const given = raw as Record<string, unknown>
  const out: FormLook = {}
  const text = (key: 'icon' | 'submitLabel' | 'doneText', max: number) => {
    const v = given[key]
    if (v === undefined || v === null || v === '') return
    if (typeof v !== 'string' || v.trim().length > max) throw invalid(`${key} is text of up to ${max} characters`, [key])
    if (v.trim()) out[key] = v.trim()
  }
  text('icon', 16)
  text('submitLabel', LABEL_MAX)
  text('doneText', DONE_MAX)
  if (given.anonymous === true) out.anonymous = true
  if (given.copy === true) out.copy = true
  if (given.access !== undefined && given.access !== null) {
    if (!(FORM_ACCESS as readonly unknown[]).includes(given.access)) throw invalid(`access is one of ${FORM_ACCESS.join(', ')}`, ['access'])
    if (given.access !== 'none') out.access = given.access as FormLook['access']
  }
  return out
}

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
    return p && FORM_TYPES.includes(p.type) ? [{ ...q, name: p.name, type: p.type, ...(p.options ? { options: p.options } : {}), ...(p.type === 'relation' ? { relation: p.relation ?? null } : {}) }] : []
  })
}

function cleanQuestions(schema: DatabaseSchema, raw: unknown): FormQuestion[] {
  if (!Array.isArray(raw) || raw.length > QUESTIONS_MAX) throw invalid(`A form asks up to ${QUESTIONS_MAX} questions`, ['questions'])
  const seen = new Set<string>()
  const out: FormQuestion[] = []
  for (const item of raw) {
    const q = (item && typeof item === 'object' ? item : {}) as { property?: unknown; required?: unknown; description?: unknown; display?: unknown; long?: unknown; max?: unknown; when?: unknown }
    if (typeof q.property !== 'string' || seen.has(q.property)) throw invalid('Each question asks for a property once', ['questions'])
    seen.add(q.property)
    const description = typeof q.description === 'string' ? q.description.trim().slice(0, 500) : ''
    const required = q.required === true
    const when = conditionOf(out, q.when)
    if (q.property === 'title') {
      out.push({ ...TITLE_QUESTION, required, description, ...(when ? { when } : {}) })
      continue
    }
    const p = schema.properties.find((x) => x.id === q.property)
    if (!p) throw notFound('Property')
    if (!FORM_TYPES.includes(p.type)) throw invalid(`${p.name} cannot be asked in a form`, [p.id])
    const extra = {
      ...(CHOOSING.includes(p.type) && (q.display === 'list' || q.display === 'dropdown') ? { display: q.display as 'list' | 'dropdown' } : {}),
      ...(p.type === 'text' && q.long === true ? { long: true } : {}),
      ...(p.type === 'multi' && typeof q.max === 'number' && Number.isInteger(q.max) && q.max >= 1 && q.max <= 50 ? { max: q.max } : {}),
      ...(p.type === 'relation' ? { relation: p.relation ?? null } : {}),
      ...(when ? { when } : {}),
    }
    out.push({ property: p.id, name: p.name, type: p.type, ...(p.options ? { options: p.options } : {}), required, description, ...extra })
  }
  return out
}

function conditionOf(before: FormQuestion[], raw: unknown): FormQuestion['when'] | null {
  if (raw === undefined || raw === null) return null
  const w = (typeof raw === 'object' ? raw : {}) as { property?: unknown; value?: unknown }
  const asked = before.find((b) => b.property === w.property)
  if (!asked || typeof w.value !== 'string' || !w.value) throw invalid('A question shows after an earlier question is answered with a value', ['questions'])
  if (asked.type === 'checkbox' ? w.value !== 'true' && w.value !== 'false' : CHOOSING.includes(asked.type) ? !(asked.options ?? []).some((o) => o.id === w.value) : true) throw invalid('A question shows after an option or a checkbox of an earlier question', ['questions'])
  return { property: asked.property, value: w.value }
}

type FormInput = { form: string; title?: string | null; description?: string | null; questions?: unknown; audience?: string | null; open?: boolean | null; look?: unknown; cover?: FileRef | null; clearCover?: boolean | null }

export async function setForm(ctx: Ctx, input: FormInput): Promise<FormState> {
  const r = await ctx.db.collection('forms').get(input.form)
  if (!r) throw notFound('Form')
  const { page, schema } = await databaseById(ctx, r.database)
  if (page.status !== 'active') throw refused('page_archived', 'The database is deleted')
  if (!(await canWrite(ctx, page.id))) throw new OpenBaseError(403, 'forbidden', 'You may not change this form')
  await requireDesign(ctx, page)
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
    if (input.audience === 'anyone' && r.audience !== 'anyone' && !(await mayPublish(ctx))) throw new OpenBaseError(403, 'forbidden', 'Only workspace admins open forms to anyone with the link here')
    patch.audience = input.audience as FormAudience
    patch.members = input.audience !== 'database'
    if (input.audience === 'anyone' && r.audience !== 'anyone') patch.opener = ctx.user.id
  }
  if (typeof input.open === 'boolean') patch.open = input.open
  if (input.look !== undefined && input.look !== null) {
    const look = cleanLook(input.look)
    if (!look.copy && r.look?.copyIssue) look.copyIssue = r.look.copyIssue
    patch.look = look
  }
  const look = patch.look ?? r.look ?? {}
  if (look.copy && !(patch.questions ?? r.questions)?.list.some((q) => q.type === 'email')) throw invalid('A copy of the answers goes to an email address the form asks for', ['look'])
  if (input.cover) patch.cover = input.cover
  if (input.clearCover) (patch as Record<string, unknown>).cover = null
  const saved = formState(await ctx.db.collection('forms').update(r.id, patch as never))
  if (patch.look?.copy) await scheduleCopyCheck(ctx, r.id)
  return saved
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
  const live = db ? liveQuestions(db.schema, state.questions) : state.questions
  return { ...state, questions: isVisitor(ctx) ? live.filter((q) => !MEMBERS_ONLY.includes(q.type)) : live, writable: !isVisitor(ctx) && !!db && (await canWrite(ctx, r.database)) }
}

const empty = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)

export function checkAnswers(all: FormQuestion[], raw: unknown): { title: string; values: Record<string, unknown> } {
  const given = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const known = new Set(all.map((q) => q.property))
  for (const key of Object.keys(given)) if (!known.has(key.replace(/:end$/, ''))) throw invalid('An answer is to a question the form does not ask', [key])
  const questions = shownQuestions(all, given)
  const asked = new Map(questions.map((q) => [q.property, q]))
  const answers = Object.fromEntries(Object.entries(given).filter(([key]) => asked.has(key.replace(/:end$/, ''))))
  const over = questions.filter((q) => q.max && Array.isArray(answers[q.property]) && (answers[q.property] as unknown[]).length > q.max).map((q) => q.property)
  if (over.length) throw invalid('An answer picks more options than its question allows', over)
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
  input: { form: string; answers: unknown; language?: string | null },
): Promise<Submitted> {
  const r = await readable(ctx, input.form)
  if (r.open === false) throw refused('form_closed', 'This form takes no more answers')
  const filled = await filledForm(ctx, r.id)
  const { title, values } = checkAnswers(filled.questions, input.answers)
  const name = title || r.title
  const copy = (row: string, language: unknown) => scheduleCopy(ctx, { form: r.id, look: filled.look, questions: filled.questions, values, row, language: copyLanguage(language) })
  if (isVisitor(ctx)) {
    await copy((await formRow(ctx, { database: r.database, title: name, values, by: null })).id, input.language)
    return { id: null, sent: true }
  }
  if (filled.writable && !filled.look.anonymous) {
    const made = await formRow(ctx, { database: r.database, title: name, values, by: ctx.user.id })
    await copy(made.id, (await ctx.people.get(ctx.user.id))?.locale)
    return { id: made.id, sent: true }
  }
  const answer = await ctx.db.collection('responses').insert({ form: r.id, person: ctx.user.id, title: name, answers: values })
  await ctx.timers.set({ trigger: 'automationDue', key: `formAnswer:${answer.id}`, at: new Date(), data: { response: answer.id } })
  return { id: null, sent: true }
}

const ANSWER_NOTICE: Record<string, (form: string) => string> = {
  en: (form) => `Your answer to ${form} is ready`,
  de: (form) => `Ihre Antwort auf ${form} ist bereit`,
  nb: (form) => `Svaret ditt på ${form} er klart`,
  pl: (form) => `Twoja odpowiedź na ${form} jest gotowa`,
}

async function grantAnswer(ctx: Ctx, row: string, person: string, access: NonNullable<FormLook['access']>, form: string): Promise<void> {
  const page = await ctx.db.collection('pages').get(row)
  if (!page) return
  const field = access === 'edit' ? 'contributors' : 'viewers'
  const now = page[field] ?? []
  if (!now.includes(person)) await ctx.db.collection('pages').update(row, { [field]: [...now, person] } as never)
  const title = (form || '…').slice(0, 150)
  await ctx.notify({
    to: [person],
    record: { collection: 'pages', id: row },
    title: ANSWER_NOTICE.en!(title),
    path: `/pages/${row}`,
    key: `formAnswer:${row}`,
    group: `page:${row}`,
    translations: Object.fromEntries(['de', 'nb', 'pl'].map((l) => [l, { title: ANSWER_NOTICE[l]!(title) }])),
  })
}

export async function rowFromResponse(ctx: Ctx, id: string): Promise<void> {
  const answer = await ctx.db.collection('responses').get(id)
  if (!answer) return
  const r = answer.form ? await ctx.db.collection('forms').get(answer.form) : null
  if (r && r.open !== false) {
    try {
      const look = r.look ?? {}
      const made = await formRow(ctx, { database: r.database, title: answer.title || r.title, values: answer.answers ?? {}, by: look.anonymous ? null : answer.person })
      if (!look.anonymous && look.access) await grantAnswer(ctx, made.id, answer.person, look.access, r.title)
      const questions = Array.isArray(r.questions?.list) ? r.questions.list : []
      await scheduleCopy(ctx, { form: r.id, look, questions, values: answer.answers ?? {}, row: made.id, language: copyLanguage((await ctx.people.get(answer.person))?.locale) })
    } catch (err) {
      if (!(err instanceof OpenBaseError) || err.status >= 500) throw err
    }
  }
  await ctx.db.collection('responses').delete(answer.id)
}
