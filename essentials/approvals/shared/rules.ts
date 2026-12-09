import { LINE_FORMATS, type LineFormat, type Period } from './text'

/**
 * The rules of an approval, without the platform: what a policy step is, how
 * a step resolves to people, how a decision counts, and when the schedule
 * reminds or escalates. The server keeps the data; this decides.
 */

export const MODES = ['all', 'any'] as const
export type Mode = (typeof MODES)[number]

/** Where approvers come from: a named person, a role of Approvals, or a person field of a contract record about the subject. */
export const CONTRACT_SOURCES = ['manager', 'teamLead', 'teamCoLead', 'teamDeputyLead'] as const
export type ContractSource = (typeof CONTRACT_SOURCES)[number]
export const SOURCE_TYPES = ['person', 'role', ...CONTRACT_SOURCES] as const
export type SourceType = (typeof SOURCE_TYPES)[number]

export type Source = { type: 'person'; person: string } | { type: 'role'; role: string } | { type: ContractSource }

export const OPERATORS = ['equals', 'atLeast', 'above'] as const
export type Operator = (typeof OPERATORS)[number]
export type Condition = { attribute: string; op: Operator; value: string | number }

export type PolicyStep = {
  mode: Mode
  sources: Source[]
  /** Who is added once the step is late or names nobody; empty: the approval admins. */
  escalation: Source[]
  remindAfter: number
  escalateAfter: number
  when?: Condition
}

/** A step of one request, resolved to people when the request was made. */
export type PlannedStep = {
  mode: Mode
  /** The people the step asks, without requester and subject. */
  approvers: string[]
  /** Added at escalation. */
  escalation: string[]
  remindAfter: number
  escalateAfter: number
  /** Approver → the substitutes asked next to them. */
  substitutes: Record<string, string[]>
  /** Approvers whose part is done: they or a substitute of theirs approved. */
  covered: string[]
  escalated: boolean
  startedOn: string | null
  /** The working days elapsed at the last reminder or the escalation: the next reminder comes a week later. */
  remindedFor?: number
  /** Where the approvers came from, to resolve the step again when an approver is no longer a member. */
  sources?: Source[]
  escalationSources?: Source[]
}

export type Attributes = Record<string, string | number>
export type SummaryLine = { label: string; value: string; confidential?: boolean; labels?: Record<string, string>; format?: LineFormat }

export const DEFAULT_REMIND_AFTER = 2
export const DEFAULT_ESCALATE_AFTER = 5
export const MAX_STEPS = 6
export const MAX_SOURCES = 20
export const MAX_SUMMARY = 20
export const MAX_ATTRIBUTES = 20
export const MAX_RECORDS = 10
export const MAX_OBSERVERS = 50
/** The step used when the workspace has no policy and the caller passed no fallback. */
export const DEFAULT_STEPS: PolicyStep[] = [{ mode: 'any', sources: [{ type: 'manager' }], escalation: [], remindAfter: DEFAULT_REMIND_AFTER, escalateAfter: DEFAULT_ESCALATE_AFTER }]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const unique = (ids: Iterable<string>) => [...new Set(ids)]

/** A kind is the caller's own word: lower-case letters, digits and dashes, or `*` in a policy for every kind of an app. */
export const KIND = /^[a-z][a-z0-9-]{0,59}$/

export function matches(cond: Condition | undefined, attributes: Attributes): boolean {
  if (!cond) return true
  const have = attributes[cond.attribute]
  if (have === undefined) return false
  if (cond.op === 'equals') return String(have) === String(cond.value)
  const a = typeof have === 'number' ? have : Number(have)
  const b = typeof cond.value === 'number' ? cond.value : Number(cond.value)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  return cond.op === 'atLeast' ? a >= b : a > b
}

/** People of the step's sources, without requester and subject: they never approve. */
export function resolve(people: string[][], exclude: string[]): string[] {
  const out = unique(people.flat())
  return out.filter((p) => !exclude.includes(p))
}

export function plan(step: PolicyStep, approvers: string[], escalation: string[]): PlannedStep {
  return { mode: step.mode, approvers, escalation, remindAfter: step.remindAfter, escalateAfter: step.escalateAfter, substitutes: {}, covered: [], escalated: false, startedOn: null, sources: step.sources, escalationSources: step.escalation }
}

/** The people of a step who are no longer members of the workspace: approvers, substitutes and escalation. */
export function goneFrom(step: PlannedStep, isMember: (person: string) => boolean): string[] {
  return unique([...step.approvers, ...Object.values(step.substitutes).flat(), ...step.escalation]).filter((p) => !isMember(p))
}

