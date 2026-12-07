import { addDays, leftAll, nextWorkingDay, type Anchors, type RunFacts } from '../engine'
import type { Ctx } from './model'

/**
 * What Onboarding reads from HR Core (ADR 0007) through `ctx.formats`, as the
 * caller: the app in triggers, a person in actions. Without HR Core, or when
 * the caller may not read a record, it finds nothing and Onboarding starts no run.
 */

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** HR Core's contracts are not built into the SDK, so the calls are typed here by hand from `essentials/hr-core/contract.ts`, as Leave does. */
export type Item = Record<string, unknown> & { ref: string; format?: string; state?: string | null }
type Loose = {
  get(ref: string): Promise<Item | null>
  list(format: string, query?: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: Item[]; next: string | null }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<{ status: 'ok'; result: Record<string, unknown> } | { status: 'none' }>
}
export const formats = (ctx: Ctx) => ctx.formats as unknown as Loose

/** A holder that refuses a read gives nothing; Onboarding never fails a person's call because HR Core said no. */
export async function quietly<T>(work: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await work()
  } catch {
    return empty
  }
}

/**
 * Which of these accounts left, as HR Core says it: every employee record of the account is `former` or `erased`.
 * An account HR Core holds no record of (an outside IT partner) stays. Without HR Core's answer nobody counts as gone.
 */
export async function leaversAmong(ctx: Ctx, accounts: readonly string[]): Promise<Set<string>> {
  const gone = new Set<string>()
  for (const account of new Set(accounts)) {
    const res = await quietly(() => formats(ctx).list('employee@1', { where: { account }, limit: 20 }), { items: [], next: null })
    if (leftAll(res.items.map((e) => e.state))) gone.add(account)
  }
  return gone
}

/** Whether a person named on a run is a guest of the workspace (O3), not a member. */
export async function isGuest(ctx: Ctx, person: string | null | undefined): Promise<boolean> {
  if (!person) return false
  const who = await quietly(() => ctx.people.get(person), null)
  return who?.role === 'guest'
}

export type Employment = {
  ref: string
  employee: string | null
  legalEntity: string | null
  relationship: string | null
  location: string | null
  team: string | null
  manager: string | null
  dottedLineManager: string | null
  startDate: string | null
  contractEndDate: string | null
  /** indefinite, fixed-term or trial (Poland), when HR Core gives it. */
  contractKind: string | null
  jobTitle: string | null
  exitDate: string | null
  /** A fingerprint of the items of the statement of terms the contract carries (OD3); never the items themselves. */
  terms: string
  state: string | null
}

/** The employment's items of the statement of terms (§ 2 NachwG) that `employment@1` carries. */
const TERM_FIELDS = ['legalEntity', 'startDate', 'contractEndDate', 'probationEndDate', 'location', 'jobTitle', 'jobDescription', 'collectiveAgreement', 'workMode'] as const

/** FNV-1a: enough to see that something changed, without keeping what it was. */
export function fingerprint(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(16).padStart(8, '0')
}

export type Employee = { ref: string; firstName: string; lastName: string; name: string; account: string | null; workEmail: string | null }

export async function employmentOf(ctx: Ctx, ref: string): Promise<Employment | null> {
  const item = await quietly(() => formats(ctx).get(ref), null)
  if (!item || item.format !== 'employment@1') return null
  const r: Record<string, unknown> = item
  return {
    ref: item.ref,
    employee: text(r.employee),
    legalEntity: text(r.legalEntity),
    relationship: text(r.relationship),
    location: text(r.location),
    team: text(r.team),
    manager: text(r.manager),
    dottedLineManager: text(r.dottedLineManager),
    startDate: text(r.startDate),
    contractEndDate: text(r.contractEndDate),
    contractKind: text(r.contractKind),
    jobTitle: text(r.jobTitle),
    exitDate: text(r.exitDate),
    terms: fingerprint(JSON.stringify(TERM_FIELDS.map((k) => r[k] ?? null))),
    state: text(item.state ?? null),
  }
}

