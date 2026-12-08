import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f, OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isDay, type Item, type Texts } from '../engine'
import type { DocumentField, ExitDocument, OffboardingPack } from '../rules/offboarding'
import { DOCUMENTS, offboardingPackFor } from '../rules/registry'
import { DOCUMENT_DELIVERY, DOCUMENT_LANGUAGE, LOCALES } from '../shared/offboarding'
import { strings, type Key } from '../shared/strings'
import { employeeOf, employmentOf, formats, nameOf, quietly, type Employment } from './hr'
import { conflict, invalid, listAll, notFound, requireHr, type Ctx, type Rec } from './model'
import { again, refreshRun, updateStep } from './runs'
import { runDay } from './zones'

type Lang = (typeof LOCALES)[number]
type Value = string | number | null
/**
 * What a document holds: the values the apps gave, what HR filled or corrected, the leave unit and whether sickness
 * figures were shared. `unanswered` names the apps that gave nothing when it was drafted (OPEN-233): HR Core (the
 * employment, the person or the legal entity), HR Leave (its exit figures) or HR Payroll data (its exit month, or
 * that the month is not closed yet), so HR knows why fields are empty.
 */
export type Content = { auto: Record<string, Value>; edits: Record<string, Value>; unit: 'days' | 'hours' | null; sickDetails: boolean; unanswered?: Unanswered[] }
export type Unanswered = 'hrCore' | 'leave' | 'leaveNotHr' | 'workingTime' | 'payroll' | 'payrollNotHr' | 'payrollOpen' | 'payrollGarnishment'

const kindKey = (kind: string) => kind.replace(/[.-]/g, '_')
const docText = (kind: string, part: string) => `doc_${kindKey(kind)}_${part}` as Key
export const fieldLabel = (key: string) => `docField_${key}` as Key
const byKind = new Map(DOCUMENTS.map((d) => [d.kind, d]))

/** The exit document a library or run step draws, from its document item's target. */
export function documentOfStep(step: { kind: string; items?: unknown }): ExitDocument | null {
  if (step.kind !== 'document') return null
  const target = ((step.items ?? []) as Item[]).find((i) => i.type === 'document')?.target
  return (target && byKind.get(target)) || null
}

/** A field's value: what HR filled, else what the apps gave; a field shown only on request (OP24) only once HR took it over. */
export const effective = (c: Content, key: string, onRequest = false): Value => (key in c.edits ? (c.edits[key] ?? null) : onRequest ? null : (c.auto[key] ?? null))
const valueOf = (c: Content, fd: DocumentField): Value => effective(c, fd.key, Boolean(fd.onRequest))

/** Required fields still without a value. */
export const missingOf = (doc: ExitDocument, c: Content) => doc.fields.filter((fd) => fd.required && (valueOf(c, fd) === null || valueOf(c, fd) === '')).map((fd) => fd.key)

/** The working time valid on the day: its share of full time (fte). */
async function fteOn(ctx: Ctx, employment: string, day: string): Promise<number | null> {
  const page = await quietly(() => formats(ctx).list('working-time@1', { where: { employment }, limit: 50 }), { items: [], next: null })
  const valid = page.items.filter((w) => typeof w.validFrom === 'string' && w.validFrom <= day && (typeof w.validTo !== 'string' || !w.validTo || w.validTo >= day))
  const fte = valid.sort((a, b) => String(b.validFrom).localeCompare(String(a.validFrom)))[0]?.fte
  return typeof fte === 'number' ? fte : null
}

/**
 * What the apps give for a document, read in HR's own call (O18): HR Core's person, employment and legal entity,
 * the working time, Leave's exit figures (`absence-payroll@1` `exit`, HR with Leave's HR right; sickness figures
 * only with its sick details) and what the pack computes. A value nobody gives stays empty for HR to fill.
 */
/** A money value of HR Core's contracts: the amount as a decimal string ('5000.00'), and the currency. */
type Money = { amount: string | number; currency: string }
const isMoney = (v: unknown): v is Money =>
  typeof v === 'object' && v !== null && Number.isFinite(Number((v as Money).amount)) && typeof (v as Money).currency === 'string' && /^[A-Z]{3}$/.test((v as Money).currency)

/**
 * Base pay and pay components valid on the last day (OP24, on request), from HR Core's `compensation@1` and
 * `pay-component@1`, read as the HR person running the step: only HR with HR Core's pay right gets an answer.
 * Written in the document's language; null when HR Core gives nothing.
 */
