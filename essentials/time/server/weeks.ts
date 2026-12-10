import { defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, weekday } from '../rules/core'
import { quietly, text } from '../shared/hr'
import { COUNTING, EXCEPTION_KINDS, type Exception } from '../shared/states'
import { strings, type Key } from '../shared/strings'
import { notice } from '../shared/notice'
import { today } from '../shared/day'
import { absentOf, type Context } from './facts'
import { WEEK_ATTRIBUTES, weekAttributes } from '../shared/conditions'
import { settingsFor } from './entries'
import { conflict, forbidden, hrTeamFor, invalid, notFound, type Ctx, type Rec } from './model'
import { zoneOfEmployment } from './zones'

type Week = Rec<'weeks'>

export const mondayOf = (day: string) => addDays(day, 1 - weekday(day))
export const weekKey = (person: string, employment: string | null, monday: string) => `${person}:${employment ?? '-'}:${monday}`

const same = (a: Exception, b: Exception) => a.kind === b.kind && a.date === b.date && (a.entry ?? null) === (b.entry ?? null)
const exceptionsOf = (v: unknown): Exception[] =>
  Array.isArray(v) ? (v as Exception[]).filter((e) => e && (EXCEPTION_KINDS as readonly string[]).includes(e.kind) && typeof e.date === 'string') : []

/** Whether the working time on a day is trust-based: recorded, never approved (T6). */
export function trustBased(c: Context, day: string): boolean {
  return c.facts.workingTime.some((w) => w.from <= day && (w.to === null || day <= w.to) && w.kind === 'trust-based')
}

/**
 * Collects the exceptions of the weeks from `from` to `to` (T10): changes
 * after the edit window waiting for approval, days with a warning of the
 * country rules, and work on a day without target hours. A week that gets
 * new exceptions after a decision is asked about again.
 */
export async function noteWeeks(ctx: Ctx, c: Context, person: string, employment: string | null, legalEntity: string | null, from: string, to: string): Promise<void> {
  const store = ctx.db.collection('weeks')
  const mondays: string[] = []
  for (let monday = mondayOf(from); monday <= to; monday = addDays(monday, 7)) mondays.push(monday)
  if (!mondays.length) return
  // The whole span at once: a week at a time made a nightly run of 45 days too slow.
  const first = mondays[0]!
  const last = addDays(mondays[mondays.length - 1]!, 6)
  const mine = <T extends { employment?: string | null }>(rows: T[]) => rows.filter((r) => (r.employment ?? null) === employment)
  const [entries, days, weeks] = await Promise.all([
    ctx.db.collection('entries').list({ where: { person, workday: { gte: first, lte: last }, state: { in: [...COUNTING] } }, limit: 500 }).then(mine),
    ctx.db.collection('days').list({ where: { person, date: { gte: first, lte: last } }, limit: 500 }).then(mine),
    store.list({ where: { key: { in: mondays.map((m) => weekKey(person, employment, m)) } }, limit: 50 }),
  ])
  const absent = employment ? new Set((await absentOf(ctx, employment, first, last)).map((a) => a.date)) : new Set<string>()
  for (const monday of mondays) {
    const sunday = addDays(monday, 6)
    const inWeek = (day: string) => day >= monday && day <= sunday
    const current: Exception[] = []
    const add = (e: Exception) => {
      if (!trustBased(c, e.date) && !current.some((x) => same(x, e))) current.push(e)
    }
    for (const e of entries) if (inWeek(e.workday) && e.state === 'pending') add({ kind: 'late-change', date: e.workday, entry: e.id })
    for (const d of days) {
      if (!inWeek(d.date) || d.missing) continue
      if (absent.has(d.date) && (d.workedMinutes ?? 0) > 0) add({ kind: 'absence-day', date: d.date })
      const warned = [...(Array.isArray(d.findings) ? d.findings : []), ...(Array.isArray(d.hrFindings) ? d.hrFindings : [])].some((x) => (x as { severity?: string }).severity === 'warning')
      if (warned) add({ kind: 'rule', date: d.date })
      if (d.plannedHours === 0 && (d.workedMinutes ?? 0) > 0) add({ kind: 'free-day', date: d.date })
    }
    current.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.kind !== b.kind ? (a.kind < b.kind ? -1 : 1) : (a.entry ?? '') < (b.entry ?? '') ? -1 : 1))
    const key = weekKey(person, employment, monday)
    const week = weeks.find((w) => w.key === key)
    if (!week) {
      if (current.length) await store.insert({ key, person, employment, legalEntity, week: monday, reasons: current, state: 'open', hrTeam: await hrTeamFor(ctx, legalEntity) })
      continue
    }
    const asked = exceptionsOf(week.reasons)
    const fresh = current.filter((e) => !asked.some((a) => same(a, e)))
    if (week.state === 'open') {
      if (!current.length) await store.transition(week.id, 'clear', { expectedVersion: week.version, data: { reasons: [] } })
      else if (JSON.stringify(current) !== JSON.stringify(asked)) await store.update(week.id, { reasons: current }, { expectedVersion: week.version })
    } else if (week.state !== 'asked' && fresh.length) {
      await store.transition(week.id, 'reopen', { expectedVersion: week.version, data: { reasons: current } })
    }
  }
}

