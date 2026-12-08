import { leftAll, type Anchors, type RunFacts } from '../engine'
import type { Ctx } from './model'

/**
 * What Offboarding reads from HR Core (ADR 0007) through `ctx.formats`, as the
 * caller: the app in triggers, a person in actions. Without HR Core, or when
 * the caller may not read a record, it finds nothing and Offboarding starts no run.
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

/** A holder that refuses a read gives nothing; Offboarding never fails a person's call because HR Core said no. */
export async function quietly<T>(work: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await work()
  } catch {
    return empty
  }
}

/**
 * Which of these accounts left, as HR Core says it: every employee record of the account is `former` or `erased`
 * (`leftAll`, as Onboarding decides it). An account HR Core holds no record of (an outside IT partner) stays. Without
 * HR Core's answer nobody counts as gone.
 */
export async function leaversAmong(ctx: Ctx, accounts: readonly string[]): Promise<Set<string>> {
  const gone = new Set<string>()
  for (const account of new Set(accounts)) {
    const res = await quietly(() => formats(ctx).list('employee@1', { where: { account }, limit: 20 }), { items: [], next: null })
    if (leftAll(res.items.map((e) => e.state))) gone.add(account)
  }
  return gone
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
  seniorityDate: string | null
  contractEndDate: string | null
  exitDate: string | null
  lastWorkingDay: string | null
  /** The day the notice reached the other side, where HR Core shares it (OPEN-233); masked like the exit type. */
  noticeReceivedOn: string | null
  exitType: string | null
  /** Poland: how the employment ends and the provision, for the work certificate (OP19). */
  exitMode: string | null
  exitLegalBasis: string | null
  contractKind: string | null
  jobTitle: string | null
  state: string | null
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
    seniorityDate: text(r.seniorityDate),
    contractEndDate: text(r.contractEndDate),
    exitDate: text(r.exitDate),
    lastWorkingDay: text(r.lastWorkingDay),
    noticeReceivedOn: text(r.noticeReceivedOn),
    exitType: text(r.exitType),
    exitMode: text(r.exitMode),
    exitLegalBasis: text(r.exitLegalBasis),
    contractKind: text(r.contractKind),
    jobTitle: text(r.jobTitle),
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

/**
 * The name, country and works council of a legal entity (or a location's name). `unread`: the employment names one,
 * but HR Core gave nothing back (no holder, a refused read, an error). That is not "no country": the template rules
 * and the legal steps hang on the country, so a run is not started on it (OPEN-224).
 */
export async function nameOf(ctx: Ctx, ref: string | null): Promise<{ name: string | null; country: string | null; worksCouncil: boolean | null; unread: boolean }> {
  if (!ref) return { name: null, country: null, worksCouncil: null, unread: false }
  const item = await quietly(() => formats(ctx).get(ref), null)
  const r = (item ?? {}) as Record<string, unknown>
  const country = text(r.country)
  return { name: text(r.name), country: country ? country.toUpperCase() : null, worksCouncil: typeof r.worksCouncil === 'boolean' ? r.worksCouncil : null, unread: !item }
}

/** Everything a run needs to know about one exit, read once. */
export type Exit = {
  employment: Employment
  employee: Employee
  facts: RunFacts
  /** The anchors HR Core gives, the notice day among them where HR Core shares it; a day HR records on the run wins. */
  anchors: Anchors
  manager: string | null
  dottedLineManager: string | null
  /** The legal entity's "has a works council" (O18), for the stop check before a dismissal (OD19). */
  worksCouncil: boolean | null
  /** The values steps show their responsible people (O5) and mails fill in (§3). */
  values: Record<string, string | null>
  /** The employment names a legal entity HR Core did not give: its country, and so the template and the legal steps, are not known. */
  unread: boolean
}

/** The exit of an employment; null when HR Core records none (no exit date), or does not share it with the caller. */
export async function exitOf(ctx: Ctx, ref: string): Promise<Exit | null> {
  const employment = await employmentOf(ctx, ref)
  if (!employment?.employee || !employment.exitDate) return null
  const employee = await employeeOf(ctx, employment.employee)
  if (!employee) return null
  const [entity, location, manager, dotted] = await Promise.all([
    nameOf(ctx, employment.legalEntity),
    nameOf(ctx, employment.location),
    employeeOf(ctx, employment.manager),
    employeeOf(ctx, employment.dottedLineManager),
  ])
  const last = employment.lastWorkingDay ?? employment.exitDate
  return {
    employment,
    employee,
    facts: { legalEntity: employment.legalEntity, country: entity.country, relationship: employment.relationship, location: employment.location, team: employment.team },
    anchors: { exit: employment.exitDate, lastWorkingDay: last, ...(employment.noticeReceivedOn ? { notice: employment.noticeReceivedOn } : {}) },
    manager: manager?.account ?? null,
    dottedLineManager: dotted?.account ?? null,
    worksCouncil: entity.worksCouncil,
    unread: entity.unread,
    values: {
      firstName: employee.firstName,
      lastName: employee.lastName,
      name: employee.name,
      startDate: employment.startDate,
      exitDate: employment.exitDate,
      lastWorkingDay: last,
      jobTitle: employment.jobTitle,
      location: location.name,
      workEmail: employee.workEmail,
      legalEntity: entity.name,
      manager: manager?.name ?? null,
    },
  }
}
