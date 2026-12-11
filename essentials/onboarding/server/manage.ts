import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { blockChange, copyStep, dueDate, legalOpen, parseDeadline, parseResponsible, resolveResponsible, templateChange, withEvent, type Anchors, type RunStep } from '../engine'
import { ANCHORS, EXTRA_ROLES } from '../shared/onboarding'
import { conflict, forbidden, invalid, isHr, isPerson, notFound, requireHr, type Ctx } from './model'
import { loadSetup } from './setup'
import { again, endRun, holidaysOf, peopleOf, readersOf, refreshRun, scheduleMail, startRun, stepsOf, syncRun, toRunStep, updateRun, writeStep, type RunRec } from './runs'
import { forgetStepEvent } from './step-events'

async function requireRun(ctx: Ctx, id: string): Promise<RunRec> {
  const run = await ctx.db.collection('runs').get(id)
  if (!run) throw notFound('Run')
  return run
}

export const startOnboarding = defineAction(
  app,
  {
    title: 'Start an onboarding',
    description: 'Starts the onboarding of one employment HR Core holds, with the template HR names or, without one, the first template whose rules match (O7). Runs also start on their own when HR Core records a hire (O8). An employment has one open run. HR (onboarding) only.',
    effect: 'write',
    input: { employment: f.string({ required: true, maxLength: 300, description: 'The employment@1 ref.' }), template: f.string({ maxLength: 80 }) },
    output: { run: f.string() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await startRun(ctx, input.employment, input.template ?? null)
    if (!run) throw invalid('No onboarding started: HR Core does not share this employment with you, or no template fits it')
    return { run: run.id }
  },
)

export const closeRun = defineAction(
  app,
  {
    title: 'Close an onboarding',
    description: 'Closes an open run by hand. Open steps stay as they are; open legal steps need a reason, which is kept (O10). Closed runs never reopen. HR (onboarding) only.',
    effect: 'write',
    input: { run: f.string({ required: true, maxLength: 80 }), reason: f.text({ maxLength: 2000 }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await requireRun(ctx, input.run)
    if (run.state !== 'open') throw conflict('The run is already closed')
    const legal = legalOpen((await stepsOf(ctx, run.id)).map(toRunStep))
    const reason = input.reason?.trim() || null
    if (legal.length && !reason) throw invalid('Legal steps are still open: say why the run closes without them', legal)
    const closed = await endRun(ctx, run, 'close', { closedBy: ctx.user.id, reason })
    if (!closed) throw conflict('The run is already closed')
    return { id: closed.id }
  },
)

export const setRunPeople = defineAction(
  app,
  {
    title: 'Name the buddy and mentor',
    description: 'Names the buddy and the mentor of a run (O6). They see the run, may be responsible for steps and are shown to the new hire; they get no rights in HR Core and never approve anything. HR (onboarding) and the new hire’s manager.',
    effect: 'write',
    input: { run: f.string({ required: true, maxLength: 80 }), buddy: f.person(), mentor: f.person() },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const run = await requireRun(ctx, input.run)
    if (!(await isHr(ctx)) && !(isPerson(ctx) && run.supervisor === ctx.user.id)) throw forbidden('Only HR (onboarding) and the manager name the buddy and mentor')
    if (run.state !== 'open') throw conflict('The run is closed')
    if (input.buddy && input.buddy === run.person) throw invalid('buddy: someone other than the new hire')
    if (input.mentor && input.mentor === run.person) throw invalid('mentor: someone other than the new hire')
    const next = { buddy: input.buddy ?? null, mentor: input.mentor ?? null }
    // The names in mails come from the people themselves; the steps' responsible people follow the roles.
    const [buddy, mentor] = await Promise.all([next.buddy, next.mentor].map(async (p) => (p ? ((await ctx.people.get(p))?.name ?? null) : null)))
    const updated = await updateRun(ctx, run.id, (fresh) => ({ ...next, readers: readersOf({ ...fresh, ...next }), values: { ...((fresh.values ?? {}) as Record<string, unknown>), buddy, mentor } }))
    if (updated) await syncRun(ctx, updated)
    return { id: run.id }
  },
)

export const editRunStep = defineAction(
  app,
  {
    title: 'Change a step for one person',
    description: 'Changes one open step of one run: who is responsible, the deadline, or whether it blocks "Ready to start". A legal step that stops blocking needs `reason` (O10); every change of blocking is kept in the run’s history with its reason and who made it. The step is then this person’s own and template changes pass it by (O9). HR (onboarding) only.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), responsible: f.json(), deadline: f.json(), blocks: f.boolean(), reason: f.text({ maxLength: 2000, description: 'Why: required when a legal step stops blocking (O10).' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const step = await ctx.db.collection('steps').get(input.step)
    if (!step) throw notFound('Step')
    if (step.state !== 'open') throw conflict('Done and skipped steps never change (O9)')
    const run = await requireRun(ctx, step.run)
    const responsible = input.responsible === undefined ? null : parseResponsible(input.responsible, 'responsible', EXTRA_ROLES)
    const deadline = input.deadline === undefined ? null : parseDeadline(input.deadline, 'deadline', ANCHORS)
    const change = blockChange(step, input.blocks, input.reason)
    const issues = [...(responsible?.issues ?? []), ...(deadline?.issues ?? []), ...(change.issue ? [change.issue] : [])]
    if (issues.length) throw invalid('The change is incomplete', issues)
    const people = await peopleOf(ctx, run)
    const rs: RunStep = { ...toRunStep(step), ...(responsible ? { responsible: responsible.value } : {}), ...(deadline ? { deadline: deadline.value } : {}), ...(input.blocks == null ? {} : { blocks: input.blocks }) }
    const due = dueDate(rs.deadline, (run.anchors ?? {}) as Anchors, holidaysOf(run))
    const who = resolveResponsible(rs.responsible, people)
    const saved = await ctx.db.collection('steps').update(step.id, { responsible: rs.responsible, deadline: rs.deadline, blocks: rs.blocks ?? false, due, people: who.people, teams: who.teams, own: true }, { expectedVersion: step.version })
    if (change.what) {
      const event = { at: new Date().toISOString(), by: ctx.user.id ?? null, step: step.id, key: step.key, what: change.what, reason: change.reason }
      await updateRun(ctx, run.id, (r) => ({ history: withEvent(r.history, event) }))
    }
    await scheduleMail(ctx, saved)
    return { id: saved.id }
  },
)

export const addRunStep = defineAction(
  app,
  {
    title: 'Add a step for one person',
    description: 'Adds a step of the library to one open run, with its responsible people and deadline; it is this person’s own and template changes pass it by (O9). HR (onboarding) only.',
    effect: 'write',
    input: { run: f.string({ required: true, maxLength: 80 }), step: f.string({ required: true, maxLength: 80 }), responsible: f.json({ required: true }), deadline: f.json({ required: true }), blocks: f.boolean() },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await requireRun(ctx, input.run)
    if (run.state !== 'open') throw conflict('The run is closed')
    const responsible = parseResponsible(input.responsible, 'responsible', EXTRA_ROLES)
    const deadline = parseDeadline(input.deadline, 'deadline', ANCHORS)
    if (responsible.issues.length || deadline.issues.length) throw invalid('The step is incomplete', [...responsible.issues, ...deadline.issues])
    const setup = await loadSetup(ctx)
    const lib = setup.library.get(input.step)
    if (!lib || lib.archived) throw invalid('step: a step of the library that is not archived')
    const steps = await stepsOf(ctx, run.id)
    const copy = copyStep({ key: `own-${Date.now().toString(36)}`, step: lib.id, responsible: responsible.value, deadline: deadline.value, ...(input.blocks ? { blocks: true } : {}) }, setup.library, (run.anchors ?? {}) as Anchors, holidaysOf(run))
    if (!copy) throw invalid('step: not in the library')
    const made = await writeStep(ctx, run, copy, steps.length, await peopleOf(ctx, run), true)
    await refreshRun(ctx, run.id)
    return { id: made.id }
  },
)

export const applyTemplate = defineAction(
  app,
  {
    title: 'Apply a template to open runs',
    description: 'Brings the open runs of a template to its current version (O9): steps it gained are added, open steps it changed are copied again with their answers, open steps it lost are removed. Done and skipped steps and steps changed for one person stay. A legal step is removed only with a reason (O10). Answers how many runs and steps changed. HR (onboarding) only.',
    effect: 'write',
    input: { template: f.string({ required: true, maxLength: 80 }), reason: f.text({ maxLength: 2000, description: 'Why legal steps the template no longer has are removed.' }), dryRun: f.boolean() },
    output: { runs: f.number({ required: true }), added: f.number({ required: true }), updated: f.number({ required: true }), removed: f.number({ required: true }), legal: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const setup = await loadSetup(ctx)
    const template = setup.templates.find((t) => t.id === input.template)
    if (!template) throw notFound('Template')
    const runs = (await ctx.db.collection('runs').list({ where: { template: template.id, state: 'open' }, limit: 500 })).filter((r) => (r.templateRevision ?? 0) < template.revision)
    const total = { runs: 0, added: 0, updated: 0, removed: 0, legal: [] as string[] }
    const plans = []
    for (const run of runs) {
      const steps = await stepsOf(ctx, run.id)
      const change = templateChange(steps.map(toRunStep), template, setup.library, (run.anchors ?? {}) as Anchors, new Set(steps.filter((s) => s.own).map((s) => s.key)), holidaysOf(run))
      plans.push({ run, steps, change })
      total.legal.push(...change.legal.map((k) => `${run.name ?? run.id}: ${k}`))
    }
    if (total.legal.length && !input.reason?.trim() && !input.dryRun) throw invalid('Legal steps would be removed: say why', total.legal)
    for (const { run, steps, change } of plans) {
      if (!change.add.length && !change.update.length && !change.remove.length) {
        if (!input.dryRun) await updateRun(ctx, run.id, () => ({ templateRevision: template.revision }))
        continue
      }
      total.runs++
      total.added += change.add.length
      total.updated += change.update.length
      total.removed += change.remove.length
      if (input.dryRun) continue
      const people = await peopleOf(ctx, run)
      const byKey = new Map(steps.map((s) => [s.key, s]))
      for (const [i, s] of change.add.entries()) await writeStep(ctx, run, s, steps.length + i, people)
      for (const s of change.update) {
        const had = byKey.get(s.key)
        if (!had) continue
        const who = resolveResponsible(s.responsible, people)
        // A trigger may write the step meanwhile (a reminder, a mail sent): read it again on a conflict; one finished meanwhile stays.
        const saved = await again(async () => {
          const fresh = await ctx.db.collection('steps').get(had.id)
          if (!fresh || fresh.state !== 'open') return null
          return ctx.db.collection('steps').update(
            fresh.id,
            { step: s.step, kind: s.kind as typeof fresh.kind, name: s.name, items: s.items, mail: s.mail ?? null, legal: s.legal ?? null, responsible: s.responsible, people: who.people, teams: who.teams, deadline: s.deadline, due: s.due, after: s.after ?? [], blocks: s.blocks ?? false },
            { expectedVersion: fresh.version },
          )
        })
        if (saved) await scheduleMail(ctx, saved)
      }
      for (const key of change.remove) {
        const had = byKey.get(key)
        if (!had) continue
        await ctx.timers.cancel({ trigger: 'mailTimer', key: `mail:${had.id}` })
        for (const u of await ctx.db.collection('uploads').list({ where: { step: had.id }, limit: 100 })) await ctx.db.collection('uploads').delete(u.id)
        await forgetStepEvent(ctx, had.id)
        await ctx.db.collection('steps').delete(had.id)
      }
      // Steps' triggers count the run meanwhile: updateRun reads it again on a conflict.
      await updateRun(ctx, run.id, () => ({ templateRevision: template.revision, ...(change.legal.length ? { reason: input.reason?.trim() ?? null } : {}) }))
      await refreshRun(ctx, run.id)
    }
    return total
  },
)


export const changeTemplate = defineAction(
  app,
  {
    title: 'Give an onboarding another template',
    description: 'Gives one open run another template (§7.3): its open steps become the new template’s, done and skipped steps stay as evidence, steps changed for this person stay. Removing an open legal step needs a reason (O10). HR (onboarding) only.',
    effect: 'write',
    input: { run: f.string({ required: true, maxLength: 80 }), template: f.string({ required: true, maxLength: 80 }), reason: f.text({ maxLength: 2000 }) },
    output: { added: f.number({ required: true }), removed: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const run = await requireRun(ctx, input.run)
    if (run.state !== 'open') throw conflict('The run is closed')
    const setup = await loadSetup(ctx)
    const template = setup.templates.find((t) => t.id === input.template && !t.archived)
    if (!template) throw invalid('template: a template that is not archived')
    const steps = await stepsOf(ctx, run.id)
    const done = new Set(steps.filter((s) => s.state !== 'open').map((s) => s.key))
    // Keys of the new template that a finished step already used stay finished: the new copy is not added twice.
    const kept = { ...template, steps: template.steps.filter((s) => !done.has(s.key)) }
    const change = templateChange(steps.map(toRunStep), kept, setup.library, (run.anchors ?? {}) as Anchors, new Set(steps.filter((s) => s.own).map((s) => s.key)), holidaysOf(run))
    if (change.legal.length && !input.reason?.trim()) throw invalid('Legal steps would be removed: say why', change.legal)
    const people = await peopleOf(ctx, run)
    const byKey = new Map(steps.map((s) => [s.key, s]))
    // The new steps are written before the old ones go: a step's trigger counting the run in between must never find
    // only finished steps and close it.
    const fresh = [...change.update, ...change.add]
    for (const [i, s] of fresh.entries()) await writeStep(ctx, run, s, steps.length + i, people)
    for (const key of [...change.remove, ...change.update.map((s) => s.key)]) {
      const had = byKey.get(key)
      if (!had) continue
      await ctx.timers.cancel({ trigger: 'mailTimer', key: `mail:${had.id}` })
      for (const u of await ctx.db.collection('uploads').list({ where: { step: had.id }, limit: 100 })) await ctx.db.collection('uploads').delete(u.id)
      await forgetStepEvent(ctx, had.id)
      await ctx.db.collection('steps').delete(had.id)
    }
    await updateRun(ctx, run.id, () => ({ template: template.id, templateRevision: template.revision, ...(change.legal.length ? { reason: input.reason?.trim() ?? null } : {}) }))
    await refreshRun(ctx, run.id)
    return { added: fresh.length, removed: change.remove.length + change.update.length }
  },
)

export const startOnboardings = defineAction(
  app,
  {
    title: 'Start onboardings in bulk',
    description: 'Starts the onboarding of up to 200 employments at once, each with the named template or the first whose rules match (§7.2). Answers which started and which did not. HR (onboarding) only.',
    effect: 'write',
    input: { employments: f.json({ required: true, description: 'employment@1 refs' }), template: f.string({ maxLength: 80 }) },
    output: { started: f.json({ required: true }), skipped: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const refs = input.employments
    if (!Array.isArray(refs) || refs.length > 200 || refs.some((r) => typeof r !== 'string' || r.length > 300)) throw invalid('employments: a list of at most 200 employment refs')
    const started: string[] = []
    const skipped: string[] = []
    for (const ref of [...new Set(refs as string[])]) ((await startRun(ctx, ref, input.template ?? null)) ? started : skipped).push(ref)
    return { started, skipped }
  },
)

export const closeRuns = defineAction(
  app,
  {
    title: 'Close onboardings in bulk',
    description: 'Closes up to 200 open runs with one reason (§7.3). Runs with open legal steps close only with a reason (O10). Answers which closed. HR (onboarding) only.',
    effect: 'write',
    input: { runs: f.json({ required: true }), reason: f.text({ maxLength: 2000 }) },
    output: { closed: f.json({ required: true }), refused: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const ids = input.runs
    if (!Array.isArray(ids) || ids.length > 200 || ids.some((r) => typeof r !== 'string')) throw invalid('runs: a list of at most 200 run ids')
    const reason = input.reason?.trim() || null
    const closed: string[] = []
    const refused: string[] = []
    for (const id of [...new Set(ids as string[])]) {
      const run = await ctx.db.collection('runs').get(id)
      if (!run || run.state !== 'open' || (!reason && legalOpen((await stepsOf(ctx, run.id)).map(toRunStep)).length)) {
        refused.push(id)
        continue
      }
      if (await endRun(ctx, run, 'close', { closedBy: ctx.user.id, reason })) closed.push(id)
      else refused.push(id)
    }
    return { closed, refused }
  },
)
