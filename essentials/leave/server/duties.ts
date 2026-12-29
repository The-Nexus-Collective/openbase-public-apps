import { OpenBaseError } from '@openbase/app-sdk/server'
import { addDays, maxDay, minDay, onMonthDay, round, yearOf, type Day, type Facts, type Span } from '../rules/core'
import { leaveYearOf } from '../shared/account'
import { ANNUAL, typeOfAbsence } from '../shared/catalog'
import { noticesDue, ruleKey, type GivenBack } from '../shared/duties'
import { formatDate, formatNumber } from '../shared/format'
import { birthKey, certificateKey, pastRetention, yearEnd, yearKept, type UntilOf } from '../shared/retention'
import { inNumber, strings, type Key } from '../shared/strings'
import { askApproval, countedFrom, OPEN_AHEAD_DAYS, periodVars, recounted, tell } from './absences'
import { sameDays, totalOf, type CountedDay } from '../shared/counting'
import { accountLines, bookingsIn, longAbsences, ownSickness, standing, stateOf, syncAccount, yearsOf, type AccountState } from './account'
import { extraLeave, factsOf, needsPermit, payrollInsurance, polishRetention, type Employment } from './hr'
import { giveBackFor } from './hr-desk'
import { isUniqueConflict, listAll, type Ctx, type Rec } from './model'
import { healthPeople, hrPeople } from './scopes'
import { keepReturns } from './returns'
import { dayOf } from './zones'

const BELOW_ALLOWED = 'core.L20.below-allowed'

const NO_COUNTRY = 'core.rules.no-country'

/**
 * HR hears once a leave year of each person Leave counted nothing for because HR Core gives no country for their
 * legal entity (OPEN-225): counting them with no country's rules would book wrong days and send wrong notices.
 * Kept as a notice, like the others.
 */
export async function tellNoCountry(ctx: Ctx, uncounted: readonly { employment: Employment; person: string }[]): Promise<void> {
  for (const { employment, person } of uncounted) {
    const today = await dayOf(ctx, employment)
    const year = yearOf(today)
    if ((await listAll(ctx, 'notices', { employment: employment.ref, rule: NO_COUNTRY, year })).length) continue
    const name = (await ctx.people.get(person))?.name ?? ''
    const { [strings.source]: title = '', ...others } = strings.byLanguage('notifyNoCountry', { name })
    const to = await hrPeople(ctx, employment.legalEntity)
    const made = await ctx.db.collection('notices').insert({ person, employment: employment.ref, year, rule: NO_COUNTRY, to: 'hr', due: today, sentAt: new Date().toISOString(), recipients: to, content: { title } })
    if (!to.length) continue
    await ctx.notify({
      to,
      record: { collection: 'notices', id: made.id },
      title,
      translations: Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }])),
      path: '/hr',
      key: `notice:${made.id}`,
      group: 'no-country',
    })
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT = ['days', 'before', 'after', 'amount']

/**
 * A notice's values as a language writes them (OPEN-229): days as dates, amounts as numbers, and the unit as a
 * word in the form the amount takes (1 day, 2 days; dzień, dni, dnia). The year stays a year.
 */
export function noticeVars(vars: Readonly<Record<string, string>>, language: string): Record<string, string> {
  const t = strings.for(language)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(vars)) {
    const n = Number(v)
    out[k] = DAY.test(v) ? formatDate(v, language) : AMOUNT.includes(k) && v.trim() !== '' && Number.isFinite(n) ? formatNumber(n, language) : v
  }
  if (vars.unit === 'hours' || vars.unit === 'days') {
    const count = Number(vars.days)
    out.unit = t(vars.unit === 'hours' ? 'unitCount_hours' : 'unitCount_days', Number.isFinite(count) ? { count } : {})
  }
  return out
}

/** A notice in every language, kept as evidence. */
async function send(ctx: Ctx, input: { state: AccountState; person: string; to: string[]; year: number; rule: string; recipient: 'person' | 'hr'; due: Day; vars: Record<string, string>; content: Record<string, unknown> }): Promise<void> {
  const key = ruleKey(input.rule) as Key
  const titles = Object.fromEntries(strings.languages.map((tag) => [tag, strings.for(tag)(key, noticeVars(input.vars, tag))]))
  const { [strings.source]: title = '', ...others } = titles
  const made = await ctx.db.collection('notices').insert({
    person: input.person,
    employment: input.state.employment.ref,
    year: input.year,
    rule: input.rule,
    to: input.recipient,
    due: input.due,
    sentAt: new Date().toISOString(),
    recipients: input.to,
    content: { ...input.content, title },
  })
  if (!input.to.length) return
  await ctx.notify({
    to: input.to,
    record: { collection: 'notices', id: made.id },
    title,
    translations: Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }])),
    path: input.recipient === 'person' ? '/' : '/hr',
    key: `notice:${made.id}`,
    group: `notices:${input.year}`,
  })
}