/**
 * The step asking `approvers` instead: what the remaining approvers already
 * approved still counts, substitutes stay with approvers still asked, and
 * people who left are dropped everywhere.
 */
export function reassign(step: PlannedStep, approvers: string[], gone: string[] = []): PlannedStep {
  const keep = (ids: string[]) => ids.filter((p) => !gone.includes(p))
  const substitutes = Object.fromEntries(
    Object.entries(step.substitutes)
      .filter(([a]) => approvers.includes(a))
      .map(([a, ps]) => [a, keep(ps)]),
  )
  return { ...step, approvers: keep(approvers), covered: step.covered.filter((p) => approvers.includes(p)), substitutes, escalation: keep(step.escalation) }
}

/** Who is asked now: open approvers, their substitutes, and the escalation once the step escalated. */
export function asked(step: PlannedStep): string[] {
  const open = step.mode === 'all' ? step.approvers.filter((a) => !step.covered.includes(a)) : step.approvers
  return unique([...open, ...open.flatMap((a) => step.substitutes[a] ?? []), ...(step.escalated ? step.escalation : [])])
}

/** A step that names nobody to ask must escalate at once. */
export const namesNobody = (step: PlannedStep) => asked(step).length === 0

/**
 * Counts an approval of `person`: for themselves as an approver and for
 * everyone they substitute; an escalation approver settles the step.
 * `done`: the step is approved. Null: the person is not asked in this step.
 */
export function approve(step: PlannedStep, person: string): { step: PlannedStep; done: boolean } | null {
  if (!asked(step).includes(person)) return null
  if (step.escalated && step.escalation.includes(person)) return { step: { ...step, covered: unique([...step.covered, ...step.approvers]) }, done: true }
  const covers = step.approvers.filter((a) => a === person || (step.substitutes[a] ?? []).includes(person))
  const covered = unique([...step.covered, ...covers])
  const next = { ...step, covered }
  const done = step.mode === 'any' ? covered.length > 0 : step.approvers.every((a) => covered.includes(a))
  return { step: next, done }
}

/** Adds substitutes for approvers who delegated; never the requester or the subject, never an approver for themselves. */
export function substitute(step: PlannedStep, delegations: { from: string; to: string }[], exclude: string[]): { step: PlannedStep; added: { for: string; person: string }[] } {
  const substitutes: Record<string, string[]> = { ...step.substitutes }
  const added: { for: string; person: string }[] = []
  for (const d of delegations) {
    if (!step.approvers.includes(d.from) || d.to === d.from || exclude.includes(d.to)) continue
    const have = substitutes[d.from] ?? []
    if (have.includes(d.to)) continue
    substitutes[d.from] = [...have, d.to]
    added.push({ for: d.from, person: d.to })
  }
  return { step: { ...step, substitutes }, added }
}

/** Working days between two reminders of one step: a week (OPEN-237). */
export const REMIND_EVERY = 5

/**
 * What the daily schedule does for a step that started `elapsed` working
 * days ago: escalate once at its deadline, else remind from `remindAfter` on,
 * then again at most once a week (REMIND_EVERY working days after the last
 * reminder or the escalation), so an undecided request does not fill the
 * approvers' inbox (OPEN-237). A day off adds no working day.
 */
export function due(step: PlannedStep, elapsed: number): 'escalate' | 'remind' | null {
  if (!step.escalated && elapsed >= step.escalateAfter) return 'escalate'
  if (elapsed < step.remindAfter) return null
  if (step.remindedFor === undefined || step.remindedFor === null) return 'remind'
  return elapsed >= step.remindedFor + REMIND_EVERY ? 'remind' : null
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// --- reading what callers and admins send -----------------------------------

export type Parsed<T> = { ok: true; value: T } | { ok: false; issues: string[] }

const int = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

function source(raw: unknown, at: string, issues: string[], allowContract: boolean): Source | null {
  if (!isRecord(raw) || typeof raw.type !== 'string' || !(SOURCE_TYPES as readonly string[]).includes(raw.type)) {
    issues.push(`${at}.type: one of ${SOURCE_TYPES.join(', ')}`)
    return null
  }
  if (raw.type === 'person') {
    if (typeof raw.person !== 'string' || !UUID.test(raw.person)) issues.push(`${at}.person: a person id`)
    else return { type: 'person', person: raw.person }
    return null
  }
  if (raw.type === 'role') {
    if (typeof raw.role !== 'string' || !UUID.test(raw.role)) issues.push(`${at}.role: a role id`)
    else return { type: 'role', role: raw.role }
    return null
  }
  if (!allowContract) {
    issues.push(`${at}.type: a person or a role`)
    return null
  }
  return { type: raw.type as ContractSource }
}

export function parseSources(raw: unknown, at: string, issues: string[], allowContract = true): Source[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > MAX_SOURCES) {
    issues.push(`${at}: a list of at most ${MAX_SOURCES} sources`)
    return []
  }
  return raw.map((s, i) => source(s, `${at}[${i}]`, issues, allowContract)).filter((s): s is Source => s !== null)
}

