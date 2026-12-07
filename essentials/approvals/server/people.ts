import { matches, plan, resolve, type Attributes, type PlannedStep, type PolicyStep, type Source } from '../shared/rules'
import { contractApprovers, type ContractReader } from '../shared/sources'
import { unique, type Ctx } from './model'

/** `ctx.formats` for contracts the SDK does not type: the app reads them as its manifest asks. */
export const reader = (ctx: Ctx): ContractReader => ctx.formats as unknown as ContractReader

/** The people of `ids` who are members of the workspace now: not guests, not people who left. */
export async function memberSet(ctx: Ctx, ids: string[]): Promise<Set<string>> {
  const wanted = unique(ids)
  if (!wanted.length) return new Set()
  const found = await ctx.people.list({ ids: wanted, limit: wanted.length })
  return new Set(found.filter((p) => p.role !== 'guest').map((p) => p.id))
}

/** The people one source names for the subject. Roles are Approvals' own; managers and leads come from the contracts it asks for. */
export async function peopleOf(ctx: Ctx, source: Source, subject: string, records: string[]): Promise<string[]> {
  if (source.type === 'person') return [source.person]
  if (source.type === 'role') return (await ctx.db.collection('roles').get(source.role))?.people ?? []
  return contractApprovers(reader(ctx), source.type, subject, records)
}

/** The members the sources name, without the people who never approve. */
export async function resolveAll(ctx: Ctx, sources: Source[], subject: string, records: string[], exclude: string[]): Promise<string[]> {
  const people = resolve(await Promise.all(sources.map((s) => peopleOf(ctx, s, subject, records))), exclude)
  const members = await memberSet(ctx, people)
  return people.filter((p) => members.has(p))
}

/** Steps of the request as resolved now, with the steps whose condition fails left out. */
export async function planFor(ctx: Ctx, steps: PolicyStep[], attributes: Attributes, subject: string, records: string[], exclude: string[]): Promise<PlannedStep[]> {
  const out: PlannedStep[] = []
  for (const s of steps.filter((x) => matches(x.when, attributes))) {
    out.push(plan(s, await resolveAll(ctx, s.sources, subject, records, exclude), await resolveAll(ctx, s.escalation, subject, records, exclude)))
  }
  return out
}
