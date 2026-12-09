import { APP_ACTOR_ID, OpenBaseError } from '@openbase/app-sdk'
import {
  DEFAULT_REMINDERS,
  copyTemplate,
  moveDeadlines,
  pickTemplate,
  progress,
  resolveOne,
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
import { employmentOf, exitOf, leaversAmong, type Exit } from './hr'
import { forbidden, isHr, isPerson, listAll, notFound, type Ctx, type Rec } from './model'
import { notifyHr } from './notices'
import { sweepReminders } from './reminders'
import { hrPeople } from './scopes'
import { loadSetup } from './setup'
import { offboardingPackFor } from '../rules/registry'
import { atLocalTime } from '../shared/day'
import { exitFacts, notApplying, stepByCode } from './packs'
import { forgetMiss } from './start'
import { employmentDay, runDay, zoneOfRun, zonesOf, type RunPlace } from './zones'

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
  deadline: (r.deadline ?? { anchor: 'exit', offset: 0, unit: 'days' }) as Deadline,
  ...(Array.isArray(r.after) && r.after.length ? { after: r.after as string[] } : {}),
  ...(r.blocks ? { blocks: true } : {}),
  due: r.due ?? null,
  state: r.state,
  ...(r.answers ? { answers: r.answers as Answers } : {}),
  reason: r.reason ?? null,
})

export { hrPeople }

type RunRoles = RunPlace & { person?: string | null; supervisor?: string | null; released?: boolean | null; anchors?: unknown }

/**
 * The leaver as their run sees them on `day`, their own (O19): nobody until HR
 * released the run, and nobody after the exit, when their access ends and
 * notices to them stop (§15.3). Their steps fall to HR meanwhile, so none is
 * left without someone.
 */
export function leaverOf(run: RunRoles, day: string): string | null {
  if (!run.released || !run.person) return null
  const exit = (run.anchors as Anchors | null)?.exit
  return typeof exit === 'string' && exit < day ? null : run.person
}

/** Who the run's relative roles stand for now. */
export async function peopleOf(ctx: Ctx, run: RunRoles & { dottedLineManager?: string | null }, hr?: string[]): Promise<RunPeople> {
  const groups = await listAll(ctx, 'groups')
  // People who left stay in a group until HR edits it; a step never goes to them, and a group of only leavers goes to HR.
  const gone = await leaversAmong(ctx, groups.flatMap((g) => g.members ?? []))
  return {
    person: leaverOf(run, await runDay(ctx, run)),
    manager: run.supervisor ?? null,
    dottedLineManager: run.dottedLineManager ?? null,
    // HR of the run's legal entity (OPEN-242).
    hr: hr ?? (await hrPeople(ctx, run.legalEntity)),
    groups: Object.fromEntries(groups.map((g) => [g.id, g.members ?? []])),
    gone,
  }
}

/** Who sees a whole run besides HR: only the leaver, once HR released it (O19). Managers see the steps that name them. */
export const readersOf = (run: RunRoles) => (run.released && run.person ? [run.person] : [])

/** Who reads a step without being responsible for it: the people its mail goes to, so their notification may name the step. */
export function stepReadersOf(mail: Mail | null | undefined, people: RunPeople): string[] {
  return [...new Set((mail?.to ?? []).filter((r) => r.role !== 'team').flatMap((r) => resolveOne(r, people)))]
}

/**
 * What a step shows of the person (O5), plus `account`: the leaver's account while they take part (released, before
 * the exit on `day`), else null. A responsible person who may not read the run learns from it whether a mail to the leaver may go.
 */
export const stepValuesOf = (run: RunRoles & { values?: unknown }, day: string, values?: Record<string, string | null>): Record<string, string | null> => ({ ...(values ?? ((run.values ?? {}) as Record<string, string | null>)), account: leaverOf(run, day) })

/** The anchors of a run: HR Core's exit and last working day, and the notice day HR recorded on the run. */
/** The run's anchors: HR Core's exit, last working day and notice received (OPEN-233); the notice day HR recorded on the run wins. */
export const anchorsOf = (exit: Pick<Exit, 'anchors'>, run: { noticeOn?: string | null; anchors?: unknown }): Anchors => ({
  ...exit.anchors,
  // HR Core's notice day reaches the app only through HR (adoptNotice); a sync as the app keeps the one taken over.
  notice: run.noticeOn ?? exit.anchors.notice ?? (run.anchors as Anchors | null | undefined)?.notice ?? null,
})

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * HR Core's notice-received day (`employment@1.noticeReceivedOn`) is one of its sensitive exit fields, shared with HR
 * for exits but never with an app reading as itself (OPEN-233): a run started by HR Core's event never sees it. So the
 * run takes it over when HR opens the run or the list, read as that person; its deadlines from the notice follow. A
 * day HR recorded on the run (`setNotice`, the dismissal) wins and is never replaced.
 */
