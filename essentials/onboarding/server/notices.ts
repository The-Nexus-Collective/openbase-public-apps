import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { answerValues, digestFor, digestKey, fillPlaceholders, reminderDue, reminderKey, remindersByRecipient, resolveOne, textFor, type Mail, type Reminded, type Reminders, type Texts } from '../engine'
import { LOCALES } from '../shared/onboarding'
import { strings, type Key } from '../shared/strings'
import { followDetails } from './extras'
import { preparePayrollForms } from './payroll'
import { syncStepEvents } from './step-events'
import { guestAddressOf } from './guest-address'
import { listAll, type Ctx } from './model'
import { keepDigest, keepReminder, sweepReminders } from './reminders'
import { again, countsChanged, hrPeople, openRunsWithSteps, peopleOf, refreshRun, toRunStep, type RunRec, type StepRec } from './runs'
import { companyDay, runDay } from './zones'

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
export function mailIn(mail: Mail, values: Record<string, unknown>, lang: string, answers: Record<string, string> = {}) {
  const isDay = (x: string) => /^\d{4}-\d{2}-\d{2}$/.test(x)
  // Every day a mail names reads as the reader's language writes it, never as 2026-12-26 (OPEN-229).
  const v = Object.fromEntries([...Object.entries(values), ...Object.entries(answers)].map(([k, x]) => [k, typeof x === 'string' ? (isDay(x) ? dayIn(x, lang) : x) : null]))
  return { subject: fillPlaceholders(textFor(mail.subject, lang), v).slice(0, 300), text: fillPlaceholders(textFor(mail.body, lang), v) }
}

/**
 * Where a mail to the new hire goes, and in which language, read in this one place: a guest before the start at the
 * private email kept while they are a guest (Till, 2026-12-05), everyone else at the work email HR Core holds; in the
 * person's language once they have an account or a guest account, before that in English. Only HR (onboarding) and
 * the app read the guest's address.
 */
export async function personAddress(ctx: Ctx, run: { id?: string; person?: string | null; guest?: boolean | null }, values: Record<string, unknown>): Promise<{ address: string | null; lang: string }> {
  const who = run.person ? await ctx.people.get(run.person) : null
  const lang = who?.locale ?? 'en'
  if (run.guest && run.id) return { address: await guestAddressOf(ctx, run.id), lang }
  return { address: typeof values.workEmail === 'string' && values.workEmail ? values.workEmail : null, lang }
}

/**
 * Sends a mail step (§3). The new hire gets a mail at the work email HR Core
 * holds, in their language once they have an account, before that in English.
 * Everyone else named gets it as a notification in their language: the app
 * never learns members' addresses, and notifications reach people without
 * mail (ADR 0063). A person's code sends from their mailbox, the app from a
 * shared mailbox an admin gave it. Answers what went out and what could not.
 */