/** Applies a decided week to its changes after the edit window: they count when approved, count for nothing when rejected. Rule breaks stay recorded either way. */
async function apply(ctx: Ctx, week: Week, decision: 'approved' | 'rejected' | 'expired'): Promise<void> {
  const pending = await ctx.db.collection('entries').list({ where: { person: week.person, workday: { gte: week.week, lte: addDays(week.week, 6) }, state: 'pending' }, limit: 200 })
  for (const e of pending) if ((e.employment ?? null) === (week.employment ?? null)) await ctx.db.collection('entries').update(e.id, { state: decision === 'approved' ? 'confirmed' : decision }, { expectedVersion: e.version })
}

type Formats = {
  call(format: string, action: string, input: unknown, options?: { idempotencyKey?: string }): Promise<{ status: 'ok' | 'none'; result?: { id?: string; state?: string } }>
  get(ref: string): Promise<{ target?: unknown; state?: unknown; note?: unknown; decidedBy?: unknown } | null>
}
const formats = (ctx: Ctx) => ctx.formats as unknown as Formats

/** Approvals takes at most this many summary lines. */
const MAX_LINES = 20

const exceptionKey = (kind: string) => `exception_${kind.replace(/-/g, '_')}` as Key
/** The days of a week with an exception of a kind, each once, in order. */
const daysOf = (reasons: unknown, kind: string) => [...new Set(exceptionsOf(reasons).filter((e) => e.kind === kind).map((e) => e.date))].sort()

/** A summary line for Approvals: the label in every language Time speaks, and a value Approvals writes as each reader does. */
type Line = { label: string; labels: Record<string, string>; value: string; format: 'date' | 'number' }

/**
 * The week's exceptions as summary lines: one per kind and day, the day as each reader writes dates. A week with more
 * than Approvals takes gets one line per kind with its number of days instead.
 */
export function exceptionLines(reasons: unknown): Line[] {
  const kinds = EXCEPTION_KINDS.filter((k) => daysOf(reasons, k).length)
  const line = (kind: string, value: string, format: Line['format']): Line => ({ label: strings.for(strings.source)(exceptionKey(kind)), labels: strings.byLanguage(exceptionKey(kind)), value, format })
  const each = kinds.flatMap((k) => daysOf(reasons, k).map((d) => line(k, d, 'date')))
  return each.length <= MAX_LINES ? each : kinds.map((k) => line(k, String(daysOf(reasons, k).length), 'number'))
}

/**
 * approval@1 request whose fallback step asks the manager and escalates to `escalation`, the HR named for the
 * person's legal entity. `request` carries Time's words in every language and the week as a period, so each approver
 * reads it in their own language and date format (as HR Leave, OPEN-226). An Approvals that does not know a field yet
 * refuses it (400): it is asked again without the escalation, then as before, in the subject's language.
 */