/** Expected or not: a sick note for each sick period, from the day the pack says (L9, L10, PQ15). */
/** Answers whether it made (or raced on) a certificate. */
export async function certificatesFor(ctx: Ctx, state: AccountState, person: string): Promise<boolean> {
  const sick = state.absences.filter((a) => a.state === 'approved' && ownSickness(state.types, a))
  if (!sick.length) return false
  const existing = new Set((await listAll(ctx, 'certificates', { employment: state.employment.ref })).map((c) => c.absence))
  let made = false
  for (const a of sick) {
    if (existing.has(a.id)) continue
    const s = state.pack.sickness({ facts: state.facts, sick: [{ span: { from: a.startDate, to: a.endDate }, certificate: 'expected' }], on: a.startDate })
    const due = s.certificateFrom
    // Only the statutorily insured get an eAU (§ 109 SGB IV); Payroll data knows who is not and must hand in paper (P6).
    const insurance = s.certificate === 'eau' ? await payrollInsurance(ctx, state.employment.ref, a.startDate) : null
    // Two runs can both read "none yet"; the unique absenceKey refuses the second insert so the losing run moves on.
    await ctx.db
      .collection('certificates')
      .insert({
        person,
        employment: state.employment.ref,
        absence: a.id,
        absenceKey: a.id,
        state: due && due <= a.endDate ? 'expected' : 'none',
        dueFrom: due && due <= a.endDate ? due : null,
        kind: insurance === 'private' || insurance === 'other' ? 'paper' : s.certificate,
      })
      .catch((err: unknown) => {
        if (!isUniqueConflict(err, 'absenceKey')) throw err
      })
    made = true
  }
  return made
}

/**
 * Days of approved leave a sickness with a received certificate covers are given back each night (L8, § 9 BUrlG,
 * art. 165 KP), so a sickness whose end moved into later leave gives those days back too (OPEN-232). Answers
 * whether anything was given back.
 */
async function giveBackCertified(ctx: Ctx, state: AccountState): Promise<boolean> {
  let changed = false
  for (const s of state.sick) {
    if (s.certificate !== 'received' || !s.id) continue
    const sick = state.absences.find((a) => a.id === s.id)
    if (!sick || !overlapsLeave(state, sick)) continue
    if ((await giveBackFor(ctx, sick, state.employment)).length) changed = true
  }
  return changed
}

/** Whether approved leave that takes days still takes a day the sickness covers. */
export function overlapsLeave(state: Pick<AccountState, 'absences' | 'types'>, sick: Pick<Rec<'absences'>, 'id' | 'startDate' | 'endDate'>): boolean {
  return state.absences.some(
    (a) =>
      a.id !== sick.id &&
      a.state === 'approved' &&
      state.types.find((t) => t.key === typeOfAbsence(a))?.counts === 'annual' &&
      ((a.days ?? []) as CountedDay[]).some((d) => d.amount > 0 && d.date >= sick.startDate && d.date <= sick.endDate),
  )
}

/** The person is asked once for a sick note that is due and has not come in (L10). */
async function remindCertificates(ctx: Ctx, state: AccountState, person: string): Promise<void> {
  const certificates = ctx.db.collection('certificates')
  for (const c of await listAll(ctx, 'certificates', { employment: state.employment.ref, state: 'expected' })) {
    if (c.remindedOn || c.file || !c.dueFrom || c.dueFrom > state.today) continue
    const a = state.absences.find((x) => x.id === c.absence)
    if (!a || a.state !== 'approved') continue
    // An eAU comes from the insurer: the statutorily insured are not asked to upload one (P6). Without Payroll data's answer, Leave asks as before.
    if (c.kind === 'eau' && (await payrollInsurance(ctx, state.employment.ref, a.startDate)) === 'statutory') continue
    await tell(ctx, [person], a, 'notifyCertificateDue', periodVars(a))
    await certificates.update(c.id, { remindedOn: state.today })
  }
}

