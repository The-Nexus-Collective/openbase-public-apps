import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { blockingOpen, historyOf, legalOpen, stepStatus, waitingFor, type Anchors, type Mail } from '../engine'
import { localDay, type Zones } from '../shared/day'
import { isHr, isPerson, listAll, notFound, type Ctx } from './model'
import { formats, quietly } from './hr'
import { referencesFor } from './reference'
import { adoptNotice, stepsOf, toRunStep, type RunRec, type StepRec } from './runs'
import { myScope } from './scopes'
import { zoneOfRun, zonesOf } from './zones'
import { strings, type Key } from '../shared/strings'
import { CSV_TYPE, csvDayName, csvFileName, csvFormat, toCsv } from '../shared/table-csv'

/** The runs an HR person limited to some legal entities keeps (OPEN-242), and the leaver's own. */
async function keptRuns(ctx: Ctx, runs: RunRec[]): Promise<RunRec[]> {
  const mine = await myScope(ctx)
  return mine ? runs.filter((r) => mine(r.legalEntity) || (r.readers ?? []).includes(ctx.user.id)) : runs
}

/** One step as screens show it: what the caller may do with it is decided again by the actions. */
function stepView(s: StepRec, all: StepRec[], day: string) {
  const rs = toRunStep(s)
  const mail = s.mail as Mail | null
  return {
    id: s.id,
    run: s.run,
    key: s.key,
    kind: s.kind,
    name: s.name,
    items: s.items ?? [],
    answers: s.answers ?? {},
    mailMode: mail?.mode ?? null,
    legal: s.legal ?? null,
    blocks: Boolean(s.blocks),
    due: s.due ?? null,
    state: s.state,
    status: stepStatus(rs, day),
    people: s.people ?? [],
    teams: s.teams ?? [],
    doneBy: s.doneBy ?? null,
    doneAt: s.doneAt ?? null,
    reason: s.reason ?? null,
    waitingFor: waitingFor(rs, all.map(toRunStep)),
    values: s.values ?? {},
    own: Boolean(s.own),
  }
}

/** A run as screens show it, with the zone its person's days count in. */
function runView(r: RunRec, zones: Zones) {
  return {
    id: r.id,
    name: r.name ?? '',
    person: r.person ?? null,
    employee: r.employee,
    employment: r.employment,
    legalEntity: r.legalEntity ?? null,
    country: r.country ?? null,
    template: r.template ?? null,
    exit: ((r.anchors ?? {}) as Anchors).exit ?? null,
    lastWorkingDay: ((r.anchors ?? {}) as Anchors).lastWorkingDay ?? null,
    noticeOn: r.noticeOn ?? ((r.anchors ?? {}) as Anchors).notice ?? null,
    state: r.state,
    total: r.total ?? 0,
    finished: r.finished ?? 0,
    late: r.late ?? 0,
    supervisor: r.supervisor ?? null,
    released: Boolean(r.released),
    withdrawn: Boolean(r.withdrawn),
    hearing: r.hearing ?? null,
    // HR only (field access): absent for the released leaver.
    consents: r.consents ?? null,
    dismissal: r.dismissal ?? null,
    values: r.values ?? {},
    reason: r.reason ?? null,
    // HR only: the field's access leaves it empty for everyone else.
    history: historyOf(r.history),
    closedAt: r.closedAt ?? null,
    zone: zoneOfRun(zones, r),
  }
}

