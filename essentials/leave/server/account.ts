import { OpenBaseError } from '@openbase/app-sdk/server'
import { onMonthDay, round, yearOf, yearSpan, type Day, type Facts, type Span, type WorkingTime } from '../rules/core'
import type { AccountUnit, Booking, LeavePack, LongAbsence, NoticeSent, SickSpan } from '../rules/leave'
import { leavePackFor } from '../rules/registry'
import {
  available,
  bucketsOf,
  companyTargets,
  DEFAULT_POLICY,
  draw,
  employedIn,
  grantEntries,
  leaveYearOf,
  perDay,
  usableOn,
  yearStartOf,
  type Bucket,
  type Entry,
  type Policy,
} from '../shared/account'
import { pauseSeniority } from '../shared/seniority'
import { ANNUAL, PARTS, typeOfAbsence, typesFor, type Part, type TypeDef } from '../shared/catalog'
import type { CountedDay } from '../shared/counting'
import { factsOf, type Employment } from './hr'
import { listAll, type Absence, type Ctx, type Rec } from './model'
import { dayOf } from './zones'

/** Everything one employment's account is worked out from. */
export type AccountState = {
  employment: Employment
  facts: Facts
  pack: LeavePack
  unit: AccountUnit
  yearStart: string
  posted: (Entry & { id: string })[]
  absences: Absence[]
  policies: Rec<'policies'>[]
  types: TypeDef[]
  notices: NoticeSent[]
  sick: SickSpan[]
  reductions: Rec<'reductions'>[]
  /** The day the account is looked at: the person's today in their location's zone, or a fixed day in tests of the rules. */
  today: Day
}

const daysOf = (a: Partial<Pick<Absence, 'days'>>): CountedDay[] => (Array.isArray(a.days) ? (a.days as CountedDay[]) : [])

const NO_COUNTRY = 'no-country'

/**
 * HR Core gave no country for the employment's legal entity: it has none, or HR Leave may not read it as itself
 * (OPEN-225). Without the country Leave does not know which law counts, so it counts nothing rather than count
 * with the neutral rules, and HR is told.
 */
export const noCountry = () =>
  new OpenBaseError(409, 'conflict', 'HR Leave cannot read the legal entity’s country from HR Core', [NO_COUNTRY, 'HR Core: the legal entity needs a country, and HR Leave must be among the apps that read people'])

export const isNoCountry = (err: unknown): boolean => err instanceof OpenBaseError && err.status === 409 && err.issues?.[0] === NO_COUNTRY

export type StateReads = {
  policies?: () => Promise<Rec<'policies'>[]>
  typeRows?: () => Promise<Rec<'types'>[]>
}

export async function stateOf(ctx: Ctx, employment: Employment, facts?: Facts, reads?: StateReads): Promise<AccountState> {
  let f = facts ?? (await factsOf(ctx, employment))
  if (!f.country) throw noCountry()
  const pack = leavePackFor(f.country)
  const [today, rows, absences, policies, typeRows, sent, certificates, reductions] = await Promise.all([
    dayOf(ctx, employment),
    listAll(ctx, 'ledger', { employment: employment.ref, account: ANNUAL }),
    listAll(ctx, 'absences', { employment: employment.ref }),
    reads?.policies ? reads.policies() : listAll(ctx, 'policies', {}),
    reads?.typeRows ? reads.typeRows() : listAll(ctx, 'types', {}),
    listAll(ctx, 'notices', { employment: employment.ref, to: 'person' }),
    listAll(ctx, 'certificates', { employment: employment.ref }),
    listAll(ctx, 'reductions', { employment: employment.ref, state: 'declared' }),
  ])
  const types = typesFor(pack.types, typeRows)
  if (pack.seniorityPausedBy) {
    const paused = absences.filter((a) => a.state === 'approved' && pack.seniorityPausedBy!.types.includes(typeOfAbsence(a))).map((a) => ({ from: a.startDate, to: a.endDate }))
    f = { ...f, leaveSeniority: pauseSeniority(f.leaveSeniority, paused, pack.seniorityPausedBy.thresholdYears) }
  }
  const certificate = new Map(certificates.map((c) => [c.absence, c]))
  const on = today < f.start ? f.start : today
  return {
    employment,
    facts: f,
    pack,
    unit: pack.unit({ facts: f, on }),
    yearStart: yearStartOf(pack, on),
    posted: rows.map((r) => ({
      id: r.id,
      year: r.year,
      part: r.part,
      kind: r.kind,
      amount: r.amount,
      label: r.label ?? null,
      rule: r.rule ?? null,
      absence: r.absence ?? null,
      on: r.on ?? null,
      reverses: (r as { reverses?: string | null }).reverses ?? null,
    })),
    absences,
    policies,
    types,
    notices: sent.map((n) => ({ year: n.year, on: n.due, rule: n.rule })),
    sick: absences
      .filter((a) => a.state === 'approved' && ownSickness(types, a))
      .map((a) => {
        const c = certificate.get(a.id)
        return { id: a.id, span: { from: a.startDate, to: a.endDate }, certificate: c?.state ?? 'none', ...(c?.followsIllness ? { followsIllness: c.followsIllness } : {}) }
      }),
    reductions,
    today,
  }
}

