import { defineAction } from '@openbase/app-sdk/server'
import { f, OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { textFor, type Item, type Texts } from '../engine'
import { FILE_CATEGORIES, FILE_PARTS, type FileCategory, type FilePart } from '../rules/onboarding'
import { formats, quietly } from './hr'
import { conflict, invalid, isHr, notFound, requireHr, type Ctx } from './model'
import type { StepRec } from './runs'
import { runDay } from './zones'

const targetOf = (item: Item | undefined) => (item?.target ?? '').split('/')
const categoryOf = (item: Item | undefined): FileCategory => ((FILE_CATEGORIES as readonly string[]).includes(targetOf(item)[0] ?? '') ? (targetOf(item)[0] as FileCategory) : 'other')
const partOf = (item: Item | undefined): FilePart | null => ((FILE_PARTS as readonly string[]).includes(targetOf(item)[1] ?? '') ? (targetOf(item)[1] as FilePart) : null)

/**
 * Files a step's uploads into the person's personnel file through HR Core's
 * `employee@1` `file` (ADR 0007 §7, O11), each in the category its item names,
 * titled in the person's language; the upload remembers HR Core's id. Only in
 * an action HR runs: an app calling as itself sends no documents. Answers how
 * many were filed and how many still wait (HR Core refused, or files nothing yet).
 */
export async function fileStepUploads(ctx: Ctx, step: StepRec): Promise<{ filed: number; waiting: number }> {
  const run = await ctx.db.collection('runs').get(step.run)
  if (!run) return { filed: 0, waiting: 0 }
  const uploads = (await ctx.db.collection('uploads').list({ where: { step: step.id }, limit: 100 })).filter((u) => u.file && !u.filed)
  if (!uploads.length) return { filed: 0, waiting: 0 }
  const who = run.person ? await quietly(() => ctx.people.get(run.person as string), null) : null
  const lang = who?.locale ?? 'en'
  const day = await runDay(ctx, run)
  const items = (step.items ?? []) as Item[]
  let filed = 0
  for (const u of uploads) {
    const item = items.find((i) => i.key === u.item)
    const document = await quietly(() => ctx.files.grant({ collection: 'uploads', id: u.id, field: 'file' }), null)
    if (!document) continue
    const title = `${textFor(step.name as Texts, lang)}: ${textFor(item?.label, lang)}`.slice(0, 200)
    const part = partOf(item)
    const res = await quietly(() => formats(ctx).call('employee@1', 'file', { employee: run.employee, document, category: categoryOf(item), title, date: day, notify: false, ...(part ? { part } : {}) }), null)
    const id = res?.status === 'ok' && typeof res.result.id === 'string' ? res.result.id : null
    if (!id) continue
    await ctx.db.collection('uploads').update(u.id, { filed: id }, { expectedVersion: u.version })
    filed++
  }
  return { filed, waiting: uploads.length - filed }
}

export const fileUploads = defineAction(
  app,
  {
    title: 'File uploads in the personnel file',
    description: 'Files the uploads of a step (a signed contract, a certificate, a training card) into the person’s personnel file in HR Core, each in its category, and remembers that it is filed. Done by itself when HR completes a step; this files what the people responsible uploaded. HR (onboarding) only, as HR of the person in HR Core.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { filed: f.number({ required: true }), waiting: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const step = await ctx.db.collection('steps').get(input.step)
    if (!step) throw notFound('Step')
    return fileStepUploads(ctx, step)
  },
)

type Previous = { leaveGranted?: number | null; onDemandUsed?: number | null; childcare188Used?: number | null }

/**
 * Why HR Leave did not take the previous employer's figures, as Leave says it (OPEN-228): `leave_no_account`, the
 * person has no Openbase account yet (Leave keeps leave per account); `leave_not_hr`, the caller lacks HR Leave's HR
 * right; `leave_unavailable`, HR Leave is not installed, does not take the figures or failed.
 */
export type LeaveRefusal = 'leave_no_account' | 'leave_not_hr' | 'leave_unavailable'

/** What Leave's refusal means for HR; any other answer counts as unavailable, never as "someone changed this". */
export function leaveRefusalOf(err: unknown): LeaveRefusal {
  const status = err instanceof OpenBaseError ? err.status : 0
  if (status === 409) return 'leave_no_account'
  if (status === 403) return 'leave_not_hr'
  return 'leave_unavailable'
}

/** Records the previous employer's figures in Leave (OD16, OP35: PL6, PL13) through `absence-payroll@1` `previousEmployer`, as the HR person. */
export async function sendPreviousLeave(ctx: Ctx, employment: string, figures: Previous): Promise<{ recorded: Record<string, unknown> } | { refused: LeaveRefusal; said: string | null } | null> {
  const input = Object.fromEntries(Object.entries(figures).filter(([, v]) => typeof v === 'number')) as Record<string, number>
  if (!Object.keys(input).length) return null
  try {
    const res = await formats(ctx).call('absence-payroll@1', 'previousEmployer', { employment, ...input })
    return res.status === 'ok' ? { recorded: res.result } : { refused: 'leave_unavailable', said: null }
  } catch (err) {
    return { refused: leaveRefusalOf(err), said: err instanceof Error ? err.message.slice(0, 300) : null }
  }
}

export const recordPreviousLeave = defineAction(
  app,
  {
    title: 'Send the previous employer’s leave to HR Leave',
    description: 'Records in HR Leave what the previous employer’s leave or work certificate says for the year the employment starts in (OD16; in Poland also on-demand and art. 188 days), so HR Leave does not grant again what was granted there. Done by itself when HR completes the German leave-certificate step with its days or the Polish previous work-certificate step with its figures. HR (onboarding) with HR Leave’s HR right.',
    effect: 'write',
    input: {
      run: f.string({ required: true, maxLength: 80 }),
      leaveGranted: f.number({ min: 0, max: 100 }),
      onDemandUsed: f.number({ min: 0, max: 10 }),
      childcare188Used: f.number({ min: 0, max: 10 }),
    },
    output: { recorded: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await ctx.db.collection('runs').get(input.run)
    if (!run) throw notFound('Run')
    const figures = { leaveGranted: input.leaveGranted, onDemandUsed: input.onDemandUsed, childcare188Used: input.childcare188Used }
    if (!Object.values(figures).some((v) => typeof v === 'number')) throw invalid('Name at least one figure: leaveGranted, onDemandUsed or childcare188Used')
    const sent = await sendPreviousLeave(ctx, run.employment, figures)
    if (sent && 'recorded' in sent) return { recorded: sent.recorded }
    const refused = sent?.refused ?? 'leave_unavailable'
    // Leave's own words go along as an issue; the reason tells the screen what HR can do.
    const said = sent && 'said' in sent && sent.said ? [sent.said] : undefined
    if (refused === 'leave_no_account') throw conflict('HR Leave takes the previous employer’s figures once the person has an Openbase account; send them again then', said, { reason: refused })
    if (refused === 'leave_not_hr') throw new OpenBaseError(403, refused, 'Only someone with HR Leave’s HR right hands these figures over', said)
    throw conflict('HR Leave did not record it: HR Leave is not installed or does not take these figures yet', said, { reason: refused })
  },
)

/** A day count HR typed into a step: a comma counts as a decimal point; empty or out of range is no figure. */
function daysIn(answers: unknown, key: string, max: number): number | null {
  const raw = String((answers as Record<string, unknown> | null)?.[key] ?? '').trim()
  if (!raw) return null
  const n = Number(raw.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null
}

/** The figures a previous employer's certificate step hands to Leave, or null for other steps (OD16; PL6, PL13). */
export function previousFigures(step: Pick<StepRec, 'legal' | 'answers'>): Previous | null {
  if (step.legal === 'de.OD16.leaveCertificate') return { leaveGranted: daysIn(step.answers, 'days', 100) }
  if (step.legal === 'pl.OP35.previousCertificate') return { leaveGranted: daysIn(step.answers, 'leaveDays', 100), onDemandUsed: daysIn(step.answers, 'onDemandDays', 10), childcare188Used: daysIn(step.answers, 'childcareDays', 10) }
  return null
}

/**
 * What a completed step hands over when HR completes it (O11, OD16, OP35): its uploads into the personnel file,
 * and the previous employer's figures into Leave: the German leave certificate's days, the Polish work
 * certificate's leave, on-demand and art. 188 days. Best effort: a refusal leaves the step done and answers why
 * Leave refused (OPEN-228), so the screen says what HR does; HR files or sends again by hand.
 */
export async function handOver(ctx: Ctx, step: StepRec): Promise<{ leave: LeaveRefusal | null }> {
  if (!(await isHr(ctx))) return { leave: null }
  await fileStepUploads(ctx, step)
  const figures = previousFigures(step)
  if (!figures) return { leave: null }
  const run = await ctx.db.collection('runs').get(step.run)
  const sent = run ? await sendPreviousLeave(ctx, run.employment, figures) : null
  return { leave: sent && 'refused' in sent ? sent.refused : null }
}
