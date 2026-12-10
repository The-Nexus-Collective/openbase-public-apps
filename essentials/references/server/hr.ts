import { isPerson, type Ctx } from './model'

/**
 * What References reads from HR Core (ADR 0007) through `ctx.formats`, as the caller. Without HR Core, or when the
 * caller may not read a record, it finds nothing.
 */
export const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

export type Item = Record<string, unknown> & { ref: string; format?: string; state?: string | null }
type Loose = {
  get(ref: string): Promise<Item | null>
  list(format: string, query?: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: Item[]; next: string | null }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<{ status: 'ok'; result: Record<string, unknown> } | { status: 'none' }>
}
export const formats = (ctx: Ctx) => ctx.formats as unknown as Loose

/**
 * HR References writes German job references (§ 109 GewO, OD23); Polish law has none (OP31), and an Arbeitszeugnis
 * is not the Polish work certificate, which stays HR Offboarding's (OP24). An employment of a legal entity in another
 * country gets no reference here; one whose legal entity names no country is taken as German.
 */
export const writesFor = (country: string | null): boolean => !country || country.toUpperCase() === 'DE'

/** The country of a legal entity HR Core shares, upper case; null when it names none or is not shared. */
export async function countryOf(ctx: Ctx, legalEntity: string | null): Promise<string | null> {
  if (!legalEntity) return null
  const entity = await quietly(() => formats(ctx).get(legalEntity), null)
  return text((entity as Record<string, unknown> | null)?.country)?.toUpperCase() ?? null
}

/** A holder that refuses a read gives nothing; References never fails a person's call because HR Core said no. */
export async function quietly<T>(work: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await work()
  } catch {
    return empty
  }
}

/** What a reference needs of one employment, read once (Z4, Z6, §18.3): type and length of the work, never more. */
export type Work = {
  employment: string
  employee: string
  account: string | null
  name: string
  firstName: string
  lastName: string
  legalEntity: string | null
  legalEntityName: string | null
  /** The legal entity's country, upper case (DE, PL); null when it names none. */
  country: string | null
  /** The work location (location@1), whose time zone the person's days count in. */
  location: string | null
  manager: string | null
  managerRef: string | null
  start: string | null
  end: string | null
  jobTitle: string | null
  jobDescription: string | null
  relationship: string | null
}

export async function workOf(ctx: Ctx, employment: string): Promise<Work | null> {
  const e = await quietly(() => formats(ctx).get(employment), null)
  if (!e || e.format !== 'employment@1') return null
  const r: Record<string, unknown> = e
  const employeeRef = text(r.employee)
  const person = employeeRef ? await quietly(() => formats(ctx).get(employeeRef), null) : null
  if (!person || !employeeRef) return null
  const p: Record<string, unknown> = person
  const managerRef = text(r.manager)
  const [entity, manager] = await Promise.all([
    text(r.legalEntity) ? quietly(() => formats(ctx).get(text(r.legalEntity) as string), null) : Promise.resolve(null),
    managerRef ? quietly(() => formats(ctx).get(managerRef), null) : Promise.resolve(null),
  ])
  const firstName = text(p.firstName) ?? ''
  const lastName = text(p.lastName) ?? ''
  return {
    employment: e.ref,
    employee: employeeRef,
    account: text(p.account),
    name: text(p.displayName) ?? `${firstName} ${lastName}`.trim(),
    firstName,
    lastName,
    legalEntity: text(r.legalEntity),
    legalEntityName: text((entity as Record<string, unknown> | null)?.name),
    country: text((entity as Record<string, unknown> | null)?.country)?.toUpperCase() ?? null,
    location: text(r.location),
    manager: text((manager as Record<string, unknown> | null)?.account),
    managerRef,
    start: text(r.startDate),
    end: text(r.exitDate) ?? text(r.contractEndDate),
    jobTitle: text(r.jobTitle),
    jobDescription: text(r.jobDescription),
    relationship: text(r.relationship),
  }
}

/**
 * The caller's own employments as HR Core shares them with the caller, newest first, with the end HR Core records
 * (exit or end of the fixed term): where a person, a leaver too, asks for their own reference (OPEN-235).
 */
export async function ownEmployments(ctx: Ctx): Promise<{ ref: string; jobTitle: string | null; end: string | null }[]> {
  if (!isPerson(ctx)) return []
  const me = await quietly(() => formats(ctx).list('employee@1', { where: { account: ctx.user.id }, limit: 5 }), { items: [], next: null })
  const out: { ref: string; jobTitle: string | null; end: string | null; start: string }[] = []
  for (const person of me.items) {
    const page = await quietly(() => formats(ctx).list('employment@1', { where: { employee: person.ref }, limit: 20 }), { items: [], next: null })
    for (const e of page.items) {
      if (!writesFor(await countryOf(ctx, text(e.legalEntity)))) continue
      out.push({ ref: e.ref, jobTitle: text(e.jobTitle), end: text(e.exitDate) ?? text(e.contractEndDate), start: text(e.startDate) ?? '' })
    }
  }
  return out.sort((a, b) => b.start.localeCompare(a.start)).map(({ start: _start, ...e }) => e)
}

/** One person above another in HR Core's reporting line, who may sign their reference (Z4). */
export type Senior = { person: string; employee: string; title: string | null }

const runs = (e: Item, day: string) => e.format === 'employment@1' && e.state !== 'left' && !(text(e.exitDate) && (text(e.exitDate) as string) < day)

/** The employment an employee works in on a day, the first HR Core lists. */
async function currentJob(ctx: Ctx, employee: string, day: string): Promise<Item | null> {
  const page = await quietly(() => formats(ctx).list('employment@1', { where: { employee }, limit: 20 }), { items: [], next: null })
  return page.items.find((e) => runs(e, day)) ?? null
}

/**
 * The people above an employment in HR Core's reporting line, nearest first, each with the job title of the
 * employment they work in (Z4): the manager, the manager's manager, and so on. People without an account cannot
 * sign in Openbase and are passed over; a loop in the line ends it.
 */
export async function reportingLine(ctx: Ctx, managerRef: string | null, day: string, max = 6): Promise<Senior[]> {
  const out: Senior[] = []
  const seen = new Set<string>()
  let next = managerRef
  while (next && !seen.has(next) && seen.size < max) {
    seen.add(next)
    const ref = next
    const [person, job] = await Promise.all([quietly(() => formats(ctx).get(ref), null), currentJob(ctx, ref, day)])
    const account = person?.format === 'employee@1' ? text(person.account) : null
    if (account && !out.some((s) => s.person === account)) out.push({ person: account, employee: ref, title: text(job?.jobTitle) })
    next = text(job?.manager)
  }
  return out
}

/** The job title of an Openbase account in HR Core on a day, which a reference prints under the signature (Z4). */
export async function titleOf(ctx: Ctx, account: string, day: string): Promise<string | null> {
  const employees = await quietly(() => formats(ctx).list('employee@1', { where: { account }, limit: 5 }), { items: [], next: null })
  for (const e of employees.items) {
    const job = await currentJob(ctx, e.ref, day)
    if (job && text(job.jobTitle)) return text(job.jobTitle)
  }
  return null
}