/** The approved absences that take the person away from work, joined where one follows the next without a day between. */
function awaySpans(state: AccountState): Span[] {
  const spans: Span[] = []
  const away = state.absences.filter((a) => a.state === 'approved' && a.away !== 'no').sort((a, b) => a.startDate.localeCompare(b.startDate))
  for (const a of away) {
    const last = spans[spans.length - 1]
    if (last && a.startDate <= addDays(last.to, 1)) last.to = maxDay(last.to, a.endDate)
    else spans.push({ from: a.startDate, to: a.endDate })
  }
  return spans
}

/**
 * HR hears once of each break in work the pack names for a person who needs a work permit (PL: OP15), to check
 * whether the authority must be told by the deadline: Leave cannot know whether vacation or sickness counts as
 * stopping work in the law's sense, and a needless notice to the authority could hurt the person.
 */
async function permitBreaksFor(ctx: Ctx, state: AccountState, person: string, sent: readonly Rec<'notices'>[], untilOf: UntilOf): Promise<void> {
  if (!state.pack.permitBreaks) return
  const exit = state.employment.exit
  const due = state.pack.permitBreaks({ facts: state.facts, spans: awaySpans(state), on: state.today })
    .filter((f) => f.on && (!exit || f.on <= exit) && yearKept(untilOf, yearOf(f.on), state.today) && !sent.some((n) => n.rule === f.rule && n.due === f.on))
  let hr: string[] | null = null
  for (const f of due) {
    const on = f.on!
    if (!(await needsPermit(ctx, state.employment.ref, on))) continue
    const vars = { name: (await ctx.people.get(person))?.name ?? '', ...Object.fromEntries(Object.entries(f.data).map(([k, v]) => [k, String(v)])) }
    await send(ctx, { state, person, to: (hr ??= await hrPeople(ctx, state.employment.legalEntity)), year: yearOf(on), rule: f.rule, recipient: 'hr', due: on, vars, content: { finding: f } })
  }
}

const DISABILITY = 'disability'

/**
 * The extra leave for a disability (LD20, PL17), booked by the app on the statutory part for the last and the
 * current leave year, as the pack computes it from HR Core's `extraLeave` (asked for the year's last day, or today).
 * Only the difference is booked: the app's own entries of the year are taken back and booked again when the days
 * change. HR's own `disability` adjustment in a year is HR's decision: the app then books nothing and takes its own
 * back. Where HR Core does not answer, or says no, what is booked stays, so days already owed are not lost when
 * the decision runs out during the year; HR corrects with its own adjustment.
 */
async function disabilityLeaveFor(ctx: Ctx, state: AccountState, person: string): Promise<boolean> {
  const pack = state.pack
  if (!pack.disabilityLeave) return false
  let booked = false
  const ledger = ctx.db.collection('ledger')
  const live = standing(state.posted)
  const current = leaveYearOf(state.today, state.yearStart)
  for (const year of [current - 1, current]) {
    const end = addDays(onMonthDay(state.yearStart, year + 1), -1)
    if (state.employment.start > end) continue
    const own = live.filter((e) => e.year === year && e.kind === 'adjustment' && e.label === DISABILITY && e.rule)
    const byHr = live.some((e) => e.year === year && e.kind === 'adjustment' && e.label?.trim().toLowerCase() === DISABILITY && !e.rule)
    const had = round(own.reduce((s, e) => s + e.amount, 0), 4)
    let should: { amount: number; on: Day; rule: string; keys: readonly string[] } | null = null
    if (!byHr) {
      const answer = await extraLeave(ctx, state.employment.ref, minDay(state.today, end))
      if (!answer?.entitled) continue
      should = pack.disabilityLeave({ facts: state.facts, year, since: answer.since })
    }
    if (Math.abs((should?.amount ?? 0) - had) < 1e-6) continue
    for (const e of own) await ledger.reverse(e.id)
    booked = true
    if (!should || should.amount <= 0) continue
    await ledger.post([{ person, employment: state.employment.ref, account: ANNUAL, year, part: 'statutory', kind: 'adjustment', amount: should.amount, unit: state.unit.unit, label: DISABILITY, note: null, rule: should.rule, keys: [...should.keys], absence: null, on: should.on }])
  }
  return booked
}

