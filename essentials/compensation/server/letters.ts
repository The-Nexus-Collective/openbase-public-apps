import { defineAction, defineTrigger, pageSize } from '@openbase/app-sdk/server'
import { f, type Money, type Person } from '@openbase/app-sdk'
import app from '../openbase.app'
import { keepLetterReaders } from './letter-readers'
import { percentOf } from '../shared/cycles'
import { onTarget } from '../shared/letter-values'
import { strings } from '../shared/strings'
import { companyDay, formats, placesOf, quietly, text } from './hr'
import { conflict, listAll, notFound, requireHr, type Ctx, type Rec } from './model'
import { fillTemplate, settingFor, signedCopy, templatesOf, valuesOf } from './letter-templates'

const money = (v: unknown): Money | null => {
  const m = v as Money | null | undefined
  return m && typeof m.amount === 'string' && typeof m.currency === 'string' ? { amount: m.amount, currency: m.currency } : null
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The company's day a letter is made on. */
export async function todayOf(ctx: Ctx): Promise<string> {
  return companyDay((await placesOf(ctx)).entities)
}

/** The language a letter is written in: the person's own, else the one of their legal entity's country, else English. */
export async function languageOf(ctx: Ctx, r: Rec<'participants'>): Promise<string> {
  return personLanguage(ctx, r.employee ?? null, r.legalEntity ?? null)
}

const BY_COUNTRY: Record<string, string> = { DE: 'de', AT: 'de', PL: 'pl', NO: 'nb' }

/** The language Compensation writes in: the one the person chose if it is spoken here, else their legal entity's country's, else English. */
export function languageFor(own: Pick<Person, 'language' | 'locale'> | null | undefined, country: string | null | undefined): string {
  const chosen = own?.language ?? own?.locale
  if (chosen && strings.languages.includes(chosen)) return chosen
  return BY_COUNTRY[country ?? ''] ?? strings.source
}

/** A person's language for what Compensation writes to them: their own, else their legal entity's country's, else English. */
export async function personLanguage(ctx: Ctx, employee: string | null, legalEntity: string | null): Promise<string> {
  const person = employee ? await quietly(() => formats(ctx).get(employee), null) : null
  const account = text(person?.account)
  const own = account ? await quietly(() => ctx.people.get(account), null) : null
  const chosen = own?.language ?? own?.locale
  if (chosen && strings.languages.includes(chosen)) return chosen
  const entity = legalEntity ? await quietly(() => formats(ctx).get(legalEntity), null) : null
  return languageFor(null, text(entity?.country))
}

/** The people behind these accounts as the workspace knows them, in pages of up to 200 ids. */
export async function peopleOf(ctx: Ctx, accounts: readonly string[]): Promise<Map<string, Person>> {
  const ids = [...new Set(accounts)]
  const size = pageSize(ctx, 200)
  const pages = await Promise.all(Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => quietly(() => ctx.people.list({ ids: ids.slice(i * size, (i + 1) * size), limit: size }), [])))
  return new Map(pages.flat().map((p) => [p.id, p]))
}

/** A reward letter as a page: what changes from which day, in the reader's language and number format; nothing else about the person. */
export type LetterRow = { name?: string | null; base?: Money | null; interval?: string | null; newBase?: Money | null; newJobName?: string | null; newTargetBonus?: Money | null; oneTime?: Money | null; effectiveDate?: string | null; rating?: string | null; paymentsPerYear?: number | null; weeklyHours?: number | null; targetBonus?: Money | null; targetRecurrence?: string | null }