async function requestApproval(ctx: Ctx, request: Record<string, unknown>, legacy: Record<string, unknown>, escalation: readonly string[], key: string): ReturnType<Formats['call']> {
  const manager = { mode: 'any', sources: [{ type: 'manager' }] }
  const escalating = escalation.length ? [{ ...manager, escalation: escalation.map((person) => ({ type: 'person', person })) }] : null
  const tries: [Record<string, unknown>, string][] = [
    ...(escalating ? [[{ ...request, fallback: escalating }, key] as [Record<string, unknown>, string]] : []),
    [{ ...request, fallback: [manager] }, escalating ? `${key}:plain` : key],
    ...(escalating ? [[{ ...legacy, fallback: escalating }, `${key}:legacy`] as [Record<string, unknown>, string]] : []),
    [{ ...legacy, fallback: [manager] }, `${key}:legacy-plain`],
  ]
  for (const [input, idempotencyKey] of tries.slice(0, -1)) {
    try {
      return await formats(ctx).call('approval@1', 'request', input, { idempotencyKey })
    } catch (err) {
      if (!(err instanceof OpenBaseError) || err.status !== 400) throw err
    }
  }
  const [input, idempotencyKey] = tries[tries.length - 1]!
  return formats(ctx).call('approval@1', 'request', input, { idempotencyKey })
}

export const APPROVAL_KIND = 'time-week'

/** The week and what a policy step can check about it, named in every language, so approval admins choose them by name (approval@1 describe, OPEN-267 #23). */
export function approvalKinds() {
  return { kinds: [{ kind: APPROVAL_KIND, names: strings.byLanguage('approvalKind') }], attributes: WEEK_ATTRIBUTES.map((key) => ({ key, names: strings.byLanguage(`cond_${key}` as Key), type: 'number' as const })) }
}

