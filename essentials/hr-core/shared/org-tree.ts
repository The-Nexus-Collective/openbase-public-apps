export type OrgPerson = { id: string; name: string; manager: string | null; jobTitle?: string | null }
export type OrgNode = { id: string; label: string; icon: 'user'; meta?: string; children?: OrgNode[] }

/**
 * Reporting lines as a tree: each person under their manager. Someone whose
 * manager the viewer may not see starts a branch of their own, so a manager
 * sees their part of the organisation and HR all of it. A loop in the lines
 * is cut where it closes.
 */
export function orgTree(people: readonly OrgPerson[]): OrgNode[] {
  const visible = new Set(people.map((p) => p.id))
  const below = new Map<string, OrgPerson[]>()
  const roots: OrgPerson[] = []
  for (const p of people) {
    if (p.manager && p.manager !== p.id && visible.has(p.manager)) below.set(p.manager, [...(below.get(p.manager) ?? []), p])
    else roots.push(p)
  }
  const placed = new Set<string>()
  const node = (p: OrgPerson, seen: Set<string>): OrgNode => {
    placed.add(p.id)
    const next = new Set(seen).add(p.id)
    const children = (below.get(p.id) ?? []).filter((c) => !next.has(c.id)).map((c) => node(c, next))
    return { id: p.id, label: p.name, icon: 'user', ...(p.jobTitle ? { meta: p.jobTitle } : {}), ...(children.length ? { children } : {}) }
  }
  const tree = roots.map((p) => node(p, new Set()))
  // People only reachable through a loop (A reports to B, B to A) start a branch of their own.
  for (const p of people) if (!placed.has(p.id)) tree.push(node(p, new Set()))
  return tree
}

/** A person in the org chart, as the directory or a dated view gives them. */
export type ChartPerson = {
  id: string
  name: string
  account: string | null
  manager: string | null
  jobTitle: string | null
  team: string | null
  location: string | null
  relationship: string | null
  hidden: boolean
}

export type ChartTeam = { id: string; name: string; kind: string | null; parent: string | null; lead: string | null }
export type ChartPlaceholder = { id: string; title: string; open: boolean; manager: string | null; team: string | null; note: string | null }

/** One card of the chart: a person, an open position, a placeholder or a team, with the cards below it. */
export type ChartCard = {
  id: string
  kind: 'person' | 'open' | 'placeholder' | 'team'
  title: string
  /** The person behind a person card, the lead of a team. */
  person: string | null
  account: string | null
  jobTitle: string | null
  team: string | null
  location: string | null
  relationship: string | null
  /** People in a team card's team, sub-teams not counted. */
  members: number
  children: ChartCard[]
}

/** The manager a card shows under: the nearest one up the line who is not hidden. */
function shownManager(p: ChartPerson, byId: ReadonlyMap<string, ChartPerson>): string | null {
  let at = p.manager
  const seen = new Set([p.id])
  while (at && !seen.has(at)) {
    const m = byId.get(at)
    if (!m) return null
    if (!m.hidden) return m.id
    seen.add(at)
    at = m.manager
  }
  return null
}

/**
 * The org chart by people: each person under their manager, the cards HR took
 * out left away with their reports under the next manager up, open positions
 * and placeholders under their manager. A loop in the lines is cut where it
 * closes.
 */
