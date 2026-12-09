import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Item, LibraryStep, Required, Texts } from '../engine'
import { countryCode, rulesState } from '../rules/core'
import { COMMON_STEPS, legalKey, type ExitFacts, type Handover, type LegalStep, type OffboardingPack } from '../rules/offboarding'
import { LEGAL_STEPS, offboardingPackFor, PACKS } from '../rules/registry'
import { strings, type Key } from '../shared/strings'
import { seedDocumentSteps } from './documents'
import { formats, quietly, type Employment } from './hr'
import { companyDay, employmentDay } from './zones'
import { invalid, isHr, listAll, requireHr, type Ctx } from './model'

const texts = (key: string): Texts => strings.byLanguage(key as Key)

/** A pack's legal or hand-over step as a library step: names and labels in every language from the app's strings. */
export function libraryStepOf(step: LegalStep | Handover, country = step.code.slice(0, 2).toUpperCase()): Omit<LibraryStep, 'id'> & { country: string; seed: string | null } {
  const legal = 'when' in step
  const items: Item[] = step.items.map((i) => ({ key: i.key, type: i.type, label: texts(legalKey(step.code, i.key)), ...(i.required ? { required: true } : {}), ...(i.file ? { target: i.file } : {}) }))
  return { kind: legal ? 'legal' : 'kind' in step && step.kind ? step.kind : 'general', name: texts(legalKey(step.code)), items, ...(legal ? { legal: step.code } : {}), country, seed: legal ? null : step.code.startsWith('common.') ? `${country}:${step.code}` : step.code }
}

export const stepByCode = new Map(LEGAL_STEPS.map((s) => [s.code, s]))

/** The legal steps a template for `countries` must keep (O10): those that apply to every exit, once the pack is in the library. */
export function requiredFor(countries: readonly string[], library: ReadonlyMap<string, LibraryStep>): Required[] {
  const byCode = new Map([...library.values()].filter((s) => s.legal && !s.archived).map((s) => [s.legal as string, s.id]))
  return countries.flatMap((c) =>
    offboardingPackFor(c)
      .steps.filter((s) => 'always' in s.when)
      .flatMap((s) => (byCode.has(s.code) ? [{ step: byCode.get(s.code) as string, code: s.code }] : [])),
  )
}

/** Countries with a pack that a template names in its rules but whose legal steps are not in the library yet. */
export function packsMissing(countries: readonly string[], library: ReadonlyMap<string, LibraryStep>): string[] {
  const have = new Set([...library.values()].map((s) => s.legal).filter(Boolean))
  return countries.filter((c) => offboardingPackFor(c).steps.some((s) => !have.has(s.code)))
}

/** Exit types and Polish modes in which the employer gives notice, and those that end by a notice of either side. */
export const BY_EMPLOYER = new Set(['dismissal', 'notice-by-employer', 'without-notice-fault', 'without-notice-employer'])
const BY_NOTICE = new Set(['dismissal', 'resignation', 'notice-by-employer', 'notice-by-employee', 'without-notice-fault', 'without-notice-employer', 'without-notice-employee'])

/**
 * The narrow facts the legal steps' conditions read when a run starts (O18): who gives notice from the exit type or
 * the Polish mode, the contract kind, and whether a permit is needed from HR Core's `workPermit` (never its kind).
 * Facts HR Core does not give stay unknown, and HR decides those steps.
 */
export async function exitFacts(ctx: Ctx, e: Employment): Promise<ExitFacts> {
  const on = e.exitDate ?? (await employmentDay(ctx, e))
  const res = await quietly(() => formats(ctx).call('employment@1', 'workPermit', { employment: e.ref, on }), { status: 'none' as const })
  const permit = res.status === 'ok' && typeof res.result.needed === 'boolean' ? res.result.needed : null
  const kinds = [e.exitType ?? '', e.exitMode ?? '']
  return { exit: on, byEmployer: kinds.some((k) => BY_EMPLOYER.has(k)), byNotice: kinds.some((k) => BY_NOTICE.has(k)), contractKind: e.contractKind, relationship: e.relationship, permit }
}

/** Why a legal step does not apply, as a reason code a screen shows in the reader's language. */
export function notApplying(step: LegalStep, facts: ExitFacts, pack: OffboardingPack): string | null {
  if (pack.applies(step, facts) !== false) return null
  return `does-not-apply:${'fact' in step.when ? step.when.fact : 'condition'}`
}