export async function adoptNotice(ctx: Ctx, run: RunRec): Promise<RunRec> {
  if (run.state !== 'open' || run.noticeOn || !isPerson(ctx) || !(await isHr(ctx))) return run
  const day = (await employmentOf(ctx, run.employment))?.noticeReceivedOn ?? null
  if (!day || !DAY.test(day) || (run.anchors as Anchors | null)?.notice === day) return run
  const updated = await updateRun(ctx, run.id, (fresh) => (fresh.noticeOn ? null : { anchors: { ...((fresh.anchors ?? {}) as Anchors), notice: day } }))
  if (!updated) return run
  await resyncSteps(ctx, updated)
  return (await ctx.db.collection('runs').get(run.id)) ?? updated
}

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

/** Counts on the run for lists (§8); closes it once every step is done or skipped. */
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
      // Steps finished at the same moment each try to close the run: read it again on a conflict; one closes it.
      return (await endRun(ctx, runId, 'close', { closedAt: new Date().toISOString(), closedBy: isPerson(ctx) ? ctx.user.id : null, reason: null })) ?? ctx.db.collection('runs').get(runId)
    }
    return updated
  }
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
 * Closes or cancels an open run, reading it again on a version conflict: a step's trigger may be counting the run
 * at that moment. Answers null when the run is no longer open.
 */
export async function endRun(ctx: Ctx, runId: string, to: 'close' | 'cancel', data: { closedAt: string; closedBy: string | null; reason: string | null }): Promise<RunRec | null> {
  const ended = await again(async () => {
    const fresh = await ctx.db.collection('runs').get(runId)
    if (!fresh || fresh.state !== 'open') return null
    return ctx.db.collection('runs').transition(fresh.id, to, { expectedVersion: fresh.version, data })
  })
  // The run's reminders end with it (OPEN-237); should taking them back fail, the night's sweep does it.
  if (ended) await sweepReminders(ctx, (await stepsOf(ctx, runId)).map((s) => s.id)).catch(() => 0)
  return ended
}

/**
 * Changes a step from its latest version, reading it again on a conflict: triggers of one run and the people working
 * on it may meet. Answers null when the step is gone.
 */
export async function updateStep(ctx: Ctx, id: string, change: (step: StepRec) => Record<string, unknown> | null): Promise<StepRec | null> {
  return again(async () => {
    const s = await ctx.db.collection('steps').get(id)
    if (!s) return null
    const data = change(s)
    if (!data) return s
    return ctx.db.collection('steps').update(s.id, data as never, { expectedVersion: s.version })
  })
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
    readers: stepReadersOf(step.mail, people),
    deadline: step.deadline,
    due: step.due,
    after: step.after ?? [],
    blocks: step.blocks ?? false,
    state: step.state,
    answers: step.answers ?? {},
    values: stepValuesOf(run, await runDay(ctx, run)),
    reason: step.reason ?? null,
    own,
  })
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
 * Starts a run for an employment whose exit HR Core records (O8): the template
 * HR names or the first whose rules match (O7), its steps copied (O9). The run
 * is not released to the leaver (O19). Nothing when the employment already has
 * an open run, HR Core records no exit, or no template fits.
 */
export async function startRun(ctx: Ctx, employment: string, templateId: string | null): Promise<RunRec | null> {
  const started = await tryStartRun(ctx, employment, templateId)
  return 'run' in started ? started.run : null
}

/**
 * Why no run started: `noExit`, HR Core shares the employment without an exit (a withdrawn exit); `unread`, HR Core
 * did not give the employment, the person or the legal entity (its country picks the template and the legal steps),
 * so nothing is guessed; `noTemplate`, no template's rules fit and HR named none; `past`, the app starting on its own
 * found the exit day already behind the person (OPEN-246): a former employee taken over, so nothing starts and nobody
 * is told.
 */
export type Started = { run: RunRec } | { problem: 'unread' | 'noTemplate' | 'noExit' | 'past'; name: string | null; employee: string | null; legalEntity?: string | null }

