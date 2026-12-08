import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { blockingOpen, isDay } from '../engine'
import { DISMISSAL_FORMS, type Consents, type DismissalFacts, type Hearing, type StopCheck } from '../rules/offboarding'
import { offboardingPackFor } from '../rules/registry'
import { DELIVERY, HEARING_ANSWERS, HEARING_KINDS, CONSENT_KINDS } from '../shared/offboarding'
import { employmentOf, formats, nameOf, quietly } from './hr'
import { BY_EMPLOYER } from './packs'
import { conflict, invalid, notFound, requireHr, type Ctx } from './model'
import { resyncSteps, stepsOf, toRunStep, updateRun, type RunRec } from './runs'
import { runDay } from './zones'


async function requireRun(ctx: Ctx, id: string): Promise<RunRec> {
  const run = await ctx.db.collection('runs').get(id)
  if (!run) throw notFound('Run')
  return run
}

/**
 * The facts the stop checks read, in HR's own call (O18): whether the employer
 * gives notice and the legal entity has a works council from HR Core's
 * contracts; severe disability from HR Core's `severeDisability`, which only
 * HR with HR Core's personal-details right may ask; maternity and parental
 * leave protection from Leave. A fact nobody answers is null, never guessed.
 * None of them is stored.
 */
export async function dismissalFacts(ctx: Ctx, run: RunRec, on: string): Promise<DismissalFacts> {
  const employment = await employmentOf(ctx, run.employment)
  const entity = await nameOf(ctx, employment?.legalEntity ?? run.legalEntity ?? null)
  const disability = await quietly(() => formats(ctx).call('employment@1', 'severeDisability', { employment: run.employment, on }), { status: 'none' as const })
  const protection = await quietly(() => formats(ctx).call('absence-payroll@1', 'protection', { employment: run.employment, on }), { status: 'none' as const })
  const p = protection.status === 'ok' ? (protection.result as { maternity?: unknown; parental?: unknown; maternityUntil?: unknown; parentalUntil?: unknown }) : null
  const yesNo = (v: unknown) => (typeof v === 'boolean' ? v : null)
  const day = (v: unknown) => (typeof v === 'string' && isDay(v) ? v : null)
  return {
    byEmployer: BY_EMPLOYER.has(employment?.exitType ?? '') || BY_EMPLOYER.has(employment?.exitMode ?? ''),
    contractKind: employment?.contractKind ?? null,
    worksCouncil: entity.worksCouncil,
    severeDisability: disability.status === 'ok' && typeof disability.result.severe === 'boolean' ? disability.result.severe : null,
    maternity: yesNo(p?.maternity),
    parentalLeave: yesNo(p?.parental),
    maternityUntil: day(p?.maternityUntil),
    parentalLeaveUntil: day(p?.parentalUntil),
  }
}

/** The stop checks of a run on `on`, and the blocking steps still open (country-rule-packs: "Dismissal sent" waits for them). */
export async function checksOf(ctx: Ctx, run: RunRec, on: string): Promise<{ checks: StopCheck[]; blocking: string[] }> {
  const facts = await dismissalFacts(ctx, run, on)
  const checks = offboardingPackFor(run.country).stopChecks({ facts, hearing: (run.hearing ?? null) as Hearing | null, consents: (run.consents ?? {}) as Consents, on })
  return { checks, blocking: blockingOpen((await stepsOf(ctx, run.id)).map(toRunStep)) }
}

