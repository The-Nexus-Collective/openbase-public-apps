import { OpenBaseError } from '@openbase/app-sdk'
import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Item } from '../engine'
import { formats, quietly } from './hr'
import { conflict, forbidden, invalid, isHr, isPerson, listAll, notFound, type Ctx, type Rec } from './model'
import { again, refreshRun, requireStep, type StepRec } from './runs'

/**
 * The new hire's tax, insurance and bank data, handed to HR Payroll data as their own proposal (OPEN-245): a new hire,
 * often a guest before the start, opens neither Payroll data nor HR Core. Payroll data's `payroll-proposal@1` names
 * the fields the country keeps (`fields`) and takes what the person entered (`propose`); payroll of the legal entity
 * confirms it there. Onboarding calls both as the app, which a payroll admin named, so a person's own action only
 * leaves the values on a short-lived record and the app hands them over, then clears them. Without Payroll data, or
 * while it does not let Onboarding hand data in, the step stays a checkbox with a hint.
 */

/** The field kinds the step's form takes; the lists of children and insured family members are entered in Payroll data. */
const KINDS = ['text', 'enum', 'boolean', 'date', 'number'] as const

type Labels = Record<string, string>
export type FormField = { area: string; key: string; kind: string; required: boolean; check: string | null; maxLength: number | null; when?: { field: string; is: string[] }; labels: Labels; options: (Labels & { value: string })[] }
export type Form = { country: string | null; areas: { area: string; labels: Labels }[]; fields: FormField[] }
type Entry = Rec<'payrollEntries'>

/** Whether a step hands payroll data to HR Payroll data: a detail item that opens Payroll data (O4), as the packs' hand-over steps have. */
export const isPayrollStep = (step: { items?: unknown }) => ((step.items ?? []) as Item[]).some((i) => i.type === 'detail' && i.target === 'payroll-data')

const isText = (v: unknown): v is string => typeof v === 'string'

/** Payroll data's form, kept to what the step's form takes; null when Payroll data is not there or does not let Onboarding in. */
function formOf(result: Record<string, unknown>): Form | null {
  if (!Array.isArray(result.fields) || !Array.isArray(result.areas)) return null
  const fields = (result.fields as Record<string, unknown>[])
    .filter((x) => isText(x.area) && isText(x.key) && isText(x.kind) && (KINDS as readonly string[]).includes(x.kind))
    .map((x): FormField => ({
      area: x.area as string,
      key: x.key as string,
      kind: x.kind as string,
      required: x.required === true,
      check: isText(x.check) ? x.check : null,
      maxLength: typeof x.maxLength === 'number' ? x.maxLength : null,
      ...(x.when && typeof x.when === 'object' ? { when: x.when as FormField['when'] } : {}),
      labels: (x.labels ?? {}) as Labels,
      options: Array.isArray(x.options) ? (x.options as FormField['options']) : [],
    }))
  const used = new Set(fields.map((x) => x.area))
  const areas = (result.areas as { area?: unknown; labels?: unknown }[]).filter((a) => isText(a.area) && used.has(a.area)).map((a) => ({ area: a.area as string, labels: (a.labels ?? {}) as Labels }))
  return fields.length ? { country: isText(result.country) ? result.country : null, areas, fields } : null
}

/**
 * As the app: asks Payroll data for the form of the step's employment and keeps it on the step's record, or notes that
 * Payroll data is not available. Run when the step is made and every night while it is not available.
 */
export async function preparePayrollForm(ctx: Ctx, step: StepRec): Promise<Entry | null> {
  if (!isPayrollStep(step) || step.state !== 'open') return null
  const run = await ctx.db.collection('runs').get(step.run)
  if (!run || run.state !== 'open') return null
  const res = await quietly(() => formats(ctx).call('payroll-proposal@1', 'fields', { employment: run.employment }), { status: 'none' as const })
  const form = res.status === 'ok' ? formOf(res.result) : null
  const [had] = await ctx.db.collection('payrollEntries').list({ where: { step: step.id }, limit: 1 })
  const data = { form: form ?? null, state: form ? (had?.state === 'sent' ? 'sent' : 'form') : 'unavailable', person: run.person ?? null } as const
  if (had) return had.state === 'sending' ? had : ctx.db.collection('payrollEntries').update(had.id, data, { expectedVersion: had.version })
  return ctx.db.collection('payrollEntries').insert({ step: step.id, run: run.id, employment: run.employment, ...data })
}