/** Whether an absence is the person's own sickness (not a sick child): its type's payroll category is sick. */
export function ownSickness(types: readonly TypeDef[], a: Pick<Absence, 'type' | 'healthType'>): boolean {
  return types.find((t) => t.key === typeOfAbsence(a))?.category === 'sick'
}

/** The absences a pack's `reductions` reads: approved ones of types that reduce annual leave. */
export function longAbsences(state: AccountState): LongAbsence[] {
  return state.absences
    .filter((a) => a.state === 'approved' && state.types.find((t) => t.key === typeOfAbsence(a))?.reducesAnnual)
    .map((a) => ({ type: typeOfAbsence(a), span: { from: a.startDate, to: a.endDate }, partTimeWork: Boolean(a.partTimeWork) }))
}

/**
 * The policy of a type for the employment in a year: the legal entity's own (else the one for every legal entity),
 * with what a policy for this one employment sets over it. Archived policies no longer apply.
 */
export function policyIn(state: Pick<AccountState, 'policies' | 'facts' | 'employment'>, year: number, type = 'vacation'): Policy {
  const live = state.policies.filter((p) => !p.archived && (p.type ?? 'vacation') === type && p.fromYear <= year)
  const latest = (rows: typeof live) => [...rows].sort((a, b) => b.fromYear - a.fromYear)[0]
  const base = latest(live.filter((p) => !p.employment && p.legalEntity === state.facts.legalEntity)) ?? latest(live.filter((p) => !p.employment && p.legalEntity === '*'))
  const own = latest(live.filter((p) => p.employment === state.employment.ref))
  const pick = <K extends keyof Rec<'policies'>>(k: K) => own?.[k] ?? base?.[k] ?? null
  return {
    extraDays: pick('extraDays') ?? 0,
    defaultDays: pick('defaultDays'),
    negativeDays: pick('negativeDays') ?? 0,
    rounding: pick('rounding') ?? 'up-half',
    contractualExpires: pick('contractualExpires') || null,
    carryCap: pick('carryCap'),
    limitDays: pick('limitDays'),
    drawOrder: pick('drawOrder') === 'contractual' ? 'contractual' : 'statutory',
  }
}

/** The categories whose periods keep the leave not taken before them (§ 24 MuSchG, § 17 (2) BEEG, art. 163 § 3 KP). */
const PROTECTION = ['maternity', 'parental']

/** The person's approved maternity and parental periods, which the pack reads to keep a year's leave past its expiry. */
export function protectionOf(state: Pick<AccountState, 'absences' | 'types'>): Span[] {
  return state.absences
    .filter((a) => a.state === 'approved' && PROTECTION.includes(state.types.find((t) => t.key === typeOfAbsence(a))?.category ?? ''))
    .map((a) => ({ from: a.startDate, to: a.endDate }))
}

/** The person's approved absences of types during which the limitation of leave claims does not run (PL10: childcare leave). */
export function pausedOf(state: Pick<AccountState, 'absences' | 'types'>): Span[] {
  return state.absences
    .filter((a) => a.state === 'approved' && state.types.find((t) => t.key === typeOfAbsence(a))?.pausesLimitation)
    .map((a) => ({ from: a.startDate, to: a.endDate }))
}

/**
 * L7: contractual days left at the end of a leave year beyond the policy's cap expire on the first day of the
 * next. Days of the old year already booked in the new one count as carried over, and the cap never takes more
 * than is left, so the part never goes below zero.
 */