/** `made` is the company's day the letter is made, written under the employer's name. */
export function letterHtml(r: LetterRow, cycle: string, employer: string, language: string, made: string): string {
  const t = strings.for(language)
  const amount = (m: Money) => new Intl.NumberFormat(language, { style: 'currency', currency: m.currency }).format(Number(m.amount))
  const day = (d: string) => new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
  const per = (i: string | null | undefined) => t(`per_${i ?? 'month'}` as 'per_month')
  const base = money(r.base)
  const newBase = money(r.newBase)
  const from = r.effectiveDate ? day(r.effectiveDate) : ''
  const target = money(r.newTargetBonus) ?? money(r.targetBonus)
  // On-target earnings only where a target bonus is agreed: base and bonus a year, with their shares.
  const ote = target ? onTarget(newBase ?? base, r.interval ?? null, r.paymentsPerYear, r.weeklyHours, target, r.targetRecurrence) : null
  const share = (x: number) => `${new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(x)} %`
  const lines = [
    newBase && base ? t('letterBase', { from: `${amount(base)} ${per(r.interval)}`, to: `${amount(newBase)} ${per(r.interval)}`, percent: new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(percentOf(base, newBase)) + ' %' }) : null,
    r.newJobName ? t('letterJob', { job: r.newJobName }) : null,
    money(r.newTargetBonus) ? t('letterTarget', { amount: amount(money(r.newTargetBonus)!) }) : null,
    money(r.oneTime) ? t('letterOneTime', { amount: amount(money(r.oneTime)!) }) : null,
    ote ? t('letterOte', { amount: amount(ote.total), base: share(ote.baseShare), bonus: share(Math.round((100 - ote.baseShare) * 10) / 10) }) : null,
  ].filter((x): x is string => Boolean(x))
  return `<!doctype html><html lang="${escape(language)}"><head><meta charset="utf-8"><title>${escape(t('letterHeading', { date: from }))}</title><style>
body{font-family:Helvetica,Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111}h1{font-size:15pt;margin:0 0 18pt}ul{padding-left:16pt}p{margin:0 0 10pt}.from{color:#555;margin-bottom:28pt}
</style></head><body>
<p class="from">${escape(employer)}<br>${escape(day(made))}</p>
<h1>${escape(t('letterHeading', { date: from }))}</h1>
<p>${escape(t('letterHello', { name: r.name ?? '' }))}</p>
<p>${escape(t('letterIntro', { cycle, date: from }))}</p>
${r.rating ? `<p>${escape(t('letterRating', { rating: r.rating }))}</p>
` : ''}<ul>${lines.map((l) => `<li>${escape(l)}</li>`).join('')}</ul>
<p>${escape(t('letterRest'))}</p>
<p>${escape(t('letterBye'))}<br>${escape(employer)}</p>
</body></html>`
}

const changed = (r: Rec<'participants'>) => r.state === 'approved' && Boolean(r.newBase || r.newJob || r.newTargetBonus || r.oneTime)

export const makeLetters = defineAction(
  app,
  {
    title: 'Make reward letters',
    description:
      'Makes a reward letter for everyone whose change a completed cycle approved: what changes from which day (base pay with the raise in percent, a new job, a target bonus, a one-time payment), in the person’s language, as a PDF on their row. Where HR chose a template for the person’s legal entity and language, the letter comes from it, filled with the values in the person’s language; with no template, or the template gone or no template app, Compensation’s base letter is used and the cycle says why. A Word template may take a moment to become a PDF: those rows say so and are finished by making letters again. HR (compensation). Letters already made are made again with the current values.',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('cycles').get(input.cycle)
    if (!c) throw notFound('Cycle')
    if (c.state !== 'completed') throw conflict('Reward letters are made once the cycle is completed')
    let made = 0
    let pending = 0
    let hint: 'templateGone' | 'noTemplateApp' | null = null
    const today = companyDay((await placesOf(ctx)).entities)
    const settings = await listAll(ctx, 'letterTemplates')
    const options = settings.some((s) => s.template) ? await templatesOf(ctx) : { available: false, templates: [] }
    for (const r of await listAll(ctx, 'participants', { cycle: c.id })) {
      if (!changed(r)) continue
      const entity = r.legalEntity ? await quietly(() => formats(ctx).get(r.legalEntity!), null) : null
      const language = await languageOf(ctx, r)
      const setting = settingFor(settings, r.legalEntity, language)
      const template = setting?.template ? options.templates.find((t) => t.id === setting.template) : undefined
      if (setting?.template && !template) hint = options.available ? 'templateGone' : 'noTemplateApp'
      if (template) {
        const name = `${c.name} – ${r.name ?? ''}`
        const ask = r.letterPending ? { preview: r.letterPending } : { template: template.id, values: valuesOf(r, c.name, text(entity?.name) ?? '', language, today) }
        const filled = await fillTemplate(ctx, ask, { collection: 'participants', field: 'letter', name })
        if (filled.state === 'ready' && filled.file) {
          await ctx.db.collection('participants').update(r.id, { letter: filled.file as never, letterFrom: 'template', letterPending: null, letterFiled: null, letterRequest: null, signState: null, signedLetter: null })
          made++
          continue
        }
        if (filled.state === 'converting') {
          await ctx.db.collection('participants').update(r.id, { letterPending: filled.pending })
          pending++
          continue
        }
      }
      await ctx.db.collection('participants').update(r.id, { letterFrom: 'base', letterPending: null, letterRequest: null, signState: null, signedLetter: null })
      await ctx.files.renderPdf({
        html: letterHtml(r, c.name, text(entity?.name) ?? '', language, today),
        page: { size: 'A4', margin: '25mm' },
        name: `${c.name} – ${r.name ?? ''}`.slice(0, 150),
        into: { collection: 'participants', field: 'letter' },
        trigger: 'letterMade',
        data: { row: r.id },
      })
      made++
    }
    await ctx.db.collection('cycles').update(c.id, { letterHint: hint })
    // Letters filled from a template are on their rows now; base letters get their readers once rendered (letterMade).
    if (made > pending) await keepLetterReaders(ctx, { cycle: c.id })
    return { made, pending, hint }
  },
)