export const stopChecks = defineAction(
  app,
  {
    title: 'Check a dismissal before it is sent',
    description:
      'The stop checks of an offboarding before the dismissal is sent (OD19, OD20): the works council heard and its period passed, the authority’s consent where the person is severely disabled or protected by maternity or parental leave; in Poland the union consulted before a notice of an indefinite contract, no notice during pregnancy, maternity or parental leave unless an exception applies (OP19; art. 38, 177, 186⁸ KP) and the notice period and its end (OP20); and the blocking steps still open. Each check is ok, open (HR records what the law asks) or unknown (nobody could tell; HR states why the dismissal may go). Also who is heard (worksCouncil, union) and which signatures meet the written form (paper; in Poland also qualified). Only when the employer gives notice. HR (offboarding) only; severe disability is asked of HR Core as the caller and needs HR Core’s personal-details right.',
    effect: 'read',
    input: { run: f.string({ required: true, maxLength: 80 }), on: f.date({ description: 'The day the dismissal is to be sent; today when empty.' }) },
    output: {
      checks: f.json({ required: true }),
      blocking: f.json({ required: true }),
      claimEnd: f.date(),
      noticePeriod: f.json({ description: 'Poland (OP20): { n, unit, end } of a notice received on the day; null elsewhere or when the contract kind is not known.' }),
      representation: f.string({ description: 'Who is heard before the dismissal: worksCouncil, union, or empty.' }),
      forms: f.json({ required: true, description: 'The signatures that meet the written form: paper, qualified.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await requireRun(ctx, input.run)
    const on = input.on ?? (await runDay(ctx, run))
    const { checks, blocking } = await checksOf(ctx, run, on)
    const pack = offboardingPackFor(run.country)
    const e = await employmentOf(ctx, run.employment)
    const served = e?.seniorityDate ?? e?.startDate ?? null
    const noticePeriod = served ? pack.noticePeriod({ contractKind: e?.contractKind ?? null, served, trialEnd: e?.contractEndDate ?? null, on }) : null
    return { checks, blocking, claimEnd: pack.claimEnd(on), noticePeriod, representation: pack.representation, forms: [...pack.dismissalForms] }
  },
)

export const recordHearing = defineAction(
  app,
  {
    title: 'Record the hearing before a dismissal',
    description:
      'Records the day the works council (in Poland the company union, art. 38 KP) was told of a planned dismissal with its reasons, whether the dismissal is ordinary or extraordinary, and the council’s answer (none yet, agreed, concerns, objection) with its day (OD19). The dismissal may go once it answered or its period passed (Germany one week, three days for an extraordinary dismissal; Poland five days). HR (offboarding) only.',
    effect: 'write',
    input: {
      run: f.string({ required: true, maxLength: 80 }),
      heardOn: f.date({ required: true }),
      kind: f.enum(HEARING_KINDS, { required: true }),
      answer: f.enum(HEARING_ANSWERS, { required: true }),
      answerOn: f.date(),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await requireRun(ctx, input.run)
    if (run.state !== 'open') throw conflict('The run is closed')
    if (input.answer !== 'none' && !input.answerOn) throw invalid('answerOn: the day the council answered')
    if (input.answerOn && input.answerOn < input.heardOn) throw invalid('answerOn: not before heardOn')
    const hearing: Hearing = { heardOn: input.heardOn, kind: input.kind, answer: input.answer, answerOn: input.answer === 'none' ? null : (input.answerOn ?? null) }
    await updateRun(ctx, run.id, () => ({ hearing }))
    return { id: run.id }
  },
)

export const recordConsent = defineAction(
  app,
  {
    title: 'Record an authority’s consent',
    description:
      'Records the day an authority consented to the dismissal of a protected person (OD20): the integration office for a severely disabled person (§ 168 SGB IX), the authority under § 17 (2) MuSchG or § 18 (1) BEEG; in Poland, where no authority can, the day an exception to art. 177 or 186⁸ KP applies (the employer’s bankruptcy or liquidation, or the union’s consent to a dismissal without notice for the person’s fault); empty to remove it. Kept readable by HR (offboarding) only: it says what protection the person has. HR (offboarding) only.',
    effect: 'write',
    input: { run: f.string({ required: true, maxLength: 80 }), kind: f.enum(CONSENT_KINDS, { required: true }), on: f.date() },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await requireRun(ctx, input.run)
    if (run.state !== 'open') throw conflict('The run is closed')
    await updateRun(ctx, run.id, (fresh) => {
      const consents = { ...((fresh.consents ?? {}) as Consents) }
      if (input.on) consents[input.kind] = input.on
      else delete consents[input.kind]
      return { consents }
    })
    return { id: run.id }
  },
)

export const recordDismissal = defineAction(
  app,
  {
    title: 'Record the dismissal as sent',
    description:
      'Records that the written notice was sent, how it was signed and handed over and when the person received it (OD18, OP19): in Germany a dismissal is valid only on paper with a wet signature (§ 623 BGB); in Poland a qualified electronic signature meets the written form too (art. 78¹ KC); never a simple e-signature. Refused while a blocking step or a stop check is open; a check nobody could answer needs HR’s reason, which is kept. The day of receipt becomes the run’s notice day, and the three weeks to sue are shown from it. Can be recorded again to add the day of receipt. HR (offboarding) only.',
    effect: 'write',
    input: {
      run: f.string({ required: true, maxLength: 80 }),
      signedOnPaper: f.boolean({ description: 'The notice is signed by hand on paper; the same as signedAs paper.' }),
      signedAs: f.enum(DISMISSAL_FORMS, { description: 'How the notice is signed: paper, or qualified where the country allows it (Poland, art. 78¹ KC).' }),
      sentOn: f.date({ required: true }),
      how: f.enum(DELIVERY, { required: true }),
      deliveredOn: f.date({ description: 'The day the person received it; empty while not known.' }),
      reasons: f.json({ description: '{ [check code]: reason } for checks whose fact nobody could tell.' }),
    },
    output: { id: f.string({ required: true }), claimEnd: f.date() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await requireRun(ctx, input.run)
    if (run.state !== 'open') throw conflict('The run is closed')
    const pack = offboardingPackFor(run.country)
    const form = input.signedAs ?? (input.signedOnPaper === true ? 'paper' : null)
    if (!form || !pack.dismissalForms.includes(form)) {
      throw invalid(
        pack.dismissalForms.includes('qualified')
          ? 'signedAs: a dismissal needs writing: signed by hand on paper or with a qualified electronic signature (art. 30 § 3 KP, art. 78¹ KC)'
          : 'signedOnPaper: a dismissal or termination agreement is valid only on paper with a wet signature (§ 623 BGB)',
        ['signedAs'],
      )
    }
    if (input.deliveredOn && input.deliveredOn < input.sentOn) throw invalid('deliveredOn: not before sentOn')
    const reasons: Record<string, string> = {}
    if (input.reasons !== undefined && input.reasons !== null) {
      if (typeof input.reasons !== 'object' || Array.isArray(input.reasons)) throw invalid('reasons: { check: reason }')
      for (const [k, v] of Object.entries(input.reasons as Record<string, unknown>)) {
        if (typeof v !== 'string' || v.length > 1000) throw invalid(`reasons.${k}: a reason of at most 1000 characters`)
        if (v.trim()) reasons[k] = v.trim()
      }
    }
    const { checks, blocking } = await checksOf(ctx, run, input.sentOn)
    if (blocking.length) throw conflict('Steps that block the dismissal are still open', blocking)
    const open = checks.filter((c) => c.state === 'open')
    if (open.length) throw conflict('Stop checks are still open', open.map((c) => c.code))
    const unknown = checks.filter((c) => c.state === 'unknown' && !reasons[c.code])
    if (unknown.length) throw invalid('Say why the dismissal may go although these could not be checked', unknown.map((c) => c.code))
    const claimEnd = input.deliveredOn ? pack.claimEnd(input.deliveredOn) : null
    const dismissal = {
      sentOn: input.sentOn,
      form,
      deliveredOn: input.deliveredOn ?? null,
      how: input.how,
      by: ctx.user.id,
      claimEnd,
      checks: checks.map((c) => ({ code: c.code, state: c.state })),
      reasons: Object.fromEntries(checks.filter((c) => c.state === 'unknown').map((c) => [c.code, reasons[c.code] ?? ''])),
    }
    const notice = input.deliveredOn ?? null
    const updated = await updateRun(ctx, run.id, (fresh) => ({
      dismissal,
      ...(notice && isDay(notice) ? { noticeOn: notice, anchors: { ...((fresh.anchors ?? {}) as Record<string, unknown>), notice } } : {}),
    }))
    if (updated && notice) await resyncSteps(ctx, updated)
    return { id: run.id, claimEnd }
  },
)