/** `startRun`, answering why no run started (OPEN-224): a trigger tries again or tells HR, it never ends silently. */
export async function tryStartRun(ctx: Ctx, employment: string, templateId: string | null, o: { auto?: boolean } = {}): Promise<Started> {
  const [open] = await ctx.db.collection('runs').list({ where: { employment, state: 'open' }, limit: 1 })
  if (open) return { run: open }
  const exit = await exitOf(ctx, employment)
  if (!exit) {
    const shared = await employmentOf(ctx, employment)
    return { problem: shared ? 'noExit' : 'unread', name: null, employee: shared?.employee ?? null }
  }
  const name = exit.employee.name || null
  const employee = exit.employee.ref
  const legalEntity = exit.employment.legalEntity
  // Offboarding is for exits still to come: one already behind the person, in their zone, starts nothing on its own (OPEN-246).
  if (o.auto && exit.employment.exitDate && exit.employment.exitDate < (await employmentDay(ctx, exit.employment))) return { problem: 'past', name, employee, legalEntity }
  // HR naming a template decides the steps; without one, a country that could not be read picks none.
  if (!templateId && exit.unread) return { problem: 'unread', name, employee, legalEntity }
  const setup = await loadSetup(ctx)
  const template = templateId ? setup.templates.find((t) => t.id === templateId && !t.archived) : pickTemplate(setup.templates, exit.facts)
  if (!template) return { problem: 'noTemplate', name, employee, legalEntity }
  const reminders: Reminders = template.reminders ?? DEFAULT_REMINDERS
  const anchors = anchorsOf(exit, {})
  const run = await ctx.db.collection('runs').insert({
    person: exit.employee.account,
    employee: exit.employee.ref,
    employment: exit.employment.ref,
    legalEntity: exit.employment.legalEntity,
    country: exit.facts.country ?? null,
    name: exit.employee.name.slice(0, 300),
    template: template.id,
    templateRevision: template.revision,
    anchors,
    reminders,
    facts: exit.facts,
    values: exit.values,
    supervisor: exit.manager,
    released: false,
    withdrawn: false,
    readers: [],
    state: 'open',
    total: 0,
    finished: 0,
    late: 0,
  })
  await forgetMiss(ctx, { employment })
  const people = await peopleOf(ctx, { ...run, dottedLineManager: exit.dottedLineManager })
  // A legal step whose condition the exit's facts rule out is kept as skipped with the reason (O10).
  const pack = offboardingPackFor(exit.facts.country)
  const facts = await exitFacts(ctx, exit.employment)
  const steps = copyTemplate(template, setup.library, anchors).map((step): RunStep => {
    const def = step.legal ? stepByCode.get(step.legal) : undefined
    const reason = def ? notApplying(def, facts, pack) : null
    return reason ? { ...step, state: 'skipped', reason } : step
  })
  for (const [i, step] of steps.entries()) await writeStep(ctx, run, step, i, people)
  return { run: (await refreshRun(ctx, run.id)) ?? run }
}

/**
 * Brings an open run in line after HR Core changed the employment or the person
 * (O8): a moved exit moves open deadlines, a new manager takes over the steps
 * the manager role gives, the released leaver takes their own steps. Done and
 * skipped steps never change. An exit HR Core no longer records marks the run
 * withdrawn and tells HR, who confirms the cancel (O8).
 */
export async function syncRun(ctx: Ctx, run: RunRec): Promise<void> {
  if (run.state !== 'open') return
  const exit = await exitOf(ctx, run.employment)
  if (!exit) {
    // A refused read is no withdrawn exit: only an employment HR Core still shares without an exit date is one.
    if (!run.withdrawn && (await employmentOf(ctx, run.employment))) {
      await updateRun(ctx, run.id, () => ({ withdrawn: true }))
      await notifyHr(ctx, run, 'withdrawnTitle', 'withdrawnBody', `withdrawn:${run.id}`)
    }
    return
  }
  const next = { person: exit.employee.account ?? run.person ?? null, supervisor: exit.manager, facts: exit.facts as RunFacts, values: exit.values, name: exit.employee.name.slice(0, 300), withdrawn: false }
  const updated = await updateRun(ctx, run.id, (fresh) => ({ ...next, anchors: anchorsOf(exit, fresh), readers: readersOf({ ...fresh, ...next }) }))
  if (!updated) return
  await resyncSteps(ctx, updated, exit)
}

/** The open steps of a run after its anchors, people or release changed: due days, responsible people and copied values follow. */
export async function resyncSteps(ctx: Ctx, run: RunRec, exit?: Pick<Exit, 'dottedLineManager' | 'values'>): Promise<void> {
  const people = await peopleOf(ctx, { ...run, dottedLineManager: exit?.dottedLineManager ?? null })
  const anchors = (run.anchors ?? {}) as Anchors
  const values = stepValuesOf(run, await runDay(ctx, run), exit?.values)
  const steps = await stepsOf(ctx, run.id)
  const moved = new Map(moveDeadlines(steps.map(toRunStep), anchors).map((m) => [m.key, m.to]))
  for (const s of steps) {
    if (s.state !== 'open') continue
    const who = resolveResponsible((s.responsible ?? []) as Responsible[], people)
    const due = moved.has(s.key) ? (moved.get(s.key) ?? null) : s.due
    const change = { due, people: who.people, teams: who.teams, readers: stepReadersOf(s.mail as Mail | null, people), values }
    const same = due === s.due && JSON.stringify([s.people, s.teams, s.readers, s.values]) === JSON.stringify([change.people, change.teams, change.readers, change.values])
    if (same) continue
    const saved = await updateStep(ctx, s.id, (fresh) => (fresh.state === 'open' ? change : null))
    if (saved && due !== s.due) await scheduleMail(ctx, saved)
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

/** The step and, when the caller may read it, its run: a responsible person works on a step without seeing the run (O5, O19). */
export async function requireStep(ctx: Ctx, id: string): Promise<{ step: StepRec; run: RunRec | null }> {
  const step = await ctx.db.collection('steps').get(id)
  if (!step) throw notFound('Step')
  return { step, run: await ctx.db.collection('runs').get(step.run) }
}

export async function requireWork(ctx: Ctx, step: StepRec): Promise<void> {
  if (!(await mayWork(ctx, step))) throw forbidden('Only the people responsible for this step and HR (offboarding) change it')
}

/** Whether the app itself acts (a trigger or schedule). */
export const asApp = (ctx: Ctx) => ctx.user.id === APP_ACTOR_ID

export type { Exit }
