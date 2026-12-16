/**
 * What HR Core last followed up on a record: a fingerprint of every field but
 * the ones HR Core derives for access. A trigger whose record still has this
 * fingerprint was raised by HR Core's own access upkeep and has nothing to do,
 * so writing reader lists never starts another round of upkeep.
 */
export const DERIVED_FIELDS: Record<'employments' | 'employees', readonly string[]> = {
  // state: moved only by transitions, which raise no update, and whoever moves it follows the employment up itself.
  employments: ['teamHr', 'exitHr', 'readerApps', 'viewers', 'account', 'state'],
  // managers: written only by refreshManagers, which follows them up itself (reader lists, documents, the directory).
  // state: moved only by transitions, which the person's trigger never hears; whoever moves it refreshes the managers.
  // retentionStep, retentionNoticeOn: written only by the daily run's retention follow-up (followRetention), which needs no upkeep.
  employees: ['teamHr', 'readerApps', 'managers', 'state', 'retentionStep', 'retentionNoticeOn'],
}

const META = new Set(['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'masked', 'syncedOf'])

function stable(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (typeof value === 'object') return `{${Object.keys(value as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(value)
}

/**
 * What the follow-up of an employment writes onto the employment itself: its
 * state (transitions only the app runs), and the personnel number, the
 * probation outcome and the end of a fixed term, which it only fills in.
 * The follow-up of a person writes nothing onto the person.
 */
const FOLLOW_UP_STATE = 'state'
const FOLLOW_UP_FILLS: Record<keyof typeof DERIVED_FIELDS, readonly string[]> = {
  employments: ['personnelNumber', 'probationOutcome', 'exitDate', 'exitType'],
  employees: [],
}

const empty = (v: unknown) => v === null || v === undefined

/**
 * The fingerprint a follow-up may note after it ran on `before` and the
 * record became `after`, or null. A follow-up reads the whole workspace when
 * it starts; a change someone else made to the record meanwhile is not in
 * what it followed, so it notes nothing and that change's own trigger run
 * follows it, instead of finding it noted and stopping.
 */
export function followedFingerprint(collection: keyof typeof DERIVED_FIELDS, before: Record<string, unknown>, after: Record<string, unknown>): string | null {
  const skip = new Set([...META, ...DERIVED_FIELDS[collection]])
  const fills = new Set(FOLLOW_UP_FILLS[collection])
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (skip.has(key) || stable(before[key]) === stable(after[key])) continue
    if (collection === 'employments' && key === FOLLOW_UP_STATE) continue
    if (fills.has(key) && empty(before[key])) continue
    return null
  }
  return fingerprintOf(collection, after)
}

/** FNV-1a over the record's own fields, as two 32-bit halves in hex. */
export function fingerprintOf(collection: keyof typeof DERIVED_FIELDS, record: Record<string, unknown>): string {
  const skip = new Set([...META, ...DERIVED_FIELDS[collection]])
  const text = stable(Object.fromEntries(Object.entries(record).filter(([k, v]) => !skip.has(k) && v !== undefined && v !== null)))
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x85ebca6b) >>> 0
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`
}

/**
 * The note a new record's own follow-up writes before it starts: the update
 * runs its own writes raise find it and stop, while a retry of that follow-up
 * still runs. Hex never holds `~`, so it never equals a fingerprint.
 */
export function followingNote(fingerprint: string): string {
  return `~${fingerprint.slice(1)}`
}

/** The note after a follow-up's own fill: a current note stays current, a following note stays following, any other stays as it is. */
export function noteAfterFill(collection: keyof typeof DERIVED_FIELDS, record: Record<string, unknown>, fill: Record<string, unknown>): string | null {
  const now = fingerprintOf(collection, record)
  const next = fingerprintOf(collection, { ...record, ...fill })
  if (record.syncedOf === now) return next
  if (record.syncedOf === followingNote(now)) return followingNote(next)
  return null
}