function carryCaps(state: AccountState, grants: readonly Entry[]): Entry[] {
  const out: Entry[] = []
  const live = [...standing(state.posted), ...grants]
  for (const year of yearsOf(state)) {
    const cap = policyIn(state, year).carryCap
    const next = onMonthDay(state.yearStart, year + 1)
    if (cap === null || next > state.today) continue
    const entries = live.filter((e) => e.year === year && e.part === 'contractual')
    const capped = entries.filter((e) => e.rule === CARRY_CAP).reduce((s, e) => s + e.amount, 0)
    const atYearEnd = entries.filter((e) => e.rule !== CARRY_CAP && (e.kind !== 'booking' || (e.on ?? '') < next)).reduce((s, e) => s + e.amount, 0)
    const left = entries.filter((e) => e.rule !== CARRY_CAP).reduce((s, e) => s + e.amount, 0)
    const target = -Math.max(0, Math.min(atYearEnd - cap * perDay(state.unit), left))
    const diff = round(target - capped, 4)
    if (Math.abs(diff) > 1e-6) out.push({ year, part: 'contractual', kind: 'expiry', amount: diff, label: 'carry-cap', rule: CARRY_CAP, on: next })
  }
  return out
}

const CARRY_CAP = 'core.L7.carry-cap'
const EXPIRY = 'core.L5.expiry'

/** The years an account is kept for: from the employment's first (not before the pack's first day) to the next. */
export function yearsOf(state: AccountState): number[] {
  const first = Math.max(yearOf(state.facts.start), yearOf(state.pack.firstDay))
  const last = Math.min(yearOf(state.today) + 1, state.facts.exit ? yearOf(state.facts.exit) : 9999)
  const out: number[] = []
  for (let y = Math.max(first, last - 4); y <= last; y++) if (employedIn(state.facts, y, state.yearStart)) out.push(y)
  return out
}

/**
 * The pack's deadlines that have come for each leave year with statutory days left (PL9, PL10). A year with days
 * left keeps its deadlines after it left the years the account is kept for: Polish days may be time-barred more
 * than four years after their year, and later still after childcare leave.
 */
export function deadlinesDue(state: AccountState, lines: readonly Line[]): { year: number; left: number; on: Day; rule: string }[] {
  const open = lines.filter((l) => l.part === 'statutory' && l.left > 0).map((l) => l.year)
  const years = [...new Set([...yearsOf(state), ...open])].sort((a, b) => a - b)
  const paused = pausedOf(state)
  return years.flatMap((year) => {
    const left = round(lines.filter((l) => l.year === year && l.part === 'statutory').reduce((s, l) => s + l.left, 0), 4)
    const after = state.pack.afterYear({ facts: state.facts, year, left, notices: state.notices, sick: state.sick, paused })
    return after.deadlines.filter((d) => d.on <= state.today).map((d) => ({ year, left, on: d.on, rule: d.rule }))
  })
}

/** When a part of a year expires: the pack decides the statutory part; the policy the contractual and company parts. */
export function expiryOf(state: AccountState, year: number, part: Part): Day | null {
  const after = state.pack.afterYear({ facts: state.facts, year, left: 0, notices: state.notices, sick: state.sick, protection: protectionOf(state) })
  if (part === 'statutory') return after.expiresOn
  const own = policyIn(state, year).contractualExpires
  if (!own) return after.expiresOn
  // Leave a maternity or parental period kept from being taken survives the policy's date too (OPEN-231).
  const date = onMonthDay(own, year + 1)
  return after.keptUntil && after.keptUntil > date ? after.keptUntil : date
}

/** The order of use of the policy of each leave year (L6). */
const orderOf = (state: AccountState) => (year: number) => policyIn(state, year).drawOrder

/** Bookings of a year as the pack reads them: the approved absences that take leave. */
export function bookingsIn(state: AccountState, year: number): Booking[] {
  return state.absences
    .filter((a) => a.state === 'approved' && (a.amount ?? 0) > 0)
    .map((a) => ({ a, days: daysOf(a).filter((d) => leaveYearOf(d.date, state.yearStart) === year) }))
    .filter((x) => x.days.length)
    .map(({ a, days }) => ({ type: typeOfAbsence(a), span: { from: a.startDate, to: a.endDate }, amount: round(days.reduce((s, d) => s + d.amount, 0), 4), days: days.map((d) => ({ date: d.date, amount: d.amount })), planned: Boolean(a.planned) }))
}

/**
 * The statutory part a whole leave year at one working time gives: the pack's grants for someone employed the
 * whole year on it, with nothing from a previous employer. What the contract gives beyond it is contractual.
 */