function condition(raw: unknown, at: string, issues: string[]): Condition | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!isRecord(raw) || typeof raw.attribute !== 'string' || !raw.attribute.trim() || raw.attribute.length > 40) {
    issues.push(`${at}.attribute: the name of an attribute the caller passes`)
    return undefined
  }
  if (typeof raw.op !== 'string' || !(OPERATORS as readonly string[]).includes(raw.op)) issues.push(`${at}.op: one of ${OPERATORS.join(', ')}`)
  if (!(typeof raw.value === 'number' && Number.isFinite(raw.value)) && !(typeof raw.value === 'string' && raw.value.length <= 200)) issues.push(`${at}.value: a number or a word`)
  if (raw.op !== 'equals' && typeof raw.value === 'string' && !Number.isFinite(Number(raw.value))) issues.push(`${at}.value: at least and above compare numbers`)
  return { attribute: raw.attribute.trim(), op: raw.op as Operator, value: raw.value as string | number }
}

/** Steps of a policy (`allowContract`) or of a caller's fallback, which names people and contract sources only. */
export function parseSteps(raw: unknown, at: string, options: { roles: boolean }): Parsed<PolicyStep[]> {
  const issues: string[] = []
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_STEPS) return { ok: false, issues: [`${at}: 1 to ${MAX_STEPS} steps`] }
  const steps = raw.map((s, i): PolicyStep => {
    const here = `${at}[${i}]`
    if (!isRecord(s)) {
      issues.push(`${here}: a step`)
      return DEFAULT_STEPS[0]!
    }
    const mode = s.mode === undefined ? 'any' : s.mode
    if (mode !== 'all' && mode !== 'any') issues.push(`${here}.mode: all or any`)
    const sources = parseSources(s.sources, `${here}.sources`, issues)
    if (!sources.length) issues.push(`${here}.sources: name at least one source`)
    if (!options.roles) for (const [j, x] of sources.entries()) if (x.type === 'role') issues.push(`${here}.sources[${j}]: roles belong to policies`)
    const escalation = parseSources(s.escalation, `${here}.escalation`, issues, false)
    if (!options.roles) for (const [j, x] of escalation.entries()) if (x.type === 'role') issues.push(`${here}.escalation[${j}]: roles belong to policies`)
    const remindAfter = s.remindAfter === undefined ? DEFAULT_REMIND_AFTER : s.remindAfter
    const escalateAfter = s.escalateAfter === undefined ? DEFAULT_ESCALATE_AFTER : s.escalateAfter
    if (!int(remindAfter, 0, 60)) issues.push(`${here}.remindAfter: 0 to 60 working days`)
    if (!int(escalateAfter, 0, 60)) issues.push(`${here}.escalateAfter: 0 to 60 working days`)
    if (int(remindAfter, 0, 60) && int(escalateAfter, 0, 60) && (remindAfter as number) > (escalateAfter as number)) issues.push(`${here}.remindAfter: not after escalateAfter`)
    const when = condition(s.when, `${here}.when`, issues)
    return { mode: mode as Mode, sources, escalation, remindAfter: remindAfter as number, escalateAfter: escalateAfter as number, ...(when ? { when } : {}) }
  })
  return issues.length ? { ok: false, issues } : { ok: true, value: steps }
}

export const MAX_LANGUAGES = 20
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Text per language tag (`titles`, a line's `labels`): at most 20 languages, each 1 to `max` characters. */
export function parseTexts(raw: unknown, field: string, max: number): Parsed<Record<string, string> | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (!isRecord(raw) || Object.keys(raw).length > MAX_LANGUAGES) return { ok: false, issues: [`${field}: at most ${MAX_LANGUAGES} languages, by tag`] }
  const issues: string[] = []
  const out: Record<string, string> = {}
  for (const [tag, text] of Object.entries(raw)) {
    if (!LANGUAGE.test(tag)) issues.push(`${field}.${tag}: a language tag, e.g. de or pt-BR`)
    else if (typeof text !== 'string' || !text.trim() || text.length > max) issues.push(`${field}.${tag}: 1 to ${max} characters`)
    else out[tag] = text.trim()
  }
  return issues.length ? { ok: false, issues } : { ok: true, value: Object.keys(out).length ? out : null }
}