export const seedCountryPack = defineAction(
  app,
  {
    title: 'Create the template of a country',
    description:
      'Adds the legal steps of a country pack (DE, PL) to the library, or brings them up to date, with the hand-overs to HR Payroll data, the steps every exit has (final meeting, accounts, exit interview with a note only HR reads) and the exit documents: names and items in every language. Then a template for the country with every step in order, deadlines from the dated values valid today and a rule for the country (O10); an existing template of the pack is updated. HR (offboarding) only.',
    effect: 'write',
    input: { country: f.string({ required: true, maxLength: 2 }) },
    output: { steps: f.number({ required: true }), template: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const code = countryCode(input.country)
    const pack: OffboardingPack | undefined = code ? PACKS[code] : undefined
    if (!code || !pack) throw invalid(`country: one of ${Object.keys(PACKS).join(', ')}`)
    const rows = ctx.db.collection('library')
    const mine = await listAll(ctx, 'library', { country: code })
    const byKey = new Map(mine.map((r) => [r.legal ?? r.seed ?? r.id, r]))
    const ids = new Map<string, string>()
    for (const step of [...pack.steps, ...pack.handovers, ...COMMON_STEPS]) {
      const data = libraryStepOf(step, code)
      const had = byKey.get(step.code) ?? byKey.get(`${code}:${step.code}`)
      const saved = had ? await rows.update(had.id, { ...data, archived: false }, { expectedVersion: had.version }) : await rows.insert({ ...data, archived: false })
      ids.set(step.code, saved.id)
    }
    const documents = await seedDocumentSteps(ctx, pack)
    // A template counts its dated values on the company's day.
    const today = await companyDay(ctx)
    const legal = [...pack.steps, ...pack.handovers, ...COMMON_STEPS].map((s) => ({ key: s.code.replace(/\./g, '-'), step: ids.get(s.code) as string, responsible: [...s.responsible], deadline: pack.deadlineOf(s, today), ...(s.blocks ? { blocks: true } : {}) }))
    // Documents are due on the last day (the Polish certificate, OP23) or with it; nothing makes them wait.
    const docs = Object.entries(documents).map(([kind, step]) => ({ key: kind.replace(/\./g, '-'), step, responsible: [{ role: 'hr' as const }], deadline: { anchor: 'exit', offset: 0, unit: 'days' as const } }))
    const steps = [...legal, ...docs]
    const templates = ctx.db.collection('templates')
    const name = strings.byLanguage(`packTemplate_${code}` as Key)
    const all = await listAll(ctx, 'templates')
    const ours = templateOfPack(all, code, ids.get(pack.steps[0]?.code ?? ''))
    const saved = ours
      ? await templates.update(ours.id, { steps }, { expectedVersion: ours.version })
      : await templates.insert({ name, position: Math.max(-1, ...all.map((t) => t.position)) + 1, rules: [{ country: code }], steps, reminders: { lead: 7, every: 7 }, dropped: {}, archived: false })
    return { steps: steps.length, template: saved.id }
  },
)

/** The template a country's pack made: the one with the pack's first legal step and a rule for the country. */
function templateOfPack<T extends { steps?: unknown; rules?: unknown }>(templates: readonly T[], country: string, firstStep: string | undefined): T | undefined {
  if (!firstStep) return undefined
  return templates.find((t) => (t.steps as { step: string }[] | null)?.some((s) => s.step === firstStep) && ((t.rules ?? []) as { country?: string }[]).some((r) => r.country === country))
}

export const countryRules = defineAction(
  app,
  {
    description:
      'The countries with a template of their own (DE, PL): whether a lawyer reviewed their legal steps (until then HR sees that they are not reviewed, CP1), whether the legal steps are in the library, the template the country made, how many steps it holds (before it exists: how many it would hold) and its exit documents.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const hr = await isHr(ctx)
    const library = hr ? await listAll(ctx, 'library') : []
    const templates = hr ? await listAll(ctx, 'templates') : []
    const have = new Set(library.map((s) => s.legal).filter(Boolean))
    return {
      items: Object.entries(PACKS).map(([country, pack]) => {
        const first = library.find((s) => s.legal === pack.steps[0]?.code && s.country === country)?.id
        const template = templateOfPack(templates, country, first)
        const steps = template ? ((template.steps ?? []) as unknown[]).length : pack.steps.length + pack.handovers.length + COMMON_STEPS.length + pack.documents.length
        return { country, state: rulesState(pack, country), added: pack.steps.every((s) => have.has(s.code)), template: template?.id ?? null, steps, documents: pack.documents.map((d) => d.kind) }
      }),
    }
  },
)