/**
 * A request nobody was asked about yet is asked again: Approvals answers the pending request of the same absence,
 * and without Approvals the manager is told once. It covers a request made while HR Core gave no country.
 */
async function askAgain(ctx: Ctx, state: AccountState): Promise<void> {
  for (const a of state.absences) {
    if (a.state !== 'requested' || a.approval || a.splitFrom || a.endDate < state.today) continue
    await askApproval(ctx, a, `ask:${a.id}`)
  }
}

/** The team calendar filters by HR Core's teams: absences from today on follow the employment's team. */
async function keepTeam(ctx: Ctx, state: AccountState): Promise<void> {
  const team = state.employment.team
  for (const a of state.absences) {
    if (a.endDate < state.today || (a.state !== 'requested' && a.state !== 'approved') || (a.team ?? null) === team) continue
    await ctx.db.collection('absences').update(a.id, { team })
  }
}

/**
 * An employment that ended takes no absence after its last day: requests are withdrawn and approved
 * absences cancelled, by the app. One that runs over the exit stays for HR to see in the findings.
 */
async function endWithExit(ctx: Ctx, state: AccountState): Promise<void> {
  const exit = state.employment.exit
  if (!exit) return
  const absences = ctx.db.collection('absences')
  const note = `Employment ended on ${exit}`
  for (const a of state.absences) {
    if (a.startDate <= exit) continue
    if (a.state === 'requested') await absences.transition(a.id, 'withdraw', { data: { note } })
    else if (a.state === 'approved') await absences.transition(a.id, 'cancel', { data: { decidedAt: new Date().toISOString(), note } })
  }
}

/** An absence with an open end runs a week ahead, counted again each night, until someone sets its last day. */
async function runOpenEnds(ctx: Ctx, state: AccountState): Promise<void> {
  const ahead = state.employment.exit ? minDay(addDays(state.today, OPEN_AHEAD_DAYS), state.employment.exit) : addDays(state.today, OPEN_AHEAD_DAYS)
  for (const a of state.absences) {
    if (!a.openEnd || (a.state !== 'approved' && a.state !== 'requested') || a.endDate >= ahead) continue
    try {
      await ctx.db.collection('absences').update(a.id, await recounted(ctx, a, ahead))
    } catch (err) {
      // HR Core may not answer Leave as the app; the absence keeps its end until the next night.
      if (!(err instanceof OpenBaseError)) throw err
    }
  }
}

/** At most this many absences of one employment are counted again in a night, the nearest first. */
const RECOUNT_PER_NIGHT = 20

/**
 * Absences from today on are counted again each night from HR Core's planned hours, so a holiday, company day or
 * change of working time HR Core records later is followed; days already past stay as booked. A changed absence
 * is booked again on the account by `syncAccount`, with the reason, and HR is told when what it takes changed.
 */
async function recountFuture(ctx: Ctx, state: AccountState, person: string): Promise<number> {
  const absences = ctx.db.collection('absences')
  const due = state.absences
    .filter((a) => (a.state === 'approved' || a.state === 'requested') && !a.openEnd && !a.inHours && a.endDate >= state.today)
    .sort((x, y) => x.startDate.localeCompare(y.startDate))
    .slice(0, RECOUNT_PER_NIGHT)
  let hr: string[] | null = null
  let changed = 0
  for (const a of due) {
    let days: CountedDay[]
    try {
      days = await countedFrom(ctx, a, maxDay(a.startDate, state.today), a.endDate, a.half ?? 'none')
    } catch (err) {
      // HR Core may not answer Leave as the app; the absence keeps its days until the next night.
      if (err instanceof OpenBaseError) continue
      throw err
    }
    // Days a certified sickness gave back stay given back (L8).
    const back = new Set((Array.isArray(a.givenBack) ? (a.givenBack as GivenBack[]) : []).filter((b) => !b.undone).map((b) => b.date))
    if (back.size) days = days.map((d) => (back.has(d.date) ? { ...d, amount: 0 } : d))
    const before = (a.days ?? []) as CountedDay[]
    if (sameDays(days, before)) continue
    const amount = totalOf(days)
    await absences.update(a.id, { days, amount, recountedAt: new Date().toISOString() })
    changed++
    if (Math.abs(amount - (a.amount ?? 0)) < 1e-6 || state.types.find((t) => t.key === (a.healthType || a.type))?.counts === 'none') continue
    const key = state.unit.unit === 'hours' ? 'notifyRecountedHours' : 'notifyRecountedDays'
    await tell(ctx, (hr ??= await hrPeople(ctx, state.employment.legalEntity)), a, key, { name: (await ctx.people.get(person))?.name ?? '', ...periodVars(a), before: inNumber(round(a.amount ?? 0, 2)), after: inNumber(round(amount, 2)), count: round(amount, 2) })
  }
  return changed
}