/** The request Approvals shows: Time's words in every language, the week, and the exceptions with their days. */
async function askFor(ctx: Ctx, week: Week): Promise<void> {
  const person = await ctx.people.get(week.person)
  const name = person?.name ?? ''
  const sunday = addDays(week.week, 6)
  const lines = exceptionLines(week.reasons)
  const count = (k: string) => exceptionsOf(week.reasons).filter((e) => e.kind === k).length
  const mine = <T extends { employment?: string | null }>(rows: T[]) => rows.filter((r) => (r.employment ?? null) === (week.employment ?? null))
  const [days, entries, timeOff] = await Promise.all([
    ctx.db.collection('days').list({ where: { person: week.person, date: { gte: week.week, lte: sunday } }, limit: 50 }),
    ctx.db.collection('entries').list({ where: { person: week.person, workday: { gte: week.week, lte: sunday } }, limit: 300 }),
    week.employment ? absentOf(ctx, week.employment, week.week, sunday) : Promise.resolve([]),
  ])
  const attributes = weekAttributes(mine(days), mine(entries), timeOff.map((a) => a.date), { lateChanges: count('late-change'), ruleBreaks: count('rule'), freeDays: count('free-day'), absenceDays: count('absence-day') })
  const base = {
    subject: week.person,
    requestedBy: week.person,
    kind: APPROVAL_KIND,
    target: week.id,
    attributes,
    ...(week.employment ? { records: [week.employment] } : {}),
  }
  const titles = Object.fromEntries(Object.entries(strings.byLanguage('approvalTitle', { name })).map(([language, title]) => [language, title.slice(0, 200)]))
  const request = { ...base, title: titles[strings.source] ?? name, titles, period: { from: week.week, to: sunday }, summary: lines }
  // For an Approvals that knows none of this yet: the words in the subject's language, the days written out.
  const t = strings.for(person?.locale ?? null)
  const date = (day: string) => new Intl.DateTimeFormat(t.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
  const legacy = {
    ...base,
    title: `${t('approvalTitle', { name })}: ${date(week.week)} – ${date(sunday)}`.slice(0, 200),
    summary: EXCEPTION_KINDS.filter((k) => count(k)).map((k) => ({ label: t(exceptionKey(k)), value: daysOf(week.reasons, k).map(date).join(', ') })),
  }
  // Without Approvals, or when it refuses this app, the manager or HR decides in Time.
  const none = { status: 'none' as const }
  // A week nobody decides escalates to HR of the person's legal entity where Time names it, never to HR of another company (OPEN-241).
  const hrTeam = (await hrTeamFor(ctx, week.legalEntity)).filter((p) => p !== week.person)
  // Names the week for approval admins each time, without a key: a refusal (Time not yet allowed, an Approvals that does
  // not know `describe` yet) must not be kept. The request goes on either way.
  await quietly(() => formats(ctx).call('approval@1', 'describe', approvalKinds()), none)
  const asked = await quietly(() => requestApproval(ctx, request, legacy, hrTeam, `ask:${week.id}:${week.version}`), none)
  const fresh = await ctx.db.collection('weeks').get(week.id)
  if (!fresh || fresh.state !== 'open') return
  const approval = asked.status === 'ok' ? text(asked.result?.id) : null
  const askedAt = new Date().toISOString()
  const now = await ctx.db.collection('weeks').transition(fresh.id, 'ask', { expectedVersion: fresh.version, data: { approval, askedAt } })
  // A week nobody decides in the legal entity's days expires (§10); asking again moves the timer.
  const expiry = (await settingsFor(ctx, week.person, week.legalEntity ?? null, today(await zoneOfEmployment(ctx, week.employment, week.legalEntity)))).approvalExpiryDays
  if (expiry > 0) await ctx.timers.set({ trigger: 'expireWeek', key: `expire:${week.id}`, at: new Date(Date.parse(askedAt) + expiry * 86_400_000), data: { week: week.id, askedAt } })
  // A policy that needs no approval answers at once.
  const state = asked.result?.state
  if (asked.status === 'ok' && (state === 'approved' || state === 'rejected')) {
    await ctx.db.collection('weeks').transition(now.id, state === 'approved' ? 'approve' : 'reject', { expectedVersion: now.version, data: { decidedAt: new Date().toISOString() } })
  }
}

/**
 * Every morning: weeks with exceptions are asked about once, when the week
 * is over, or at once for a change after the edit window (T10). Without
 * Approvals the week waits for the manager or HR in Time.
 */
export const askApprovals = defineTrigger(app, { on: { schedule: 'daily', at: '06:30' }, as: 'app', description: 'Asks Approvals about the exceptions of each finished week, and at once about changes after the edit window (T10).' }, async (_event, ctx) => {
  const open = await ctx.db.collection('weeks').list({ where: { state: 'open' }, limit: 200 })
  for (const week of open) {
    const late = exceptionsOf(week.reasons).some((e) => e.kind === 'late-change')
    if (late || addDays(week.week, 6) < today(await zoneOfEmployment(ctx, week.employment, week.legalEntity))) await askFor(ctx, week)
  }
})

/** A week still asked when its timer runs expires: the request is withdrawn and its late changes count for nothing (§10). */
export const expireWeek = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Expires a week nobody decided within the legal entity’s days, withdraws its request and tells the person (§10).' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const data = (event.data ?? {}) as { week?: string; askedAt?: string }
  const week = data.week ? await ctx.db.collection('weeks').get(data.week) : null
  // A week decided, or asked again since, keeps its state: only the timer of the current request expires it.
  if (!week || week.state !== 'asked' || week.askedAt !== data.askedAt) return
  if (week.approval) await quietly(() => formats(ctx).call('approval@1', 'withdraw', { approval: week.approval, note: 'expired' }), { status: 'none' as const })
  const now = await ctx.db.collection('weeks').transition(week.id, 'expire', { expectedVersion: week.version, data: { decidedAt: new Date().toISOString(), note: 'expired' } })
  await apply(ctx, now, 'expired')
  await ctx.notify({ to: [week.person], ...notice('weekExpired', { week: week.week }), path: '/', key: `expired:${week.id}:${week.askedAt}`, record: { collection: 'weeks', id: week.id } })
})