export function fullStatutoryYear(state: Pick<AccountState, 'pack' | 'facts' | 'yearStart'>, year: number, w: WorkingTime): number {
  const first = yearSpan(year, state.yearStart).from
  const facts: Facts = { ...state.facts, start: state.facts.start < first ? state.facts.start : first, exit: null, previous: {}, workingTime: [{ ...w, from: '1900-01-01', to: null }] }
  return round(state.pack.entitlement({ facts, year, bookings: [] }).reduce((s, x) => s + x.amount, 0), 4)
}

const AFTER_EXIT = 'core.L11.after-exit'

/**
 * Nothing is owed for a leave year that begins after the employment's last day (OPEN-260). A grant posted ahead
 * for the next year, before the exit was known, is taken back by a grant entry of the opposite amount, with the rule
 * that says why; the journal keeps both. An exit taken back grants the year again.
 */
function afterExit(state: AccountState): Entry[] {
  if (!state.facts.exit) return []
  const last = leaveYearOf(state.facts.exit, state.yearStart)
  const years = [...new Set(state.posted.filter((e) => e.kind === 'grant' && e.year > last).map((e) => e.year))]
  return years.flatMap((year) => grantEntries({ year, grants: [], contractual: 0, company: 0, posted: state.posted }).map((e) => ({ ...e, rule: AFTER_EXIT, keys: [] })))
}

export type Plan = {
  grants: Entry[]
  bookings: Entry[]
  /** Ids of booking entries to reverse: their absence was cancelled, or now takes another amount. */
  reversals: string[]
  buckets: Bucket[]
  /** Statutory leave of a year that is granted already and counts from a day still to come (`Grant.ahead`). */
  later: Later[]
}

type Later = { year: number; on: Day; amount: number }

/** Limits the days before leave counts to what the year holds without it: what is taken from its day on does not use up the rest. */
function withCaps(state: AccountState, b: Bucket, later: readonly Later[], entries: readonly Entry[]): Bucket {
  const ahead = later.filter((l) => l.year === b.year)
  if (!ahead.length) return b
  const absences = new Map(state.absences.map((a) => [a.id, a]))
  const takenFrom = (on: Day) =>
    entries
      .filter((e) => e.kind === 'booking' && e.year === b.year && e.part === b.part && e.absence)
      .reduce((s, e) => s + Math.min(-e.amount, daysOf(absences.get(e.absence!) ?? {}).filter((d) => d.date >= on).reduce((n, d) => n + d.amount, 0)), 0)
  return { ...b, caps: ahead.map(({ on }) => ({ before: on, left: round(b.left - ahead.filter((l) => l.on >= on).reduce((s, l) => s + l.amount, 0) + takenFrom(on), 6) })) }
}

/** Entries that still count: neither reversed nor reversals. */
export function standing<E extends Entry>(posted: readonly E[]): E[] {
  const reversed = new Set(posted.map((e) => e.reverses).filter(Boolean))
  return posted.filter((e) => !e.reverses && !reversed.has(e.id))
}

/**
 * What the account should be: the grants of every year the rules give today, and a booking for every approved
 * absence that takes leave, in the order of use (L6). With `reserve`, requested absences are drawn too, so a
 * new request sees what is left after the open ones. `dueOnly` leaves out what counts from a later day on.
 * Pure on the state: nothing is posted.
 */
