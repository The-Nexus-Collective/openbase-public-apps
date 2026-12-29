import { OpenBaseError } from '@openbase/app-sdk/server'
import { addDays, countryCode, createSettings, eachDay, minDay, PLANNED_REASONS, type Day, type Facts, type Flag, type PlannedDay, type WorkingTime } from '../rules/core'
import { seniorityOf } from '../shared/seniority'
import { invalid, listAll, type Ctx, type Rec } from './model'

/**
 * What Leave reads at HR Core (ADR 0007). The contracts are HR Core's, not built into the SDK, so the calls are
 * typed here by hand from `essentials/hr-core/contract.ts`.
 */
type Item = Record<string, unknown> & { ref: string; state?: string | null; masked?: string[] }
type Loose = {
  get(ref: string): Promise<Item | null>
  list(format: string, query?: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: Item[]; next: string | null }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<{ status: 'ok'; result: Record<string, unknown> } | { status: 'none' }>
}
export const formats = (ctx: Ctx) => ctx.formats as unknown as Loose

/**
 * Payroll data's narrow answers (payroll-facts@1, P5, P6). Null where no app holds it, it does not know or it
 * refuses (a payroll admin has not allowed Leave yet): Leave then keeps its own figure, as before.
 */
async function payrollFact(ctx: Ctx, action: string, input: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const res = await formats(ctx).call('payroll-facts@1', action, input)
    return res.status === 'ok' ? res.result : null
  } catch {
    return null
  }
}

/** How many children younger than `ageUnder` the person has on a day, and whether they are a single parent, as Payroll data keeps them. */
export async function payrollChildren(ctx: Ctx, employment: string, on: Day, ageUnder: number): Promise<{ count: number; singleParent: boolean } | null> {
  const r = await payrollFact(ctx, 'children', { employment, on, ageUnder })
  return r?.known === true && typeof r.count === 'number' ? { count: r.count, singleParent: r.singleParent === true } : null
}

/** Whether the person is statutorily insured on a day (they get an eAU), privately or otherwise (they hand in paper), as Payroll data keeps it. */
export async function payrollInsurance(ctx: Ctx, employment: string, on: Day): Promise<'statutory' | 'private' | 'other' | null> {
  const kind = (await payrollFact(ctx, 'insurance', { employment, on }))?.kind
  return kind === 'statutory' || kind === 'private' || kind === 'other' ? kind : null
}

/**
 * Whether HR Core says the person of an employment needs a work or residence permit on a day (`employment@1`
 * `workPermit`, never its kind). False where HR Core does not offer it or refuses: Leave then does not tell HR.
 */
export async function needsPermit(ctx: Ctx, employment: string, on: Day): Promise<boolean> {
  try {
    const res = await formats(ctx).call('employment@1', 'workPermit', { employment, on })
    return res.status === 'ok' && res.result.needed === true
  } catch {
    return false
  }
}

/**
 * How long HR Core keeps a Polish employment's documentation (`employment@1` `polishRetention`, PL32, OP34): `years`
 * 10 or 50, null outside Poland; `deleteFrom` the first day it may go, null while it runs. Null where HR Core does not
 * answer: Leave then keeps to its own count and HR's flag `records-50-years`.
 */
export async function polishRetention(ctx: Ctx, employment: string): Promise<{ years: number | null; deleteFrom: Day | null } | null> {
  try {
    const res = await formats(ctx).call('employment@1', 'polishRetention', { employment })
    if (res.status !== 'ok') return null
    const years = typeof res.result.years === 'number' ? res.result.years : null
    const deleteFrom = typeof res.result.deleteFrom === 'string' ? res.result.deleteFrom : null
    return { years, deleteFrom }
  } catch {
    return null
  }
}

/**
 * Whether HR Core says the person of an employment is owed extra leave for a disability on a day, and from when
 * (`employment@1` `extraLeave`, LD20, PL17): yes or no and a date, never the degree. Null where HR Core does not
 * answer (it does only once HR named Leave for facts from health data): Leave then books nothing on its own.
 */
