import { APP_ACTOR_ID, OpenBaseError } from '@openbase/app-sdk'
import {
  DEFAULT_REMINDERS,
  addDays,
  copyTemplate,
  dueDate,
  moveDeadlines,
  pickTemplate,
  progress,
  resolveResponsible,
  type Anchors,
  type Answers,
  type Deadline,
  type Item,
  type Mail,
  type Reminders,
  type Responsible,
  type RunFacts,
  type RunPeople,
  type RunStep,
  type Texts,
} from '../engine'
import { onboardingPackFor } from '../rules/registry'
import { atLocalTime } from '../shared/day'
import { copyDocuments, followDetails } from './extras'
import { eraseGuestAddress } from './guest-address'
import { hireOf, isGuest, leaversAmong, type Hire } from './hr'
import { hireFacts, notApplying, signDocumentOf, stepByCode, withDetails } from './packs'
import { forbidden, isHr, isPerson, listAll, notFound, type Ctx, type Rec } from './model'
import { sweepReminders } from './reminders'
import { hrPeople } from './scopes'
import { loadSetup } from './setup'
import { forgetMiss } from './start'
import { runDay, zoneOfRun, zonesOf } from './zones'

export type RunRec = Rec<'runs'>
export type StepRec = Rec<'steps'>

export const toRunStep = (r: StepRec): RunStep => ({
  key: r.key,
  step: r.step ?? '',
  kind: r.kind,
  name: (r.name ?? {}) as Texts,
  items: (r.items ?? []) as Item[],
  ...(r.mail ? { mail: r.mail as Mail } : {}),
  ...(r.legal ? { legal: r.legal } : {}),
  responsible: (r.responsible ?? []) as Responsible[],
  deadline: (r.deadline ?? { anchor: 'start', offset: 0, unit: 'days' }) as Deadline,
  ...(Array.isArray(r.after) && r.after.length ? { after: r.after as string[] } : {}),
  ...(r.blocks ? { blocks: true } : {}),
  due: r.due ?? null,
  state: r.state,
  ...(r.answers ? { answers: r.answers as Answers } : {}),
  reason: r.reason ?? null,
})

export { hrPeople }

/** Who the run's relative roles stand for now. */
export async function peopleOf(ctx: Ctx, run: RunRoles, hr?: string[]): Promise<RunPeople> {
  const groups = await listAll(ctx, 'groups')
  // A member who left stays on the group as HR typed it; HR Core says who left, so their steps go to the others or HR.
  const gone = await leaversAmong(ctx, groups.flatMap((g) => g.members ?? []))
  return {
    person: run.person ?? null,
    manager: run.supervisor ?? null,
    dottedLineManager: run.dottedLineManager ?? null,
    // HR of the run's legal entity (OPEN-242).
    hr: hr ?? (await hrPeople(ctx, run.legalEntity)),
    extra: { buddy: run.buddy ? [run.buddy] : [], mentor: run.mentor ? [run.mentor] : [] },
    groups: Object.fromEntries(groups.map((g) => [g.id, g.members ?? []])),
    gone,
  }
}

/** The people who see a whole run besides HR: the new hire, the manager, buddy and mentor (O6, O19). */
type RunRoles = { legalEntity?: string | null; person?: string | null; supervisor?: string | null; buddy?: string | null; mentor?: string | null; dottedLineManager?: string | null }

export const readersOf = (run: RunRoles) => [...new Set([run.person, run.supervisor, run.buddy, run.mentor].filter((p): p is string => !!p))]

/** Who sees every step of a run besides HR and the people a step names: the manager, buddy and mentor, never the new hire (HR's own steps stay HR's). */
export const stepReadersOf = (run: RunRoles & { readers?: string[] | null }) => (run.readers ?? []).filter((p) => p !== run.person)

/** The location's days off kept on the run (HR Core's `personDays`), for deadlines in working days. */
export const holidaysOf = (run: { holidays?: unknown }): Set<string> => new Set(Array.isArray(run.holidays) ? run.holidays.filter((d): d is string => typeof d === 'string') : [])