export function peopleChart(people: readonly ChartPerson[], placeholders: readonly ChartPlaceholder[] = []): ChartCard[] {
  const byId = new Map(people.map((p) => [p.id, p]))
  const shown = people.filter((p) => !p.hidden)
  const below = new Map<string, ChartCard[]>()
  const roots: ChartCard[] = []
  const cards = new Map<string, ChartCard>()
  for (const p of shown) {
    cards.set(p.id, { id: p.id, kind: 'person', title: p.name, person: p.id, account: p.account, jobTitle: p.jobTitle, team: p.team, location: p.location, relationship: p.relationship, members: 0, children: [] })
  }
  const under = (manager: string | null, card: ChartCard) => {
    if (manager && cards.has(manager)) below.set(manager, [...(below.get(manager) ?? []), card])
    else roots.push(card)
  }
  for (const p of shown) under(shownManager(p, byId), cards.get(p.id)!)
  for (const x of placeholders) {
    const manager = x.manager ? (byId.get(x.manager)?.hidden ? shownManager(byId.get(x.manager)!, byId) : x.manager) : null
    under(manager, { id: `placeholder:${x.id}`, kind: x.open ? 'open' : 'placeholder', title: x.title, person: null, account: null, jobTitle: x.note, team: x.team, location: null, relationship: null, members: 0, children: [] })
  }
  const placed = new Set<string>()
  const grow = (c: ChartCard, seen: Set<string>): ChartCard => {
    placed.add(c.id)
    const next = new Set(seen).add(c.id)
    return { ...c, children: (below.get(c.id) ?? []).filter((x) => !next.has(x.id)).map((x) => grow(x, next)) }
  }
  const tree = roots.map((c) => grow(c, new Set()))
  for (const c of cards.values()) if (!placed.has(c.id)) tree.push(grow(c, new Set()))
  return tree
}

/**
 * The org chart by teams: departments and teams in the tree they belong to,
 * each card with its lead and how many people are in it; open positions and
 * placeholders of a team under it.
 */
export function teamChart(teams: readonly ChartTeam[], people: readonly ChartPerson[], placeholders: readonly ChartPlaceholder[] = []): ChartCard[] {
  const ids = new Set(teams.map((t) => t.id))
  const byId = new Map(people.map((p) => [p.id, p]))
  const members = new Map<string, number>()
  for (const p of people) if (p.team && !p.hidden) members.set(p.team, (members.get(p.team) ?? 0) + 1)
  const below = new Map<string, ChartTeam[]>()
  const roots: ChartTeam[] = []
  for (const t of teams) {
    if (t.parent && t.parent !== t.id && ids.has(t.parent)) below.set(t.parent, [...(below.get(t.parent) ?? []), t])
    else roots.push(t)
  }
  const extra = (team: string) =>
    placeholders
      .filter((x) => x.team === team)
      .map((x): ChartCard => ({ id: `placeholder:${x.id}`, kind: x.open ? 'open' : 'placeholder', title: x.title, person: null, account: null, jobTitle: x.note, team, location: null, relationship: null, members: 0, children: [] }))
  const placed = new Set<string>()
  const grow = (t: ChartTeam, seen: Set<string>): ChartCard => {
    placed.add(t.id)
    const next = new Set(seen).add(t.id)
    const lead = t.lead ? byId.get(t.lead) : undefined
    return {
      id: t.id,
      kind: 'team',
      title: t.name,
      person: lead?.id ?? null,
      account: lead?.account ?? null,
      jobTitle: lead?.name ?? null,
      team: t.id,
      location: null,
      relationship: t.kind,
      members: members.get(t.id) ?? 0,
      children: [...(below.get(t.id) ?? []).filter((x) => !next.has(x.id)).map((x) => grow(x, next)), ...extra(t.id)],
    }
  }
  const tree = roots.map((t) => grow(t, new Set()))
  for (const t of teams) if (!placed.has(t.id)) tree.push(grow(t, new Set()))
  return tree
}

/** Only the line of one card: everyone above it and everything below it. */
export function spotlight(tree: readonly ChartCard[], id: string): ChartCard[] {
  for (const c of tree) {
    if (c.id === id) return [c]
    const inner = spotlight(c.children, id)
    if (inner.length) return [{ ...c, children: inner }]
  }
  return []
}

/** Every card of a tree, depth first. */
/**
 * The accounts whose pictures the chart draws: the people of person cards
 * who have a linked account. Team cards keep their colour bar, open
 * positions and placeholders their mark, everyone else their initials.
 */
export function pictureAccounts(tree: readonly ChartCard[]): string[] {
  return [...new Set(allCards(tree).flatMap((c) => (c.kind === 'person' && c.account ? [c.account] : [])))]
}

export function allCards(tree: readonly ChartCard[]): ChartCard[] {
  return tree.flatMap((c) => [c, ...allCards(c.children)])
}
