import type { Ctx } from './model'

/**
 * What References reads from HR Core (ADR 0007) through `ctx.formats`, as the caller. Without HR Core, or when the
 * caller may not read a record, it finds nothing.
 */
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

export type Item = Record<string, unknown> & { ref: string; format?: string; state?: string | null }
type Loose = {
  get(ref: string): Promise<Item | null>
  list(format: string, query?: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: Item[]; next: string | null }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<{ status: 'ok'; result: Record<string, unknown> } | { status: 'none' }>
}
export const formats = (ctx: Ctx) => ctx.formats as unknown as Loose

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
    manager: text((manager as Record<string, unknown> | null)?.account),
    managerRef,
    start: text(r.startDate),
    end: text(r.exitDate) ?? text(r.contractEndDate),
    jobTitle: text(r.jobTitle),
    jobDescription: text(r.jobDescription),
    relationship: text(r.relationship),
  }
}
