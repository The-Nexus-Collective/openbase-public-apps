import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { digestFor, digestKey, fillPlaceholders, reminderDue, reminderKey, remindersByRecipient, resolveOne, textFor, type Mail, type Reminded, type Reminders, type Texts } from '../engine'
import { LOCALES } from '../shared/offboarding'
import { strings, type Key } from '../shared/strings'
import { listAll, type Ctx } from './model'
import { keepDigest, keepReminder, sweepReminders } from './reminders'
import { again, hrPeople, leaverOf, peopleOf, refreshRun, toRunStep, updateStep, type RunRec, type StepRec } from './runs'
import { companyDay, runDay, type RunPlace } from './zones'

type Lang = (typeof LOCALES)[number]

/** A day as the reader's language writes it. */
export const dayIn = (day: string, lang: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))

/** Title and body of a notification in every platform language; each person gets theirs (notifications.md). */
function texts(key: Key, vars: (lang: Lang) => Record<string, string | number>, bodyKey?: Key, bodyVars?: (lang: Lang) => Record<string, string | number>) {
  const one = (lang: Lang) => ({ title: strings.for(lang)(key, vars(lang)).slice(0, 200), ...(bodyKey ? { body: strings.for(lang)(bodyKey, (bodyVars ?? vars)(lang)).slice(0, 4000) } : {}) })
  const en = one('en')
  return { ...en, translations: Object.fromEntries(LOCALES.filter((l) => l !== 'en').map((l) => [l, one(l)])) }
}

/** The step's mail in one language, placeholders filled from the run's copied values (§3). */
export function mailIn(mail: Mail, values: Record<string, unknown>, lang: string) {
  // Every day a mail names reads as the reader's language writes it, never as 2026-12-26 (OPEN-229).
  const v = Object.fromEntries(Object.entries(values).map(([k, x]) => [k, typeof x === 'string' ? (/^\d{4}-\d{2}-\d{2}$/.test(x) ? dayIn(x, lang) : x) : null]))
  return { subject: fillPlaceholders(textFor(mail.subject, lang), v).slice(0, 300), text: fillPlaceholders(textFor(mail.body, lang), v) }
}

/**
 * Sends a mail step (§3). The leaver gets a mail at the work email HR Core
 * holds, in their language, only once HR released the run to them and until
 * the exit (O19, §15.3); before that the mail waits. Everyone else named gets
 * it as a notification in their language: the app never learns members'
 * addresses, and notifications reach people without mail (ADR 0063). A
 * person's code sends from their mailbox, the app from a shared mailbox an
 * admin gave it. Answers what went out and what could not.
 */
export async function sendStepMail(ctx: Ctx, step: StepRec, run: RunPlace & { person?: string | null; supervisor?: string | null; released?: boolean | null; anchors?: unknown; values?: unknown }): Promise<{ mailed: number; notified: number; problem: string | null }> {
  const mail = step.mail as Mail | null
  if (!mail) return { mailed: 0, notified: 0, problem: 'no-mail' }
  const values = (step.values ?? run.values ?? {}) as Record<string, unknown>
  // HR and triggers read the run; a responsible person who may not see it learns from the step's copied values (stepValuesOf).
  const day = await runDay(ctx, run)
  const fromStep = typeof values.account === 'string' && !(typeof values.exitDate === 'string' && values.exitDate < day) ? values.account : null
  const leaver = run.anchors ? leaverOf(run, day) : fromStep
  // A mail that names the leaver waits whole until HR released the run, so nobody hears of the exit before the person does (O19).
  if (mail.to.some((r) => r.role === 'person') && !leaver) return { mailed: 0, notified: 0, problem: run.released ? 'person-left' : 'not-released' }
  const people = await peopleOf(ctx, run)
  let mailed = 0
  let problem: string | null = null
  if (mail.to.some((r) => r.role === 'person')) {
    const address = typeof values.workEmail === 'string' ? values.workEmail : null
    const lang = leaver ? ((await ctx.people.get(leaver))?.locale ?? 'en') : 'en'
    if (!address) problem = 'no-address'
    else {
      const m = mailIn(mail, values, lang)
      try {
        await ctx.mail.send({ to: [address], subject: m.subject, text: m.text, idempotencyKey: `step:${step.id}` })
        mailed++
      } catch (err) {
        problem = err instanceof Error && /no_sender|off/.test(String((err as { issues?: unknown }).issues ?? err.message)) ? 'no-sender' : 'failed'
      }
    }
  }
  const others = [...new Set(mail.to.filter((r) => r.role !== 'person').flatMap((r) => resolveOne(r, people)))]
  const teams = [...new Set(mail.to.flatMap((r) => (r.role === 'team' ? [r.ref] : [])))]
  let notified = 0
  if (others.length || teams.length) {
    const one = (lang: string) => mailIn(mail, values, lang)
    const en = one('en')
    const res = await ctx.notify({
      ...(others.length ? { to: others } : {}),
      ...(teams.length ? { teams } : {}),
      title: en.subject.slice(0, 200),
      body: en.text.slice(0, 4000),
      translations: Object.fromEntries(LOCALES.filter((l) => l !== 'en').map((l) => [l, { title: one(l).subject.slice(0, 200), body: one(l).text.slice(0, 4000) }])),
      key: `mail:${step.id}`,
      path: `/steps/${step.id}`,
      record: { collection: 'steps', id: step.id },
    })
    notified = res.results.filter((r) => r.outcome === 'queued').length
  }
  return { mailed, notified, problem }
}

