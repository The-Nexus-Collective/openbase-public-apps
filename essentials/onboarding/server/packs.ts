import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Item, LibraryStep, Required, RunStep, Texts } from '../engine'
import { countryCode, rulesState } from '../rules/core'
import { legalKey, POSTINGS, type Handover, type SignDocument, type HireDetails, type HireFacts, type LegalStep, type OnboardingPack, type TimeBasis, type WorkingTime } from '../rules/onboarding'
import { LEGAL_STEPS, onboardingPackFor, PACKS } from '../rules/registry'
import { LOCALES } from '../shared/onboarding'
import { strings, type Key } from '../shared/strings'
import { formats, quietly, type Employment } from './hr'
import { invalid, isHr, listAll, requireHr, type Ctx } from './model'
import { companyDay, employmentDay } from './zones'

const texts = (key: string): Texts => strings.byLanguage(key as Key)

/** A pack's legal or hand-over step as a library step: names and labels in every language from the app's strings. */
export function libraryStepOf(step: LegalStep | Handover): Omit<LibraryStep, 'id'> & { country: string; seed: string | null } {
  const legal = 'when' in step
  // A document to sign (OPEN-245): what it is comes with the pack, the signing app's template is HR's to pick.
  const sign = !legal && 'sign' in step ? step.sign : undefined
  if (sign) {
    const items: Item[] = step.items.map((i) => ({ key: i.key, type: i.type, label: texts(legalKey(step.code, i.key)), ...(i.key === 'documentType' ? { target: sign } : {}) }))
    return { kind: 'sign', name: texts(legalKey(step.code)), items, country: step.code.slice(0, 2).toUpperCase(), seed: step.code }
  }
  const items: Item[] = step.items.map((i) => ({
    key: i.key,
    type: i.type,
    label: texts(legalKey(step.code, i.key)),
    ...(i.required ? { required: true } : {}),
    // A detail item opens HR Core's own form or Payroll data's own page (O4); an upload names its personnel file category.
    ...(i.type === 'detail' ? { target: legal ? 'personal-details' : 'payroll-data' } : {}),
    // A Polish file's part rides on the category, e.g. `qualification/b` (HR Core's default part otherwise).
    ...(i.file ? { target: i.part ? `${i.file}/${i.part}` : i.file } : {}),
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
      .steps.filter((s) => 'always' in s.when && !s.added)
      .flatMap((s) => (byCode.has(s.code) ? [{ step: byCode.get(s.code) as string, code: s.code }] : [])),
  )
}

/** Countries with a pack that a template names in its rules but whose legal steps are not in the library yet. */
export function packsMissing(countries: readonly string[], library: ReadonlyMap<string, LibraryStep>): string[] {
  const have = new Set([...library.values()].map((s) => s.legal).filter(Boolean))
  return countries.filter((c) => onboardingPackFor(c).steps.some((s) => !have.has(s.code)))
}

/** The names the country templates had in English until Till's review of 2026-12-10 ("Germany: legal steps at the start"). */
const FORMER_NAMES: Readonly<Record<string, string>> = { DE: 'Germany: legal steps at the start', PL: 'Poland: legal steps at the start' }

export const seedCountryPack = defineAction(
  app,
  {
    title: 'Create the template of a country',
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
    // The document to sign comes only with a signing app (OPEN-245); seeding again once one is installed adds it.
    const signing = (await quietly(() => formats(ctx).call('signature-request@1', 'templates', {}), { status: 'none' as const })).status === 'ok'
    const handovers = pack.handovers.filter((h) => !h.sign || signing)
    for (const step of [...pack.steps, ...handovers]) {
      const data = libraryStepOf(step)
      const had = byKey.get(step.code)
      // The template HR picked for a document to sign stays when the pack is seeded again.
      const picked = had?.kind === 'sign' ? ((had.items ?? []) as Item[]).find((i) => i.key === 'template')?.target : undefined
      const items = picked ? data.items.map((i) => (i.key === 'template' ? { ...i, target: picked } : i)) : data.items
      const saved = had ? await rows.update(had.id, { ...data, items, archived: false }, { expectedVersion: had.version }) : await rows.insert({ ...data, archived: false })
      ids.set(step.code, saved.id)
    }
    // A template counts its dated values on the company's day.
    const on = await companyDay(ctx)
    // Steps the app adds itself when they fall due (OD3, repeats) are in the library only, never in the template.
    const steps = [...pack.steps.filter((s) => !s.added), ...handovers].map((s) => ({ key: s.code.replace(/\./g, '-'), step: ids.get(s.code) as string, responsible: [...s.responsible], deadline: pack.deadlineOf(s, on), ...(s.blocks ? { blocks: true } : {}) }))
    const templates = ctx.db.collection('templates')
    const name = strings.byLanguage(`packTemplate_${code}` as Key)
    const all = await listAll(ctx, 'templates')
    const ours = templateOfPack(all, code, ids.get(pack.steps[0]?.code ?? ''))
    // A template still named as the app first named it gets the new name; a name HR gave it stays.
    const renamed = ours && (ours.name as Texts | null)?.en === FORMER_NAMES[code]
    const saved = ours
      ? await templates.update(ours.id, { steps, ...(renamed ? { name } : {}) }, { expectedVersion: ours.version })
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
      'The countries with a template of their own (DE, PL): the day their legal steps were last checked against their sources (`asOf`, CP1), whether the legal steps are in the library, the template the country made, how many steps it holds (before it exists: how many it would hold) and its documents to sign.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const hr = await isHr(ctx)
    const library = hr ? await listAll(ctx, 'library') : []
    const templates = hr ? await listAll(ctx, 'templates') : []
    const have = new Set(library.map((s) => s.legal).filter(Boolean))
    const byId = new Map(library.map((s) => [s.id, s]))
    const found = Object.entries(PACKS).map(([country, pack]) => {
      const first = library.find((s) => s.legal === pack.steps[0]?.code && s.country === country)?.id
      return { country, pack, template: templateOfPack(templates, country, first) }
    })
    // Before a template exists, its document to sign counts only with a signing app, as seedCountryPack adds it.
    const signing = hr && found.some((x) => !x.template) ? (await quietly(() => formats(ctx).call('signature-request@1', 'templates', {}), { status: 'none' as const })).status === 'ok' : false
    return {
      items: found.map(({ country, pack, template }) => {
        const handovers = pack.handovers.filter((h) => !h.sign || signing)
        const held = template ? ((template.steps ?? []) as { step: string }[]).map((s) => byId.get(s.step)).filter((s) => s?.kind === 'sign') : null
        return {
          country,
          state: rulesState(pack, country),
          asOf: pack.asOf,
          added: pack.steps.every((s) => have.has(s.code)),
          template: template?.id ?? null,
          steps: template ? ((template.steps ?? []) as unknown[]).length : pack.steps.filter((s) => !s.added).length + handovers.length,
          documents: held ? held.map((s) => signDocumentOf(s?.items)) : handovers.flatMap((h) => (h.sign ? [h.sign] : [])),
        }
      }),
    }
  },
)

/**
 * The narrow facts the legal steps' conditions read when a run starts (O18), each a yes or no from HR Core:
 * a fixed term (a contract end, or the contract kind), whether the person is under 18 on the start (`ageBands`,
 * never the birth date), whether they need a work or residence permit (`workPermit`, never its kind), whether the
 * legal entity is in a § 2a SchwarzArbG sector or uses monitoring, whether the job is food work or has
 * occupational check-ups (`jobFacts`), and whether a fixed term goes beyond the pack's limits on fixed-term
 * contracts (`fixedTerms`, counts only). A fact HR Core does not give stays unknown, and HR decides the step.
 * Besides the facts, what steps show: the job's check-up occasions, the monitoring information, the postings.
 */
export async function hireFacts(ctx: Ctx, employment: Pick<Employment, 'ref' | 'startDate' | 'relationship' | 'contractEndDate' | 'contractKind' | 'legalEntity' | 'location'>): Promise<{ facts: HireFacts; details: HireDetails }> {
  const start = employment.startDate
  const on = start ?? (await employmentDay(ctx, employment))
  const call = (action: string, input: Record<string, unknown>) => quietly(() => formats(ctx).call('employment@1', action, input), { status: 'none' as const })
  let minor: boolean | null = null
  let foreigner: boolean | null = null
  if (start) {
    const [ages, permit] = await Promise.all([call('ageBands', { employment: employment.ref, from: start, to: start }), call('workPermit', { employment: employment.ref, on: start })])
    const bands = ages.status === 'ok' ? (ages.result.bands as { under: number | null }[] | undefined) : undefined
    if (bands?.length) minor = bands[0]?.under !== null && bands[0]?.under !== undefined
    if (permit.status === 'ok' && typeof permit.result.needed === 'boolean') foreigner = permit.result.needed
  }
  const job = await call('jobFacts', { employment: employment.ref })
  const foodWork = job.status === 'ok' && typeof job.result.foodWork === 'boolean' ? job.result.foodWork : null
  const occasions = job.status === 'ok' && Array.isArray(job.result.checkups) ? job.result.checkups.filter((c): c is string => typeof c === 'string') : []
  const checkups = job.status === 'ok' && job.result.checkupsSet === true ? occasions.length > 0 : null
  const entity = employment.legalEntity ? await quietly(() => formats(ctx).get(employment.legalEntity as string), null) : null
  const flag = (v: unknown) => (typeof v === 'boolean' ? v : null)
  const sector = flag(entity?.undeclaredWorkSector)
  const monitoring = flag(entity?.monitoring)
  const fixedTerm = !!employment.contractEndDate || employment.contractKind === 'fixed-term'
  const limits = onboardingPackFor(typeof entity?.country === 'string' ? entity.country : null).fixedTermLimits?.(on)
  let beyondFixedTermLimits: boolean | null = fixedTerm ? null : false
  if (fixedTerm && limits) {
    const terms = await call('fixedTerms', { employment: employment.ref })
    const contracts = terms.status === 'ok' ? terms.result.contracts : undefined
    const days = terms.status === 'ok' ? terms.result.days : undefined
    // HR Core gives the total length in days only, so the months limit is counted in average days (365.25 / 12).
    if (typeof contracts === 'number' && typeof days === 'number') beyondFixedTermLimits = contracts > limits.contracts || days > Math.floor((limits.months * 365.25) / 12)
  }
  const time = employment.legalEntity ? await workingTime(ctx, employment.legalEntity, on) : null
  const postings = Array.isArray(entity?.postings) ? (entity.postings as unknown[]).filter((p): p is string => typeof p === 'string' && (POSTINGS as readonly string[]).includes(p)) : null
  return {
    facts: { start: on, relationship: employment.relationship, fixedTerm, minor, foreigner, sector, foodWork, monitoring, leads: null, beyondFixedTermLimits, checkups },
    details: {
      checkups: occasions,
      monitoringTerms: typeof entity?.monitoringTerms === 'string' && entity.monitoringTerms ? entity.monitoringTerms : null,
      postings,
      postingsUrl: typeof entity?.postingsUrl === 'string' && entity.postingsUrl.startsWith('https://') ? entity.postingsUrl : null,
      time,
    },
  }
}

const CLOCK = /^\d{2}:\d{2}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The legal entity's night time and settlement period on a day, from Time (`time-settings@1`), for the Polish
 * information on conditions (OP17). Null when Time is not installed or HR has not let Onboarding ask (Time, Settings).
 */
export async function workingTime(ctx: Ctx, legalEntity: string, on: string): Promise<WorkingTime | null> {
  const res = await quietly(() => formats(ctx).call('time-settings@1', 'settings', { legalEntity, on }), { status: 'none' as const })
  if (res.status !== 'ok') return null
  const r = res.result as Record<string, unknown>
  const origin = (v: Record<string, unknown>): TimeBasis | null => (typeof v.basis === 'string' ? { basis: v.basis, reference: typeof v.reference === 'string' && v.reference ? v.reference : null } : null)
  const n = (r.nightWindow ?? null) as Record<string, unknown> | null
  const p = (r.period ?? null) as Record<string, unknown> | null
  const nb = n && typeof n === 'object' ? origin(n) : null
  const pb = p && typeof p === 'object' ? origin(p) : null
  const nightWindow = n && nb && typeof n.from === 'string' && CLOCK.test(n.from) && typeof n.to === 'string' && CLOCK.test(n.to) ? { from: n.from, to: n.to, ...nb } : null
  const period = p && pb && typeof p.months === 'number' && typeof p.from === 'string' && DAY.test(p.from) && typeof p.to === 'string' && DAY.test(p.to) ? { months: p.months, from: p.from, to: p.to, ...pb } : null
  return nightWindow || period ? { nightWindow, period } : null
}

const BASES = ['law', 'default', 'company', 'collective-agreement', 'works-agreement', 'work-regulations'] as const
const dayIn = (day: string, lang: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))

/** What HR checks the statement of terms against (OP17): Time's night time and settlement period, with where each comes from. */
export function workingTimeText(time: WorkingTime): Texts {
  return Object.fromEntries(
    LOCALES.map((l) => {
      const t = strings.for(l)
      const basis = (b: TimeBasis) => {
        const name = t(`timeBasis_${(BASES as readonly string[]).includes(b.basis) ? b.basis.replace(/-/g, '_') : 'company'}` as Key)
        return b.reference ? t('timeBasisReference', { basis: name, reference: b.reference }) : name
      }
      const lines = [
        time.nightWindow ? t('timeNight', { from: time.nightWindow.from, to: time.nightWindow.to, basis: basis(time.nightWindow) }) : null,
        time.period ? t('timePeriod', { from: dayIn(time.period.from, l), to: dayIn(time.period.to, l), months: time.period.months, basis: basis(time.period) }) : null,
      ]
      return [l, lines.filter((x): x is string => !!x).join('\n')]
    }),
  )
}

/**
 * A legal step as the person's run shows it (O10): the job's check-up occasions as the reason of OD9, what new hires
 * are told about monitoring under OP9, which postings apply and where under OD14, the night time and settlement period
 * under OP17. The texts are HR Core's, written once by HR; the posting names and Time's values are put in the app's
 * words, in every language.
 */
export function withDetails(step: RunStep, details: HireDetails): RunStep {
  const all = (text: string): Texts => Object.fromEntries(LOCALES.map((l) => [l, text]))
  if (step.legal === 'de.OD9.checkups' && details.checkups.length) return { ...step, answers: { ...(step.answers ?? {}), reason: details.checkups.join(', ').slice(0, 2000) } }
  if (step.legal === 'pl.OP9.monitoring' && details.monitoringTerms) return { ...step, items: step.items.map((i) => (i.key === 'terms' ? { ...i, body: all(details.monitoringTerms as string) } : i)) }
  if (step.legal === 'pl.OP17.conditions' && details.time) return { ...step, items: step.items.map((i) => (i.key === 'time' ? { ...i, body: workingTimeText(details.time as WorkingTime) } : i)) }
  if (step.legal === 'de.OD14.postings' && (details.postings || details.postingsUrl)) {
    const which = details.postings ? Object.fromEntries(LOCALES.map((l) => [l, details.postings!.length ? details.postings!.map((p) => strings.for(l)(`posting_${p}` as Key)).join('\n') : strings.for(l)('postingsNone')])) : null
    return {
      ...step,
      items: step.items.map((i) => (i.key === 'which' && which ? { ...i, body: which } : i)),
      answers: { ...(step.answers ?? {}), ...(details.postingsUrl ? { where: details.postingsUrl } : {}) },
    }
  }
  return step
}

/** What a document-to-sign step's document is (O11), from its `documentType` item; `other` when it names none. */
export const signDocumentOf = (items: unknown): SignDocument => (((items ?? []) as Item[]).find((i) => i.key === 'documentType')?.target ?? 'other') as SignDocument

/** Why a legal step does not apply, as a reason code a screen shows in the reader's language. */
export function notApplying(step: LegalStep, facts: HireFacts, pack: OnboardingPack): string | null {
  if (pack.applies(step, facts) !== false) return null
  const w = step.when
  return `does-not-apply:${'fact' in w ? w.fact : 'relationship'}`
}
