/**
 * The workspace groups HR Core keeps (ADR 0062, decision 7). Each group HR
 * defines narrows who is in it by legal entity, location, team (with the
 * teams inside it), job title and relationship; an empty choice means any.
 * Its members are the accounts of everyone working here today whose
 * employment matches every choice. People without an account, who do not
 * work here today, or whose account is no member of the workspace stay out:
 * the OS refuses the whole write otherwise.
 */

export type KeptGroup = { key: string; name: string; description?: string; members: string[] }
export type KeptGroupSet = { groups: KeptGroup[] }

type RuleIn = {
  id: string
  name: string
  description?: string | null
  legalEntities?: readonly string[] | null
  locations?: readonly string[] | null
  teams?: readonly string[] | null
  jobTitles?: readonly string[] | null
  relationships?: readonly string[] | null
}
type TeamIn = { id: string; parent?: string | null }
type EmploymentIn = { employee: string; state: string; legalEntity?: string | null; location?: string | null; team?: string | null; jobTitle?: string | null; relationship?: string | null }
type PersonIn = { id: string; account?: string | null }

/** The OS takes group names of at most this many characters, and descriptions of at most 400. */
export const GROUP_NAME_MAX = 80
export const GROUP_DESCRIPTION_MAX = 400

/** Employments whose people work here today. */
const WORKING = new Set(['active', 'leaving'])

/** What became of the last write: applied, HR Core may not keep groups yet, or it failed. */
export const GROUP_KEEPING_STATUSES = ['applied', 'notChosen', 'failed'] as const
export type GroupKeepingStatus = (typeof GROUP_KEEPING_STATUSES)[number]

const title = (s: string) => s.trim().toLowerCase()

/** The team and every team inside it. */
function below(teams: readonly TeamIn[], roots: readonly string[]): Set<string> {
  const children = new Map<string, string[]>()
  for (const t of teams) if (t.parent) children.set(t.parent, [...(children.get(t.parent) ?? []), t.id])
  const out = new Set<string>()
  const stack = [...roots]
  while (stack.length) {
    const at = stack.pop()!
    if (out.has(at)) continue
    out.add(at)
    stack.push(...(children.get(at) ?? []))
  }
  return out
}

export function keptGroups(rules: readonly RuleIn[], teams: readonly TeamIn[], employments: readonly EmploymentIn[], people: readonly PersonIn[], members: ReadonlySet<string>): KeptGroupSet {
  const account = new Map<string, string>()
  for (const p of people) if (p.account && members.has(p.account)) account.set(p.id, p.account)
  const running = employments.filter((e) => WORKING.has(e.state) && account.has(e.employee))
  const groups = [...rules]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r): KeptGroup => {
      const entities = new Set(r.legalEntities ?? [])
      const locations = new Set(r.locations ?? [])
      const inTeams = (r.teams ?? []).length ? below(teams, r.teams ?? []) : null
      const titles = new Set((r.jobTitles ?? []).map(title))
      const relationships = new Set(r.relationships ?? [])
      const matches = (e: EmploymentIn) =>
        (!entities.size || (e.legalEntity != null && entities.has(e.legalEntity))) &&
        (!locations.size || (e.location != null && locations.has(e.location))) &&
        (!inTeams || (e.team != null && inTeams.has(e.team))) &&
        (!titles.size || (e.jobTitle != null && titles.has(title(e.jobTitle)))) &&
        (!relationships.size || (e.relationship != null && relationships.has(e.relationship)))
      const people = new Set<string>()
      for (const e of running) if (matches(e)) people.add(account.get(e.employee)!)
      const description = r.description?.trim().slice(0, GROUP_DESCRIPTION_MAX)
      return { key: `group:${r.id}`, name: r.name.trim().replace(/\s+/g, ' ').slice(0, GROUP_NAME_MAX), ...(description ? { description } : {}), members: [...people].sort() }
    })
  return { groups }
}

/** How many groups and distinct people the set holds. */
export function groupCountsOf(set: KeptGroupSet): { groups: number; people: number } {
  return { groups: set.groups.length, people: new Set(set.groups.flatMap((g) => g.members)).size }
}
