import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { STATEMENT_ITEMS, type StatementItem } from '../shared/statement'
import { gathers, NACHWG_SINCE, needsChangeStatement, owed, requestDue, termChangeNotice } from '../shared/term-changes'
import { conflict, forbidden, hrOfPerson, hrScope, invalid, listAll, notFound, teamMembers, type Ctx, type Rec } from './model'
import { companyHr } from './reminders'
import { dateIn } from '../shared/dates'
import type { PersonDay } from './zones'
import { dayOf } from './zones'

type TermChange = Rec<'termChanges'>

const itemsOf = (r: TermChange): StatementItem[] => (Array.isArray(r.items) ? r.items.filter((i): i is StatementItem => (STATEMENT_ITEMS as readonly string[]).includes(i as string)) : [])

const view = (r: TermChange) => ({
  id: r.id,
  employment: r.employment,
  kind: r.kind,
  items: itemsOf(r),
  effectiveOn: r.effectiveOn ?? null,
  receivedOn: r.receivedOn ?? null,
  dueOn: r.dueOn,
  dueRestOn: r.dueRestOn ?? null,
  statedOn: r.statedOn ?? null,
  givenOutside: Boolean(r.givenOutside),
  closedBy: r.closedBy ?? null,
  closedAt: r.closedAt ?? null,
})

async function countryOf(ctx: Ctx, e: Rec<'employments'>): Promise<string | null> {
  return (await ctx.db.collection('legalEntities').get(e.legalEntity))?.country ?? null
}

/**
 * Notes that terms of the statement change on `effectiveOn`, so HR gives the
 * statement of the change by that day. Changes still ahead gather in one
 * open change, due on the earliest day: one statement before the first
 * covers them all. A change whose day has come, typically entered after the
 * fact, keeps a change of its own with its own day (`gathers`), so it never
 * takes the earlier day of another change that is still owed, nor lends its
 * own to one. Called where HR Core writes pay, pay components, working time,
 * org values and contract dates.
 */
export async function noteTermChange(ctx: Ctx, e: Rec<'employments'>, items: readonly StatementItem[], effectiveOn: string): Promise<void> {
  if (!items.length || !needsChangeStatement(e, await countryOf(ctx, e), effectiveOn)) return
  const rows = ctx.db.collection('termChanges')
  const day = await dayOf(ctx, e)
  const open = (await listAll(ctx, 'termChanges', { employment: e.id })).find((r) => r.kind === 'change' && owed(r) && gathers(r.effectiveOn ?? r.dueOn, effectiveOn, day))
  const hr = (await teamMembers(ctx, [e])).team
  if (!open) {
    await rows.insert({ employment: e.id, employee: e.employee, kind: 'change', items: [...new Set(items)].sort(), effectiveOn, dueOn: effectiveOn, hr })
    return
  }
  const merged = [...new Set([...itemsOf(open), ...items])].sort()
  const first = (open.effectiveOn ?? open.dueOn) < effectiveOn ? (open.effectiveOn ?? open.dueOn) : effectiveOn
  await rows.update(open.id, { items: merged, effectiveOn: first, dueOn: first, hr })
}

async function requireTermsHr(ctx: Ctx, e: Rec<'employments'>): Promise<void> {
  if (ctx.user.app || !(await hrOfPerson(ctx, await hrScope(ctx), e.employee))) throw forbidden('Only HR of this person handles the statement of the terms')
}

async function employmentOf(ctx: Ctx, id: string): Promise<Rec<'employments'>> {
  const e = await ctx.db.collection('employments').get(id)
  if (!e) throw notFound('Employment')
  return e
}

export const termChangeList = defineAction(
  app,
  {
    description: 'The statements of the essential terms HR owes for a person’s employments, newest first: changes HR Core noticed (pay, working time, leave, job, place, fixed term, probation), due on the day they take effect (§ 3 NachwG, art. 29 § 3² KP), and requests (§ 5 NachwG), with when they were given, whether HR recorded them as given outside Openbase, and who marked them given and when. HR of the person.',
    effect: 'read',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
    output: { changes: f.json({ required: true }) },
  },
  async (input, ctx) => {
    if (ctx.user.app || !(await hrOfPerson(ctx, await hrScope(ctx), input.employee))) throw notFound('Person')
    const rows = await listAll(ctx, 'termChanges', { employee: input.employee })
    return { changes: rows.sort((a, b) => b.dueOn.localeCompare(a.dueOn)).map(view) }
  },
)

