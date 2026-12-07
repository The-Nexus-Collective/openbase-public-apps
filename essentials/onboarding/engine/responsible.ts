// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.
import type { Responsible } from './types'

/**
 * The people a run's relative roles stand for, as the app found them (accounts).
 * `person` is null while the person has no account; a guest before the start
 * (Onboarding, O3) is their guest account.
 */
export type RunPeople = {
  person: string | null
  manager: string | null
  dottedLineManager: string | null
  /** HR for the run's legal entity: the app's HR role, or the HR Core group for it (O19). */
  hr: readonly string[]
  /** The app's own roles on the run, e.g. buddy and mentor (O6). */
  extra?: Readonly<Record<string, readonly string[]>>
  /** Members of team@1 records, by ref. */
  teams?: Readonly<Record<string, readonly string[]>>
  /** Members of the app's groups, by id. */
  groups?: Readonly<Record<string, readonly string[]>>
  /** People who left (the app asks HR Core): they drop out of groups, so a group of leavers only gives its steps to HR. */
  gone?: ReadonlySet<string>
}

/**
 * Whether a person left, from the states of every employee record HR Core holds of their account: all `former` or
 * `erased`. Someone HR Core holds no record of (an outside IT partner) has not left. Both apps decide it this way and
 * each reads the states itself.
 */
export function leftAll(states: readonly (string | null | undefined)[]): boolean {
  return states.length > 0 && states.every((s) => s === 'former' || s === 'erased')
}

/** Who one entry stands for; empty when the role has nobody (no manager yet, an empty group). */
export function resolveOne(r: Responsible, people: RunPeople): string[] {
  switch (r.role) {
    case 'person':
      return people.person ? [people.person] : []
    case 'manager':
      return people.manager ? [people.manager] : []
    case 'dottedLineManager':
      return people.dottedLineManager ? [people.dottedLineManager] : []
    case 'hr':
      return [...people.hr]
    case 'extra':
      return [...(people.extra?.[r.name] ?? [])]
    case 'team':
      return [...(people.teams?.[r.ref] ?? [])]
    case 'group':
      return (people.groups?.[r.ref] ?? []).filter((p) => !people.gone?.has(p))
    case 'named':
      return [r.ref]
  }
}

/**
 * Everyone a step is given to, each once (§4), and the workspace teams named
 * (`team` entries), which the app grants through a teams field and tells
 * through `ctx.notify({ teams })`: an app never learns a team's members.
 * Every one of them gets the task and one completing it is enough (§1.3).
 * When nobody is left (no manager, an empty group), the step falls to HR, so
 * no step is left without someone responsible.
 */
export function resolveResponsible(list: readonly Responsible[], people: RunPeople): { people: string[]; teams: string[]; fallback: boolean } {
  const out = [...new Set(list.flatMap((r) => resolveOne(r, people)))]
  const teams = [...new Set(list.flatMap((r) => (r.role === 'team' && !people.teams?.[r.ref] ? [r.ref] : [])))]
  if (out.length || teams.length) return { people: out, teams, fallback: false }
  return { people: [...new Set(people.hr)], teams: [], fallback: list.length > 0 }
}

/** Whether a step's responsible people depend on the run's manager, so a manager change resolves them again. */
export function dependsOnManager(list: readonly Responsible[]): boolean {
  return list.some((r) => r.role === 'manager' || r.role === 'dottedLineManager')
}