export function planAccount(state: AccountState, opts: { reserve?: boolean; dueOnly?: boolean } = {}): Plan {
  const grants: Entry[] = []
  const later: Later[] = []
  for (const year of yearsOf(state)) {
    // A grant is posted from its day on (a first job's monthly twelfths, PL5); a later year's grant ahead, so the year
    // can be planned, and so is one that is certain from the start of its year (supplementary leave, PL4).
    const current = leaveYearOf(state.today, state.yearStart)
    const g = state.pack.entitlement({ facts: state.facts, year, bookings: bookingsIn(state, year) }).filter((x) => x.on <= state.today || year > current || (x.ahead && !opts.dueOnly))
    later.push(...g.filter((x) => x.ahead && x.on > state.today).map((x) => ({ year, on: x.on, amount: x.amount })))
    const { contractual, company } = companyTargets({ facts: state.facts, year, yearStart: state.yearStart, unit: state.unit, fullYear: (w) => fullStatutoryYear(state, year, w), policy: policyIn(state, year) })
    grants.push(...grantEntries({ year, grants: g, contractual, company, posted: state.posted }))
  }
  grants.push(...afterExit(state))
  grants.push(...carryCaps(state, grants))
  // A declared reduction (L17, PQ7) is posted once, as the app; HR declared it, the date is on its record.
  const reduced = new Set(state.posted.filter((e) => e.kind === 'reduction').map((e) => e.rule))
  for (const r of state.reductions) {
    if (reduced.has(`${r.rule}#${r.id}`)) continue
    grants.push({ year: r.year, part: 'statutory', kind: 'reduction', amount: -r.amount, label: 'reduction', rule: `${r.rule}#${r.id}`, on: r.from })
  }
  const live = standing(state.posted)
  const reversals: string[] = []
  const bookedBy = new Map<string, number>()
  for (const e of live) if (e.kind === 'booking' && e.absence) bookedBy.set(e.absence, round((bookedBy.get(e.absence) ?? 0) + e.amount, 6))
  const keep = new Set<string>()
  for (const a of state.absences) {
    const booked = bookedBy.get(a.id) ?? 0
    if (a.state === 'approved' && (a.amount ?? 0) > 0 && Math.abs(booked + (a.amount ?? 0)) < 1e-6) keep.add(a.id)
  }
  const expires = (y: number, p: Part) => expiryOf(state, y, p)
  const stale = () => new Set(live.filter((e) => e.kind === 'booking' && e.absence && !keep.has(e.absence)).map((e) => e.id))
  const without = (out: Set<string>) => {
    const entries = [...state.posted.filter((e) => !out.has(e.id)), ...grants]
    return bucketsOf(entries, expires).map((b) => (b.part === 'statutory' ? withCaps(state, b, later, standing(entries)) : b))
  }
  let buckets = without(stale())
  // Only the fallback of the order of use leaves a part below zero, and that is a statutory one. A contractual or
  // company part below zero lost grants after its bookings (or was booked by rules that no longer apply): those
  // bookings are drawn again in the order of use (OPEN-231). Nothing is drawn into a part with nothing left, so a
  // second sync finds nothing to do.
  const short = buckets.filter((b) => b.part !== 'statutory' && b.left < -1e-6)
  if (short.length) {
    for (const e of live) if (e.kind === 'booking' && e.absence && short.some((b) => b.year === e.year && b.part === e.part)) keep.delete(e.absence)
    buckets = without(stale())
  }
  reversals.push(...stale())
  const bookings: Entry[] = []
  const todo = state.absences
    .filter((a) => (a.amount ?? 0) > 0 && !keep.has(a.id) && (a.state === 'approved' || (opts.reserve && a.state === 'requested')))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
  for (const a of todo) {
    for (const t of draw(buckets, daysOf(a), state.yearStart, orderOf(state))) {
      bookings.push({ year: t.year, part: t.part, kind: 'booking', amount: -t.amount, label: 'booking', absence: a.id, on: t.on, rule: 'core.L6.order-of-use' })
    }
  }
  const payouts = opts.reserve ? [] : payoutAtExit(state, buckets)
  // What is left of a part after its expiry date has passed expires (L5); a part that got days back after it
  // expired expires again, and one that expired too much gets the difference back, so expiry never leaves a part
  // below zero. A part whose expiry moved past today (a maternity or parental period kept its days) gets back
  // what expired (OPEN-231).
  const expiries: Entry[] = []
  if (!opts.reserve) {
    const expired = new Map<string, number>()
    for (const e of standing(state.posted)) if (e.kind === 'expiry' && e.rule === EXPIRY) expired.set(`${e.year}:${e.part}`, round((expired.get(`${e.year}:${e.part}`) ?? 0) + e.amount, 6))
    for (const b of buckets) {
      const already = expired.get(`${b.year}:${b.part}`) ?? 0
      if (b.expiresOn === null || b.expiresOn >= state.today) {
        if (already < -1e-6) expiries.push({ year: b.year, part: b.part, kind: 'expiry', amount: round(-already, 4), label: 'expiry', rule: EXPIRY, on: state.today })
        continue
      }
      const amount = b.left > 1e-6 ? -b.left : b.left < -1e-6 && already < 0 ? Math.min(-b.left, -already) : 0
      if (amount) expiries.push({ year: b.year, part: b.part, kind: 'expiry', amount: round(amount, 4), label: 'expiry', rule: EXPIRY, on: b.expiresOn })
    }
  }
  return { grants: [...grants, ...payouts, ...expiries], bookings: bookings.filter((b) => state.absences.find((a) => a.id === b.absence)?.state === 'approved'), reversals, buckets, later }
}