export const recordStatementRequest = defineAction(
  app,
  {
    title: 'Record a request for the statement of terms',
    description:
      'Records that someone employed in Germany since before 1 August 2022 asked for the written statement of the essential terms (§ 5 NachwG): items 1 to 10 of § 2 (1) are due within seven days of the request, the rest within a month. HR of the person is reminded until it is given. Employments begun later have their statement by § 2 already; HR of the person.',
    effect: 'write',
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }), receivedOn: f.date({ label: 'Asked on', description: 'Default today.' }) },
    output: { change: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const e = await employmentOf(ctx, input.employment)
    await requireTermsHr(ctx, e)
    if ((await countryOf(ctx, e)) !== 'DE') throw conflict('§ 5 NachwG applies to employments in Germany')
    if (e.startDate >= NACHWG_SINCE) throw conflict('An employment begun since 1 August 2022 has its statement by § 2 NachwG already; give it from the person page')
    const today = await dayOf(ctx, e)
    const receivedOn = input.receivedOn ?? today
    if (receivedOn > today) throw invalid('A request comes in today or earlier', ['receivedOn: today or earlier'])
    const made = await ctx.db.collection('termChanges').insert({ employment: e.id, employee: e.employee, kind: 'request', receivedOn, ...requestDue(receivedOn), hr: (await teamMembers(ctx, [e])).team })
    return { change: view(made) }
  },
)

export const markStatementGiven = defineAction(
  app,
  {
    title: 'Mark the statement of terms given',
    description: 'Marks every statement owed for an employment (changes and requests) as given in Openbase on `on` (default today), e.g. once HR filed the statement into the personnel file or handed it over. Who marked it and when is kept. HR of the person. Returns how many it closed.',
    effect: 'write',
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }), on: f.date({ label: 'Given on' }) },
    output: { closed: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const e = await employmentOf(ctx, input.employment)
    await requireTermsHr(ctx, e)
    const on = input.on ?? (await dayOf(ctx, e))
    const open = (await listAll(ctx, 'termChanges', { employment: e.id })).filter(owed)
    for (const r of open) await ctx.db.collection('termChanges').update(r.id, { statedOn: on, givenOutside: false, ...recorded(ctx) })
    return { closed: open.length }
  },
)

/** Who marks a statement given, and when: kept on the record for the audit, besides its history. */
const recorded = (ctx: Ctx) => ({ closedBy: ctx.user.id, closedAt: new Date().toISOString() })

function givenDay(on: string | null | undefined, today: string): string | null {
  if (on && on > today) throw invalid('A statement given outside Openbase was given today or earlier', ['on: today or earlier, or leave it out when the day is not known'])
  return on ?? null
}