/** A notice to HR for offboarding about one run, in each person's language. */
export async function notifyHr(ctx: Ctx, run: RunRec, title: Key, body: Key, key: string): Promise<void> {
  await ctx.notify({ to: await hrPeople(ctx, run.legalEntity), ...texts(title, () => ({ name: run.name ?? '' }), body), key, path: `/runs/${run.id}`, record: { collection: 'runs', id: run.id } })
}

/** Marks a mail step sent and done, or tells HR why it could not go out. */
export async function finishMail(ctx: Ctx, step: StepRec, run: RunRec): Promise<void> {
  const sent = await sendStepMail(ctx, step, run)
  if (sent.problem && !sent.notified) {
    await ctx.notify({
      to: await hrPeople(ctx, run.legalEntity),
      ...texts('mailFailedTitle', (l) => ({ step: textFor(step.name as Texts, l), name: run.name ?? '' }), (`mailFailed_${sent.problem.replace(/-/g, '_')}` as Key)),
      key: `mail-failed:${step.id}:${await runDay(ctx, run)}`,
      path: `/runs/${run.id}`,
      record: { collection: 'runs', id: run.id },
    })
    return
  }
  // Steps finished at the same moment may each send this mail (the idempotency key sends it once): read the step
  // again on a conflict; one marks it done.
  await again(async () => {
    const fresh = await ctx.db.collection('steps').get(step.id)
    if (fresh?.state === 'open') await ctx.db.collection('steps').update(fresh.id, { state: 'done', doneAt: new Date().toISOString(), sentAt: new Date().toISOString(), doneBy: null }, { expectedVersion: fresh.version })
  })
}

/** A mail step "on due date": its timer fired (§3). */
export const mailTimer = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Sends a mail step on its due date' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const { step: id } = (event.data ?? {}) as { step?: string }
  const step = id ? await ctx.db.collection('steps').get(id) : null
  if (!step || step.state !== 'open') return
  const run = await ctx.db.collection('runs').get(step.run)
  if (!run || run.state !== 'open') return
  await finishMail(ctx, step, run)
})

/** A notification's title and body in every platform language, from one function of the language. */
function inLanguages(one: (lang: Lang) => { title: string; body?: string }) {
  const cut = (x: { title: string; body?: string }) => ({ title: x.title.slice(0, 200), ...(x.body ? { body: x.body.slice(0, 4000) } : {}) })
  return { ...cut(one('en')), translations: Object.fromEntries(LOCALES.filter((l) => l !== 'en').map((l) => [l, cut(one(l))])) }
}

type Item = { id: string; people: string[]; teams: string[]; name: Texts; due: string; run: RunRec }

/** One line of a reminder: the step, whose it is and its deadline, as the reader's language writes it. */
const reminderLine = (l: Lang, r: Reminded<Item>) =>
  strings.for(l)(r.kind === 'before' ? 'reminderBefore' : 'reminderOverdue', { step: textFor(r.step.name, l), name: r.step.run.name ?? '', date: dayIn(r.step.due, l) })

/** A day's reminder to one person or team: a single step by itself, several as one message listing them (OPEN-237). */
function reminderText(items: Reminded<Item>[]) {
  if (items.length === 1) return inLanguages((l) => ({ title: reminderLine(l, items[0]!) }))
  return inLanguages((l) => ({ title: strings.for(l)('reminderGroup', { count: items.length }), body: items.map((r) => `- ${reminderLine(l, r)}`).join('\n') }))
}

/**
 * Every morning (O14): the open steps due soon or overdue, at most once a week each, to the people responsible and
 * their teams in their language, as one message per person and per team and day, never one per step (OPEN-237).
 * Legal steps are reminded until they are done. Each run counts on its person's day. Answers how many messages went
 * out.
 */