/** As the app: the record follows the run's person, e.g. the guest HR invited after the step was made, who then enters the data. */
export async function followPayrollPerson(ctx: Ctx, step: StepRec): Promise<void> {
  if (!isPayrollStep(step)) return
  const [entry] = await ctx.db.collection('payrollEntries').list({ where: { step: step.id }, limit: 1 })
  if (!entry) return
  const run = await ctx.db.collection('runs').get(step.run)
  const person = run?.person ?? null
  if ((entry.person ?? null) !== person) await ctx.db.collection('payrollEntries').update(entry.id, { person }, { expectedVersion: entry.version })
}

/** The values one area of the form takes, checked against the form: known keys, their kind, the options, the required ones that apply. */
export function checkValues(form: Form, values: unknown): { changes: Record<string, Record<string, string | number | boolean>>; issues: string[] } {
  const issues: string[] = []
  const changes: Record<string, Record<string, string | number | boolean>> = {}
  if (!values || typeof values !== 'object' || Array.isArray(values)) return { changes, issues: ['values: { [area]: { [field]: value } }'] }
  for (const [area, given] of Object.entries(values as Record<string, unknown>)) {
    if (!form.areas.some((a) => a.area === area)) {
      issues.push(`values.${area}: not an area the form takes`)
      continue
    }
    if (!given || typeof given !== 'object' || Array.isArray(given)) {
      issues.push(`values.${area}: { [field]: value }`)
      continue
    }
    const out: Record<string, string | number | boolean> = {}
    for (const [key, raw] of Object.entries(given as Record<string, unknown>)) {
      const field = form.fields.find((x) => x.area === area && x.key === key)
      if (!field) issues.push(`values.${area}.${key}: not a field of the form`)
      else if (raw === null || raw === '') continue
      else if (field.kind === 'boolean' ? typeof raw !== 'boolean' : field.kind === 'number' ? typeof raw !== 'number' || !Number.isFinite(raw) : typeof raw !== 'string') issues.push(`values.${area}.${key}: a ${field.kind}`)
      else if (typeof raw === 'string' && raw.length > Math.min(field.maxLength ?? 300, 300)) issues.push(`values.${area}.${key}: at most ${Math.min(field.maxLength ?? 300, 300)} characters`)
      else if (field.kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(raw as string)) issues.push(`values.${area}.${key}: a day YYYY-MM-DD`)
      else if (field.kind === 'enum' && !field.options.some((o) => o.value === raw)) issues.push(`values.${area}.${key}: one of ${field.options.map((o) => o.value).join(', ')}`)
      else out[key] = typeof raw === 'string' ? raw.trim() : (raw as number | boolean)
    }
    if (!Object.keys(out).length) continue
    const applies = (x: FormField) => !x.when || x.when.is.includes(String(out[x.when.field] ?? ''))
    for (const x of form.fields.filter((y) => y.area === area && y.required && applies(y))) if (!(x.key in out)) issues.push(`values.${area}.${x.key}: required`)
    changes[area] = out
  }
  if (!issues.length && !Object.keys(changes).length) issues.push('values: at least one field')
  return { changes, issues }
}

/** What the step's form shows: the form, its state, the proposals handed in and why Payroll data refused; never the values. */
function entryView(e: Entry | null) {
  return { state: e?.state ?? 'unavailable', form: (e?.form ?? null) as Form | null, proposals: (e?.proposals ?? []) as { area: string; id: string; state: string }[], problem: e?.problem ?? null }
}