/**
 * L11 (§ 7 (4) BUrlG, art. 171 KP): from the last day of the employment, what is left of the parts that had not
 * expired by then is paid out, as much as the pack pays (OPEN-232). Booked by the app as `payout` entries dated
 * the last day, older years and statutory days first, and kept in line like a grant: a later change to the
 * account before the exit moves the payout with it. HR's own payouts count as paid. Mutates `buckets`.
 */
function payoutAtExit(state: AccountState, buckets: Bucket[]): Entry[] {
  const exit = state.facts.exit
  if (!exit || state.today < exit) return []
  const year = leaveYearOf(exit, state.yearStart)
  const paid = new Map<string, number>()
  for (const e of standing(state.posted)) if (e.kind === 'payout' && e.rule === PAYOUT) paid.set(`${e.year}:${e.part}`, round((paid.get(`${e.year}:${e.part}`) ?? 0) + e.amount, 6))
  const before = (b: Bucket) => round(b.left - (paid.get(`${b.year}:${b.part}`) ?? 0), 6)
  const usable = buckets
    .filter((b) => b.year <= year && (b.expiresOn === null || b.expiresOn >= exit) && before(b) > 1e-6)
    .sort((a, b) => a.year - b.year || PARTS.indexOf(a.part) - PARTS.indexOf(b.part))
  const net = round(buckets.filter((b) => b.year <= year && (b.expiresOn === null || b.expiresOn >= exit)).reduce((s, b) => s + before(b), 0), 6)
  let due = Math.min(
    usable.reduce((s, b) => s + before(b), 0),
    state.pack.exitFigures({ facts: state.facts, year, left: net, bookings: [] }).inLieu,
  )
  const pays = new Map<Bucket, number>()
  for (const b of usable) {
    const pay = Math.min(before(b), Math.max(0, due))
    pays.set(b, pay)
    due = round(due - pay, 6)
  }
  const out: Entry[] = []
  for (const b of buckets) {
    const pay = pays.get(b) ?? 0
    const diff = round(-pay - (paid.get(`${b.year}:${b.part}`) ?? 0), 4)
    if (Math.abs(diff) < 1e-6) continue
    out.push({ year: b.year, part: b.part, kind: 'payout', amount: diff, label: 'payout', rule: PAYOUT, on: exit })
    b.left = round(b.left + diff, 6)
  }
  return out
}

const PAYOUT = 'core.L11.payout'

/** The platform books at most this many journal entries with one transition. */
const PER_BOOK = 20
/** How often a sync reads the account again after another sync of it booked first. */
const ATTEMPTS = 5

type Guard = { id: string; version: number }

/** The employment's record in `accountSyncs`, made on its first sync; a second made at the same moment is refused by the unique key. */
async function guardOf(ctx: Ctx, employment: string, employee: string): Promise<Guard> {
  const syncs = ctx.db.collection('accountSyncs')
  const find = async () => {
    const [row] = await syncs.list({ where: { employment }, limit: 1 })
    if (row && employee && row.employee !== employee) {
      // Kept with the account so Leave still finds it when HR Core erases the person (OPEN-263).
      // Another sync that moved the record first only delays the name to the next sync.
      const named = await syncs.update(row.id, { employee }, { expectedVersion: row.version }).catch((err: unknown) => {
        if (isConflict(err)) return null
        throw err
      })
      if (named) return { id: named.id, version: named.version }
      const [now] = await syncs.list({ where: { employment }, limit: 1 })
      return now ? { id: now.id, version: now.version } : null
    }
    return row ? { id: row.id, version: row.version } : null
  }
  const found = await find()
  if (found) return found
  try {
    const made = await syncs.insert({ employment, state: 'open', ...(employee ? { employee } : {}) })
    return { id: made.id, version: made.version }
  } catch (err) {
    if (!(err instanceof OpenBaseError) || err.status !== 409) throw err
    const again = await find()
    if (!again) throw err
    return again
  }
}

const isConflict = (err: unknown) => err instanceof OpenBaseError && err.status === 409

/**
 * Brings the account in line with the rules and the absences: posts the missing grants and bookings, reverses
 * the stale ones. As the app. The entries are booked with the employment's `accountSyncs` record at the version
 * read before the account (OPEN-199): when another sync booked in between, the version moved, the booking is
 * refused whole and the account is read and planned again, so two syncs at the same moment never book the same
 * absence twice. `load` reads the account; tests pass their own.
 */