export const letterMade = defineTrigger(app, { on: { files: true }, as: 'actor', description: 'Keeps a reward letter on its row' }, async (event, ctx) => {
  if (event.kind !== 'files' || event.status !== 'done' || !event.file) return
  const { row } = (event.data ?? {}) as { row?: string }
  const r = row ? await ctx.db.collection('participants').get(row) : null
  if (!r) return
  await ctx.db.collection('participants').update(r.id, { letter: event.file as never, letterFiled: null })
  await keepLetterReaders(ctx, { cycle: r.cycle, employment: r.employment })
})

export const fileLetters = defineAction(
  app,
  {
    title: 'File reward letters',
    description:
      'Files every reward letter of a cycle not filed yet into the person’s personnel file in HR Core (employee@1 file, in the category HR chose for the legal entity, else correspondence), as the caller, and tells the person. A letter sent to sign for receipt is filed once signed, as the signed copy. HR (compensation) who may file documents for these people in HR Core.',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('cycles').get(input.cycle)
    if (!c) throw notFound('Cycle')
    let filed = 0
    let refused = 0
    let waiting = 0
    const settings = await listAll(ctx, 'letterTemplates')
    for (const r of await listAll(ctx, 'participants', { cycle: c.id })) {
      if (!r.letter || r.letterFiled || !r.employee) continue
      // A letter out to sign for receipt waits for the signature; its signed copy is what goes into the file.
      if (r.signState === 'sent') {
        waiting++
        continue
      }
      const signed = r.signState === 'signed' ? await quietly(() => signedCopy(ctx, r), false) : false
      const fresh = signed ? await ctx.db.collection('participants').get(r.id) : r
      const field = signed && fresh?.signedLetter ? 'signedLetter' : 'letter'
      const category = settingFor(settings, r.legalEntity, await languageOf(ctx, r))?.category ?? 'correspondence'
      const document = await quietly(() => ctx.files.grant({ collection: 'participants', id: r.id, field }), null)
      const res = document
        ? await quietly(
            () =>
              (formats(ctx) as unknown as { call(format: string, action: string, input: Record<string, unknown>, options: { idempotencyKey: string }): Promise<{ status: string; result?: { id?: string } }> }).call(
                'employee@1',
                'file',
                { employee: r.employee, document, category, title: `${c.name} – ${r.name ?? ''}`.slice(0, 200), ...(r.effectiveDate ? { date: r.effectiveDate } : {}), notify: true },
                { idempotencyKey: `letter:${r.id}:${r.version}` },
              ),
            null,
          )
        : null
      const id = res?.status === 'ok' ? res.result?.id : null
      if (id) {
        await ctx.db.collection('participants').update(r.id, { letterFiled: String(id).slice(0, 100) })
        filed++
      } else refused++
    }
    return { filed, refused, waiting }
  },
)