export async function extraLeave(ctx: Ctx, employment: string, on: Day): Promise<{ entitled: boolean; since: Day | null } | null> {
  try {
    const res = await formats(ctx).call('employment@1', 'extraLeave', { employment, on })
    if (res.status !== 'ok') return null
    return { entitled: res.result.entitled === true, since: typeof res.result.since === 'string' ? res.result.since : null }
  } catch {
    return null
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export type Employment = {
  ref: string
  employee: string
  legalEntity: string
  start: Day
  exit: Day | null
  lastWorkingDay: Day | null
  relationship: string
  collectiveAgreement: string | null
  location: string | null
  team: string | null
  /** HR Core's day leave seniority counts from (PQ3); null when nothing was credited or the reader may not see it. */
  leaveSeniorityFrom: Day | null
  /** Whether HR Core withholds that day from the reader. */
  seniorityMasked: boolean
}

function employmentOf(e: Item): Employment {
  return {
    ref: e.ref,
    employee: str(e.employee) ?? '',
    legalEntity: str(e.legalEntity) ?? '',
    start: str(e.startDate) ?? '1900-01-01',
    exit: str(e.exitDate),
    lastWorkingDay: str(e.lastWorkingDay),
    relationship: str(e.relationship) ?? 'employee',
    collectiveAgreement: str(e.collectiveAgreement),
    location: str(e.location),
    team: str(e.team),
    leaveSeniorityFrom: str(e.leaveSeniorityFrom),
    seniorityMasked: Boolean(e.masked?.includes('leaveSeniorityFrom')),
  }
}

async function listEvery(ctx: Ctx, format: string, where: Record<string, string>): Promise<Item[]> {
  const out: Item[] = []
  let cursor: string | undefined
  for (let i = 0; i < 20; i++) {
    const page = await formats(ctx).list(format, { where, limit: 100, ...(cursor ? { cursor } : {}) })
    out.push(...page.items)
    if (!page.next) break
    cursor = page.next
  }
  return out
}

/** The employments of an Openbase person at HR Core, oldest first. */
export async function employmentsOf(ctx: Ctx, person: string): Promise<Employment[]> {
  const people = await listEvery(ctx, 'employee@1', { account: person })
  const out: Employment[] = []
  for (const p of people) out.push(...(await employmentsOfEmployee(ctx, p.ref)))
  return out.sort((a, b) => a.start.localeCompare(b.start))
}

/** The employments of a person of HR Core (an employee@1 ref), oldest first. */
export async function employmentsOfEmployee(ctx: Ctx, employee: string): Promise<Employment[]> {
  return (await listEvery(ctx, 'employment@1', { employee })).map(employmentOf).sort((a, b) => a.start.localeCompare(b.start))
}

/**
 * Who has which PESEL, from HR Core's `personal-details@1` (PL63): PESEL to the employee@1 ref, for the e-ZLA
 * import. Read as the person who imports, so HR Core decides who sees PESELs (HR with the personal-details right).
 * `readable` is false when HR Core shares none with the reader. Kept in memory for one import; never logged.
 */
export async function peselIndex(ctx: Ctx): Promise<{ byPesel: Map<string, string>; readable: boolean }> {
  const byPesel = new Map<string, string>()
  let readable = false
  let cursor: string | undefined
  try {
    // At most 100 pages of 100: a workspace of 10,000 people.
    for (let i = 0; i < 100; i++) {
      const page = await formats(ctx).list('personal-details@1', { limit: 100, ...(cursor ? { cursor } : {}) })
      for (const item of page.items) {
        const id = str(item.nationalId)
        const employee = str(item.employee)
        if (!id || !employee || (item.nationalIdType && item.nationalIdType !== 'pesel')) continue
        readable = true
        if (!byPesel.has(id)) byPesel.set(id, employee)
      }
      if (!page.next) break
      cursor = page.next
    }
  } catch (err) {
    // No holder, or HR Core refuses the reader: nobody is found by PESEL, and the import says why.
    if (!(err instanceof OpenBaseError)) throw err
  }
  return { byPesel, readable }
}

/** The employment that runs on `day`, or the next one to start. */
export function employmentOn(list: readonly Employment[], day: Day): Employment | null {
  return list.find((e) => e.start <= day && (!e.exit || day <= e.exit)) ?? list.find((e) => e.start > day) ?? null
}

export async function getEmployment(ctx: Ctx, ref: string): Promise<Employment | null> {
  const e = await formats(ctx).get(ref)
  return e ? employmentOf(e) : null
}

/** The Openbase account of an employment's person, or null when they have none, and their name as HR Core keeps it. */
export async function personOf(ctx: Ctx, employment: Employment): Promise<{ account: string | null; name: string }> {
  const p = employment.employee ? await formats(ctx).get(employment.employee) : null
  const name = str(p?.displayName) ?? [str(p?.firstName), str(p?.lastName)].filter(Boolean).join(' ')
  return { account: str(p?.account), name }
}

/** The Openbase account of an employment's person, or null when they have none. */
export async function accountOf(ctx: Ctx, employment: Employment): Promise<string | null> {
  return (await personOf(ctx, employment)).account
}

export async function countryOf(ctx: Ctx, legalEntity: string): Promise<string | null> {
  if (!legalEntity) return null
  const e = await formats(ctx).get(legalEntity)
  return countryCode(str(e?.country))
}

const KINDS = ['fixed', 'flexible', 'trust-based', 'shift'] as const

export async function workingTimeOf(ctx: Ctx, employment: string): Promise<WorkingTime[]> {
  const rows = await listEvery(ctx, 'working-time@1', { employment })
  return rows
    .map((w): WorkingTime => {
      const weekly = num(w.weeklyHours) ?? 0
      const full = num(w.fullTimeHours) ?? 40
      return {
        from: str(w.validFrom) ?? '1900-01-01',
        to: str(w.validTo),
        kind: (KINDS as readonly string[]).includes(str(w.kind) ?? '') ? (w.kind as WorkingTime['kind']) : 'fixed',
        weeklyHours: weekly,
        daysPerWeek: num(w.daysPerWeek) ?? 5,
        fte: num(w.fte) ?? (full > 0 ? weekly / full : 1),
        contractualLeave: num(w.leaveEntitlement),
      }
    })
    .sort((a, b) => a.from.localeCompare(b.from))
}

export type FactsReads = {
  countryOf?: (legalEntity: string) => Promise<string | null>
  settingsOf?: (legalEntity: string) => Promise<Rec<'settings'>[]>
}

/**
 * Everything a pack may read about one employment: HR Core's facts, the flags and previous figures HR keeps in
 * Leave, and the legal entity's settings. A pack never fetches.
 */
export async function factsOf(ctx: Ctx, employment: Employment, reads?: FactsReads): Promise<Facts> {
  const [country, workingTime, own, settings] = await Promise.all([
    reads?.countryOf ? reads.countryOf(employment.legalEntity) : countryOf(ctx, employment.legalEntity),
    workingTimeOf(ctx, employment.ref),
    listAll(ctx, 'facts', { employment: employment.ref }),
    reads?.settingsOf ? reads.settingsOf(employment.legalEntity) : listAll(ctx, 'settings', { legalEntity: employment.legalEntity }),
  ])
  const flags: Flag[] = own.filter((f) => f.kind === 'flag').map((f) => ({ kind: f.key, from: f.from ?? employment.start, to: f.to ?? null }))
  const previous: Record<string, number> = {}
  for (const f of own) if (f.kind === 'previous' && typeof f.value === 'number') previous[f.key] = f.value
  return {
    employment: employment.ref,
    legalEntity: employment.legalEntity,
    country,
    start: employment.start,
    exit: employment.exit,
    lastWorkingDay: employment.lastWorkingDay,
    relationship: employment.relationship,
    collectiveAgreement: employment.collectiveAgreement,
    workingTime,
    leaveSeniority: seniorityOf({ from: employment.leaveSeniorityFrom, masked: employment.seniorityMasked, start: employment.start, interim: interimSeniority(own) }),
    flags,
    previous,
    settings: createSettings(settings.map((s) => ({ key: s.key, value: s.value as never, validFrom: s.validFrom }))),
  }
}

/** HR's interim fact "counts as N years of leave seniority on D" (previous figure `leaveSeniorityYears`, dated), from before HR Core kept the date. */
function interimSeniority(rows: readonly { kind: string; key: string; value?: number | null; from?: string | null }[]): Facts['leaveSeniority'] {
  const r = rows.filter((x) => x.kind === 'previous' && x.key === 'leaveSeniorityYears' && typeof x.value === 'number' && x.from).sort((a, b) => (b.from ?? '').localeCompare(a.from ?? ''))[0]
  return r ? { years: r.value!, on: r.from! } : null
}

function plannedOf(raw: unknown, date: Day): PlannedDay {
  const r = (raw ?? {}) as Record<string, unknown>
  const reason = (PLANNED_REASONS as readonly string[]).includes(str(r.reason) ?? '') ? (r.reason as PlannedDay['reason']) : 'no-working-time'
  return { date, hours: num(r.hours) ?? 0, scheduled: num(r.scheduled) ?? 0, reason, ...(str(r.holiday) ? { holiday: str(r.holiday)! } : {}) }
}

/** HR Core's `personDays` for a range in one call; null where its holder does not offer it. */
export async function personDays(ctx: Ctx, employment: string, from: Day, to: Day): Promise<PlannedDay[] | null> {
  if (to < from) throw invalid('The period ends before it starts')
  if (addDays(from, 365) < to) throw invalid('At most a year at a time')
  try {
    const res = await formats(ctx).call('working-time@1', 'personDays', { employment, from, to })
    if (res.status === 'ok' && Array.isArray(res.result.days)) {
      const byDate = new Map((res.result.days as Record<string, unknown>[]).map((d) => [str(d.date) ?? '', d]))
      return eachDay({ from, to }).map((d) => plannedOf(byDate.get(d), d))
    }
  } catch (err) {
    if (!(err instanceof OpenBaseError) || (err.status !== 400 && err.status !== 404)) throw err
  }
  return null
}

/**
 * The planned hours of each day from HR Core (`personDays`, with holidays and company days applied). While HR
 * Core does not offer `personDays` on its contract yet (OPEN-186), each day is asked with `plannedHours`.
 */
export async function plannedDays(ctx: Ctx, employment: string, from: Day, to: Day): Promise<PlannedDay[]> {
  const range = await personDays(ctx, employment, from, to)
  if (range) return range
  const out: PlannedDay[] = []
  for (const d of eachDay({ from, to: minDay(to, addDays(from, 92)) })) {
    const res = await formats(ctx).call('working-time@1', 'plannedHours', { employment, date: d })
    if (res.status === 'none') throw new OpenBaseError(409, 'conflict', 'HR Leave needs HR Core: no app of the workspace holds working-time@1')
    out.push(plannedOf(res.result, d))
  }
  return out
}