export async function syncAccount(ctx: Ctx, employment: Employment, person: string, load: () => Promise<AccountState> = () => stateOf(ctx, employment)): Promise<{ posted: number; reversed: number }> {
  for (let attempt = 1; ; attempt++) {
    let guard = await guardOf(ctx, employment.ref, employment.employee)
    const state = await load()
    const writes = entriesOf(state, employment, person)
    if (!writes.length) return { posted: 0, reversed: 0 }
    try {
      for (let i = 0; i < writes.length; i += PER_BOOK) {
        const done = await ctx.db.collection('accountSyncs').transition(guard.id, 'book', { expectedVersion: guard.version, entries: writes.slice(i, i + PER_BOOK) })
        guard = { id: guard.id, version: done.version }
      }
      const reversed = writes.filter((w) => w.reverse).length
      return { posted: writes.length - reversed, reversed }
    } catch (err) {
      if (!isConflict(err) || attempt >= ATTEMPTS) throw err
    }
  }
}

type Write = { collection: 'ledger'; reverse?: string; data: Record<string, unknown> }

/** The ledger writes that bring the account in line: the reversals first, then the new entries. */
function entriesOf(state: AccountState, employment: Employment, person: string): Write[] {
  const plan = planAccount(state)
  // A booking taken back because its absence was counted again says so; any other because the absence changed.
  const recounted = new Set(state.absences.filter((a) => a.recountedAt && a.state === 'approved').map((a) => a.id))
  const absenceOf = new Map(state.posted.map((e) => [e.id, e.absence ?? null]))
  const reversals: Write[] = plan.reversals.map((id) => ({
    collection: 'ledger',
    reverse: id,
    data: { note: recounted.has(absenceOf.get(id) ?? '') ? 'Counted again: HR Core’s holidays, company days or working time changed' : 'The absence changed or was cancelled' },
  }))
  const entries: Write[] = [...plan.grants, ...plan.bookings].map((e) => ({
    collection: 'ledger',
    data: {
      person,
      employment: employment.ref,
      account: ANNUAL,
      year: e.year,
      part: e.part,
      kind: e.kind,
      amount: e.amount,
      unit: state.unit.unit,
      label: e.label ?? null,
      rule: e.rule ?? null,
      keys: e.keys ? [...e.keys] : null,
      absence: e.absence ?? null,
      on: e.on ?? null,
      note: null,
    },
  }))
  return [...reversals, ...entries]
}

/**
 * One year and part of the account as the person sees it. `taken` is what absences and HR took; `expired` what
 * lapsed at its expiry or beyond the carry-over cap (OPEN-262); `paidOut` what was paid in lieu at the exit;
 * `later` what of `granted` only days from a day still to come may use.
 */
export type Line = { year: number; part: Part; granted: number; taken: number; expired: number; paidOut: number; left: number; expiresOn: Day | null; later?: { on: Day; amount: number } }

/**
 * What the app posts toward a target, as differences, nets per target before it shows: a grant per kind and day
 * (as `grantEntries` keys it), an expiry per rule. An exit that prorated the year and was taken back leaves the
 * grant as it was, not as granted plus taken (OPEN-250). HR's adjustments and the bookings show as they are.
 */
function netted(entries: readonly Entry[]): Entry[] {
  const out: Entry[] = []
  const sums = new Map<string, Entry>()
  for (const e of entries) {
    const k = e.kind === 'grant' ? `${e.year}:${e.part}:grant|${e.label ?? ''}|${e.on ?? ''}` : e.kind === 'expiry' ? `${e.year}:${e.part}:expiry|${e.rule ?? ''}` : null
    if (k === null) {
      out.push(e)
      continue
    }
    const sum = sums.get(k)
    if (sum) sum.amount = round(sum.amount + e.amount, 6)
    else {
      const first = { ...e }
      sums.set(k, first)
      out.push(first)
    }
  }
  return out
}

function linesOf(entries: readonly Entry[], expiry: (year: number, part: Part) => Day | null): Line[] {
  const lines = new Map<string, Line>()
  for (const e of netted(entries)) {
    const k = `${e.year}:${e.part}`
    const l = lines.get(k) ?? { year: e.year, part: e.part, granted: 0, taken: 0, expired: 0, paidOut: 0, left: 0, expiresOn: expiry(e.year, e.part) }
    if (e.kind === 'payout') l.paidOut = round(l.paidOut - e.amount, 4)
    else if (e.kind === 'expiry') l.expired = round(l.expired - e.amount, 4)
    else if (e.amount >= 0) l.granted = round(l.granted + e.amount, 4)
    else l.taken = round(l.taken - e.amount, 4)
    l.left = round(l.granted - l.taken - l.expired - l.paidOut, 4)
    lines.set(k, l)
  }
  // A year whose grants were all taken back (after an exit, OPEN-260) holds nothing and is not shown.
  return [...lines.values()]
    .filter((l) => [l.granted, l.taken, l.expired, l.paidOut].some((n) => Math.abs(n) > 1e-6))
    .sort((a, b) => a.year - b.year || a.part.localeCompare(b.part))
}

