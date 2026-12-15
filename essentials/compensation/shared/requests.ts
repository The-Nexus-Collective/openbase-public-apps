/**
 * Pay information requests (C14): when the answer is due, and the comparison figures by sex for a group of
 * comparable people, computed in memory from pay HR reads; only the results are kept (C4). Not legal advice.
 */

export const REQUEST_KINDS = ['directive', 'entgtranspg'] as const
export type RequestKind = (typeof REQUEST_KINDS)[number]

export const REQUEST_STATES = ['open', 'drafted', 'answered', 'withdrawn'] as const
export type RequestState = (typeof REQUEST_STATES)[number]

export const CHANNELS = ['self', 'representative', 'equalityBody', 'worksCouncil'] as const

export type Sex = 'female' | 'male' | 'diverse' | 'not-stated'

/** The day `months` calendar months after `day`; the end of a shorter month when the day does not exist there. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const total = y * 12 + (m - 1) + months
  const year = Math.floor(total / 12)
  const month = (total % 12) + 1
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

/** Whether an earlier answered request under the EntgTranspG still locks a new one (§ 10(2): two years). */
export function lockedUntil(lastAnswered: string | null, years: number): string | null {
  return lastAnswered ? addMonths(lastAnswered, years * 12) : null
}

/** The pay component kinds a person may name, up to two (§ 10(1) EntgTranspG); a target bonus is a promise, not pay. */
export const REQUEST_COMPONENTS = ['allowance', 'benefit', 'company-car', 'bonus', 'commission', 'special-payment', 'other'] as const
export const MAX_REQUEST_COMPONENTS = 2

/** The named components, or the reason they are refused: at most two, each once, each a kind of pay. */
export function componentsIssue(components: unknown): string | null {
  if (components === null || components === undefined) return null
  if (!Array.isArray(components) || components.some((c) => typeof c !== 'string' || !(REQUEST_COMPONENTS as readonly string[]).includes(c))) return 'Name pay components by their kind'
  if (components.length > MAX_REQUEST_COMPONENTS) return `Name at most ${MAX_REQUEST_COMPONENTS} pay components`
  if (new Set(components).size !== components.length) return 'Name each pay component once'
  return null
}

/** The mean or median of a sex's values in cents; null when fewer than `min` people have one, so no one's pay can be read from it. */
export function statisticOf(values: readonly number[], statistic: 'mean' | 'median', min: number): number | null {
  if (values.length < Math.max(1, min)) return null
  return (statistic === 'median' ? median : mean)([...values])
}

export type Member = { sex: Sex | null; yearly: number; hourly: number | null }
export type Figure = { count: number; yearly: number | null; hourly: number | null } | null

const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null)
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2)
}

/**
 * The figure of one sex in a group: the mean (Directive, Art. 7(1)) or the median (EntgTranspG § 11(3)) of yearly pay
 * at full time and of hourly pay, in cents; null when fewer than `min` people of that sex are in the group, so no one's
 * pay can be read from it.
 */
export function figureOf(members: readonly Member[], sex: 'female' | 'male', statistic: 'mean' | 'median', min: number): Figure {
  const of = members.filter((m) => m.sex === sex)
  if (of.length < Math.max(1, min)) return null
  const f = statistic === 'median' ? median : mean
  const hourly = of.flatMap((m) => (m.hourly === null ? [] : [m.hourly]))
  return { count: of.length, yearly: f(of.map((m) => m.yearly)), hourly: hourly.length === of.length ? f(hourly) : null }
}

/** Which sexes an answer compares with: under the EntgTranspG the other sex of the person asking, else both. */
export function comparedSexes(kind: RequestKind, asking: Sex | null): ('female' | 'male')[] {
  if (kind === 'entgtranspg' && asking === 'female') return ['male']
  if (kind === 'entgtranspg' && asking === 'male') return ['female']
  return ['female', 'male']
}

/**
 * Whether a request goes to the works council: it must where the German right applies and the legal entity is bound by
 * or applies a collective agreement with a works council (§ 14(1) EntgTranspG); elsewhere a person with such a works
 * council may choose it (Art. 7(1) Directive: through workers' representatives).
 */
export function asksCouncil(hasRoute: boolean, germanRight: boolean, chosen: boolean): boolean {
  return hasRoute && (germanRight || chosen)
}

/** How many days before the due day HR is reminded of an unanswered request (Art. 7(4) Directive, § 15(3) EntgTranspG). */
export const REMIND_DAYS_BEFORE = 14

/** The day `days` days after `day`. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The unanswered requests whose due day is at most `REMIND_DAYS_BEFORE` days away, or past. */
export function inReminderWindow<T extends { state: string; dueOn: string }>(requests: readonly T[], today: string): T[] {
  const until = addDays(today, REMIND_DAYS_BEFORE)
  return requests.filter((r) => (r.state === 'open' || r.state === 'drafted') && r.dueOn <= until)
}

/**
 * Of the requests in the reminder window, those HR has not been reminded of: not in `reminded`, and not marked
 * `remindedOn` (how a reminder was kept until OPEN-315).
 */
export function dueSoon<T extends { id: string; state: string; dueOn: string; remindedOn?: string | null }>(requests: readonly T[], today: string, reminded: ReadonlySet<string> = new Set()): T[] {
  return inReminderWindow(requests, today).filter((r) => !r.remindedOn && !reminded.has(r.id))
}

/** Whether a group is done mainly by one sex (§ 15(4) EntgTranspG): more than half of everyone in it. */
export function mainlyBy(sexes: readonly (Sex | null)[], sex: 'female' | 'male'): boolean {
  return sexes.length > 0 && sexes.filter((s) => s === sex).length * 2 > sexes.length
}

/**
 * The person's own requests on the transparency page: those just sent, from askPayInfo's answer, until the list has
 * them, then the list's; never twice, and never one that went to the works council (its list is the council's).
 */
export function ownRequests<T extends { id: string; requester: string; channel: string }>(listed: readonly T[], sent: readonly T[], me: string | null): T[] {
  const known = new Set(listed.map((r) => r.id))
  return [...sent.filter((r) => !known.has(r.id)), ...listed].filter((r) => r.requester === me && r.channel !== 'worksCouncil')
}