export async function sendStepMail(ctx: Ctx, step: StepRec, run: { id?: string; legalEntity?: string | null; person?: string | null; guest?: boolean | null; supervisor?: string | null; buddy?: string | null; mentor?: string | null; values?: unknown }): Promise<{ mailed: number; notified: number; problem: string | null }> {
  const mail = step.mail as Mail | null
  if (!mail) return { mailed: 0, notified: 0, problem: 'no-mail' }
  const values = (step.values ?? run.values ?? {}) as Record<string, unknown>
  const people = await peopleOf(ctx, run)
  // A mail may show answers of the run's other steps the sender may read, e.g. `{{laptop.serial}}`.
  const others = (await listAll(ctx, 'steps', { run: step.run })).map(toRunStep)
  const answersIn = (lang: string) => answerValues(others, lang)
  const sender = mail.from ? { from: mail.from } : {}
  let mailed = 0
  let problem: string | null = null
  if (mail.to.some((r) => r.role === 'person')) {
    const { address, lang } = await personAddress(ctx, run, values)
    if (!address) problem = 'no-address'
    else {
      const m = mailIn(mail, values, lang, answersIn(lang))
      try {
        await ctx.mail.send({ ...sender, to: [address], subject: m.subject, text: m.text, idempotencyKey: `step:${step.id}` })
        mailed++
      } catch (err) {
        problem = err instanceof Error && /no_sender|off/.test(String((err as { issues?: unknown }).issues ?? err.message)) ? 'no-sender' : 'failed'
      }
    }
  }
  const recipients = [...new Set(mail.to.filter((r) => r.role !== 'person').flatMap((r) => resolveOne(r, people)))]
  const teams = [...new Set(mail.to.flatMap((r) => (r.role === 'team' ? [r.ref] : [])))]
  let notified = 0
  if (recipients.length || teams.length) {
    const one = (lang: string) => mailIn(mail, values, lang, answersIn(lang))
    const en = one('en')
    const res = await ctx.notify({
      ...(recipients.length ? { to: recipients } : {}),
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

/** Marks a mail step sent and done, or tells HR why it could not go out. */
export async function finishMail(ctx: Ctx, step: StepRec, run: RunRec): Promise<void> {
  const sent = await sendStepMail(ctx, step, run)
  if (sent.problem && !sent.notified) {
    await ctx.notify({
      to: await hrPeople(ctx, run.legalEntity),
      ...texts('mailFailedTitle', (l) => ({ step: textFor(step.name as Texts, l), name: run.name ?? '' }), (`mailFailed_${sent.problem.replace('-', '_')}` as Key)),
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
 * their teams in their language, as one message per person and per team and day, never one per step (OPEN-237). A
 * guest gets theirs by mail. The late counts of open runs follow. Legal steps are reminded until they are done. Each
 * run counts on its person's day. Answers how many messages went out.
 */
export async function remindAll(ctx: Ctx, night?: { run: RunRec; steps: StepRec[] }[]): Promise<number> {
  const today = await companyDay(ctx)
  const runs = night ?? (await openRunsWithSteps(ctx))
  const due: Reminded<Item>[] = []
  const days = new Map<string, string>()
  for (const { run, steps } of runs) {
    const day = await runDay(ctx, run)
    days.set(run.id, day)
    const reminders = (run.reminders ?? undefined) as Reminders | undefined
    for (const step of steps) {
      if (step.state !== 'open' || !step.due) continue
      const kind = reminderDue(toRunStep(step), day, step.remindedOn ?? null, reminders)
      if (kind) due.push({ kind, step: { id: step.id, people: step.people ?? [], teams: step.teams ?? [], name: step.name as Texts, due: step.due, run } })
    }
  }
  const { people, teams } = remindersByRecipient(due)
  let sent = 0
  for (const [person, items] of people) {
    const guestRun = items.find((r) => r.step.run.guest && r.step.run.person === person)?.step.run
    const key = reminderKey(person, today, items.map((r) => r.step.id))
    if (guestRun) {
      if (await mailGuestReminder(ctx, guestRun, items, key)) sent++
      continue
    }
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
  const reminded = new Set(due.map((r) => r.step.id))
  for (const { run, steps } of runs) {
    const day = days.get(run.id)!
    let changed = false
    for (const step of steps) {
      if (!reminded.has(step.id)) continue
      await again(async () => {
        const fresh = await ctx.db.collection('steps').get(step.id)
        if (fresh) await ctx.db.collection('steps').update(fresh.id, { remindedOn: day }, { expectedVersion: fresh.version })
      })
      changed = true
    }
    // Only a run whose counts moved (a step became late overnight) is written again.
    if (changed || countsChanged(run, steps, day)) await refreshRun(ctx, run.id)
  }
  await sweepReminders(ctx)
  return sent
}

/** A guest gets no notifications (ADR 0021): the day's reminders go as one mail to the private email kept while they are a guest. */
async function mailGuestReminder(ctx: Ctx, run: RunRec, items: Reminded<Item>[], key: string): Promise<boolean> {
  const { address, lang } = await personAddress(ctx, run, {})
  if (!address) return false
  const l = (LOCALES as readonly string[]).includes(lang) ? (lang as Lang) : 'en'
  const t = strings.for(l)
  const subject = (items.length === 1 ? reminderLine(l, items[0]!) : t('reminderGroup', { count: items.length })).slice(0, 300)
  const lines = items.length === 1 ? '' : `${items.map((r) => `- ${reminderLine(l, r)}`).join('\n')}\n\n`
  try {
    await ctx.mail.send({ to: [address], subject, text: `${lines}${t('reminderMailBody')}`, idempotencyKey: key })
    return true
  } catch {
    // No shared mailbox: the guest misses this reminder, as members miss mails then; HR hears of it from the mail steps.
    return false
  }
}

export const daily = defineTrigger(app, { on: { schedule: 'daily', at: '07:00' }, as: 'app', description: 'Reminds people of steps due soon or overdue and removes exports older than a day' }, async (_event, ctx) => {
  // The open runs and their steps are read once for the whole night: a call per run outlasts the trigger's time.
  const night = await openRunsWithSteps(ctx)
  await remindAll(ctx, night)
  // HR Core raises no event for every personal detail: the night asks again for detail items still waiting.
  for (const { run, steps } of night) await followDetails(ctx, run, steps)
  await preparePayrollForms(ctx, night.flatMap((n) => n.steps))
  await syncStepEvents(ctx, await openRunsWithSteps(ctx))
  await dropExports(ctx)
})

/** Exports name new hires: each goes for good a day after it was made. Answers how many went. */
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
 * language; a guest before the start gets it by mail at the private email
 * (§12.1). Overdue steps leave it after three months, legal steps never.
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
    const guestRun = [...runs.values()].find((r) => r.guest && r.person === person)
    if (guestRun) {
      if (await mailGuestDigest(ctx, guestRun, { due: d.upcoming.length, overdue: d.overdue.length }, body, day)) sent++
      continue
    }
    const listed = [...d.overdue, ...d.upcoming].map((s) => s.id)
    const key = digestKey(person, day, listed)
    await ctx.notify({ to: [person], ...texts('digestTitle', () => ({ due: d.upcoming.length, overdue: d.overdue.length }), 'digestBody', body), key, path: '/tasks', record: { collection: 'steps', id: (d.overdue[0] ?? d.upcoming[0])!.id } })
    // Only this week's digest stays unread: the earlier ones are withdrawn (OPEN-237).
    await keepDigest(ctx, { key, day, person, team: null, steps: listed })
    sent++
  }
  return sent
}

/** A guest gets no notifications (ADR 0021): their digest goes to the private email kept while they are a guest, in their language. */
async function mailGuestDigest(ctx: Ctx, run: RunRec, counts: { due: number; overdue: number }, body: (l: Lang) => { lines: string }, day: string): Promise<boolean> {
  const { address, lang } = await personAddress(ctx, run, {})
  if (!address) return false
  const l = (LOCALES as readonly string[]).includes(lang) ? (lang as Lang) : 'en'
  const t = strings.for(l)
  try {
    await ctx.mail.send({ to: [address], subject: t('digestTitle', counts).slice(0, 300), text: `${body(l).lines}\n\n${t('reminderMailBody')}`, idempotencyKey: `digest:${run.id}:${day}` })
    return true
  } catch {
    // No shared mailbox: the guest misses this digest, as with their reminders; HR hears of it from the mail steps.
    return false
  }
}

export const digest = defineTrigger(app, { on: { schedule: 'weekly', weekday: 1, at: '07:00' }, as: 'app', description: 'Sends each responsible person their steps of the week' }, async (_event, ctx) => {
  await sendDigests(ctx)
})