/** The account as it stands with everything the rules give today, and what open requests hold. */
export function accountLines(state: AccountState): { lines: Line[]; pending: number; available: number; negativeAllowed: number } {
  const plan = planAccount(state, { reserve: true })
  // The lines show the account as the next sync books it, expiries included, so the screens and the daily run agree (OPEN-225).
  const settled = planAccount(state)
  const reversed = new Set(settled.reversals)
  const lines = linesOf([...standing(state.posted).filter((e) => !reversed.has(e.id)), ...settled.grants, ...settled.bookings], (y, p) => expiryOf(state, y, p)).map((l) => {
    const later = l.part === 'statutory' ? settled.later.find((x) => x.year === l.year) : undefined
    return later ? { ...l, later: { on: later.on, amount: later.amount } } : l
  })
  const pending = round(state.absences.filter((a) => a.state === 'requested').reduce((s, a) => s + (a.amount ?? 0), 0), 4)
  const on = state.today
  const year = leaveYearOf(on, state.yearStart)
  return {
    lines,
    pending,
    available: available(plan.buckets, on, state.yearStart),
    negativeAllowed: policyIn(state, year).negativeDays * perDay(state.unit),
  }
}

/**
 * What is left of a part as another tool counts it, to compare an imported balance with: in the running year
 * without leave that counts from a day still to come, or the import would take that leave back.
 */
export function leftSoFar(state: AccountState, lines: readonly Line[], year: number, part: Part): number {
  const line = lines.find((l) => l.year === year && l.part === part)
  const ahead = year === leaveYearOf(state.today, state.yearStart) ? (line?.later?.amount ?? 0) : 0
  return round((line?.left ?? 0) - ahead, 4)
}

/** How far a new absence would leave the account below zero, after the open requests: 0 when it fits. */
export function shortfall(state: AccountState, days: readonly CountedDay[]): number {
  const plan = planAccount(state, { reserve: true })
  const taken = draw(plan.buckets, days, state.yearStart, orderOf(state))
  let short = 0
  for (const t of taken) {
    const b = plan.buckets.find((x) => x.year === t.year && x.part === t.part)
    if (b) short = Math.max(short, -usableOn(b, t.on))
  }
  return round(short, 4)
}

/**
 * The account as it stood at the end of `on` (absence-payroll@1 `balance`): the rules' grants up to that day,
 * the approved absences' days up to it, HR's adjustments and payouts dated on or before it, and what had expired
 * by then. Everything the rules post is computed again for that day, so nothing posted later (a grant ahead, a
 * booking of a later day) counts. Years after the day's leave year are left out.
 */
export function balanceOn(state: AccountState, on: Day): { unit: AccountUnit['unit']; lines: Line[]; available: number } {
  const unit = state.pack.unit({ facts: state.facts, on: on < state.facts.start ? state.facts.start : on }).unit
  if (on < state.facts.start) return { unit, lines: [], available: 0 }
  const absences = state.absences
    .filter((a) => a.state === 'approved' && a.startDate <= on)
    .map((a) => {
      const days = daysOf(a).filter((d) => d.date <= on)
      return { ...a, days, amount: round(days.reduce((s, d) => s + d.amount, 0), 4) }
    })
  const asOf: AccountState = {
    ...state,
    today: on,
    // Only what a person decided stays: HR's adjustments and payouts up to the day. What the rules post (the payout at the exit too) is planned again.
    posted: standing(state.posted).filter((e) => (e.kind === 'adjustment' || (e.kind === 'payout' && e.rule !== PAYOUT)) && (e.on ?? '') <= on),
    absences,
    notices: state.notices.filter((n) => n.on <= on),
    sick: state.sick.filter((s) => s.span.from <= on),
    reductions: state.reductions.filter((r) => r.from <= on),
  }
  const plan = planAccount(asOf, { dueOnly: true })
  const year = leaveYearOf(on, state.yearStart)
  const lines = linesOf([...asOf.posted, ...plan.grants, ...plan.bookings].filter((e) => e.year <= year), (y, p) => expiryOf(asOf, y, p))
  return { unit, lines, available: available(plan.buckets, on, state.yearStart) }
}