/** The days a request is about, which Approvals shows as each reader writes dates. */
export function parsePeriod(raw: unknown): Parsed<Period | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  const from = isRecord(raw) ? raw.from : undefined
  const to = isRecord(raw) ? (raw.to ?? raw.from) : undefined
  if (typeof from !== 'string' || !DAY.test(from) || typeof to !== 'string' || !DAY.test(to) || to < from) return { ok: false, issues: ['period: { from, to } as YYYY-MM-DD, to on or after from'] }
  return { ok: true, value: { from, to } }
}

export function parseSummary(raw: unknown): Parsed<SummaryLine[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  if (!Array.isArray(raw) || raw.length > MAX_SUMMARY) return { ok: false, issues: [`summary: at most ${MAX_SUMMARY} lines`] }
  const issues: string[] = []
  const lines = raw.map((l, i): SummaryLine => {
    if (!isRecord(l) || typeof l.label !== 'string' || !l.label.trim() || l.label.length > 80) issues.push(`summary[${i}].label: 1 to 80 characters`)
    else if (typeof l.value !== 'string' || l.value.length > 500) issues.push(`summary[${i}].value: up to 500 characters`)
    const line = isRecord(l) ? l : {}
    const labels = parseTexts(line.labels, `summary[${i}].labels`, 80)
    if (!labels.ok) issues.push(...labels.issues)
    const format = line.format === undefined || line.format === null ? null : (LINE_FORMATS as readonly unknown[]).includes(line.format) ? (line.format as LineFormat) : undefined
    if (format === undefined) issues.push(`summary[${i}].format: one of ${LINE_FORMATS.join(', ')}`)
    const value = String(line.value ?? '')
    if (format === 'date' && !DAY.test(value)) issues.push(`summary[${i}].value: a day as YYYY-MM-DD for format date`)
    if (format === 'number' && (!value.trim() || !Number.isFinite(Number(value)))) issues.push(`summary[${i}].value: a number for format number`)
    return {
      label: String(line.label ?? '').trim(),
      value,
      ...(line.confidential === true ? { confidential: true } : {}),
      ...(labels.ok && labels.value ? { labels: labels.value } : {}),
      ...(format && format !== 'text' ? { format } : {}),
    }
  })
  return issues.length ? { ok: false, issues } : { ok: true, value: lines }
}

export function parseAttributes(raw: unknown): Parsed<Attributes> {
  if (raw === undefined || raw === null) return { ok: true, value: {} }
  if (!isRecord(raw) || Object.keys(raw).length > MAX_ATTRIBUTES) return { ok: false, issues: [`attributes: at most ${MAX_ATTRIBUTES} names with a number or a word`] }
  const issues: string[] = []
  const out: Attributes = {}
  for (const [k, v] of Object.entries(raw)) {
    if (k.length > 40) issues.push(`attributes.${k.slice(0, 40)}: names up to 40 characters`)
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (typeof v === 'string' && v.length <= 200) out[k] = v
    else issues.push(`attributes.${k}: a number or a word`)
  }
  return issues.length ? { ok: false, issues } : { ok: true, value: out }
}

export function parseRecords(raw: unknown): Parsed<string[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  if (!Array.isArray(raw) || raw.length > MAX_RECORDS || raw.some((r) => typeof r !== 'string' || !r || r.length > 200)) {
    return { ok: false, issues: [`records: at most ${MAX_RECORDS} refs of contract records`] }
  }
  return { ok: true, value: unique(raw as string[]) }
}

/** Plans kept on a request, read back. */
export function readPlan(raw: unknown): PlannedStep[] {
  return Array.isArray(raw) ? (raw.filter(isRecord) as unknown as PlannedStep[]) : []
}

export function readSources(raw: unknown): Source[] {
  const issues: string[] = []
  return parseSources(raw, 'sources', issues)
}

export function readSteps(raw: unknown): PolicyStep[] {
  const parsed = parseSteps(raw, 'steps', { roles: true })
  return parsed.ok ? parsed.value : []
}
