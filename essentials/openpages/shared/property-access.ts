import type { FieldAccessLevel, FieldPolicies, FieldPolicy } from '@openbase/app-sdk'

export const ACCESS_LEVELS = ['none', 'read', 'write'] as const satisfies readonly FieldAccessLevel[]
export const EXCEPTIONS_MAX = 50

export type AccessException = { person: string; level: FieldAccessLevel } | { team: string; level: FieldAccessLevel } | { property: string; level: FieldAccessLevel }
export type PropertyAccess = { default: FieldAccessLevel; except: AccessException[] }
export type Me = { id: string | null; teams: readonly string[] }

type Slotted = { id: string; type: string; slot: string }

const RANK: Record<FieldAccessLevel, number> = { none: 0, read: 1, write: 2 }

export const dateSlots = (slot: string): string[] => [slot, slot.replace(/^date/, 'dateEnd'), slot.replace(/^date/, 'time')]
export const slotsOfProperty = (p: Slotted): string[] => (p.type === 'date' ? dateSlots(p.slot) : [p.slot])

/** The platform policy for a property's slots: a person property becomes the slot it keeps its people in. */
export function policyOf(access: PropertyAccess, properties: readonly Slotted[]): FieldPolicy {
  const except = access.except.flatMap((e): NonNullable<FieldPolicy['except']> => {
    if ('person' in e) return [{ person: e.person, level: e.level }]
    if ('team' in e) return [{ team: e.team, level: e.level }]
    const prop = properties.find((p) => p.id === e.property && p.type === 'person')
    return prop ? [{ field: prop.slot, level: e.level }] : []
  })
  return { default: access.default, ...(except.length ? { except } : {}) }
}

/** A property's access as people set it, read back from the policy of its first slot. */
export function accessOf(policies: FieldPolicies | null | undefined, prop: Slotted, properties: readonly Slotted[]): PropertyAccess | null {
  const policy = policies?.[prop.slot]
  if (!policy) return null
  const except = (policy.except ?? []).flatMap((e): AccessException[] => {
    if ('person' in e) return [{ person: e.person, level: e.level }]
    if ('team' in e) return [{ team: e.team, level: e.level }]
    const owner = properties.find((p) => p.type === 'person' && p.slot === e.field)
    return owner ? [{ property: owner.id, level: e.level }] : []
  })
  return { default: policy.default ?? 'write', except }
}

/**
 * The person's level on a property as the platform gives it: the highest
 * exception naming them, else the default. Without `values` (the row's
 * people properties by slot) exceptions by person property are left out,
 * which is the level that holds on every row.
 */
export function levelFor(policy: FieldPolicy | undefined, me: Me, values?: Record<string, unknown>): FieldAccessLevel {
  if (!policy) return 'write'
  const named = (v: unknown) => Array.isArray(v) && v.some((x) => x === me.id || (typeof x === 'string' && me.teams.includes(x)))
  const hits = (policy.except ?? []).filter((e) => ('person' in e && e.person === me.id) || ('team' in e && me.teams.includes(e.team)) || ('field' in e && values !== undefined && named(values[e.field])))
  if (!hits.length) return policy.default ?? 'write'
  return hits.reduce<FieldAccessLevel>((best, e) => (RANK[e.level] > RANK[best] ? e.level : best), 'none')
}

export const atLeast = (level: FieldAccessLevel, wanted: 'read' | 'write'): boolean => RANK[level] >= RANK[wanted]

/** The lowest level over a property's slots. */
export function propertyLevel(policies: FieldPolicies | null | undefined, prop: Slotted, me: Me, values?: Record<string, unknown>): FieldAccessLevel {
  return slotsOfProperty(prop).reduce<FieldAccessLevel>((low, slot) => {
    const level = levelFor(policies?.[slot], me, values)
    return RANK[level] < RANK[low] ? level : low
  }, 'write')
}
