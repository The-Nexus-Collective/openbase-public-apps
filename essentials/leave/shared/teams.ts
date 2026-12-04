/** A team of HR Core as the team calendar reads it (team@1): departments and teams, each part of a parent. */
export type Team = { ref: string; name: string; kind: string | null; parent: string | null }

/** The team and every team below it, so a department shows the people of all its teams. */
export function teamsUnder(teams: readonly Team[], root: string): Set<string> {
  const children = new Map<string, string[]>()
  for (const t of teams) if (t.parent) children.set(t.parent, [...(children.get(t.parent) ?? []), t.ref])
  const out = new Set<string>()
  const queue = [root]
  while (queue.length) {
    const ref = queue.shift()!
    if (out.has(ref)) continue
    out.add(ref)
    queue.push(...(children.get(ref) ?? []))
  }
  return out
}

/**
 * The teams in the order of the hierarchy, each with the names from the top down to it: a parent before its
 * teams, siblings sorted by name in the reader's language. A team whose parent is unknown starts a tree of its own.
 */
export function teamTree(teams: readonly Team[], compare: (a: string, b: string) => number): { team: Team; path: string[] }[] {
  const known = new Set(teams.map((t) => t.ref))
  const byParent = new Map<string | null, Team[]>()
  for (const t of teams) {
    const parent = t.parent && known.has(t.parent) && t.parent !== t.ref ? t.parent : null
    byParent.set(parent, [...(byParent.get(parent) ?? []), t])
  }
  const out: { team: Team; path: string[] }[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null, above: string[]) => {
    for (const t of [...(byParent.get(parent) ?? [])].sort((a, b) => compare(a.name, b.name))) {
      if (seen.has(t.ref)) continue
      seen.add(t.ref)
      const path = [...above, t.name]
      out.push({ team: t, path })
      walk(t.ref, path)
    }
  }
  walk(null, [])
  // A loop of parents (HR Core does not allow one, but a reader should not hang on it) still lists every team.
  for (const t of teams) if (!seen.has(t.ref)) out.push({ team: t, path: [t.name] })
  return out
}