export async function stepsOf(ctx: Ctx, run: string): Promise<StepRec[]> {
  return (await listAll(ctx, 'steps', { run })).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
}

/**
 * Changes a run from its latest version: triggers of one run (a step done, HR
 * Core's change, the night) may meet, and the version check refuses the later
 * write; it reads the run again and tries once more, up to three times. A run
 * closed or cancelled meanwhile is final and stays as it is.
 */
export async function updateRun(ctx: Ctx, id: string, change: (run: RunRec) => Record<string, unknown> | null): Promise<RunRec | null> {
  for (let attempt = 0; ; attempt++) {
    const run = await ctx.db.collection('runs').get(id)
    if (!run) return null
    if (run.state !== 'open') return run
    const data = change(run)
    if (!data) return run
    try {
      return await ctx.db.collection('runs').update(run.id, data as never, { expectedVersion: run.version })
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.status === 409) || attempt >= 2) throw err
    }
  }
}

/** Counts on the run for lists and the person's progress (§8); closes it once every step is done or skipped. */
export async function refreshRun(ctx: Ctx, runId: string): Promise<RunRec | null> {
  for (let attempt = 0; ; attempt++) {
    // The run first, then its steps, written at the run's version: a refresh that counted steps another change has
    // moved since meets a conflict and counts again, so the last count written is of the steps as they are.
    const run = await ctx.db.collection('runs').get(runId)
    if (!run) return null
    if (run.state !== 'open') return run
    const p = progress((await stepsOf(ctx, runId)).map(toRunStep), await runDay(ctx, run))
    let updated = run
    if (run.total !== p.total || run.finished !== p.done + p.skipped || run.late !== p.late) {
      try {
        updated = await ctx.db.collection('runs').update(run.id, { total: p.total, finished: p.done + p.skipped, late: p.late }, { expectedVersion: run.version })
      } catch (err) {
        if (!(err instanceof OpenBaseError && err.status === 409) || attempt >= 5) throw err
        continue
      }
    }
    if (p.total > 0 && p.open === 0) {
      // Steps finished at the same moment each try to close the run; one closes it.
      return (await endRun(ctx, updated, 'close', { closedBy: isPerson(ctx) ? ctx.user.id : null, reason: null })) ?? ctx.db.collection('runs').get(runId)
    }
    return updated
  }
}

/**
 * The open runs with all their steps, read in a few calls (50 runs per list) rather than one per run: the night
 * goes through every open run of the workspace, and a call per run outlasts its time.
 */
export async function openRunsWithSteps(ctx: Ctx): Promise<{ run: RunRec; steps: StepRec[] }[]> {
  const runs = await listAll(ctx, 'runs', { state: 'open' })
  const byRun = new Map<string, StepRec[]>(runs.map((r) => [r.id, []]))
  for (let i = 0; i < runs.length; i += 50) {
    for (const s of await listAll(ctx, 'steps', { run: { in: runs.slice(i, i + 50).map((r) => r.id) } })) byRun.get(s.run)?.push(s)
  }
  return runs.map((run) => ({ run, steps: (byRun.get(run.id) ?? []).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)) }))
}

/** Whether the counts kept on a run are no longer those of its steps on `day`, or every step is finished: then `refreshRun` writes or closes. */
export function countsChanged(run: RunRec, steps: StepRec[], day: string): boolean {
  const p = progress(steps.map(toRunStep), day)
  return run.total !== p.total || run.finished !== p.done + p.skipped || run.late !== p.late || (p.total > 0 && p.open === 0)
}

/** Does `work` again on a version conflict, up to three times: triggers of one run (steps done at once) may meet. */
export async function again<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work()
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.status === 409) || attempt >= 2) throw err
    }
  }
}

/**
 * Ends the access a run gave before it closes (O5): the guest, the buddy and mentor no longer see it, the people and
 * teams responsible for its steps no longer see those steps. The new hire as a member keeps their run and the steps
 * they did; the manager keeps their report's run. HR sees everything as before. Answers the run as it is now.
 */
