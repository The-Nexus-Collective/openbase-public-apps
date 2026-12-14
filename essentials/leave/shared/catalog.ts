import type { StatutoryType } from '../rules/leave'

export const ABSENCE_STATES = ['requested', 'approved', 'rejected', 'withdrawn', 'cancelled'] as const
/** A row of an import that waits for the person's account (F3): waiting, then booked, skipped (already there) or failed with the reason. */
export const WAIT_STATES = ['waiting', 'booked', 'skipped', 'failed'] as const
export type AbsenceState = (typeof ABSENCE_STATES)[number]
export const APPROVAL_MODES = ['request', 'grant', 'none'] as const
export const COUNTS = ['annual', 'own', 'none'] as const
export const PARTS = ['statutory', 'contractual', 'company'] as const
export type Part = (typeof PARTS)[number]
export const ENTRY_KINDS = ['grant', 'booking', 'adjustment', 'expiry', 'reduction', 'payout'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]
export const UNITS = ['days', 'hours'] as const
export type Unit = (typeof UNITS)[number]
/** A type's colour in calendars: the shell's tints. */
export const COLOURS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const
export type Colour = (typeof COLOURS)[number]
/**
 * Which part leave taken counts against first (L6, OPEN-231): the statutory days, unless the contract says the
 * contractual (and company) days go first.
 */
export const DRAW_ORDERS = ['statutory', 'contractual'] as const
export type DrawOrder = (typeof DRAW_ORDERS)[number]

export const ROUNDINGS = ['up-half', 'nearest-half', 'none'] as const
export type Rounding = (typeof ROUNDINGS)[number]

/** The account every type that takes annual leave draws on. */
export const ANNUAL = 'annual'

/** A type as Leave applies it: the definition plus the company's choices. */
export type TypeDef = StatutoryType & {
  /** `builtin`: every country; `statutory`: from the pack; `company`: the company's own. */
  source: 'builtin' | 'statutory' | 'company'
  /** The company type's own name; others are named by their key in every language. */
  name: string | null
  shown: boolean
  halfDays: boolean
  active: boolean
  limitDays: number | null
  /** The company's colour for it in calendars; null: the calendar's default. */
  color: Colour | null
  /** A company type HR archived: off, out of the setup list, its bookings kept. */
  archived: boolean
  /** The legal entities where it may be asked for; null: every one. */
  legalEntities: readonly string[] | null
}

const builtin = (key: string, t: Partial<TypeDef> & Pick<TypeDef, 'category' | 'counts' | 'approval'>): TypeDef => ({
  key,
  away: true,
  health: false,
  interruptsLeave: false,
  reducesAnnual: false,
  source: 'builtin',
  name: null,
  shown: false,
  halfDays: true,
  active: true,
  limitDays: null,
  color: null,
  archived: false,
  legalEntities: null,
  ...t,
})

/**
 * The types every country has (L19, L26). Packs add their statutory ones; a pack type with the same category
 * as a built-in one does not replace it.
 */
export const BUILTIN_TYPES: readonly TypeDef[] = [
  builtin('vacation', { category: 'paid-vacation', counts: 'annual', approval: 'request' }),
  builtin('sick', { category: 'sick', counts: 'none', approval: 'none', health: true, interruptsLeave: true }),
  builtin('unpaid', { category: 'unpaid', counts: 'none', approval: 'request', reducesAnnual: true }),
  builtin('special', { category: 'special', counts: 'none', approval: 'request' }),
  builtin('business-trip', { category: 'other', counts: 'none', approval: 'request', away: false, shown: true }),
  builtin('training', { category: 'other', counts: 'none', approval: 'request', away: false, shown: true }),
  // L26: an optional day type for hybrid teams that plan office days; off by default, never an absence.
  builtin('home-office', { category: 'other', counts: 'none', approval: 'request', away: false, shown: true, active: false }),
  // L22: company leave (Betriebsferien) HR books for everyone a shutdown covers, after the works council agreed; takes annual leave.
  builtin('company-leave', { category: 'paid-vacation', counts: 'annual', approval: 'none', shown: true }),
  // L27: time off in lieu of overtime, in hours, drawn on Time's overtime account; on once the workspace keeps hours in Time.
  builtin('time-off-in-lieu', { category: 'other', counts: 'none', approval: 'request', drawsOvertime: true, active: false }),
]