export const payrollForm = defineAction(
  app,
  {
    title: 'Payroll data form of a step',
    description:
      'For a step that hands payroll data to HR Payroll data (OPEN-245): the fields the person enters, as Payroll data keeps them for the country (tax, insurance, bank), whether the caller is the new hire who enters them, the state (form, sending, sent, refused, unavailable; none for any other step), the proposals handed in and why Payroll data refused. Never the values. The step’s people and HR (onboarding).',
    effect: 'read',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { state: f.string({ required: true }), mine: f.boolean({ required: true }), form: f.json(), proposals: f.json({ required: true }), problem: f.string() },
  },
  async (input, ctx) => {
    const { step, run } = await requireStep(ctx, input.step)
    if (!isPayrollStep(step)) return { state: 'none', mine: false, form: null, proposals: [], problem: null }
    const [entry] = await ctx.db.collection('payrollEntries').list({ where: { step: step.id }, limit: 1 })
    return { ...entryView(entry ?? null), mine: isPerson(ctx) && !!run?.person && run.person === ctx.user.id }
  },
)

export const handInPayrollData = defineAction(
  app,
  {
    title: 'Hand in my payroll data',
    description:
      'The new hire, also as a guest before the start, enters their tax, insurance and bank data in the step (OPEN-245): `values` by area and field as `payrollForm` names them. Onboarding hands them to HR Payroll data as the person’s own proposal, which payroll confirms there; the values are kept only until then. Once Payroll data took them the step is done; when it refuses (e.g. a tax ID with a wrong check digit) the step says why and the person enters them again. Only the new hire.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), values: f.json({ required: true, label: 'Values', description: '{ [area]: { [field]: value } }, e.g. { "tax": { "taxId": "86095742719" }, "bank": { "iban": "DE89 3704 0044 0532 0130 00" } }.' }) },
    output: { state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const { step, run } = await requireStep(ctx, input.step)
    if (!isPayrollStep(step)) throw invalid('step: a step that hands payroll data to HR Payroll data')
    if (!run || !isPerson(ctx) || run.person !== ctx.user.id) throw forbidden('Only the new hire hands in their own payroll data')
    if (step.state !== 'open' || run.state !== 'open') throw conflict('The step is done or skipped')
    const [entry] = await ctx.db.collection('payrollEntries').list({ where: { step: step.id }, limit: 1 })
    const form = (entry?.form ?? null) as Form | null
    if (!entry || !form || entry.state === 'unavailable') throw conflict('HR Payroll data does not take payroll data from Onboarding yet')
    if (entry.state === 'sending') throw conflict('The payroll data is being handed in')
    const { changes, issues } = checkValues(form, input.values)
    if (issues.length) throw invalid('The payroll data is incomplete', issues)
    const saved = await ctx.db.collection('payrollEntries').update(entry.id, { pending: changes, state: 'sending', problem: null }, { expectedVersion: entry.version })
    return { state: saved.state }
  },
)

/** Payroll data's refusal in words the person may see: its message, never a stack or an internal id. */
const refusalOf = (err: unknown) => (err instanceof OpenBaseError ? [err.message, ...(err.issues ?? [])].join(' · ') : 'HR Payroll data did not take the data').slice(0, 1000)

/**
 * As the app: hands what the person entered to Payroll data, one proposal per area, then clears the values. All taken:
 * the step is done by the person. Refused: the step keeps why, and areas already taken are not handed in again.
 */
export async function handOverPayroll(ctx: Ctx, entry: Entry): Promise<void> {
  if (entry.state !== 'sending') return
  const pending = (entry.pending ?? {}) as Record<string, Record<string, unknown>>
  const run = await ctx.db.collection('runs').get(entry.run)
  const step = await ctx.db.collection('steps').get(entry.step)
  const proposals = [...((entry.proposals ?? []) as { area: string; id: string; state: string }[])]
  let problem: string | null = null
  if (!run?.person || !step || step.state !== 'open') problem = 'The step is closed'
  else {
    const who = await quietly(() => ctx.people.get(run.person as string), null)
    for (const [area, changes] of Object.entries(pending)) {
      try {
        const res = await formats(ctx).call('payroll-proposal@1', 'propose', { employment: entry.employment, person: run.person, area, changes, language: who?.locale ?? 'en' }, { idempotencyKey: `payroll:${entry.id}:${entry.version}:${area}` })
        if (res.status !== 'ok' || !isText(res.result.id)) throw new OpenBaseError(409, 'conflict', 'HR Payroll data is not available')
        proposals.push({ area, id: res.result.id, state: isText(res.result.state) ? res.result.state : 'open' })
      } catch (err) {
        problem = refusalOf(err)
        break
      }
    }
  }
  const fresh = await ctx.db.collection('payrollEntries').get(entry.id)
  if (!fresh) return
  await ctx.db.collection('payrollEntries').update(fresh.id, { pending: null, state: problem ? 'refused' : 'sent', proposals, problem }, { expectedVersion: fresh.version })
  if (problem || !step || !run?.person) return
  await again(async () => {
    const s = await ctx.db.collection('steps').get(step.id)
    if (s?.state !== 'open') return
    const answers = Object.fromEntries(((s.items ?? []) as Item[]).filter((i) => i.type === 'detail' && i.target === 'payroll-data').map((i) => [i.key, true]))
    await ctx.db.collection('steps').update(s.id, { state: 'done', answers: { ...((s.answers ?? {}) as Record<string, unknown>), ...answers }, doneBy: run.person, doneAt: new Date().toISOString() }, { expectedVersion: s.version })
  })
  await refreshRun(ctx, run.id)
}

export const onPayrollEntry = defineTrigger(app, { on: { collection: 'payrollEntries', event: 'updated' }, as: 'app', description: 'Hands the payroll data a new hire entered to HR Payroll data as their proposal' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const entry = await ctx.db.collection('payrollEntries').get(event.recordId)
  if (entry) await handOverPayroll(ctx, entry)
})

/** Every night: open payroll steps whose form Payroll data did not give yet ask again, e.g. after a payroll admin let Onboarding in. */
export async function preparePayrollForms(ctx: Ctx, steps: readonly StepRec[]): Promise<void> {
  const unavailable = new Set((await listAll(ctx, 'payrollEntries', { state: 'unavailable' })).map((e) => e.step))
  for (const s of steps) if (isPayrollStep(s) && s.state === 'open' && unavailable.has(s.id)) await preparePayrollForm(ctx, s)
}

/**
 * HR asks Payroll data again for a step's form, e.g. right after a payroll admin let Onboarding hand in payroll data.
 * Payroll data answers the app, not HR, so a timer asks as the app at once.
 */
export const refreshPayrollForm = defineAction(
  app,
  {
    title: 'Ask HR Payroll data again',
    description: 'Asks HR Payroll data again, as HR Onboarding, for the payroll data form of a step (OPEN-245), e.g. after a payroll admin let HR Onboarding hand in payroll data. The night asks again on its own. HR (onboarding) only.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { step: f.string({ required: true }) },
  },
  async (input, ctx) => {
    if (!(await isHr(ctx))) throw forbidden('Only HR for onboarding asks again')
    const step = await ctx.db.collection('steps').get(input.step)
    if (!step || !isPayrollStep(step)) throw notFound('Step')
    await ctx.timers.set({ trigger: 'payrollTimer', key: `payroll:${step.id}`, at: new Date().toISOString(), data: { step: step.id } })
    return { step: step.id }
  },
)

export const payrollTimer = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Asks HR Payroll data again for the payroll data form of a step' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const { step: id } = (event.data ?? {}) as { step?: unknown }
  const step = typeof id === 'string' ? await ctx.db.collection('steps').get(id) : null
  if (step) await preparePayrollForm(ctx, step)
})
