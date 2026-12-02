/**
 * The workspace's teams as HR Core keeps them (ADR 0045): every team of both
 * kinds under its own id, with the accounts of the people working in it or in
 * a team inside it, its lead, co-lead and deputy lead, and each person's line
 * manager. People without an account, who do not work here today, or whose
 * account is no member of the workspace, stay out: the OS refuses the whole
 * write otherwise.
 */

export type KeptTeam = { key: string; name: string; members: string[]; leads: string[] }
export type KeptManagers = { person: string; managers: string[] }
export type KeptSet = { teams: KeptTeam[]; managers: KeptManagers[] }

type TeamIn = { id: string; name: string; parent?: string | null; lead?: string | null; coLead?: string | null; deputyLead?: string | null }
type EmploymentIn = { employee: string; team?: string | null; manager?: string | null; state: string }
type PersonIn = { id: string; account?: string | null }

/** The OS takes team names of at most this many characters. */
export const KEPT_NAME_MAX = 80

/** Employments whose people work in a team today. */
const WORKING = new Set(['active', 'leaving'])

export function keptTeams(teams: readonly TeamIn[], employments: readonly EmploymentIn[], people: readonly PersonIn[], members: ReadonlySet<string>): KeptSet {
  const running = employments.filter((e) => WORKING.has(e.state))
  // Only people working here today count, as members, leads and managers alike: a lead who left keeps no place.
  const working = new Set(running.map((e) => e.employee))
  const account = new Map<string, string>()
  for (const p of people) if (p.account && members.has(p.account) && working.has(p.id)) account.set(p.id, p.account)
  const direct = new Map<string, Set<string>>()
  for (const e of running) {
    const a = account.get(e.employee)
    if (!e.team || !a) continue
    direct.set(e.team, (direct.get(e.team) ?? new Set()).add(a))
  }
  const children = new Map<string, string[]>()
  for (const t of teams) if (t.parent) children.set(t.parent, [...(children.get(t.parent) ?? []), t.id])
  const membersOf = (id: string): Set<string> => {
    const out = new Set<string>()
    const seen = new Set<string>()
    const stack = [id]
    while (stack.length) {
      const at = stack.pop()!
      if (seen.has(at)) continue
      seen.add(at)
      for (const a of direct.get(at) ?? []) out.add(a)
      stack.push(...(children.get(at) ?? []))
    }
    return out
  }
  const kept = [...teams]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((t): KeptTeam => {
      const leads = [...new Set([t.lead, t.coLead, t.deputyLead].map((p) => (p ? account.get(p) : undefined)).filter((a): a is string => Boolean(a)))].sort()
      return { key: t.id, name: t.name.trim().slice(0, KEPT_NAME_MAX), members: [...membersOf(t.id)].sort(), leads }
    })
  const lines = new Map<string, Set<string>>()
  for (const e of running) {
    const me = account.get(e.employee)
    const boss = e.manager ? account.get(e.manager) : undefined
    if (!me || !boss || boss === me) continue
    lines.set(me, (lines.get(me) ?? new Set()).add(boss))
  }
  const managers = [...lines.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    // The OS keeps at most five managers per person; a person with more running employments keeps the first five.
    .map(([person, set]) => ({ person, managers: [...set].sort().slice(0, 5) }))
  return { teams: kept, managers }
}

/** Every account HR Core knows, to check against the workspace's members. */
export function accountsOf(people: readonly PersonIn[]): string[] {
  return [...new Set(people.map((p) => p.account).filter((a): a is string => Boolean(a)))]
}

/** A short fingerprint of a set (teams or groups), so an unchanged one is not sent again. FNV-1a over the canonical form. */
export function fingerprintOf(set: unknown): string {
  const text = JSON.stringify(set)
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0
  }
  return `${text.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`
}

/** How many people the set places in teams and lines. */
export function countsOf(set: KeptSet): { teams: number; people: number; managers: number } {
  const people = new Set<string>()
  for (const t of set.teams) for (const a of [...t.members, ...t.leads]) people.add(a)
  return { teams: set.teams.length, people: people.size, managers: set.managers.length }
}

/** What became of the last write: as the OS answered, or HR Core is not chosen, or it failed. */
export const KEEPING_STATUSES = ['applied', 'held', 'proposed', 'notChosen', 'failed'] as const
export type KeepingStatus = (typeof KEEPING_STATUSES)[number]

type WorkspaceTeamIn = { id: string; name: string; memberCount: number; key?: string; retired?: true }

/** The workspace's teams HR Core does not have: not sent by HR Core (its key is an HR Core team), not retired, no HR Core team of that name. */
export function missingTeams(os: readonly WorkspaceTeamIn[], mine: readonly { id: string; name: string }[]): { id: string; name: string; members: number }[] {
  const ids = new Set(mine.map((t) => t.id))
  const names = new Set(mine.map((t) => t.name.trim().toLowerCase()))
  const out: { id: string; name: string; members: number }[] = []
  for (const t of os) {
    const name = t.name.trim()
    if (t.retired || (t.key && ids.has(t.key)) || !name || names.has(name.toLowerCase())) continue
    names.add(name.toLowerCase())
    out.push({ id: t.id, name, members: t.memberCount })
  }
  return out
}