/** The company's row for a type: its own type, or its choices about a built-in or statutory one. */
export type TypeRow = {
  key: string
  name?: string | null
  category?: TypeDef['category'] | null
  counts?: TypeDef['counts'] | null
  limitDays?: number | null
  approval?: TypeDef['approval'] | null
  away?: boolean | null
  shown?: boolean | null
  halfDays?: boolean | null
  active?: boolean | null
  color?: Colour | null
  archived?: boolean | null
  legalEntities?: unknown
}

const entitiesOf = (v: unknown): string[] | null => (Array.isArray(v) && v.length ? v.filter((x): x is string => typeof x === 'string') : null)

/** Whether a type may be asked for in a legal entity: every one unless HR named some. */
export const offeredIn = (t: Pick<TypeDef, 'legalEntities'>, legalEntity: string) => !t.legalEntities || t.legalEntities.includes(legalEntity)

/**
 * Whether a type exists in a country's law. Company leave is German law only (§ 87 (1) no. 5 BetrVG): Polish law sets
 * leave per person and pays a stoppage, so no legal entity outside Germany offers it (Till, 2026-12-10). Without a
 * country (HR's settings for every legal entity) every type is listed.
 */
export const inCountry = (t: Pick<TypeDef, 'key'>, country: string | null) => t.key !== 'company-leave' || country === null || country === 'DE'

/** Whether a key names a company type. */
export const isCompanyKey = (key: string) => /^c-[a-z0-9-]{1,56}$/.test(key)

/**
 * Every type of a legal entity: the built-in ones, the pack's statutory ones and the company's own, with the
 * company's choices applied. Sickness is never shown to colleagues, and legal types keep how they are approved.
 */
export function typesFor(statutory: readonly StatutoryType[], rows: readonly TypeRow[]): TypeDef[] {
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const known: TypeDef[] = [
    ...BUILTIN_TYPES,
    ...statutory.map((s): TypeDef => ({ source: 'statutory', name: null, shown: false, halfDays: true, active: true, limitDays: null, color: null, archived: false, legalEntities: null, ...s })),
  ]
  const out = known.map((t): TypeDef => {
    const r = byKey.get(t.key)
    if (!r) return t
    return {
      ...t,
      active: r.active ?? t.active,
      shown: !t.health && (r.shown ?? t.shown),
      halfDays: r.halfDays ?? t.halfDays,
      color: r.color ?? null,
      legalEntities: entitiesOf(r.legalEntities),
      // A company may ask for approval of a built-in type it books freely, never drop one the law leaves open.
      approval: t.source === 'builtin' && r.approval ? r.approval : t.approval,
    }
  })
  for (const r of rows) {
    if (!isCompanyKey(r.key)) continue
    out.push({
      key: r.key,
      category: r.category ?? 'other',
      counts: r.counts ?? 'none',
      approval: r.approval ?? 'request',
      away: r.away ?? true,
      health: false,
      interruptsLeave: false,
      reducesAnnual: false,
      source: 'company',
      name: r.name ?? r.key,
      shown: r.shown ?? false,
      halfDays: r.halfDays ?? true,
      active: !r.archived && (r.active ?? true),
      limitDays: r.counts === 'own' ? (r.limitDays ?? 0) : null,
      color: r.color ?? null,
      archived: Boolean(r.archived),
      legalEntities: entitiesOf(r.legalEntities),
    })
  }
  return out
}

/** The type a manager sees: the type, or sick for every kind of sickness (L11). */
export const teamTypeOf = (t: TypeDef) => (t.health ? 'sick' : t.key)

/** The kind of sickness only the person and HR see, when it is more than plain sickness. */
export const healthTypeOf = (t: TypeDef) => (t.health && t.key !== 'sick' ? t.key : null)

/** The type an absence really has. */
export const typeOfAbsence = (a: { type: string; healthType?: string | null }) => a.healthType || a.type

/** What colleagues see: the type when HR shows it, else nothing (away). */
export const shownAsOf = (t: TypeDef) => (t.shown && !t.health ? t.key : null)

/** The string key naming a built-in or statutory type: `pl.on-demand` → `type_pl-on-demand`. */
export const typeKey = (key: string) => `type_${key.replace(/[^A-Za-z0-9-]/g, '-')}` as `type_${string}`

/** Approvals' kind: lower-case letters, digits and dashes. */
export const approvalKind = (key: string) => key.replace(/[^a-z0-9-]/g, '-')