export async function remindAll(ctx: Ctx): Promise<number> {
  const today = await companyDay(ctx)
  const runs = await listAll(ctx, 'runs', { state: 'open' })
  const due: Reminded<Item>[] = []
  const days = new Map<string, string>()
  for (const run of runs) {
    const day = await runDay(ctx, run)
    days.set(run.id, day)
    const reminders = (run.reminders ?? undefined) as Reminders | undefined
    for (const step of await listAll(ctx, 'steps', { run: run.id, state: 'open' })) {
      if (!step.due) continue
      const kind = reminderDue(toRunStep(step), day, step.remindedOn ?? null, reminders)
      if (kind) due.push({ kind, step: { id: step.id, people: step.people ?? [], teams: step.teams ?? [], name: step.name as Texts, due: step.due, run } })
    }
  }
  const { people, teams } = remindersByRecipient(due)
  let sent = 0
  for (const [person, items] of people) {
    const key = reminderKey(person, today, items.map((r) => r.step.id))
    await ctx.notify({ to: [person], ...reminderText(items), key, group: 'reminders', path: items.length === 1 ? `/steps/${items[0]!.step.id}` : '/tasks', record: { collection: 'steps', id: items[0]!.step.id } })
    await keepReminder(ctx, { key, day: today, person, team: null, steps: items.map((r) => r.step.id) })
    sent++
  }
  for (const [team, items] of teams) {
    const key = reminderKey(`team:${team}`, today, items.map((r) => r.step.id))
    await ctx.notify({ teams: [team], ...reminderText(items), key, group: 'reminders', path: items.length === 1 ? `/steps/${items[0]!.step.id}` : '/tasks', record: { collection: 'steps', id: items[0]!.step.id } })
    await keepReminder(ctx, { key, day: today, person: null, team, steps: items.map((r) => r.step.id) })
    sent++
  }
  for (const r of due) await updateStep(ctx, r.step.id, () => ({ remindedOn: days.get(r.step.run.id)! }))
  for (const run of runs) await refreshRun(ctx, run.id)
  await sweepReminders(ctx)
  return sent
}

export const daily = defineTrigger(app, { on: { schedule: 'daily', at: '07:00' }, as: 'app', description: 'Reminds people of steps due soon or overdue and removes exports older than a day' }, async (_event, ctx) => {
  await remindAll(ctx)
  await dropExports(ctx)
})

/** Exports name leavers: each goes for good a day after it was made. Answers how many went. */
export async function dropExports(ctx: Ctx, now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - 86_400_000).toISOString()
  const old = (await listAll(ctx, 'exports')).filter((e) => e.createdAt < before)
  for (const e of old) {
    await ctx.db.collection('exports').delete(e.id)
    await ctx.db.collection('exports').purge(e.id)
  }
  return old.length
}

/**
 * The Monday digest (§6, O14): each responsible person's open steps due this
 * week and those overdue, overdue alone too, as one notification in their
 * language. Overdue steps leave it after three months, legal steps never.
 */
export async function sendDigests(ctx: Ctx): Promise<number> {
  // One digest per person, over many people's runs: it counts on the company's day.
  const day = await companyDay(ctx)
  const runs = new Map((await listAll(ctx, 'runs', { state: 'open' })).map((r) => [r.id, r]))
  const byPerson = new Map<string, StepRec[]>()
  for (const step of await listAll(ctx, 'steps', { state: 'open' })) {
    if (!runs.has(step.run)) continue
    for (const p of step.people ?? []) byPerson.set(p, [...(byPerson.get(p) ?? []), step])
  }
  let sent = 0
  for (const [person, steps] of byPerson) {
    const d = digestFor(steps.map((s) => ({ ...toRunStep(s), id: s.id, run: s.run, name: s.name })), day)
    if (!d.upcoming.length && !d.overdue.length) continue
    const line = (l: Lang, s: (typeof d.upcoming)[number]) => `${textFor(s.name as Texts, l)} · ${runs.get(s.run)?.name ?? ''} · ${s.due ? dayIn(s.due, l) : ''}`
    const body = (l: Lang) => ({
      lines: [
        ...(d.overdue.length ? [strings.for(l)('digestOverdue'), ...d.overdue.map((s) => `- ${line(l, s)}`)] : []),
        ...(d.upcoming.length ? [strings.for(l)('digestUpcoming'), ...d.upcoming.map((s) => `- ${line(l, s)}`)] : []),
      ].join('\n'),
    })
    const listed = [...d.overdue, ...d.upcoming].map((s) => s.id)
    const key = digestKey(person, day, listed)
    await ctx.notify({ to: [person], ...texts('digestTitle', () => ({ due: d.upcoming.length, overdue: d.overdue.length }), 'digestBody', body), key, path: '/tasks', record: { collection: 'steps', id: (d.overdue[0] ?? d.upcoming[0])!.id } })
    // Only this week's digest stays unread: the earlier ones are withdrawn (OPEN-237).
    await keepDigest(ctx, { key, day, person, team: null, steps: listed })
    sent++
  }
  return sent
}

export const digest = defineTrigger(app, { on: { schedule: 'weekly', weekday: 1, at: '07:00' }, as: 'app', description: 'Sends each responsible person their steps of the week' }, async (_event, ctx) => {
  await sendDigests(ctx)
})