export async function endAccess(ctx: Ctx, run: RunRec): Promise<RunRec> {
  await eraseGuestAddress(ctx, run.id)
  const guest = Boolean(run.guest) || (await isGuest(ctx, run.person))
  const keep = { person: guest ? null : (run.person ?? null), supervisor: run.supervisor ?? null }
  const readers = readersOf(keep)
  const stepReaders = stepReadersOf({ ...keep, readers })
  for (const { id } of await stepsOf(ctx, run.id)) {
    await again(async () => {
      const s = await ctx.db.collection('steps').get(id)
      if (!s) return
      const people = (s.people ?? []).filter((p) => p === keep.person)
      if (JSON.stringify([s.people ?? [], s.teams ?? [], s.readers ?? []]) === JSON.stringify([people, [], stepReaders])) return
      await ctx.db.collection('steps').update(s.id, { people, teams: [], readers: stepReaders }, { expectedVersion: s.version })
    })
  }
  return (await updateRun(ctx, run.id, (fresh) => (JSON.stringify(fresh.readers ?? []) === JSON.stringify(readers) ? null : { readers }))) ?? run
}

/**
 * Closes or cancels a run: final, so it never changes again; its mail timers stop and its access ends first. A step's
 * trigger may be counting the run at that moment: it reads the run again on a conflict. Answers null when the run
 * was no longer open, closed by another trigger or by HR.
 */
export async function endRun(ctx: Ctx, run: RunRec, transition: 'close' | 'cancel', data: { closedBy: string | null; reason: string | null }): Promise<RunRec | null> {
  const steps = await stepsOf(ctx, run.id)
  for (const s of steps) {
    await ctx.timers.cancel({ trigger: 'mailTimer', key: `mail:${s.id}` })
    if (s.kind === 'welcome') await ctx.timers.cancel({ trigger: 'welcomeTimer', key: `welcome:${s.id}` })
  }
  const ended = await again(async () => {
    const fresh = await ctx.db.collection('runs').get(run.id)
    if (!fresh || fresh.state !== 'open') return null
    const ready = await endAccess(ctx, fresh)
    return ctx.db.collection('runs').transition(ready.id, transition, { expectedVersion: ready.version, data: { closedAt: new Date().toISOString(), ...data } })
  })
  // The run's reminders end with it (OPEN-237); should taking them back fail, the night's sweep does it.
  if (ended) await sweepReminders(ctx, steps.map((s) => s.id)).catch(() => 0)
  return ended
}

/** Writes one copied step of a run with the people its roles stand for. */
export async function writeStep(ctx: Ctx, run: RunRec, step: RunStep, position: number, people: RunPeople, own = false): Promise<StepRec> {
  const who = resolveResponsible(step.responsible, people)
  const made = await ctx.db.collection('steps').insert({
    run: run.id,
    key: step.key,
    step: step.step,
    position,
    kind: step.kind as StepRec['kind'],
    name: step.name,
    items: step.items,
    mail: step.mail ?? null,
    legal: step.legal ?? null,
    responsible: step.responsible,
    people: who.people,
    teams: who.teams,
    readers: stepReadersOf(run),
    deadline: step.deadline,
    due: step.due,
    after: step.after ?? [],
    blocks: step.blocks ?? false,
    state: step.state,
    answers: step.answers ?? {},
    values: run.values ?? {},
    reason: step.reason ?? null,
    own,
  })
  await copyDocuments(ctx, made)
  await scheduleMail(ctx, made)
  return made
}

/** A mail sent "on due date" waits for a timer on that day at the person's 08:00 (§3); a day in the past sends at once. */
export async function scheduleMail(ctx: Ctx, step: StepRec): Promise<void> {
  const mail = step.mail as Mail | null
  const key = `mail:${step.id}`
  if (!mail || mail.mode !== 'onDue' || step.state !== 'open' || !step.due) {
    await ctx.timers.cancel({ trigger: 'mailTimer', key })
    return
  }
  const run = await ctx.db.collection('runs').get(step.run)
  const zone = zoneOfRun(await zonesOf(ctx), run ?? {})
  await ctx.timers.set({ trigger: 'mailTimer', key, at: atLocalTime(step.due, '08:00', zone), data: { step: step.id } })
}