export const markStatementGivenOutside = defineAction(
  app,
  {
    title: 'Mark a statement given outside Openbase',
    description:
      'Records that one statement owed (a change or a request) was given outside Openbase, e.g. on paper before the company used Openbase, on `on` when HR knows the day. It is no longer owed and HR is no longer reminded, but it stays apart from a statement given in Openbase; who recorded it and when is kept. HR of the person. Returns the statement owed.',
    effect: 'write',
    input: { change: f.ref('termChanges', { required: true, label: 'Statement owed' }), on: f.date({ label: 'Given on', description: 'Optional: the day it was given, today or earlier.' }) },
    output: { change: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const r = await ctx.db.collection('termChanges').get(input.change)
    if (!r) throw notFound('Statement owed')
    const e = await employmentOf(ctx, r.employment)
    await requireTermsHr(ctx, e)
    if (!owed(r)) throw conflict('This statement is marked given already')
    const statedOn = givenDay(input.on, await dayOf(ctx, e))
    const saved = await ctx.db.collection('termChanges').update(r.id, { givenOutside: true, statedOn, ...recorded(ctx) })
    return { change: view(saved) }
  },
)

export const markStatementsGivenOutside = defineAction(
  app,
  {
    title: 'Mark statements up to a date given outside Openbase',
    description:
      'For setting up a company or after an import: records that every statement of a change owed for these employments (up to 200) that took effect on or before `upTo` was given outside Openbase, e.g. up to the day the company started with Openbase, on `on` when HR knows the day. Changes after `upTo` and requests stay owed; changes entered later are owed again, and this step can be repeated. Who recorded it and when is kept. HR of every person named, or nothing is marked. Returns how many it closed.',
    effect: 'write',
    input: {
      employments: f.refs('employments', { required: true, label: 'Employments' }),
      upTo: f.date({ required: true, label: 'Up to', description: 'Changes that took effect on or before this day, today or earlier.' }),
      on: f.date({ label: 'Given on', description: 'Optional: the day they were given, today or earlier.' }),
    },
    output: { closed: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const ids = [...new Set(input.employments)]
    if (!ids.length || ids.length > 200) throw invalid('Name 1 to 200 employments', ['employments: 1 to 200'])
    const employments = []
    for (const id of ids) {
      const e = await employmentOf(ctx, id)
      await requireTermsHr(ctx, e)
      // Today is each person's day at their location; a day still ahead anywhere is refused.
      const day = await dayOf(ctx, e)
      if (input.upTo > day) throw invalid('Only changes that took effect can have been given outside Openbase', ['upTo: today or earlier'])
      givenDay(input.on, day)
      employments.push(e)
    }
    const statedOn = input.on ?? null
    let closed = 0
    for (const e of employments) {
      const due = (await listAll(ctx, 'termChanges', { employment: e.id })).filter((r) => r.kind === 'change' && owed(r) && (r.effectiveOn ?? r.dueOn) <= input.upTo)
      for (const r of due) await ctx.db.collection('termChanges').update(r.id, { givenOutside: true, statedOn, ...recorded(ctx) })
      closed += due.length
    }
    return { closed }
  },
)

const TEXT = {
  late: {
    en: (n: string, d: string) => `${n}: the statement of the changed terms was due on ${d} and is overdue`,
    de: (n: string, d: string) => `${n}: Nachweis der geänderten Arbeitsbedingungen war am ${d} fällig und ist überfällig`,
    pl: (n: string, d: string) => `${n}: informacja o zmianie warunków zatrudnienia była wymagana do ${d} i jest zaległa`,
    nb: (n: string, d: string) => `${n}: redegjørelsen for de endrede vilkårene skulle vært gitt innen ${d} og er forsinket`,
  },
  change: {
    en: (n: string, d: string) => `${n}: give the statement of the changed terms by ${d}`,
    de: (n: string, d: string) => `${n}: Nachweis der geänderten Arbeitsbedingungen bis ${d} aushändigen`,
    pl: (n: string, d: string) => `${n}: przekaż informację o zmianie warunków zatrudnienia do ${d}`,
    nb: (n: string, d: string) => `${n}: gi redegjørelsen for de endrede vilkårene innen ${d}`,
  },
  request: {
    en: (n: string, d: string) => `${n} asked for the statement of terms: due by ${d}`,
    de: (n: string, d: string) => `${n} hat den Nachweis der Arbeitsbedingungen verlangt: fällig bis ${d}`,
    pl: (n: string, d: string) => `${n} prosi o informację o warunkach zatrudnienia: termin ${d}`,
    nb: (n: string, d: string) => `${n} har bedt om redegjørelsen for vilkårene: frist ${d}`,
  },
} as const

/** Tells HR of the person about statements owed: a change a week before it takes effect, a request at once, and each once when late. */
export async function sendTermChangeReminders(ctx: Ctx, dayOf: PersonDay): Promise<number> {
  const due = (await listAll(ctx, 'termChanges')).filter((r) => termChangeNotice(r, dayOf(r.employee)))
  if (!due.length) return 0
  const company = await companyHr(ctx)
  let sent = 0
  for (const r of due) {
    const when = termChangeNotice(r, dayOf(r.employee))!
    const person = await ctx.db.collection('employees').get(r.employee)
    if (!person) continue
    const to = [...new Set([...company, ...(r.hr ?? [])])].filter((id) => id !== person.account)
    if (!to.length) continue
    // A late change says so: entered after the fact, its day lies in the past and "by" that day would read as a slip.
    const text = TEXT[r.kind === 'request' ? 'request' : when === 'late' ? 'late' : 'change']
    const name = person.displayName?.trim() || `${person.firstName} ${person.lastName}`
    await ctx.notify({
      to,
      record: { collection: 'termChanges', id: r.id },
      title: text.en(name, dateIn('en', r.dueOn)),
      translations: { de: { title: text.de(name, dateIn('de', r.dueOn)) }, pl: { title: text.pl(name, dateIn('pl', r.dueOn)) }, nb: { title: text.nb(name, dateIn('nb', r.dueOn)) } },
      path: `/people/${person.id}`,
      key: `term-change:${r.id}:${when}:${r.dueOn}`,
      group: `person:${person.id}`,
    })
    sent++
  }
  return sent
}
