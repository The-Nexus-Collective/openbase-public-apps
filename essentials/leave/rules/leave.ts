import type { Day, Facts, Finding, PackBase, PlannedDay, Span } from './core'

/** The unit a leave account keeps, fixed per employment by its pack. */
export type AccountUnit = { unit: 'days'; halfDays: boolean } | { unit: 'hours'; hoursPerDay: number; partDays: 'always' | 'below-one-day' }

/** `planned`: part of the year's leave plan (PL11). */
/** `child`: which of the person's children it is for, where the type names one (1 for the first). */
export type Booking = { type: string; span: Span; amount: number; days: readonly { date: Day; amount: number }[]; planned?: boolean; child?: number | null }

export type Grant = {
  /** The leave year it belongs to, named by the year it starts in. */
  year: number
  /** The day it is booked for. */
  on: Day
  /** In the account unit; negative only to take back an earlier grant of the same year. */
  amount: number
  /** `annual`, `supplementary`, `disability`: shown in the person's history. */
  kind: string
  /** `de.LD2.pro-rata` */
  rule: string
  /** The value keys it used, kept on the ledger entry. */
  keys: readonly string[]
  /**
   * Certain from the start of its year, though only days from `on` on may use it: the year is planned with it.
   * Without this, a grant of the running year counts once its day has come, as what is earned month by month does.
   */
  ahead?: true
}

export type LongAbsence = { type: string; span: Span; partTimeWork: boolean }
export type Reduction = { year: number; amount: number; because: Span; rule: string; mode: 'proposed' | 'by-law' }

export type NoticeSent = { year: number; on: Day; rule: string }
export type AfterYear = {
  /** null: does not expire (Poland), or not yet (Germany without a notice). */
  expiresOn: Day | null
  /**
   * Leave of the year not taken before a protection period (maternity, parental leave) may still be taken up to
   * this day after it, whatever the year's own expiry: the statutory part's `expiresOn` already counts it, the
   * contractual and company parts follow it past their own date (§ 24 MuSchG, § 17 (2) BEEG, art. 163 § 3 KP).
   */
  keptUntil?: Day | null
  overdueFrom: Day | null
  notices: readonly { on: Day; to: 'person' | 'hr'; rule: string }[]
  deadlines: readonly { on: Day; rule: string }[]
}

/** `id` names the sick period; `followsIllness` the one of the same illness it follows (LD13, HR links them). */
export type SickSpan = { span: Span; certificate: 'expected' | 'received' | 'none'; followsIllness?: string; id?: string }
export type Sickness = {
  reportBy: Day | null
  certificateFrom: Day | null
  /** `eau`, `e-zla`, `paper`: a string key. */
  certificate: string
  counters: readonly { rule: string; used: number; limit: number; unit: 'days' | 'weeks'; per: 'illness' | 'calendar-year' }[]
  findings: readonly Finding[]
}

export type ExitFigures = { inLieu: number; figures: Readonly<Record<string, number>> }

/** L19's payroll categories: what the monthly export tells the tax advisor. */
export const CATEGORIES = ['paid-vacation', 'unpaid', 'sick', 'child-sick', 'maternity', 'parental', 'care', 'special', 'other'] as const
export type Category = (typeof CATEGORIES)[number]

export type StatutoryType = {
  /** `pl.on-demand` */
  key: string
  category: Category
  /** Takes annual leave, has its own limit, or takes nothing. */
  counts: 'annual' | 'own' | 'none'
  /**
   * `per: 'child'`: `key` per child and year, `single` instead for a person with the flag `single-parent`, and at
   * most `cap` (`capSingle`) across all children in a year.
   */
  limit?: {
    key: string
    /** `flag`: across the span of the flag the type requires (`requiresFlag`), e.g. one notice period. */
    per: 'year' | 'occasion' | 'child' | 'flag'
    choose?: 'days-or-hours-per-year'
    hoursKey?: string
    single?: string
    cap?: string
    capSingle?: string
    /** A person with `flag` on the first day gets the value of `key` instead (PL: 3 days of job search with a 3-month notice). */
    withFlag?: { flag: string; key: string }
  }
  approval: 'request' | 'grant' | 'none'
  away: boolean
  /** Health data: HR only. */
  health: boolean
  /** Gives approved leave back (L8, PL12). */
  interruptsLeave: boolean
  /** Feeds `reductions`. */
  reducesAnnual: boolean
  /** The limitation of leave claims does not run during it (PL10: childcare leave); feeds `afterYear`'s `paused`. */
  pausesLimitation?: boolean
  askAheadDays?: number
  /** The figure from the previous employer that counts against the limit. */
  acrossEmployers?: string
  /** A dated flag HR sets before the person may take this type (PL18: the parent who uses art. 188 this year). */
  requiresFlag?: string
  /** Booked only by HR, never asked for by the person (maternity, parental and care leave). */
  bookedBy?: 'hr'
  /** Asks which of the person's children it is for, as the work certificate counts it per child (PL: paternity, parental and childcare leave). */
  namesChild?: boolean
  /** Only while an exit is recorded, and the absence ends on or before the last day (job search: § 629 BGB, art. 37 KP). */
  duringNotice?: boolean
  /** Draws its hours on Time's overtime account (L27, `overtime-account@1`), not on the leave account. */
  drawsOvertime?: boolean
}

