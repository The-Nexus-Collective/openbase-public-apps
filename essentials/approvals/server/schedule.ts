import { defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, asked, due, namesNobody, substitute, type PlannedStep } from '../shared/rules'
import { delegationsFor, escalationOf, excluded, planOf, withoutLeavers } from './flow'
import { nameOf, record, remindersOf, tell, unique, withdrawReminders, type Ctx, type Request } from './model'
import { strings } from '../shared/strings'
import { requestToday } from './zones'

/** The longest period the platform's calendar counts in one call (days between its first and last day). */
const CALENDAR_SPAN = 1098

/** Monday to Friday in a period, for days the calendar does not count (no public holidays known for that year). */
function weekdaysIn(from: string, to: string): number {
  let n = 0
  for (const d = new Date(`${from}T12:00:00Z`), end = new Date(`${to}T12:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6 !== 0) n++
  return n
}

/** Working days of a period the calendar takes in one call, or null where it refuses it; a failure of the platform itself goes on. */
async function calendarCount(ctx: Ctx, from: string, to: string): Promise<number | null> {
  try {
    return (await ctx.calendar.workingDays({ from, to })).days
  } catch (err) {
    if (!(err instanceof OpenBaseError) || err.status >= 500 || err.status === 401 || err.status === 429) throw err
    return null
  }
}

/**
 * Working days of one period of at most CALENDAR_SPAN days. Where the calendar refuses it, e.g. a year its holiday
 * catalogue does not reach yet (a test workspace's clock decades ahead), each year is asked alone, and a year it
 * still refuses counts Monday to Friday.
 */
async function countedIn(ctx: Ctx, from: string, to: string, cache: Map<string, number>): Promise<number> {
  const key = `${from}/${to}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  let days = await calendarCount(ctx, from, to)
  if (days === null) {
    days = 0
    for (let start = from; start <= to; ) {
      const yearEnd = `${start.slice(0, 4)}-12-31`
      const end = yearEnd < to ? yearEnd : to
      days += (await calendarCount(ctx, start, end)) ?? weekdaysIn(start, end)
      start = addDays(end, 1)
    }
  }
  cache.set(key, days)
  return days
}

/**
 * Working days after the day a step started, up to and with `day`; 0 on the day itself. Any gap counts, however
 * long since the last run (OPEN-255: a workspace clock that jumps years ahead): the calendar counts it in pieces
 * of at most CALENDAR_SPAN days.
 */
export async function workingDaysSince(ctx: Ctx, started: string, day: string, cache: Map<string, number>): Promise<number> {
  if (started >= day) return 0
  let total = 0
  for (let from = addDays(started, 1); from <= day; ) {
    const end = addDays(from, CALENDAR_SPAN)
    const to = end < day ? end : day
    total += await countedIn(ctx, from, to, cache)
    from = addDays(to, 1)
  }
  return total
}

/** A reminder `follow` found due: the people to remind of one request, sent with the day's others (OPEN-237). */
export type Reminder = { req: Request; people: string[]; key: string; day: string }

/**
 * One pending request on its day (`requestToday`): new substitutes, then the escalation, or a reminder it answers
 * instead of sending, so the daily run sends each person one message a day.
 */
export async function follow(ctx: Ctx, req: Request, day: string, cache: Map<string, number>): Promise<Reminder | null> {
  const plan = planOf(req)
  const index = (req.step ?? 0) - 1
  let step: PlannedStep | undefined = plan[index]
  if (!step) return null
  const n = index + 1
  const requests = ctx.db.collection('requests')
  const exclude = excluded(req)
  const left = await withoutLeavers(ctx, req, step)
  step = left.step
  // An approver who left must not leave the step hanging: it asks again from its sources, or escalates when they name nobody.
  const forced = left.gone.length > 0 && namesNobody(step)
  const newcomers = left.gone.length && !forced ? step.approvers.filter((p) => !(req.asked ?? []).includes(p)) : []
  if (left.gone.length && !forced) {
    await record(ctx, req.id, 'reassigned', { step: n, people: step.approvers })
  }
  const subs = substitute(step, await delegationsFor(ctx, step.approvers, req.callerApp?.[0] ?? null), exclude)
  step = subs.step
  for (const s of subs.added) {
    await record(ctx, req.id, 'substitute', { step: n, people: [s.person], forPerson: s.for })
    await tell(ctx, [s.person], req, 'notifySubstitute', { name: await nameOf(ctx, s.for) }, `substitute:${req.id}:${n}:${s.for}`)
  }
  const elapsed = await workingDaysSince(ctx, step.startedOn ?? day, day, cache)
  const todo = forced ? 'escalate' : due(step, elapsed)
  let escalated: string[] = []
  if (todo === 'escalate') {
    escalated = await escalationOf(ctx, step, exclude)
    step = { ...step, escalation: escalated, escalated: true, remindedFor: elapsed }
  } else if (todo === 'remind') {
    step = { ...step, remindedFor: elapsed }
  }
  if (!subs.added.length && !todo && !left.gone.length) return null
  const remindedOn = todo === 'remind' ? day : (req.remindedOn ?? null)
  const now = asked(step)
  const next = plan.map((s, i) => (i === index ? step : s))
  const updated = await requests.update(req.id, { plan: next, approvers: now, asked: unique([...(req.asked ?? []), ...now]), remindedOn })
  if (newcomers.length) await tell(ctx, newcomers, updated, 'notifyAsk', { name: await nameOf(ctx, req.requestedBy) }, `reassign:${req.id}:${n}:${day}`)
  if (todo === 'escalate') {
    await record(ctx, req.id, 'escalated', { step: n, people: escalated })
    await tell(ctx, escalated, updated, 'notifyEscalated', {}, `escalate:${req.id}:${n}`)
  } else if (todo === 'remind') {
    await record(ctx, req.id, 'reminded', { step: n, people: now })
    return { req: updated, people: now, key: `remind:${req.id}:${n}:${elapsed}`, day }
  }
  return null
}

/**
 * The day's reminders, one message per person (OPEN-237): a person waited on by one request hears of it by its
 * title; one waited on by several hears once how many wait, and opens their inbox. The reminders the person got
 * last about these requests are withdrawn first, so each week's reminder replaces the one before and only the
 * current one is unread. Each request keeps, per person, the key of the reminder they got.
 */
export async function sendReminders(ctx: Ctx, reminders: readonly Reminder[]): Promise<void> {
  const byPerson = new Map<string, Reminder[]>()
  for (const r of reminders) for (const p of unique(r.people)) byPerson.set(p, [...(byPerson.get(p) ?? []), r])
  const sent = new Map<string, { req: Request; keys: Record<string, string> }>()
  for (const [person, mine] of byPerson) {
    for (const r of mine) await withdrawReminders(ctx, r.req, [person])
    const first = mine[0]!
    const key = mine.length === 1 ? first.key : `remind-day:${first.day}`
    if (mine.length === 1) {
      await tell(ctx, [person], first.req, 'notifyRemind', {}, key)
    } else {
      const { [strings.source]: title = '', ...others } = Object.fromEntries(strings.languages.map((language) => [language, strings.for(language)('notifyRemindMany', { count: mine.length })]))
      await ctx.notify({
        to: [person],
        record: { collection: 'requests', id: first.req.id },
        title,
        translations: Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }])),
        path: '/',
        key,
        group: 'reminders',
      })
    }
    for (const r of mine) {
      const had = sent.get(r.req.id) ?? { req: r.req, keys: remindersOf(r.req) }
      sent.set(r.req.id, { req: had.req, keys: { ...had.keys, [person]: key } })
    }
  }
  for (const { req, keys } of sent.values()) await ctx.db.collection('requests').update(req.id, { reminders: keys })
}

export const daily = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '07:00' },
    as: 'app',
    description: 'Asks again from a step’s sources when an approver left the workspace, adds substitutes whose delegation starts today, reminds approvers of late steps at most once a week, in one message per person and day, and escalates steps past their deadline once',
  },
  async (_event, ctx) => {
    const cache = new Map<string, number>()
    const reminders: Reminder[] = []
    let failed: { count: number; first: unknown } = { count: 0, first: null }
    for (let offset = 0; ; offset += 200) {
      const page = await ctx.db.collection('requests').list({ where: { state: 'pending' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 200, offset })
      for (const req of page) {
        // One request that cannot be followed today no longer keeps the others from their reminders and escalations.
        try {
          const reminder = await follow(ctx, req, await requestToday(ctx, req), cache)
          if (reminder) reminders.push(reminder)
        } catch (err) {
          failed = { count: failed.count + 1, first: failed.count ? failed.first : err }
        }
      }
      if (page.length < 200) break
    }
    await sendReminders(ctx, reminders)
    if (failed.count) throw new Error(`${failed.count} pending request(s) could not be followed today; the first: ${failed.first instanceof Error ? failed.first.message : String(failed.first)}`.slice(0, 500))
  },
)