/** Statutory reductions the pack finds (L17, PQ7), kept open for HR to declare or dismiss. */
async function reductionsFor(ctx: Ctx, state: AccountState, person: string, untilOf: UntilOf): Promise<void> {
  const absences = longAbsences(state)
  if (!absences.length) return
  const known = new Set((await listAll(ctx, 'reductions', { employment: state.employment.ref })).map((r) => `${r.year}:${r.rule}:${r.from}`))
  for (const year of yearsOf(state).filter((y) => yearKept(untilOf, y, state.today))) {
    for (const r of state.pack.reductions({ facts: state.facts, year, absences, bookings: bookingsIn(state, year) })) {
      if (r.amount <= 0 || known.has(`${year}:${r.rule}:${r.because.from}`)) continue
      await ctx.db.collection('reductions').insert({ person, employment: state.employment.ref, year, amount: round(r.amount, 4), from: r.because.from, to: r.because.to, rule: r.rule, mode: r.mode, state: 'open' })
    }
  }
}

/**
 * The pack's retention, with HR Core's answer for a Polish employment that ended (PL32, OP34): the first day HR Core
 * lets the documentation go, which the pack keeps the records to where the law counts them as part of it.
 */
async function retentionOf(ctx: Ctx, state: AccountState): Promise<UntilOf> {
  const answer = state.facts.exit ? await polishRetention(ctx, state.employment.ref) : null
  const fileFrom = answer?.deleteFrom ?? null
  return (record, date) => state.pack.retention({ record, facts: state.facts, date, fileFrom })
}

/**
 * Records past the date the pack keeps them to, unless HR keeps them, are deleted for good (L24, PQ8): absences,
 * sick notes, births, the notices sent (LD6 and every other) and the reductions of a leave year. The account's
 * journal stays until HR Core erases the person (ADR 0093).
 */
async function retentionFor(ctx: Ctx, state: AccountState, untilOf: UntilOf): Promise<number> {
  const today = state.today
  let purged = 0
  const gone = async (name: 'absences' | 'certificates' | 'births' | 'notices' | 'reductions', id: string) => {
    const col = ctx.db.collection(name)
    await col.delete(id)
    purged += await col.purge(id)
  }
  for (const a of state.absences) {
    if (a.kept) continue
    if (pastRetention(untilOf, { record: ownSickness(state.types, a) ? 'sickness' : 'absence', date: a.endDate }, today)) await gone('absences', a.id)
  }
  for (const c of await listAll(ctx, 'certificates', { employment: state.employment.ref })) {
    if (c.kept) continue
    const end = state.absences.find((x) => x.id === c.absence)?.endDate ?? null
    if (pastRetention(untilOf, certificateKey(c, end, today), today)) await gone('certificates', c.id)
  }
  for (const b of await listAll(ctx, 'births', { employment: state.employment.ref })) {
    if (pastRetention(untilOf, birthKey(b), today)) await gone('births', b.id)
  }
  for (const n of await listAll(ctx, 'notices', { employment: state.employment.ref })) {
    if (n.kept) continue
    if (pastRetention(untilOf, { record: 'absence', date: yearEnd(n.year) }, today)) await gone('notices', n.id)
  }
  for (const r of await listAll(ctx, 'reductions', { employment: state.employment.ref })) {
    if (pastRetention(untilOf, { record: 'absence', date: yearEnd(r.year) }, today)) await gone('reductions', r.id)
  }
  return purged
}

/**
 * Everything one leave account needs on a day, as the app: the account in line with the rules, sick notes
 * expected, the notices the pack schedules (kept as evidence), HR told of duties around sickness, statutory
 * reductions proposed, and records past their retention deleted.
 */
