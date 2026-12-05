import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, addMonths, DEFAULT_REMINDERS, type Item, type RunStep, type Texts } from '../engine'
import type { LegalStep, OnboardingPack } from '../rules/onboarding'
import { LEGAL_STEPS, onboardingPackFor } from '../rules/registry'
import { employmentOf, hireOf } from './hr'
import { listAll, type Ctx } from './model'
import { libraryStepOf, stepByCode } from './packs'
import { peopleOf, readersOf, refreshRun, stepsOf, today, writeStep, type RunRec, type StepRec } from './runs'

/** A repeated step joins the person's runs this many days before it is due, so reminders reach them in time. */
const AHEAD_DAYS = 30
/** Timers reach at most 400 days ahead; a repeat further out sets its timer again when this one runs. */
const TIMER_REACH_DAYS = 390

/** The pack's offset of a step on a day: the days after a change (OD3), the months between repeats. */
const offsetOf = (pack: OnboardingPack, def: LegalStep, on: string) => {
  const d = pack.deadlineOf(def, on)
  return 'offset' in d ? d.offset : 0
}

const REPEATS = LEGAL_STEPS.filter((s) => s.added === 'repeat')
// A timer key allows letters, digits and _:./- only; a contract ref carries other signs.
export const repeatKey = (employment: string, code: string) => `repeat:${employment.replace(/[^A-Za-z0-9_./-]/g, '_')}:${code}`

/**
 * Adds a pack's step the app adds itself (O10: OD3, the repeats) to an open run, due on `due`: as the library has it
 * once HR added the pack, else as the pack names it. Nothing when the run already has it open or for that day.
 */
export async function addPackStep(ctx: Ctx, run: RunRec, def: LegalStep, due: string): Promise<StepRec | null> {
  if (run.state !== 'open') return null
  const steps = await stepsOf(ctx, run.id)
  const key = `${def.code.replace(/\./g, '-')}-${due}`
  if (steps.some((s) => s.key === key || (s.legal === def.code && s.state === 'open'))) return null
  const [lib] = await ctx.db.collection('library').list({ where: { legal: def.code, archived: false }, limit: 1 })
  const data = lib ? { name: lib.name as Texts, items: (lib.items ?? []) as Item[] } : libraryStepOf(def)
  const step: RunStep = { key, step: lib?.id ?? '', kind: 'legal', name: data.name, items: data.items, legal: def.code, responsible: [...def.responsible], deadline: { fixed: due }, due, state: 'open', reason: null }
  const made = await writeStep(ctx, run, step, Math.max(-1, ...steps.map((s) => s.position ?? 0)) + 1, await peopleOf(ctx, run))
  await refreshRun(ctx, run.id)
  return made
}

/**
 * HR Core changed an item of the statement of terms (OD3): once the statement was handed over, the run gets a step to
 * hand over the change in the same form, due the day it is recorded. A run started before the fingerprint was kept
 * sees no change the first time.
 */
export async function followTerms(ctx: Ctx, runId: string, before: string | null | undefined): Promise<void> {
  const run = await ctx.db.collection('runs').get(runId)
  if (!run || run.state !== 'open' || !before || !run.terms || before === run.terms) return
  const pack = onboardingPackFor(run.country)
  const steps = await stepsOf(ctx, run.id)
  for (const def of pack.steps.filter((s) => s.added === 'termsChanged')) {
    if (!steps.some((s) => s.state === 'done' && s.legal && def.onceDone?.includes(s.legal))) continue
    const on = today()
    await addPackStep(ctx, run, def, addDays(on, offsetOf(pack, def, on)))
  }
}

async function setRepeat(ctx: Ctx, employment: string, code: string, due: string): Promise<void> {
  const at = addDays(due, -AHEAD_DAYS) < addDays(today(), TIMER_REACH_DAYS) ? addDays(due, -AHEAD_DAYS) : addDays(today(), TIMER_REACH_DAYS)
  await ctx.timers.set({ trigger: 'repeatTimer', key: repeatKey(employment, code), at: `${at}T06:00:00.000Z`, data: { employment, code, due } })
}

/**
 * A legal step that falls due again (OD8 yearly, OD11 every two years) is done: its repeat is due the interval after
 * the day it was given, or after the day it was done.
 */
export async function scheduleRepeat(ctx: Ctx, step: StepRec): Promise<void> {
  const def = step.state === 'done' && step.legal ? stepByCode.get(step.legal) : undefined
  const next = def?.repeat ? stepByCode.get(def.repeat.step) : undefined
  if (!def?.repeat || !next) return
  const run = await ctx.db.collection('runs').get(step.run)
  if (!run) return
  const given = def.repeat.from ? (step.answers as Record<string, unknown> | null)?.[def.repeat.from] : null
  const from = typeof given === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(given) ? given : (step.doneAt ?? new Date().toISOString()).slice(0, 10)
  await setRepeat(ctx, run.employment, next.code, addMonths(from, offsetOf(onboardingPackFor(run.country), next, from)))
}

/** Stops the repeats of an employment: it ended, or the person's records went (O20). */
export async function cancelRepeats(ctx: Ctx, employment: string): Promise<void> {
  for (const def of REPEATS) await ctx.timers.cancel({ trigger: 'repeatTimer', key: repeatKey(employment, def.code) })
}

/** A run for a repeat after the onboarding closed: the same person and employment, no template, closed once its step is done. */
async function repeatRun(ctx: Ctx, employment: string): Promise<RunRec | null> {
  const hire = await hireOf(ctx, employment, today())
  if (!hire) return null
  const base = {
    person: hire.employee.account,
    employee: hire.employee.ref,
    employment: hire.employment.ref,
    legalEntity: hire.employment.legalEntity,
    country: hire.facts.country ?? null,
    name: hire.employee.name.slice(0, 300),
    anchors: hire.anchors,
    reminders: DEFAULT_REMINDERS,
    facts: hire.facts,
    values: hire.values,
    supervisor: hire.manager,
    buddy: null,
    mentor: null,
    terms: hire.employment.terms,
    repeat: true,
  }
  return ctx.db.collection('runs').insert({ ...base, readers: readersOf(base), state: 'open', total: 0, finished: 0, late: 0 })
}

/** A repeat falls due: the step joins the employment's open run, or a run of its own; nothing once the employment ended. */
export const repeatTimer = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Adds a legal step that falls due again, such as the yearly safety instruction' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const { employment, code, due } = (event.data ?? {}) as { employment?: string; code?: string; due?: string }
  const def = code ? stepByCode.get(code) : undefined
  if (!employment || !def || !due) return
  if (addDays(due, -AHEAD_DAYS) > addDays(today(), 1)) return setRepeat(ctx, employment, def.code, due)
  const e = await employmentOf(ctx, employment)
  if (!e || e.state === 'left' || (e.exitDate && e.exitDate < due)) return
  const [open] = await listAll(ctx, 'runs', { employment, state: 'open' })
  const run = open ?? (await repeatRun(ctx, employment))
  if (run) await addPackStep(ctx, run, def, due)
})