async function onDecision(ctx: Ctx, ref: string, decision: 'approved' | 'rejected' | 'withdrawn'): Promise<void> {
  const approval = await formats(ctx).get(ref)
  const target = text(approval?.target)
  if (!target) return
  const week = await ctx.db.collection('weeks').get(target)
  if (!week || week.state !== 'asked' || week.approval !== ref) return
  const name = decision === 'approved' ? 'approve' : decision === 'rejected' ? 'reject' : 'withdraw'
  await ctx.db.collection('weeks').transition(week.id, name, { expectedVersion: week.version, data: { decidedAt: new Date().toISOString(), note: text(approval?.note), ...(name === 'withdraw' ? {} : { decidedBy: text(approval?.decidedBy) }) } })
}

/** A decided week, by Approvals or in Time, applies to its changes after the edit window as the app. */
export const weekDecided = defineTrigger(app, { on: { collection: 'weeks', event: 'transition' }, as: 'app', description: 'Applies an approved or rejected week to its changes after the edit window.' }, async (event, ctx) => {
  if (event.kind !== 'record' || (event.transition !== 'approve' && event.transition !== 'reject')) return
  const week = await ctx.db.collection('weeks').get(event.recordId)
  if (week) await apply(ctx, week, event.transition === 'approve' ? 'approved' : 'rejected')
})

export const weekApproved = defineTrigger(app, { on: { contract: 'approval@1', event: 'approved' }, as: 'app', description: 'Applies an approved week: its late changes count.' }, async (event, ctx) => {
  if (event.kind === 'contract') await onDecision(ctx, event.ref, 'approved')
})

export const weekRejected = defineTrigger(app, { on: { contract: 'approval@1', event: 'rejected' }, as: 'app', description: 'Applies a rejected week: its late changes count for nothing.' }, async (event, ctx) => {
  if (event.kind === 'contract') await onDecision(ctx, event.ref, 'rejected')
})

export const weekWithdrawn = defineTrigger(app, { on: { contract: 'approval@1', event: 'withdrawn' }, as: 'app', description: 'Notes that a week’s approval request was withdrawn; HR decides it in HR Time.' }, async (event, ctx) => {
  if (event.kind === 'contract') await onDecision(ctx, event.ref, 'withdrawn')
})

export const decideWeek = defineAction(
  app,
  {
    title: 'Decide week',
    description:
      'Approves or rejects the exceptions of a person’s week in HR Time, while no Approvals app decides it (T10): the person’s manager or HR. Approved changes after the edit window count; rejected ones count for nothing. Rule breaks stay recorded either way.',
    effect: 'write',
    input: {
      week: f.string({ required: true, maxLength: 60, label: 'Week' }),
      approve: f.boolean({ required: true, label: 'Approve' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    if (ctx.user.app) throw forbidden('People decide weeks')
    const week = await ctx.db.collection('weeks').get(input.week)
    if (!week) throw notFound('Week')
    if (week.person === ctx.user.id) throw forbidden('Nobody approves their own time')
    if (week.state !== 'asked') throw conflict('This week is not waiting for a decision')
    if (week.approval) throw conflict('Approvals decides this week: open it there')
    const note = input.note?.trim() || null
    if (!input.approve && !note) throw invalid('Say why you reject', ['note: required when rejecting'])
    // The transition's `by` lets only the person's manager and HR run it.
    const done = await ctx.db.collection('weeks').transition(week.id, input.approve ? 'approve' : 'reject', { expectedVersion: week.version, data: { decidedBy: ctx.user.id, decidedAt: new Date().toISOString(), note } })
    return { id: done.id, state: done.state }
  },
)