export async function employeeOf(ctx: Ctx, ref: string | null): Promise<Employee | null> {
  if (!ref) return null
  const item = await quietly(() => formats(ctx).get(ref), null)
  if (!item || item.format !== 'employee@1') return null
  const r: Record<string, unknown> = item
  const firstName = text(r.firstName) ?? ''
  const lastName = text(r.lastName) ?? ''
  return { ref: item.ref, firstName, lastName, name: text(r.displayName) ?? `${firstName} ${lastName}`.trim(), account: text(r.account), workEmail: text(r.workEmail) }
}

export async function nameOf(ctx: Ctx, ref: string | null): Promise<{ name: string | null; country: string | null }> {
  if (!ref) return { name: null, country: null }
  const item = await quietly(() => formats(ctx).get(ref), null)
  const r = (item ?? {}) as Record<string, unknown>
  const country = text(r.country)
  return { name: text(r.name), country: country ? country.toUpperCase() : null }
}

/** Everything a run needs to know about one employment, read once. */
export type Hire = {
  employment: Employment
  employee: Employee
  facts: RunFacts
  anchors: Anchors
  manager: string | null
  dottedLineManager: string | null
  /** The values steps show their responsible people (O5) and mails fill in (§3). */
  values: Record<string, string | null>
  /** Days off for the whole location around the start (public holidays, whole company days), for working-day deadlines. */
  holidays: string[]
}

/** How far around the start the location's holidays are read: legal steps fall due up to a few weeks before and months after it. */
const HOLIDAYS_BEFORE = 30
const HOLIDAYS_AFTER = 180

/**
 * The first working day and the location's days off around the start, from HR Core's `working-time@1` `personDays`:
 * the person's working time with the public holidays of their location and the company's own days applied. The first
 * day HR Core counts as working is the first work; without a working time, the first weekday that is no holiday.
 * Without HR Core's answer, weekends alone.
 */
export async function workingDaysOf(ctx: Ctx, employment: string, start: string): Promise<{ firstWork: string; holidays: string[] }> {
  const res = await quietly(() => formats(ctx).call('working-time@1', 'personDays', { employment, from: addDays(start, -HOLIDAYS_BEFORE), to: addDays(start, HOLIDAYS_AFTER) }), { status: 'none' as const })
  const days = res.status === 'ok' && res.result.employment === employment && Array.isArray(res.result.days) ? (res.result.days as Record<string, unknown>[]) : []
  const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  const holidays = days.filter((d) => isDay(d.date) && (d.reason === 'holiday' || (d.reason === 'company-day' && d.hours === 0))).map((d) => d.date as string)
  const working = days.find((d) => isDay(d.date) && (d.date as string) >= start && (d.reason === 'working' || d.reason === 'company-day') && typeof d.hours === 'number' && d.hours > 0)
  return { firstWork: working ? (working.date as string) : nextWorkingDay(start, new Set(holidays)), holidays }
}

export async function hireOf(ctx: Ctx, ref: string, hiredOn: string): Promise<Hire | null> {
  const employment = await employmentOf(ctx, ref)
  if (!employment?.employee) return null
  const employee = await employeeOf(ctx, employment.employee)
  if (!employee) return null
  const [entity, location, manager, dotted] = await Promise.all([
    nameOf(ctx, employment.legalEntity),
    nameOf(ctx, employment.location),
    employeeOf(ctx, employment.manager),
    employeeOf(ctx, employment.dottedLineManager),
  ])
  const start = employment.startDate
  const work = start ? await workingDaysOf(ctx, employment.ref, start) : null
  return {
    employment,
    employee,
    facts: { legalEntity: employment.legalEntity, country: entity.country, relationship: employment.relationship, location: employment.location, team: employment.team },
    anchors: { start, firstWork: work?.firstWork ?? null, hired: hiredOn },
    holidays: work?.holidays ?? [],
    manager: manager?.account ?? null,
    dottedLineManager: dotted?.account ?? null,
    values: {
      firstName: employee.firstName,
      lastName: employee.lastName,
      name: employee.name,
      startDate: start,
      jobTitle: employment.jobTitle,
      location: location.name,
      workEmail: employee.workEmail,
      legalEntity: entity.name,
      manager: manager?.name ?? null,
    },
  }
}