export type LeavePack = PackBase & {
  types: readonly StatutoryType[]
  /** Leave the employer sends someone on during notice is limited to the year's share and overdue days (PL14): HR is warned beyond it. */
  noticeShare?: boolean
  /** Absence types whose days do not count for leave seniority, and the largest threshold it is read against (PL: unpaid leave, 10 years). */
  seniorityPausedBy?: { types: readonly string[]; thresholdYears: number }
  /** Every rule code the pack can produce; each needs a string in every language. */
  rules: readonly string[]

  /** The account's unit for this employment on a day. */
  unit(input: { facts: Facts; on: Day }): AccountUnit

  /** The statutory grants of a leave year: what should exist, given everything known today. The core posts the difference. */
  entitlement(input: { facts: Facts; year: number; bookings: readonly Booking[] }): readonly Grant[]

  /** Statutory reductions for long absences in a year, proposed for HR or applying by law; `bookings` the year's, so leave used before a period is not taken back. */
  reductions(input: { facts: Facts; year: number; absences: readonly LongAbsence[]; bookings?: readonly Booking[] }): readonly Reduction[]

  /** What happens to a year's statutory days that are left after it: expiry, overdue, notices, deadlines. */
  afterYear(input: { facts: Facts; year: number; left: number; notices: readonly NoticeSent[]; sick: readonly SickSpan[]; protection?: readonly Span[]; paused?: readonly Span[] }): AfterYear

  /** Duties around sickness on a day: reporting, certificates, counters, notices to HR. */
  sickness(input: { facts: Facts; sick: readonly SickSpan[]; on: Day }): Sickness

  /** Hints about a whole year's leave: unbroken parts, the leave plan. */
  yearChecks(input: { facts: Facts; year: number; bookings: readonly Booking[]; plan: readonly PlannedDay[] }): readonly Finding[]

  /** The maternity period of a birth (L16, LD17, PL23); recomputed when the actual birth is entered. */
  maternity?(input: { facts: Facts; birth: Birth }): Maternity

  /** At the end of an employment: days paid in lieu and the figures the certificate carries. */
  exitFigures(input: { facts: Facts; year: number; left: number; bookings: readonly Booking[] }): ExitFigures

  /**
   * Breaks in work long enough that an authority must hear of them when the person needs a work permit (PL: OP15).
   * `spans` are the person's approved absences away from work, joined where one follows the next without a day
   * between. Leave tells HR only for people HR Core says need a permit on the finding's day.
   */
  permitBreaks?(input: { facts: Facts; spans: readonly Span[]; on: Day }): readonly Finding[]

  /**
   * The extra leave a leave year owes for a disability (DE LD20, PL PL17), in the account's unit, for a person HR
   * Core says is owed it from `since` (null when HR Core does not know the day): booked on the statutory part.
   * Null where the year owes none.
   */
  disabilityLeave?(input: { facts: Facts; year: number; since: Day | null }): DisabilityLeave | null
}

export type DisabilityLeave = { amount: number; on: Day; rule: string; keys: readonly string[] }

/** What HR enters about a birth (L16): health data, HR only. */
export type Birth = {
  expected: Day
  actual: Day | null
  /** How many children at once; 1 for one. */
  children: number
  premature: boolean
  /** A child with a disability, where the law gives more on request. */
  disabled: boolean
  /** Weeks the newborn spent in hospital (PL: supplementary maternity leave). */
  hospitalWeeks: number
  /** Born before week 28 or at most 1000 g (PL: up to 15 weeks of supplementary leave instead of 8). */
  veryPremature: boolean
  /** The day the leave starts, where the law lets the person choose it before the birth (PL). */
  from: Day | null
}

/** The maternity period the law gives for a birth, and how long the person is protected against dismissal. */
export type Maternity = { span: Span; protectedUntil: Day | null; rule: string; keys: readonly string[]; notes: readonly string[] }

/** The names of a Leave pack's rule functions, for the obligations and scenario checks. */
export const LEAVE_FUNCTIONS = ['unit', 'entitlement', 'reductions', 'afterYear', 'sickness', 'yearChecks', 'exitFigures', 'retention', 'maternity', 'permitBreaks', 'disabilityLeave'] as const
