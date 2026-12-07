import { OpenBaseError } from '@openbase/app-sdk/server'
import { onMonthDay, round, yearOf, type Day, type Facts } from '../rules/core'
import type { AccountUnit, Booking, LeavePack, LongAbsence, NoticeSent, SickSpan } from '../rules/leave'
import { leavePackFor } from '../rules/registry'
import {
  bucketsOf,
  companyTargets,
  DEFAULT_POLICY,
  draw,
  employedIn,
  grantEntries,
  leaveYearOf,
  perDay,
  yearStartOf,
  type Bucket,
  type Entry,
  type Policy,
} from '../shared/account'
import { pauseSeniority } from '../shared/seniority'
import { ANNUAL, typeOfAbsence, typesFor, type Part, type TypeDef } from '../shared/catalog'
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

const daysOf = (a: Pick<Absence, 'days'>): CountedDay[] => (Array.isArray(a.days) ? (a.days as CountedDay[]) : [])

export async function stateOf(ctx: Ctx, employment: Employment, facts?: Facts): Promise<AccountState> {
  let f = facts ?? (await factsOf(ctx, employment))
  const pack = leavePackFor(f.country)
  const [today, rows, absences, policies, typeRows, sent, certificates, reductions] = await Promise.all([
    dayOf(ctx, employment),
    listAll(ctx, 'ledger', { employment: employment.ref, account: ANNUAL }),
    listAll(ctx, 'absences', { employment: employment.ref }),
    listAll(ctx, 'policies', {}),
    listAll(ctx, 'types', {}),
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
  }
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

/** The years an account is kept for: from the employment's first (not before the pack's first day) to the next. */
export function yearsOf(state: AccountState): number[] {
  const first = Math.max(yearOf(state.facts.start), yearOf(state.pack.firstDay))
  const last = Math.min(yearOf(state.today) + 1, state.facts.exit ? yearOf(state.facts.exit) : 9999)
  const out: number[] = []
  for (let y = Math.max(first, last - 4); y <= last; y++) if (employedIn(state.facts, y, state.yearStart)) out.push(y)
  return out
}

/** When a part of a year expires: the pack decides the statutory part; the policy the contractual and company parts. */
export function expiryOf(state: AccountState, year: number, part: Part): Day | null {
  const statutory = state.pack.afterYear({ facts: state.facts, year, left: 0, notices: state.notices, sick: state.sick }).expiresOn
  if (part === 'statutory') return statutory
  const own = policyIn(state, year).contractualExpires
  return own ? onMonthDay(own, year + 1) : statutory
}

/** Bookings of a year as the pack reads them: the approved absences that take leave. */
function bookingsIn(state: AccountState, year: number): Booking[] {
  return state.absences
    .filter((a) => a.state === 'approved' && (a.amount ?? 0) > 0)
    .map((a) => ({ a, days: daysOf(a).filter((d) => leaveYearOf(d.date, state.yearStart) === year) }))
    .filter((x) => x.days.length)
    .map(({ a, days }) => ({ type: typeOfAbsence(a), span: { from: a.startDate, to: a.endDate }, amount: round(days.reduce((s, d) => s + d.amount, 0), 4), days: days.map((d) => ({ date: d.date, amount: d.amount })), planned: Boolean(a.planned) }))
}

export type Plan = {
  grants: Entry[]
  bookings: Entry[]
  /** Ids of booking entries to reverse: their absence was cancelled, or now takes another amount. */
  reversals: string[]
  buckets: Bucket[]
}

/** Entries that still count: neither reversed nor reversals. */
export function standing(posted: AccountState['posted']): AccountState['posted'] {
  const reversed = new Set(posted.map((e) => e.reverses).filter(Boolean))
  return posted.filter((e) => !e.reverses && !reversed.has(e.id))
}

/**
 * What the account should be: the grants of every year the rules give today, and a booking for every approved
 * absence that takes leave, in the order of use (L6). With `reserve`, requested absences are drawn too, so a
 * new request sees what is left after the open ones. Pure on the state: nothing is posted.
 */
export function planAccount(state: AccountState, opts: { reserve?: boolean } = {}): Plan {
  const grants: Entry[] = []
  for (const year of yearsOf(state)) {
    // A grant is posted from its day on (a first job's monthly twelfths, PL5); a later year's grant ahead, so the year can be planned.
    const current = leaveYearOf(state.today, state.yearStart)
    const g = state.pack.entitlement({ facts: state.facts, year, bookings: bookingsIn(state, year) }).filter((x) => x.on <= state.today || year > current)
    const statutory = g.reduce((s, x) => s + x.amount, 0)
    const { contractual, company } = companyTargets({ facts: state.facts, year, yearStart: state.yearStart, unit: state.unit, statutory, policy: policyIn(state, year) })
    grants.push(...grantEntries({ year, grants: g, contractual, company, posted: state.posted }))
  }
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
  for (const e of live) if (e.kind === 'booking' && e.absence && !keep.has(e.absence)) reversals.push(e.id)
  const buckets = bucketsOf([...state.posted.filter((e) => !reversals.includes(e.id)), ...grants], (y, p) => expiryOf(state, y, p))
  const bookings: Entry[] = []
  const todo = state.absences
    .filter((a) => (a.amount ?? 0) > 0 && !keep.has(a.id) && (a.state === 'approved' || (opts.reserve && a.state === 'requested')))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
  for (const a of todo) {
    for (const t of draw(buckets, daysOf(a), state.yearStart)) {
      bookings.push({ year: t.year, part: t.part, kind: 'booking', amount: -t.amount, label: 'booking', absence: a.id, on: t.on, rule: 'core.L6.order-of-use' })
    }
  }
  // What is left of a part after its expiry date has passed expires (L5); a part that got days back after it
  // expired expires again, and one that expired too much gets the difference back.
  const expiries: Entry[] = []
  if (!opts.reserve) {
    const expired = new Map<string, number>()
    for (const e of standing(state.posted)) if (e.kind === 'expiry') expired.set(`${e.year}:${e.part}`, round((expired.get(`${e.year}:${e.part}`) ?? 0) + e.amount, 6))
    for (const b of buckets) {
      if (b.expiresOn === null || b.expiresOn >= state.today) continue
      const already = expired.get(`${b.year}:${b.part}`) ?? 0
      const amount = b.left > 1e-6 ? -b.left : b.left < -1e-6 && already < 0 ? Math.min(-b.left, -already) : 0
      if (amount) expiries.push({ year: b.year, part: b.part, kind: 'expiry', amount: round(amount, 4), label: 'expiry', rule: 'core.L5.expiry', on: b.expiresOn })
    }
  }
  return { grants: [...grants, ...expiries], bookings: bookings.filter((b) => state.absences.find((a) => a.id === b.absence)?.state === 'approved'), reversals, buckets }
}

/** The platform books at most this many journal entries with one transition. */
const PER_BOOK = 20
/** How often a sync reads the account again after another sync of it booked first. */
const ATTEMPTS = 5

type Guard = { id: string; version: number }

/** The employment's record in `accountSyncs`, made on its first sync; a second made at the same moment is refused by the unique key. */
async function guardOf(ctx: Ctx, employment: string): Promise<Guard> {
  const syncs = ctx.db.collection('accountSyncs')
  const find = async () => {
    const [row] = await syncs.list({ where: { employment }, limit: 1 })
    return row ? { id: row.id, version: row.version } : null
  }
  const found = await find()
  if (found) return found
  try {
    const made = await syncs.insert({ employment, state: 'open' })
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
    let guard = await guardOf(ctx, employment.ref)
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

/** One year and part of the account as the person sees it. */
export type Line = { year: number; part: Part; granted: number; taken: number; left: number; expiresOn: Day | null }

/** The account as it stands with everything the rules give today, and what open requests hold. */
export function accountLines(state: AccountState): { lines: Line[]; pending: number; available: number; negativeAllowed: number } {
  const plan = planAccount(state, { reserve: true })
  const all = [...standing(state.posted), ...plan.grants, ...plan.bookings]
  const lines = new Map<string, Line>()
  for (const e of all) {
    const k = `${e.year}:${e.part}`
    const l = lines.get(k) ?? { year: e.year, part: e.part, granted: 0, taken: 0, left: 0, expiresOn: expiryOf(state, e.year, e.part) }
    if (e.amount >= 0) l.granted = round(l.granted + e.amount, 4)
    else l.taken = round(l.taken - e.amount, 4)
    l.left = round(l.granted - l.taken, 4)
    lines.set(k, l)
  }
  const pending = round(state.absences.filter((a) => a.state === 'requested').reduce((s, a) => s + (a.amount ?? 0), 0), 4)
  const on = state.today
  const year = leaveYearOf(on, state.yearStart)
  const left = plan.buckets.filter((b) => b.year <= year && (b.expiresOn === null || b.expiresOn >= on)).reduce((s, b) => s + b.left, 0)
  return {
    lines: [...lines.values()].sort((a, b) => a.year - b.year || a.part.localeCompare(b.part)),
    pending,
    available: round(left, 4),
    negativeAllowed: policyIn(state, year).negativeDays * perDay(state.unit),
  }
}

/** How far a new absence would leave the account below zero, after the open requests: 0 when it fits. */
export function shortfall(state: AccountState, days: readonly CountedDay[]): number {
  const plan = planAccount(state, { reserve: true })
  const before = plan.buckets.map((b) => ({ ...b }))
  const taken = draw(before, days, state.yearStart)
  let short = 0
  for (const t of taken) {
    const b = before.find((x) => x.year === t.year && x.part === t.part)
    if (b && b.left < 0) short = Math.max(short, -b.left)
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
    // Only what a person decided stays: HR's adjustments and payouts up to the day. What the rules post is planned again.
    posted: standing(state.posted).filter((e) => (e.kind === 'adjustment' || e.kind === 'payout') && (e.on ?? '') <= on),
    absences,
    notices: state.notices.filter((n) => n.on <= on),
    sick: state.sick.filter((s) => s.span.from <= on),
    reductions: state.reductions.filter((r) => r.from <= on),
  }
  const plan = planAccount(asOf)
  const year = leaveYearOf(on, state.yearStart)
  const lines = new Map<string, Line>()
  for (const e of [...asOf.posted, ...plan.grants, ...plan.bookings]) {
    if (e.year > year) continue
    const k = `${e.year}:${e.part}`
    const l = lines.get(k) ?? { year: e.year, part: e.part, granted: 0, taken: 0, left: 0, expiresOn: expiryOf(asOf, e.year, e.part) }
    if (e.amount >= 0) l.granted = round(l.granted + e.amount, 4)
    else l.taken = round(l.taken - e.amount, 4)
    l.left = round(l.granted - l.taken, 4)
    lines.set(k, l)
  }
  const available = plan.buckets.filter((b) => b.year <= year && (b.expiresOn === null || b.expiresOn >= on)).reduce((s, b) => s + b.left, 0)
  return { unit, lines: [...lines.values()].sort((a, b) => a.year - b.year || a.part.localeCompare(b.part)), available: round(available, 4) }
}