export async function runDuties(ctx: Ctx, employment: Employment, person: string, known?: Facts): Promise<{ notices: number; purged: number }> {
  // HR Core's facts and the flags and settings HR keeps in Leave stay as they are while the duties run: they are read
  // once, and only what the duties write (bookings, absences, notices, certificates) is read again.
  const facts = known ?? (await factsOf(ctx, employment))
  const seen: { state?: AccountState } = {}
  const load = async () => (seen.state = await stateOf(ctx, employment, facts))
  const before = await load()
  await askAgain(ctx, before)
  await keepTeam(ctx, before)
  await endWithExit(ctx, before)
  await runOpenEnds(ctx, before)
  await recountFuture(ctx, before, person)
  // With nothing booked, the state the sync read last is still the account's.
  const synced = await syncAccount(ctx, employment, person, load)
  let state = synced.posted || synced.reversed || !seen.state ? await load() : seen.state
  const untilOf = await retentionOf(ctx, state)
  let stale = await certificatesFor(ctx, state, person)
  if (await giveBackCertified(ctx, state)) {
    state = await load()
    stale = false
  }
  await remindCertificates(ctx, state, person)
  // Reminders and open reductions change nothing the state holds (it reads declared reductions only).
  await reductionsFor(ctx, state, person, untilOf)
  if ((await disabilityLeaveFor(ctx, state, person)) || stale) state = await load()
  const [, sent] = await Promise.all([keepReturns(ctx, state), listAll(ctx, 'notices', { employment: employment.ref })])
  const { lines } = accountLines(state)
  const unit = state.unit.unit
  const left = (year: number) => round(lines.filter((l) => l.year === year && l.part === 'statutory').reduce((s, l) => s + l.left, 0), 4)
  const years = [...new Set([yearOf(state.today) - 1, ...yearsOf(state)])].filter((y) => y <= yearOf(state.today) && yearKept(untilOf, y, state.today))
  const due = noticesDue({ pack: state.pack, facts: state.facts, years, left, sent: sent.map((n) => ({ year: n.year, on: n.due, rule: n.rule, to: n.to })), sick: state.sick, today: state.today })
  let hr: string[] | null = null
  for (const n of due) {
    const parts = lines.filter((l) => l.year === n.year && l.left > 0).map((l) => ({ part: l.part, left: l.left, expiresOn: l.expiresOn }))
    const days = String(round(parts.reduce((s, p) => s + p.left, 0), 2))
    const vars = { days, unit, year: String(n.year), date: n.expiresOn ?? '', name: (await ctx.people.get(person))?.name ?? '' }
    const to = n.to === 'person' ? [person] : (hr ??= await hrPeople(ctx, state.employment.legalEntity))
    await send(ctx, { state, person, to, year: n.year, rule: n.rule, recipient: n.to, due: n.due, vars, content: { parts, unit, expiresOn: n.expiresOn } })
  }

  // Duties around sickness go to HR once per rule and day the pack names (the BEM notice after six weeks).
  const sickness = state.pack.sickness({ facts: state.facts, sick: state.sick, on: state.today })
  for (const f of sickness.findings.filter((x) => x.to === 'hr' && x.severity === 'warning')) {
    const on = f.on ?? state.today
    if (sent.some((n) => n.rule === f.rule && n.due === on)) continue
    const vars = { name: (await ctx.people.get(person))?.name ?? '', date: on, ...Object.fromEntries(Object.entries(f.data).map(([k, v]) => [k, String(v)])) }
    await send(ctx, { state, person, to: await healthPeople(ctx, state.employment.legalEntity), year: yearOf(on), rule: f.rule, recipient: 'hr', due: on, vars, content: { finding: f } })
  }

  await permitBreaksFor(ctx, state, person, sent, untilOf)

  // HR hears once a leave year when the balance goes further below zero than the policy allows (L20).
  const { available, negativeAllowed } = accountLines(state)
  const year = leaveYearOf(state.today, state.yearStart)
  if (available < -negativeAllowed - 1e-6 && !sent.some((n) => n.rule === BELOW_ALLOWED && n.year === year)) {
    const vars = { name: (await ctx.people.get(person))?.name ?? '', days: String(round(-available, 2)), unit, year: String(year) }
    await send(ctx, { state, person, to: (hr ??= await hrPeople(ctx, state.employment.legalEntity)), year, rule: BELOW_ALLOWED, recipient: 'hr', due: state.today, vars, content: { available, negativeAllowed, unit } })
  }

  const purged = await retentionFor(ctx, state, untilOf)
  return { notices: due.length, purged }
}