/**
 * Starts a run for an employment (O8): the template HR names or the first whose
 * rules match (O7), its steps copied (O9). Nothing when the employment already
 * has an open run, HR Core does not give it, or no template fits.
 */
export async function startRun(ctx: Ctx, employment: string, templateId: string | null): Promise<RunRec | null> {
  const started = await tryStartRun(ctx, employment, templateId)
  return 'run' in started ? started.run : null
}

/**
 * Why no run started: `unread`, HR Core did not give the employment, the person or the legal entity (its country
 * picks the template and the legal steps), so nothing is guessed; `noTemplate`, no template's rules fit and HR named
 * none; `past`, the app starting on its own found the agreed start further in the past than the pack allows
 * (OPEN-246): staff taken over, not a new hire, so nothing starts and nobody is told. The name is the person's where
 * HR Core gave it.
 */
export type Started = { run: RunRec } | { problem: 'unread' | 'noTemplate' | 'past'; name: string | null; employee: string | null; legalEntity?: string | null }

/**
 * Whether the agreed start lies further before today (the `hired` anchor, in the person's zone) than the country's
 * pack allows for an onboarding the app starts on its own (OPEN-246). A country that could not be read counts with
 * the neutral pack's days.
 */
export function startedLongAgo(hire: Pick<Hire, 'anchors' | 'facts'>): boolean {
  const { start, hired } = hire.anchors
  if (!start || !hired) return false
  return start < addDays(hired, -onboardingPackFor(hire.facts.country).pastStartDays(hired))
}

/** `startRun`, answering why no run started (OPEN-224): a trigger tries again or tells HR, it never ends silently. */
export async function tryStartRun(ctx: Ctx, employment: string, templateId: string | null, o: { auto?: boolean } = {}): Promise<Started> {
  const [open] = await ctx.db.collection('runs').list({ where: { employment, state: 'open' }, limit: 1 })
  if (open) return { run: open }
  const hire = await hireOf(ctx, employment, null)
  if (!hire) return { problem: 'unread', name: null, employee: null }
  const name = hire.employee.name || null
  const employee = hire.employee.ref
  const legalEntity = hire.employment.legalEntity
  if (o.auto && startedLongAgo(hire)) return { problem: 'past', name, employee, legalEntity }
  // HR naming a template decides the steps; without one, a country that could not be read picks none.
  if (!templateId && hire.unread) return { problem: 'unread', name, employee, legalEntity }
  const setup = await loadSetup(ctx)
  const template = templateId ? setup.templates.find((t) => t.id === templateId && !t.archived) : pickTemplate(setup.templates, hire.facts)
  if (!template) return { problem: 'noTemplate', name, employee, legalEntity }
  const reminders: Reminders = template.reminders ?? DEFAULT_REMINDERS
  const base = {
    person: hire.employee.account,
    employee: hire.employee.ref,
    employment: hire.employment.ref,
    legalEntity: hire.employment.legalEntity,
    country: hire.facts.country ?? null,
    name: hire.employee.name.slice(0, 300),
    template: template.id,
    templateRevision: template.revision,
    anchors: hire.anchors,
    reminders,
    facts: hire.facts,
    values: hire.values,
    supervisor: hire.manager,
    buddy: null,
    mentor: null,
    holidays: hire.holidays,
  }
  const run = await ctx.db.collection('runs').insert({ ...base, readers: readersOf(base), state: 'open', total: 0, finished: 0, late: 0 })
  await forgetMiss(ctx, { employment })
  const people = await peopleOf(ctx, { ...run, dottedLineManager: hire.dottedLineManager })
  // A legal step whose condition the hire's facts rule out is kept as skipped with the reason (O10).
  const pack = onboardingPackFor(hire.facts.country)
  const { facts, details } = await hireFacts(ctx, hire.employment)
  const steps = copyTemplate(template, setup.library, hire.anchors, new Set(hire.holidays)).map((step): RunStep => {
    const def = step.legal ? stepByCode.get(step.legal) : undefined
    // A fixed-term contract needs paper and a handwritten signature (§ 14 (4) TzBfG, art. 29 § 2 KP): never e-signed (OPEN-245).
    if (step.kind === 'sign' && facts.fixedTerm && signDocumentOf(step.items) === 'contract') return { ...step, state: 'skipped', reason: 'paper-form' }
    const reason = def ? notApplying(def, facts, pack) : null
    return reason ? { ...step, state: 'skipped', reason } : withDetails(step, details)
  })
  for (const [i, step] of steps.entries()) await writeStep(ctx, run, step, i, people)
  await followDetails(ctx, run)
  return { run: (await refreshRun(ctx, run.id)) ?? run }
}