async function payOn(ctx: Ctx, employment: string, day: string, lang: Lang): Promise<string | null> {
  const t = strings.for(lang)
  const money = (m: Money) => new Intl.NumberFormat(lang, { style: 'currency', currency: m.currency }).format(Number(m.amount))
  const valid = (r: Record<string, unknown>) => typeof r.validFrom === 'string' && r.validFrom <= day && (typeof r.validTo !== 'string' || !r.validTo || r.validTo >= day)
  const [base, parts] = await Promise.all(['compensation@1', 'pay-component@1'].map((c) => quietly(() => formats(ctx).list(c, { where: { employment }, limit: 100 }), { items: [], next: null })))
  const pay = base!.items.filter(valid).sort((a, b) => String(b.validFrom).localeCompare(String(a.validFrom)))[0]
  const lines: string[] = []
  if (pay && isMoney(pay.amount)) lines.push(t('docPayBase', { amount: money(pay.amount), interval: t(`docPayInterval_${String(pay.interval)}` as Key) }))
  for (const p of parts!.items.filter(valid)) if (isMoney(p.amount)) lines.push(`${typeof p.name === 'string' && p.name ? p.name : t(p.kind === 'other' ? 'docPayKindOther' : (`docPayKind_${String(p.kind).replace(/-/g, '_')}` as Key))}: ${money(p.amount)}`)
  return lines.length ? lines.join('\n') : null
}

/** What Payroll data holds about the exit month (`payroll-exit@1` `exit`), as far as Offboarding reads it. */
type PayrollExit = {
  month: string | null
  closed: boolean
  payAmount: number | null
  payCurrency: string | null
  payInterval: string | null
  components: { name: string; kind: string; amount: number; currency: string }[]
  garnishment: boolean | null
  garnishments: string | null
  unpaidDues: string | null
  childrenKnown: boolean
  children: { name: string | null; birthDate: string }[]
}

/** Payroll's pay at the exit from a closed month, in the document's language; null without pay. */
function payrollPay(p: PayrollExit, lang: Lang): string | null {
  if (!p.closed || p.payAmount === null || !p.payCurrency) return null
  const t = strings.for(lang)
  const money = (amount: number, currency: string) => new Intl.NumberFormat(lang, { style: 'currency', currency }).format(amount)
  const interval = p.payInterval === 'year' || p.payInterval === 'hour' ? p.payInterval : 'month'
  const lines = [t('docPayBase', { amount: money(p.payAmount, p.payCurrency), interval: t(`docPayInterval_${interval}` as Key) })]
  for (const c of p.components) lines.push(`${c.name || t(c.kind === 'other' ? 'docPayKindOther' : (`docPayKind_${c.kind.replace(/-/g, '_')}` as Key))}: ${money(c.amount, c.currency)}`)
  return lines.join('\n')
}