export const listRuns = defineAction(
  app,
  {
    title: 'List offboardings',
    description: 'The offboardings the caller may see, by exit date, the nearest first, with progress and late steps (§8): HR (offboarding) sees every run (HR limited to some legal entities only theirs), the leaver their own once HR released it, nobody else (O19). Filters: state (open, closed, cancelled), only runs with late steps, a template, a legal entity.',
    api: true,
    effect: 'read',
    input: { state: f.enum(['open', 'closed', 'cancelled'] as const), late: f.boolean(), template: f.string({ maxLength: 80 }), legalEntity: f.string({ maxLength: 300 }) },
    output: { items: f.json({ required: true }), hr: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const where: Record<string, unknown> = {}
    if (input.state) where.state = input.state
    if (input.template) where.template = input.template
    if (input.legalEntity) where.legalEntity = input.legalEntity
    const listed = (await keptRuns(ctx, await listAll(ctx, 'runs', where))).filter((r) => !input.late || (r.late ?? 0) > 0)
    // HR Core's notice day reaches open runs only through HR's own read (OPEN-233).
    const runs = await Promise.all(listed.map((r) => (r.state === 'open' && !r.noticeOn && !((r.anchors ?? {}) as Anchors).notice ? adoptNotice(ctx, r) : r)))
    const zones = await zonesOf(ctx)
    const items = runs.map((r) => runView(r, zones)).sort((a, b) => (a.exit ?? '9999').localeCompare(b.exit ?? '9999'))
    return { items, hr: await isHr(ctx) }
  },
)

async function detail(ctx: Ctx, run: RunRec) {
  const steps = await stepsOf(ctx, run.id)
  const zones = await zonesOf(ctx)
  const day = localDay(zoneOfRun(zones, run))
  const all = steps.map(toRunStep)
  return { run: runView(run, zones), steps: steps.map((s) => stepView(s, steps, day)), blocking: blockingOpen(all), legal: legalOpen(all), dismissalReady: blockingOpen(all).length === 0 }
}

export const getRun = defineAction(
  app,
  {
    title: 'Open an offboarding',
    description: 'One run with the steps the caller may see, each with its status, due day and who is responsible, and whether "Dismissal sent" may be recorded: the blocking steps still open (the stop checks of the country packs). HR (offboarding), and the leaver once HR released it.',
    api: true,
    effect: 'read',
    input: { run: f.string({ required: true, maxLength: 80 }) },
    output: { run: f.json({ required: true }), steps: f.json({ required: true }), blocking: f.json({ required: true }), legal: f.json({ required: true }), dismissalReady: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const run = await ctx.db.collection('runs').get(input.run)
    if (!run) throw notFound('Run')
    return detail(ctx, await adoptNotice(ctx, run))
  },
)

export const runsOf = defineAction(
  app,
  {
    title: 'Offboardings of a person',
    description: 'The runs of one person of HR Core (employee@1 ref) the caller may see, newest first, each with its steps: the tab on HR Core’s person page (ADR 0010). Only HR (offboarding) and the released leaver see any (O19).',
    effect: 'read',
    input: { employee: f.string({ required: true, maxLength: 300 }) },
    output: { items: f.json({ required: true }), startable: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const runs = (await listAll(ctx, 'runs', { employee: input.employee })).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    // HR may start an offboarding from the tab for an employment with a recorded exit and no open run (§7.2).
    let startable: { ref: string; exitDate: string | null }[] = []
    if (await isHr(ctx)) {
      const open = new Set(runs.filter((r) => r.state === 'open').map((r) => r.employment))
      const page = await quietly(() => formats(ctx).list('employment@1', { where: { employee: input.employee }, limit: 20 }), { items: [], next: null })
      startable = page.items.filter((e) => !open.has(e.ref) && typeof e.exitDate === 'string' && !!e.exitDate).map((e) => ({ ref: e.ref, exitDate: e.exitDate as string }))
    }
    return { items: await Promise.all(runs.map((r) => detail(ctx, r))), startable }
  },
)

export const getStep = defineAction(
  app,
  {
    title: 'Open a step',
    description: 'One step the caller may see, with the values it shows of the leaver (O5) and its uploads.',
    effect: 'read',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { step: f.json({ required: true }), uploads: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const step = await ctx.db.collection('steps').get(input.step)
    if (!step) throw notFound('Step')
    const uploads = await ctx.db.collection('uploads').list({ where: { step: step.id }, limit: 100 })
    // A responsible person who may not read the run sees the step on the company's day.
    const run = await ctx.db.collection('runs').get(step.run)
    const day = localDay(zoneOfRun(await zonesOf(ctx), run ?? {}))
    return { step: { ...stepView(step, await stepsOf(ctx, step.run), day), germanReference: referencesFor(run?.country ?? null) }, uploads: uploads.map((u) => ({ id: u.id, item: u.item, file: u.file ?? null, by: u.by ?? null, filed: Boolean(u.filed) })) }
  },
)

export const myTasks = defineAction(
  app,
  {
    title: 'My offboarding tasks',
    description: 'The open steps the caller is responsible for, directly or through a team, by due day, and the caller’s own offboarding once HR released it.',
    api: true,
    effect: 'read',
    input: {},
    output: { steps: f.json({ required: true }), own: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    if (!isPerson(ctx)) return { steps: [], own: [] }
    const me = await ctx.access.me()
    const mine = (await listAll(ctx, 'steps', { state: 'open' })).filter((s) => (s.people ?? []).includes(ctx.user.id) || (s.teams ?? []).some((t) => (me.teams ?? []).includes(t)))
    const zones = await zonesOf(ctx)
    // Each step counts on its person's day; a run the caller may not read, on the company's.
    const days = new Map<string, string>()
    for (const id of new Set(mine.map((s) => s.run))) days.set(id, localDay(zoneOfRun(zones, (await ctx.db.collection('runs').get(id)) ?? {})))
    const steps = mine.map((s) => stepView(s, [], days.get(s.run) ?? localDay(zones.company))).sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
    const own = (await listAll(ctx, 'runs', { person: ctx.user.id, state: 'open' })).map((r) => runView(r, zones))
    return { steps, own }
  },
)

export const exportRuns = defineAction(
  app,
  {
    title: 'Export offboardings',
    description: 'The offboardings the caller may see as a CSV file only they read, kept for a day: person, exit, last working day, state, steps, done or skipped, late (§8), with column names, separator, numbers and days in the caller’s language; with `late`, only those with late steps, as the list filters them. HR (offboarding).',
    api: true,
    effect: 'write',
    input: { state: f.enum(['open', 'closed', 'cancelled'] as const), late: f.boolean() },
    output: { id: f.string({ required: true }), file: f.json({ required: true, description: 'The CSV file with a header row and every run: { id, name, contentType, size }. Download it through the files API.' }), rows: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const runs = (await keptRuns(ctx, await listAll(ctx, 'runs', input.state ? { state: input.state } : {}))).filter((r) => !input.late || (r.late ?? 0) > 0)
    const zones = await zonesOf(ctx)
    const locale = (await ctx.people.get(ctx.user.id))?.locale ?? null
    const t = strings.for(locale)
    const lang = locale ?? t.language
    const day = (d: string | null | undefined) => (d ? { day: d } : null)
    const head = (['person', 'exitDate', 'lastWorkingDay', 'csv_state', 'csv_steps', 'csv_finished', 'late'] as const).map((k) => t(k))
    const rows = runs.map((r) => runView(r, zones)).map((v) => [v.name, day(v.exit), day(v.lastWorkingDay), t(`run_${v.state}` as Key), v.total, v.finished, v.late])
    const name = csvFileName(t('offboardings'), csvDayName(localDay(zones.company), lang))
    // A file, not text in the answer: every run goes in, however many there are.
    const file = await ctx.files.upload({ collection: 'exports', field: 'file', name, contentType: CSV_TYPE }, new TextEncoder().encode(toCsv([head, ...rows], csvFormat(lang))))
    const record = await ctx.db.collection('exports').insert({ file, rows: runs.length, requestedBy: ctx.user.id })
    return { id: record.id, file, rows: runs.length }
  },
)