/**
 * Brings an open run in line after HR Core changed the employment or the person
 * (O8): a moved start moves open deadlines, a new manager takes over the steps
 * the manager role gives, an account found makes the person responsible for
 * their own steps. Done and skipped steps never change.
 */
export async function syncRun(ctx: Ctx, run: RunRec): Promise<void> {
  if (run.state !== 'open') return
  const hired = (run.anchors as Anchors | null)?.hired
  const hire = await hireOf(ctx, run.employment, typeof hired === 'string' ? hired : null)
  if (!hire) return
  const anchors = hire.anchors
  // A guest invited before the start stays the person until HR Core names their account (O3); then the account,
  // which Turn into employee makes of the same guest.
  const person = hire.employee.account ?? run.person ?? null
  const next = { person, guest: await isGuest(ctx, person), supervisor: hire.manager, anchors, facts: hire.facts as RunFacts, values: hire.values, name: hire.employee.name.slice(0, 300), holidays: hire.holidays }
  const updated = await updateRun(ctx, run.id, (fresh) => ({ ...next, readers: readersOf({ ...fresh, ...next }) }))
  if (!updated) return
  // The copy of the private email lives only while the person is a guest (Till, 2026-12-05).
  if (run.guest && !updated.guest) await eraseGuestAddress(ctx, run.id)
  const people = await peopleOf(ctx, { ...updated, dottedLineManager: hire.dottedLineManager })
  const steps = await stepsOf(ctx, run.id)
  const moved = new Map(moveDeadlines(steps.map(toRunStep), anchors, new Set(hire.holidays)).map((m) => [m.key, m.to]))
  for (const s of steps) {
    if (s.state !== 'open') continue
    const who = resolveResponsible((s.responsible ?? []) as Responsible[], people)
    const due = moved.has(s.key) ? (moved.get(s.key) ?? null) : s.due
    const change = { due, people: who.people, teams: who.teams, readers: stepReadersOf(updated), values: hire.values }
    const same = due === s.due && JSON.stringify([s.people, s.teams, s.readers, s.values]) === JSON.stringify([change.people, change.teams, change.readers, change.values])
    if (same) continue
    const saved = await ctx.db.collection('steps').update(s.id, change, { expectedVersion: s.version })
    if (due !== s.due) await scheduleMail(ctx, saved)
  }
  await refreshRun(ctx, run.id)
}

/** Who may change a step: HR, and the people it names, directly or through a team. */
export async function mayWork(ctx: Ctx, step: StepRec): Promise<boolean> {
  if (await isHr(ctx)) return true
  if (!isPerson(ctx)) return false
  if ((step.people ?? []).includes(ctx.user.id)) return true
  const me = await ctx.access.me()
  return (step.teams ?? []).some((t) => (me.teams ?? []).includes(t))
}

/** The step and, when the caller may read it, its run: a responsible person works on a step without seeing the whole run (O5). */
export async function requireStep(ctx: Ctx, id: string): Promise<{ step: StepRec; run: RunRec | null }> {
  const step = await ctx.db.collection('steps').get(id)
  if (!step) throw notFound('Step')
  return { step, run: await ctx.db.collection('runs').get(step.run) }
}

export async function requireWork(ctx: Ctx, step: StepRec): Promise<void> {
  if (!(await mayWork(ctx, step))) throw forbidden('Only the people responsible for this step and HR (onboarding) change it')
}

/** Whether the app itself acts (a trigger or schedule). */
export const asApp = (ctx: Ctx) => ctx.user.id === APP_ACTOR_ID

export type { Hire }