/** The children Payroll data knows, one per line with the birth date in the document's language; null when it knows none. */
function childrenText(p: PayrollExit, lang: Lang): string | null {
  if (!p.childrenKnown || !p.children.length) return null
  const t = strings.for(lang)
  const day = (d: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
  return p.children.map((c) => (c.name ? t('docChildBorn', { name: c.name, date: day(c.birthDate) }) : t('docChildBornUnnamed', { date: day(c.birthDate) }))).join('\n')
}

async function gather(ctx: Ctx, run: Rec<'runs'>, doc: ExitDocument, hrYears: Value, lang: Lang): Promise<Omit<Content, 'edits'>> {
  const employment = (await employmentOf(ctx, run.employment)) as Employment | null
  const employee = await employeeOf(ctx, employment?.employee ?? null)
  const entity = await nameOf(ctx, employment?.legalEntity ?? run.legalEntity ?? null)
  // What the run copied from HR Core when it started stands in where HR Core gives nothing now (OPEN-233).
  const kept = (run.values ?? {}) as Record<string, unknown>
  const keptText = (k: string) => (typeof kept[k] === 'string' && kept[k] ? (kept[k] as string) : null)
  const exit = employment?.exitDate ?? keptText('exitDate')
  const needsLeave = doc.fields.some((fd) => fd.source.from === 'leave')
  let leaveRefused: Unanswered | null = null
  const leave = needsLeave
    ? await formats(ctx)
        .call('absence-payroll@1', 'exit', { employment: run.employment })
        .catch((err: unknown) => {
          leaveRefused = err instanceof OpenBaseError && err.status === 403 ? 'leaveNotHr' : 'leave'
          return { status: 'none' as const }
        })
    : { status: 'none' as const }
  const answer = leave.status === 'ok' ? (leave.result as { year?: number; unit?: 'days' | 'hours'; left?: number; inLieu?: number; figures?: Record<string, number>; sickDetails?: boolean }) : null
  const needsFte = doc.fields.some((fd) => fd.source.from === 'workingTime') && !!exit
  const fte = needsFte && exit ? await fteOn(ctx, run.employment, exit) : null
  const needsPay = doc.fields.some((fd) => fd.source.from === 'pay') && !!exit
  const needsPayroll = needsPay || doc.fields.some((fd) => fd.source.from === 'payroll')
  let payrollRefused: Unanswered | null = null
  const payrollAnswer = needsPayroll
    ? await formats(ctx)
        .call('payroll-exit@1', 'exit', { employment: run.employment })
        .catch((err: unknown) => {
          payrollRefused = err instanceof OpenBaseError && err.status === 403 ? 'payrollNotHr' : 'payroll'
          return { status: 'none' as const }
        })
    : { status: 'none' as const }
  const payroll = payrollAnswer.status === 'ok' ? (payrollAnswer.result as PayrollExit) : null
  // Pay from the closed exit month where Payroll data has it; else HR Core's pay on the last day, as before.
  const pay = needsPay && exit ? ((payroll && payrollPay(payroll, lang)) ?? (await payOn(ctx, run.employment, exit, lang))) : null
  const start = employment?.startDate ?? keptText('startDate')
  const reported = typeof hrYears === 'number' ? hrYears <= 10 : null
  const computed = start && exit ? offboardingPackFor(run.country).computed({ start, exit, filedReported: reported }) : {}
  const fromEmployee = (key: 'name' | 'firstName' | 'lastName') => employee?.[key] ?? keptText(key)
  const fromEmployment = (key: 'startDate' | 'exitDate' | 'jobTitle' | 'exitMode' | 'exitLegalBasis' | 'exitType') => employment?.[key] ?? (key === 'startDate' || key === 'exitDate' || key === 'jobTitle' ? keptText(key) : null)
  const auto: Record<string, Value> = {}
  for (const fd of doc.fields) {
    const src = fd.source
    let v: Value = null
    if (src.from === 'employee') v = fromEmployee(src.key)
    else if (src.from === 'employment') v = fromEmployment(src.key)
    else if (src.from === 'entity') v = entity.name ?? keptText('legalEntity')
    else if (src.from === 'workingTime') v = fte
    else if (src.from === 'computed') v = (computed[src.key] as Value | undefined) ?? null
    else if (src.from === 'pay') v = pay
    else if (src.from === 'payroll' && payroll) v = src.key === 'children' ? childrenText(payroll, lang) : src.key === 'garnishments' ? payroll.garnishments : payroll.unpaidDues
    else if (src.from === 'leave' && answer) {
      if (fd.health && !answer.sickDetails) v = null
      else if (src.key === 'year' || src.key === 'left' || src.key === 'inLieu') v = typeof answer[src.key] === 'number' ? (answer[src.key] as number) : null
      else v = typeof answer.figures?.[src.key] === 'number' ? answer.figures[src.key]! : 0
    }
    auto[fd.key] = v
  }
  const unanswered: Unanswered[] = []
  if (!employment || !employee || (doc.fields.some((fd) => fd.source.from === 'entity') && entity.unread)) unanswered.push('hrCore')
  if (needsLeave && !answer) unanswered.push(leaveRefused ?? 'leave')
  if (needsFte && fte === null) unanswered.push('workingTime')
  if (needsPayroll && !payroll) unanswered.push(payrollRefused ?? 'payroll')
  if (payroll && needsPay && payroll.month && !payroll.closed) unanswered.push('payrollOpen')
  if (payroll?.garnishment && !payroll.garnishments && doc.fields.some((fd) => fd.source.from === 'payroll' && fd.source.key === 'garnishments')) unanswered.push('payrollGarnishment')
  return { auto, unit: answer?.unit ?? null, sickDetails: Boolean(answer?.sickDetails), unanswered }
}

async function requireDocumentStep(ctx: Ctx, id: string) {
  const step = await ctx.db.collection('steps').get(id)
  if (!step) throw notFound('Step')
  const doc = documentOfStep(step)
  if (!doc) throw invalid('step: a step that draws an exit document')
  const run = await ctx.db.collection('runs').get(step.run)
  if (!run) throw notFound('Run')
  return { step, run, doc }
}

const view = (r: Rec<'documents'>, doc: ExitDocument) => {
  const c = (r.fields ?? { auto: {}, edits: {}, unit: null, sickDetails: false }) as Content
  return {
    id: r.id,
    kind: r.kind,
    state: r.state,
    language: r.language,
    unit: c.unit,
    sickDetails: c.sickDetails,
    fields: doc.fields.map((fd) => ({ key: fd.key, type: fd.type, source: fd.source.from, required: Boolean(fd.required), multiline: Boolean(fd.multiline), health: Boolean(fd.health), onRequest: Boolean(fd.onRequest), value: valueOf(c, fd), auto: c.auto[fd.key] ?? null, edited: fd.key in c.edits })),
    missing: missingOf(doc, c),
    unanswered: c.unanswered ?? [],
    pdf: r.pdf ?? null,
    issuedOn: r.issuedOn ?? null,
    filed: Boolean(r.filed),
    deliveredOn: r.deliveredOn ?? null,
    delivery: r.delivery ?? null,
    error: r.error ?? null,
  }
}

export const seedDocuments = defineAction(
  app,
  {
    title: 'Add the exit documents of a country',
    description:
      'Adds the exit documents of a country pack to the step library, or brings them up to date: Germany the leave certificate (OD22), Poland the work certificate (OP23, OP24) and the notice of the retention period (OP26). Each is a step whose document HR drafts from HR Core, HR Leave and the working time, completes and issues; HR puts the steps into templates. HR (offboarding) only.',
    effect: 'write',
    input: { country: f.string({ required: true, maxLength: 2 }) },
    output: { steps: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const pack = offboardingPackFor(input.country)
    if (!pack.country || !pack.documents.length) throw invalid('country: one with exit documents (DE, PL)')
    return { steps: await seedDocumentSteps(ctx, pack) }
  },
)

/** The library steps that draw a pack's exit documents, added or brought up to date; answers their ids by document. */
export async function seedDocumentSteps(ctx: Ctx, pack: OffboardingPack): Promise<Record<string, string>> {
  const rows = ctx.db.collection('library')
  const mine = new Map((await listAll(ctx, 'library', { country: pack.country ?? '' })).filter((r) => r.seed).map((r) => [r.seed as string, r]))
  const out: Record<string, string> = {}
  for (const doc of pack.documents) {
    const name = strings.byLanguage(docText(doc.kind, 'title')) as Texts
    const data = { kind: 'document' as const, name, items: [{ key: 'document', type: 'document', label: name, target: doc.kind }], country: pack.country, seed: `doc:${doc.kind}`, archived: false }
    const had = mine.get(`doc:${doc.kind}`)
    const saved = had ? await rows.update(had.id, data, { expectedVersion: had.version }) : await rows.insert(data)
    out[doc.kind] = saved.id
  }
  return out
}

export const draftDocument = defineAction(
  app,
  {
    title: 'Draft an exit document',
    description:
      'Drafts the exit document of a document step, or refreshes the draft: the values HR Core, HR Leave (its exit figures; sickness figures only with HR Leave’s sick details), HR Payroll data (pay from the closed exit month, garnishments, unpaid dues, children’s names) and the working time give, and the pack’s computed dates; what HR filled or corrected is kept. Answers every field with its value, the required ones still empty and the apps that gave nothing. In the country’s language unless HR names another. HR (offboarding) only; it asks the apps as the caller.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), language: f.enum(LOCALES) },
    output: { document: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const { step, run, doc } = await requireDocumentStep(ctx, input.step)
    const [had] = await ctx.db.collection('documents').list({ where: { step: step.id }, limit: 1 })
    if (had?.state === 'issued' || had?.state === 'rendering') return { document: view(had, doc) }
    const edits = ((had?.fields as Content | undefined)?.edits ?? {}) as Record<string, Value>
    const language = input.language ?? (had?.language as Lang | undefined) ?? DOCUMENT_LANGUAGE[run.country ?? ''] ?? 'en'
    const content: Content = { ...(await gather(ctx, run, doc, edits.years ?? null, language)), edits }
    const rows = ctx.db.collection('documents')
    const saved = had ? await rows.update(had.id, { fields: content, language, state: 'draft', error: null }, { expectedVersion: had.version }) : await rows.insert({ run: run.id, step: step.id, kind: doc.kind, language, fields: content, state: 'draft' })
    return { document: view(saved, doc) }
  },
)

const checkValue = (fd: DocumentField, v: unknown): string | null => {
  if (v === null || v === '') return null
  if (fd.type === 'number') return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e7 ? null : `${fd.key}: a number`
  if (fd.type === 'date') return isDay(v) ? null : `${fd.key}: a day as YYYY-MM-DD`
  return typeof v === 'string' && v.length <= (fd.multiline ? 4000 : 300) ? null : `${fd.key}: a text of at most ${fd.multiline ? 4000 : 300} characters`
}

export const saveDocument = defineAction(
  app,
  {
    title: 'Complete an exit document',
    description:
      'Saves what HR fills or corrects in a drafted exit document before it is issued: the values no app holds (in Poland the date of birth, a shortened notice), what HR Payroll data did not give (children’s names, garnishments, acknowledged unpaid dues), corrections of any figure, and pay when the person asked for it (HR Payroll data’s closed exit month or HR Core’s pay is offered, HR takes it over); null takes a field back to what the apps gave. Fields HR filled are marked as entered by HR. Also the language. HR (offboarding) only.',
    effect: 'write',
    input: { document: f.string({ required: true, maxLength: 80 }), fields: f.json({ description: '{ [field key]: value or null }' }), language: f.enum(LOCALES) },
    output: { document: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('documents').get(input.document)
    if (!had) throw notFound('Document')
    const doc = byKind.get(had.kind)
    if (!doc) throw notFound('Document')
    if (had.state === 'issued' || had.state === 'rendering') throw conflict('The document is issued; a correction is a new document')
    const content = { ...(had.fields as Content) }
    const edits = { ...content.edits }
    const issues: string[] = []
    if (input.fields !== undefined && input.fields !== null) {
      if (typeof input.fields !== 'object' || Array.isArray(input.fields)) throw invalid('fields: { key: value }')
      for (const [key, v] of Object.entries(input.fields as Record<string, unknown>)) {
        const fd = doc.fields.find((x) => x.key === key)
        if (!fd) issues.push(`${key}: not a field of this document`)
        else if (v === null) delete edits[key]
        else {
          const problem = checkValue(fd, v)
          if (problem) issues.push(problem)
          else edits[key] = typeof v === 'string' ? v.trim() : (v as number)
        }
      }
    }
    if (issues.length) throw invalid('Some values do not fit their field', issues)
    let next: Content = { ...content, edits }
    // A retention period HR decided changes the dates computed from it (OP26); another language rewrites the pay lines.
    const language = (input.language ?? had.language) as Lang
    if (('years' in edits && doc.fields.some((fd) => fd.source.from === 'computed')) || (input.language && input.language !== had.language)) {
      const run = await ctx.db.collection('runs').get(had.run)
      if (run) next = { ...(await gather(ctx, run, doc, edits.years ?? null, language)), edits }
    }
    const saved = await ctx.db.collection('documents').update(had.id, { fields: next, ...(input.language ? { language: input.language } : {}) }, { expectedVersion: had.version })
    return { document: view(saved, doc) }
  },
)

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The document as HTML in its language: title, the fields in order, the pack's fixed texts, place, date and signature lines. */
export function documentHtml(doc: ExitDocument, c: Content, lang: Lang, on: string): string {
  const t = strings.for(lang)
  const day = (d: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
  const num = (n: number) => new Intl.NumberFormat(lang, { maximumFractionDigits: 4 }).format(n)
  const unit = c.unit ? ` ${t(c.unit === 'hours' ? 'docUnit_hours' : 'docUnit_days')}` : ''
  const shown = (fd: DocumentField): string => {
    const v = valueOf(c, fd)
    if (v === null || v === '') return '—'
    if (fd.type === 'date' && typeof v === 'string') return day(v)
    if (fd.key === 'exitMode' && typeof v === 'string') return t(`exitMode_${v.replace(/-/g, '_')}` as Key)
    if (typeof v === 'number') return `${num(v)}${fd.source.from === 'leave' && 'unit' in fd.source && fd.source.unit ? unit : ''}`
    return String(v)
  }
  const vars: Record<string, string> = Object.fromEntries(doc.fields.map((fd) => [fd.key, shown(fd)]))
  const rows = doc.fields.map((fd) => `<tr><th>${escape(t(fieldLabel(fd.key)))}</th><td>${escape(shown(fd)).replace(/\n/g, '<br>')}</td></tr>`).join('')
  const texts = doc.texts.map((x) => `<p>${escape(t(docText(doc.kind, x), vars))}</p>`).join('')
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
body{font-family:Helvetica,Arial,sans-serif;font-size:10.5pt;color:#111}
h1{font-size:16pt;margin:0 0 14pt}
table{width:100%;border-collapse:collapse;margin-bottom:14pt}
th{text-align:left;font-weight:normal;color:#444;width:52%;vertical-align:top;padding:3pt 6pt 3pt 0;border-bottom:0.5pt solid #ddd}
td{vertical-align:top;padding:3pt 0;border-bottom:0.5pt solid #ddd}
p{margin:0 0 8pt}
.sign{margin-top:40pt;display:flex;justify-content:space-between}
.sign div{width:45%;border-top:0.5pt solid #111;padding-top:3pt;font-size:9pt;color:#444}
</style></head><body><h1>${escape(t(docText(doc.kind, 'title')))}</h1><table>${rows}</table>${texts}<div class="sign"><div>${escape(t('docPlaceDate', { date: day(on) }))}</div><div>${escape(t('docSignature'))}</div></div></body></html>`
}

export const issueDocument = defineAction(
  app,
  {
    title: 'Issue an exit document',
    description:
      'Draws a completed exit document as a PDF in its language. When the PDF is ready it is filed in the person’s personnel file in HR Core (the category the pack names; in Poland part C) and the step is done. Refused while a required field is empty. A Polish work certificate is issued on the last day whatever else is open (art. 97 § 1³ KP). HR (offboarding) only, as HR of the person in HR Core.',
    effect: 'write',
    input: { document: f.string({ required: true, maxLength: 80 }) },
    output: { id: f.string({ required: true }), job: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('documents').get(input.document)
    if (!had) throw notFound('Document')
    const doc = byKind.get(had.kind)
    if (!doc) throw notFound('Document')
    if (had.state === 'issued' || had.state === 'rendering') throw conflict('The document is already issued or being drawn')
    const content = had.fields as Content
    const missing = missingOf(doc, content)
    if (missing.length) throw invalid('Fill these fields first', missing)
    const lang = had.language as Lang
    const run = await ctx.db.collection('runs').get(had.run)
    const day = await runDay(ctx, run ?? {})
    // The document is marked as being drawn before the job starts: a quick job's trigger must find it so.
    const rendering = await ctx.db.collection('documents').update(had.id, { state: 'rendering', job: null, error: null }, { expectedVersion: had.version })
    let job: { id: string }
    try {
      job = await ctx.files.renderPdf({
        html: documentHtml(doc, content, lang, day),
        page: { size: 'A4', margin: '20mm' },
        name: `${strings.for(lang)(docText(doc.kind, 'title'))} ${run?.name ?? ''}`.trim().slice(0, 150),
        into: { collection: 'documents', field: 'pdf' },
        trigger: 'documentDrawn',
        data: { document: had.id },
      })
    } catch (err) {
      await ctx.db.collection('documents').update(rendering.id, { state: had.state, error: null }, { expectedVersion: rendering.version })
      throw err
    }
    await again(async () => {
      const fresh = await ctx.db.collection('documents').get(had.id)
      if (fresh?.state === 'rendering' && !fresh.job) await ctx.db.collection('documents').update(fresh.id, { job: job.id }, { expectedVersion: fresh.version })
    })
    return { id: had.id, job: job.id }
  },
)

/**
 * The PDF of an exit document is ready (or failed). Runs as the HR person who issued it: the document is filed in
 * the personnel file through HR Core's `employee@1` `file` (only an HR person may file), and its step is done.
 */
export const documentDrawn = defineTrigger(app, { on: { files: true }, as: 'actor', description: 'Files an issued exit document in the personnel file' }, async (event, ctx) => {
  if (event.kind !== 'files') return
  const id = (event.data as { document?: string } | null)?.document
  if (!id) return
  // issueDocument may still be noting the job: read the document again on a conflict.
  const issued = await again(async () => {
    const had = await ctx.db.collection('documents').get(id)
    if (!had || had.state !== 'rendering') return null
    if (event.status !== 'done' || !event.file) {
      await ctx.db.collection('documents').update(had.id, { state: 'failed', job: null, error: String(event.error ?? 'failed').slice(0, 500) }, { expectedVersion: had.version })
      return null
    }
    const issuedOn = await runDay(ctx, (await ctx.db.collection('runs').get(had.run)) ?? {})
    return ctx.db.collection('documents').update(had.id, { state: 'issued', pdf: event.file as never, job: null, issuedOn, issuedBy: ctx.user.id }, { expectedVersion: had.version })
  })
  if (!issued) return
  await fileDocument(ctx, issued)
  const step = issued.step ? await ctx.db.collection('steps').get(issued.step) : null
  if (step?.state === 'open') await updateStep(ctx, step.id, (s) => (s.state === 'open' ? { state: 'done', doneBy: ctx.user.id, doneAt: new Date().toISOString() } : null))
  if (step) await refreshRun(ctx, step.run)
})

/** Files an issued document in the personnel file once; answers whether it is filed. */
export async function fileDocument(ctx: Ctx, r: Rec<'documents'>): Promise<boolean> {
  if (r.filed) return true
  const doc = byKind.get(r.kind)
  const run = await ctx.db.collection('runs').get(r.run)
  if (!doc || !run || !r.pdf) return false
  const document = await quietly(() => ctx.files.grant({ collection: 'documents', id: r.id, field: 'pdf' }), null)
  if (!document) return false
  const title = strings.for(r.language as Lang)(docText(doc.kind, 'title')).slice(0, 200)
  const date = r.issuedOn ?? (await runDay(ctx, run))
  const res = await quietly(() => formats(ctx).call('employee@1', 'file', { employee: run.employee, document, category: doc.category, ...(doc.part ? { part: doc.part } : {}), title, date, notify: false }), null)
  const filed = res?.status === 'ok' && typeof res.result.id === 'string' ? res.result.id : null
  if (!filed) return false
  const fresh = await ctx.db.collection('documents').get(r.id)
  if (fresh) await ctx.db.collection('documents').update(fresh.id, { filed }, { expectedVersion: fresh.version })
  return true
}

export const fileExitDocument = defineAction(
  app,
  {
    title: 'File an exit document again',
    description: 'Files an issued exit document in the personnel file when that did not work when it was issued (HR Core refused or was not there). HR (offboarding) only, as HR of the person in HR Core.',
    effect: 'write',
    input: { document: f.string({ required: true, maxLength: 80 }) },
    output: { filed: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('documents').get(input.document)
    if (!had) throw notFound('Document')
    if (had.state !== 'issued') throw conflict('The document is not issued yet')
    return { filed: await fileDocument(ctx, had) }
  },
)

export const recordDelivery = defineAction(
  app,
  {
    title: 'Record how an exit document was handed over',
    description:
      'Records the day and the way an issued exit document reached the person: in person, by post, to someone the person authorised, or electronically with proof of delivery (OP23, OP26). A Polish work certificate is due on the last day; by post within seven days when handing it over is impossible. HR (offboarding) only.',
    effect: 'write',
    input: { document: f.string({ required: true, maxLength: 80 }), on: f.date({ required: true }), how: f.enum(DOCUMENT_DELIVERY, { required: true }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('documents').get(input.document)
    if (!had) throw notFound('Document')
    if (had.state !== 'issued') throw conflict('The document is not issued yet')
    if (had.issuedOn && input.on < had.issuedOn) throw invalid('on: not before the day it was issued')
    return { id: (await ctx.db.collection('documents').update(had.id, { deliveredOn: input.on, delivery: input.how }, { expectedVersion: had.version })).id }
  },
)

export const documentsOf = defineAction(
  app,
  {
    title: 'Exit documents of an offboarding',
    description: 'The exit documents of a run or of one of its steps, with their fields, state, PDF and delivery. HR (offboarding) only.',
    effect: 'read',
    input: { run: f.string({ maxLength: 80 }), step: f.string({ maxLength: 80 }) },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!input.run && !input.step) throw invalid('run or step')
    const rows = await listAll(ctx, 'documents', input.step ? { step: input.step } : { run: input.run })
    return { items: rows.flatMap((r) => (byKind.get(r.kind) ? [view(r, byKind.get(r.kind) as ExitDocument)] : [])) }
  },
)
