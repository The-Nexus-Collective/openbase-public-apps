import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Component } from '../shared/gap'
import { cents, effectiveYearly, type PayInterval } from '../shared/pay'
import { statementOf, type Contribution, type StatementLine } from '../shared/statement'
import { strings, type Key } from '../shared/strings'
import { companyDay, everyOf, inEffect, nameOf, num, placesOf, quietly, text, type Item } from './hr'
import { languageFor, peopleOf } from './letters'
import { invalid, isHr, listAll, requireHr, type Ctx } from './model'

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Every language's text of a string, for a notification in each reader's language. */
function everyLanguage(key: Key): { title: string; translations: Record<string, { title: string }> } {
  const all = Object.fromEntries(strings.languages.map((l) => [l, strings.for(l)(key)]))
  const { [strings.source]: title, ...rest } = all
  return { title: title ?? '', translations: Object.fromEntries(Object.entries(rest).map(([l, t]) => [l, { title: t }])) }
}

/** A statement as a page that becomes its PDF: the person's figures in their language, and the notice of their right to pay information. */
export function statementHtml(s: { lines: StatementLine[]; pay: number; total: number }, person: string, employer: string, year: number, currency: string, language: string, made: string): string {
  const t = strings.for(language)
  const amount = (c: number) => new Intl.NumberFormat(language, { style: 'currency', currency }).format(c / 100)
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${made}T00:00:00Z`))
  const label = (l: StatementLine) => (l.key === 'contribution' ? (l.label ?? '') : l.key === 'base' ? t('stmtBase') : l.key === 'target' ? t('stmtTarget') : `${t(!l.label || l.label === 'other' ? 'kindOtherPay' : (`kind_${l.label}` as Key))}${l.key === 'oneTime' ? ` (${t('stmtOnce')})` : ''}`)
  const row = (l: StatementLine) => `<tr><th scope="row">${escape(label(l))}</th><td class="n">${escape(amount(l.cents))}</td></tr>`
  const pay = s.lines.filter((l) => l.key === 'base' || l.key === 'component' || l.key === 'oneTime')
  const extra = s.lines.filter((l) => l.key === 'contribution')
  const target = s.lines.filter((l) => l.key === 'target')
  // A tagged PDF reads the language, the title and the headings; row headers name each amount for a screen reader (Art. 8).
  return `<!doctype html><html lang="${escape(language)}"><head><meta charset="utf-8"><title>${escape(t('stmtHeading', { year }))}</title><style>
body{font-family:Helvetica,Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111}h1{font-size:15pt;margin:0 0 6pt}h2{font-size:12pt;margin:18pt 0 6pt}table{width:100%;border-collapse:collapse}th,td{padding:3pt 0;border-bottom:1px solid #ddd}th{text-align:left;font-weight:normal}.n{text-align:right;white-space:nowrap}.sum th,.sum td{font-weight:bold;border-bottom:none}.from{color:#555;margin-bottom:24pt}.note{color:#555;font-size:9.5pt}
</style></head><body>
<p class="from">${escape(employer)}<br>${escape(day)}</p>
<h1>${escape(t('stmtHeading', { year }))}</h1>
<p>${escape(t('stmtHello', { name: person }))}</p>
<h2>${escape(t('stmtPay'))}</h2>
<table>${pay.map(row).join('')}<tr class="sum"><th scope="row">${escape(t('stmtPaySum'))}</th><td class="n">${escape(amount(s.pay))}</td></tr></table>
${extra.length ? `<h2>${escape(t('stmtEmployer'))}</h2><table>${extra.map(row).join('')}</table>` : ''}
<table><tr class="sum"><th scope="row">${escape(t('stmtTotal'))}</th><td class="n">${escape(amount(s.total))}</td></tr></table>
${target.length ? `<p>${escape(t('stmtTargetNote', { amount: amount(target[0]!.cents) }))}</p>` : ''}
<h2>${escape(t('stmtRightTitle'))}</h2>
<p>${escape(t('stmtRight'))}</p>
<p class="note">${escape(t('stmtNote'))}</p>
</body></html>`
}

export const statementData = defineAction(
  app,
  {
    description: 'The caller’s own total compensation statements with links to open them; for HR (compensation) also each legal entity with its employer contributions and how many statements each year has.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const [hr, all] = await Promise.all([isHr(ctx), listAll(ctx, 'statements')])
    const own = await Promise.all(
      all
        .filter((s) => s.person === ctx.user.id && s.file)
        .sort((a, b) => b.year - a.year)
        .map(async (s) => ({ id: s.id, year: s.year, legalEntityName: s.legalEntityName ?? '', link: (await quietly(() => ctx.files.link(s.file!.id), null))?.url ?? null })),
    )
    if (!hr) return { hr, own, entities: [] }
    const [places, settings] = await Promise.all([placesOf(ctx), listAll(ctx, 'contributions')])
    return {
      hr,
      own,
      entities: places.entities.map((e) => ({
        ref: e.ref,
        name: e.name,
        contributions: settings.filter((x) => x.legalEntity === e.ref).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((c) => ({ id: c.id, label: c.label, kind: c.kind, value: c.value })),
        made: Object.entries(all.filter((s) => s.legalEntity === e.ref).reduce<Record<number, number>>((acc, s) => ({ ...acc, [s.year]: (acc[s.year] ?? 0) + 1 }), {})).map(([year, count]) => ({ year: Number(year), count })),
      })),
    }
  },
)

export const saveContribution = defineAction(
  app,
  {
    title: 'Save an employer contribution',
    description: 'Adds or changes one thing a legal entity’s statements show on top of pay: a label in HR’s words and a percent of the pay in the statement (up to 100) or a yearly amount in the legal entity’s currency; at most 20 per legal entity. Nothing is computed as payroll would. HR (compensation).',
    effect: 'write',
    input: {
      contribution: f.ref('contributions', { label: 'Contribution', description: 'Empty adds one.' }),
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      label: f.string({ required: true, maxLength: 100, label: 'What' }),
      kind: f.enum(['percent', 'amount'] as const, { required: true, label: 'As' }),
      value: f.number({ required: true, min: 0, label: 'Value' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const label = input.label.trim()
    if (!label) throw invalid('Say what the employer adds', ['label'])
    if (input.kind === 'percent' && input.value > 100) throw invalid('A percent up to 100', ['value'])
    const [places, have] = await Promise.all([placesOf(ctx), listAll(ctx, 'contributions', { legalEntity: input.legalEntity })])
    if (!places.entities.some((e) => e.ref === input.legalEntity)) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const values = { legalEntity: input.legalEntity, label, kind: input.kind, value: input.value }
    if (input.contribution) {
      if (!have.some((c) => c.id === input.contribution)) throw invalid('That is no contribution of this legal entity', ['contribution'])
      return ctx.db.collection('contributions').update(input.contribution, values)
    }
    if (have.length >= 20) throw invalid('At most 20 per legal entity', ['legalEntity'])
    return ctx.db.collection('contributions').insert({ ...values, position: have.length })
  },
)

export const deleteContribution = defineAction(
  app,
  {
    title: 'Remove an employer contribution',
    description: 'Removes one thing a legal entity’s statements show on top of pay; statements made already stay. HR (compensation).',
    effect: 'write',
    input: { contribution: f.ref('contributions', { required: true, label: 'Contribution' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    await ctx.db.collection('contributions').delete(input.contribution)
    return { deleted: true }
  },
)

export const makeStatements = defineAction(
  app,
  {
    title: 'Make the yearly statements',
    description:
      'Makes the total compensation statement of a year for everyone of a legal entity with a running employment and an account, as the HR person: base pay of the year as paid, recurring components for a year, one-time payments of the year, the target bonus apart, and the employer contributions HR entered; a PDF in the person’s language with the notice of their right to pay information. Each person is told and reads theirs; the notice of the year counts as sent. Made again it replaces the year’s statement. HR (compensation) with HR Core’s pay right.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      year: f.number({ required: true, integer: true, min: 2020, max: 2100, label: 'Year' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    // Everything the year's statements need, read in one round: a wrong legal entity or year is rare and refused after.
    const [places, employments, people, pay, time, components, settings, ofYear, notices] = await Promise.all([
      placesOf(ctx),
      everyOf(ctx, 'employment@1', { legalEntity: input.legalEntity }),
      everyOf(ctx, 'employee@1'),
      everyOf(ctx, 'compensation@1'),
      everyOf(ctx, 'working-time@1'),
      everyOf(ctx, 'pay-component@1'),
      listAll(ctx, 'contributions', { legalEntity: input.legalEntity }),
      listAll(ctx, 'statements', { year: input.year }),
      listAll(ctx, 'notices', { legalEntity: input.legalEntity }),
    ])
    const entity = places.entities.find((e) => e.ref === input.legalEntity)
    if (!entity) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const today = companyDay(places.entities)
    if (`${input.year}-01-01` > today) throw invalid('That year has not begun', ['year'])
    const day = `${input.year}-12-31` < today ? `${input.year}-12-31` : today
    const currency = entity.currency ?? 'EUR'
    const contributions: Contribution[] = settings.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((c) => ({ label: c.label, kind: c.kind, value: c.value }))
    const of = (items: Item[], employment: string) => items.filter((i) => text(i.employment) === employment)
    const running = employments.filter((x) => runsOn(x, day))
    const due = running.flatMap((e) => {
      const person = people.find((p) => p.ref === text(e.employee))
      const account = text(person?.account)
      const base = inEffect(of(pay, e.ref), day)
      const hours = inEffect(of(time, e.ref), day)
      const amount = base?.amount as Money | undefined
      const yearly = amount && text(base?.interval) ? effectiveYearly({ amount, interval: text(base?.interval) as PayInterval, paymentsPerYear: num(base?.paymentsPerYear) }, { weeklyHours: num(hours?.weeklyHours), fullTimeHours: num(hours?.fullTimeHours) }) : null
      if (!account || !yearly || yearly.currency !== currency) return []
      return [{ e, person, account, s: statementOf({ base: cents(yearly.amount), components: of(components, e.ref) as unknown as Component[], year: input.year, day, currency, contributions }) }]
    })
    const readers = await peopleOf(ctx, due.map((d) => d.account))
    const have = new Map(ofYear.map((m) => [m.employment, m]))
    // One PDF per person: renderPdf takes one document, and the statement it lands on has a file field, which ctx.db.atomic refuses.
    for (const { e, person, account, s } of due) {
      const language = languageFor(readers.get(account), entity.country)
      const row = have.get(e.ref) ?? (await ctx.db.collection('statements').insert({ person: account, employee: text(e.employee)!, employment: e.ref, legalEntity: input.legalEntity, legalEntityName: entity.name, year: input.year }))
      await ctx.files.renderPdf({
        html: statementHtml(s, nameOf(person), entity.name, input.year, currency, language, today),
        page: { size: 'A4', margin: '25mm' },
        name: `${strings.for(language)('stmtHeading', { year: input.year })} – ${nameOf(person)}`.slice(0, 150),
        into: { collection: 'statements', field: 'file' },
        trigger: 'statementMade',
        data: { statement: row.id, madeOn: today },
      })
    }
    // The statement carries the yearly notice of the right to pay information (C11, CE13): the year's notice counts as sent.
    if (due.length) {
      const year = Number(today.slice(0, 4))
      const notice = notices.find((n) => n.year === year)
      const values = { legalEntity: input.legalEntity, year, sentOn: today, sentBy: ctx.user.id, people: due.length }
      if (notice) await ctx.db.collection('notices').update(notice.id, values)
      else await ctx.db.collection('notices').insert(values)
    }
    return { made: due.length, skipped: running.length - due.length }
  },
)

export const statementMade = defineTrigger(app, { on: { files: true }, as: 'actor', description: 'Keeps a yearly statement on its record and tells the person' }, async (event, ctx) => {
  if (event.kind !== 'files' || event.status !== 'done' || !event.file) return
  const { statement, madeOn } = (event.data ?? {}) as { statement?: string; madeOn?: string }
  const s = statement ? await ctx.db.collection('statements').get(statement) : null
  if (!s) return
  // The company's day the action made the statement on, as its PDF is dated; jobs started without it read the day again.
  const today = madeOn ?? companyDay((await placesOf(ctx)).entities)
  await ctx.db.collection('statements').update(s.id, { file: event.file as never, madeOn: today })
  const words = everyLanguage('notifyStatement')
  await quietly(() => ctx.notify({ to: [s.person], title: words.title, translations: words.translations, path: '/transparency', key: `statement:${s.id}:${today}`, record: { collection: 'statements', id: s.id } }), null)
})
