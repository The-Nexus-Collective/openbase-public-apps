import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Item, LibraryStep, Required, Texts } from '../engine'
import { countryCode, rulesState } from '../rules/core'
import { legalKey, type Handover, type HireFacts, type LegalStep, type OnboardingPack } from '../rules/onboarding'
import { LEGAL_STEPS, onboardingPackFor, PACKS } from '../rules/registry'
import { strings, type Key } from '../shared/strings'
import { formats, quietly } from './hr'
import { invalid, isHr, listAll, requireHr, type Ctx } from './model'

const today = () => new Date().toISOString().slice(0, 10)
const texts = (key: string): Texts => strings.byLanguage(key as Key)

/** A pack's legal or hand-over step as a library step: names and labels in every language from the app's strings. */
export function libraryStepOf(step: LegalStep | Handover): Omit<LibraryStep, 'id'> & { country: string; seed: string | null } {
  const legal = 'when' in step
  const items: Item[] = step.items.map((i) => ({
    key: i.key,
    type: i.type,
    label: texts(legalKey(step.code, i.key)),
    ...(i.required ? { required: true } : {}),
    // A detail item opens HR Core's own form or Payroll data's own page (O4); an upload names its personnel file category.
    ...(i.type === 'detail' ? { target: legal ? 'personal-details' : 'payroll-data' } : {}),
    ...(i.file ? { target: i.file } : {}),
  }))
  return { kind: legal ? 'legal' : 'general', name: texts(legalKey(step.code)), items, ...(legal ? { legal: step.code } : {}), country: step.code.slice(0, 2).toUpperCase(), seed: legal ? null : step.code }
}

export const stepByCode = new Map(LEGAL_STEPS.map((s) => [s.code, s]))

/**
 * The legal steps a template for `countries` must keep (O10): those that apply
 * to everyone, once the pack is in the library. Steps that depend on a fact
 * are kept per person when the run starts.
 */
export function requiredFor(countries: readonly string[], library: ReadonlyMap<string, LibraryStep>): Required[] {
  const byCode = new Map([...library.values()].filter((s) => s.legal && !s.archived).map((s) => [s.legal as string, s.id]))
  return countries.flatMap((c) =>
    onboardingPackFor(c)
      .steps.filter((s) => 'always' in s.when)
      .flatMap((s) => (byCode.has(s.code) ? [{ step: byCode.get(s.code) as string, code: s.code }] : [])),
  )
}

/** Countries with a pack that a template names in its rules but whose legal steps are not in the library yet. */
export function packsMissing(countries: readonly string[], library: ReadonlyMap<string, LibraryStep>): string[] {
  const have = new Set([...library.values()].map((s) => s.legal).filter(Boolean))
  return countries.filter((c) => onboardingPackFor(c).steps.some((s) => !have.has(s.code)))
}

export const seedCountryPack = defineAction(
  app,
  {
    title: 'Add the legal steps of a country',
    description:
      'Adds the legal steps of a country pack (DE or PL) to the library, or brings them up to date: names and items in every language, and a template for the country with every legal step in order, its deadline from the dated values valid today, the steps that block "Ready to start", and a rule for the country (O10). An existing template of the pack is updated. HR (onboarding) only.',
    effect: 'write',
    input: { country: f.string({ required: true, maxLength: 2 }) },
    output: { steps: f.number({ required: true }), template: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const code = countryCode(input.country)
    const pack: OnboardingPack | undefined = code ? PACKS[code] : undefined
    if (!code || !pack) throw invalid(`country: one of ${Object.keys(PACKS).join(', ')}`)
    const rows = ctx.db.collection('library')
    const mine = await listAll(ctx, 'library', { country: code })
    const byKey = new Map(mine.map((r) => [r.legal ?? r.seed ?? r.id, r]))
    const ids = new Map<string, string>()
    for (const step of [...pack.steps, ...pack.handovers]) {
      const data = libraryStepOf(step)
      const had = byKey.get(step.code)
      const saved = had ? await rows.update(had.id, { ...data, archived: false }, { expectedVersion: had.version }) : await rows.insert({ ...data, archived: false })
      ids.set(step.code, saved.id)
    }
    const on = today()
    const steps = [...pack.steps, ...pack.handovers].map((s) => ({ key: s.code.replace(/\./g, '-'), step: ids.get(s.code) as string, responsible: [...s.responsible], deadline: pack.deadlineOf(s, on), ...(s.blocks ? { blocks: true } : {}) }))
    const templates = ctx.db.collection('templates')
    const name = strings.byLanguage(`packTemplate_${code}` as Key)
    const all = await listAll(ctx, 'templates')
    const ours = all.find((t) => (t.steps as { step: string }[] | null)?.some((s) => s.step === ids.get(pack.steps[0]?.code ?? '')) && ((t.rules ?? []) as { country?: string }[]).some((r) => r.country === code))
    const saved = ours
      ? await templates.update(ours.id, { steps }, { expectedVersion: ours.version })
      : await templates.insert({ name, position: Math.max(-1, ...all.map((t) => t.position)) + 1, rules: [{ country: code }], steps, reminders: { lead: 7, every: 7 }, dropped: {}, archived: false })
    return { steps: pack.steps.length, template: saved.id }
  },
)

export const countryRules = defineAction(
  app,
  {
    description: 'The countries with legal steps (DE, PL), whether a lawyer reviewed them (until then HR sees that they are not reviewed, CP1), how many steps each has and whether they are in the library.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const hr = await isHr(ctx)
    const have = hr ? new Set((await listAll(ctx, 'library')).map((s) => s.legal).filter(Boolean)) : new Set<string>()
    return { items: Object.entries(PACKS).map(([country, pack]) => ({ country, state: rulesState(pack, country), steps: pack.steps.length, added: pack.steps.every((s) => have.has(s.code)) })) }
  },
)

/**
 * The narrow facts the legal steps' conditions read when a run starts (O18):
 * the fixed term from employment@1, whether the person is under 18 on the start
 * from HR Core's `ageBands` (never the birth date). Facts HR Core does not give
 * yet stay unknown, and HR decides those steps.
 */
export async function hireFacts(ctx: Ctx, employment: string, start: string | null, relationship: string | null, fixedTerm: boolean): Promise<HireFacts> {
  let minor: boolean | null = null
  if (start) {
    const res = await quietly(() => formats(ctx).call('employment@1', 'ageBands', { employment, from: start, to: start }), { status: 'none' as const })
    const bands = res.status === 'ok' ? (res.result.bands as { under: number | null }[] | undefined) : undefined
    if (bands?.length) minor = bands[0]?.under !== null && bands[0]?.under !== undefined
  }
  return { start: start ?? today(), relationship, fixedTerm, minor, foreigner: null, sector: null, foodWork: null, monitoring: null, leads: null }
}

/** Why a legal step does not apply, as a reason code a screen shows in the reader's language. */
export function notApplying(step: LegalStep, facts: HireFacts, pack: OnboardingPack): string | null {
  if (pack.applies(step, facts) !== false) return null
  const w = step.when
  return `does-not-apply:${'fact' in w ? w.fact : 'relationship'}`
}
