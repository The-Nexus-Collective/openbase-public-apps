import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { listAll, notFound, requireHr, type Ctx, type Rec } from './model'
import { again, type StepRec } from './runs'
import { runDay } from './zones'

type Held = Rec<'stepEvents'>
type State = Held['state']

async function readersNow(ctx: Ctx): Promise<string[]> {
  const [row] = await ctx.db.collection('connections').list({ limit: 1 })
  return [...(row?.stepReaders ?? [])].sort()
}

const same = (a: readonly string[] | null | undefined, b: readonly string[] | null | undefined) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort())

/** What `onboarding-step@1` says of a step: assigned, overdue once its due day passed, done or skipped. */
const stateOf = (s: StepRec, day: string): State => (s.state === 'done' ? 'done' : s.state === 'skipped' ? 'skipped' : s.due && s.due < day ? 'overdue' : 'assigned')

/** The transitions from one held state to another, so readers hear each event once. */
const ROUTE: Record<State, Partial<Record<State, string[]>>> = {
  assigned: { overdue: ['overdue'], done: ['complete'], skipped: ['skip'] },
  overdue: { assigned: ['ontime'], done: ['complete'], skipped: ['skip'] },
  done: { assigned: ['reopen'], overdue: ['reopen', 'overdue'], skipped: ['reopen', 'skip'] },
  skipped: { assigned: ['reopen'], overdue: ['reopen', 'overdue'], done: ['reopen', 'complete'] },
}

/**
 * Keeps the held record of one run step in step with it (O21): its fields, the apps HR lets read it, and its state
 * through the lifecycle, so other apps hear assigned, overdue, completed and skipped.
 */
export async function syncStepEvent(ctx: Ctx, step: StepRec, readers?: string[]): Promise<void> {
  const run = await ctx.db.collection('runs').get(step.run)
  if (!run) return
  const wanted = readers ?? (await readersNow(ctx))
  const day = await runDay(ctx, run)
  const fields = { employee: run.employee, employment: run.employment, key: step.key, step: step.step ?? null, kind: step.kind as Held['kind'], legal: step.legal ?? null, due: step.due ?? null, people: step.people ?? [], readers: wanted }
  await again(async () => {
    const store = ctx.db.collection('stepEvents')
    const [had] = await store.list({ where: { source: step.id }, limit: 1 })
    let current: Held = had ?? (await store.insert({ source: step.id, ...fields, state: 'assigned' }))
    const changed = had && (['employee', 'employment', 'key', 'step', 'kind', 'legal', 'due'] as const).some((k) => (had[k] ?? null) !== (fields[k] ?? null))
    if (had && (changed || !same(had.people, fields.people) || !same(had.readers, wanted))) current = await store.update(current.id, fields, { expectedVersion: current.version })
    for (const t of ROUTE[current.state]?.[stateOf(step, day)] ?? []) current = await store.transition(current.id, t, { expectedVersion: current.version })
  })
}

/** The night: steps whose due day passed become overdue for other apps; HR's grants reach every record. */
export async function syncStepEvents(ctx: Ctx): Promise<void> {
  const readers = await readersNow(ctx)
  const open = new Set((await listAll(ctx, 'runs', { state: 'open' })).map((r) => r.id))
  for (const step of await listAll(ctx, 'steps', { state: 'open' })) if (open.has(step.run)) await syncStepEvent(ctx, step, readers)
}

/** A step went for good (O20): its held record goes too. */
export async function forgetStepEvent(ctx: Ctx, step: string): Promise<void> {
  for (const row of await listAll(ctx, 'stepEvents', { source: step })) {
    await ctx.db.collection('stepEvents').delete(row.id)
    await ctx.db.collection('stepEvents').purge(row.id)
  }
}

export const allowStepReader = defineAction(
  app,
  {
    title: 'Let an app read onboarding steps',
    description:
      'HR lets an app of the workspace read the steps of onboardings as itself (onboarding-step@1: who a step is given to, its due day, assigned, overdue, done or skipped; never answers), e.g. an Equipment app (allowed: true), or stops it (false). No app reads them unless HR names it (O21). HR (onboarding) only.',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
    output: { apps: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const known = await ctx.apps.list()
    if (input.allowed && !known.some((a) => a.id === input.app)) throw notFound('App')
    const rows = ctx.db.collection('connections')
    const [row] = await rows.list({ limit: 1 })
    const now = row?.stepReaders ?? []
    const stepReaders = input.allowed ? [...new Set([...now, input.app])] : now.filter((a) => a !== input.app)
    const saved = row ? await rows.update(row.id, { stepReaders }, { expectedVersion: row.version }) : await rows.insert({ stepReaders })
    const readers = [...(saved.stepReaders ?? [])].sort()
    for (const held of await listAll(ctx, 'stepEvents', {})) {
      if (same(held.readers, readers)) continue
      await again(async () => {
        const fresh = await ctx.db.collection('stepEvents').get(held.id)
        if (fresh) await ctx.db.collection('stepEvents').update(fresh.id, { readers }, { expectedVersion: fresh.version })
      })
    }
    return { apps: readers }
  },
)

export const stepReaderApps = defineAction(
  app,
  {
    description: 'The apps of the workspace, those asking for onboarding-step@1 first, with whether HR lets them read the steps of onboardings. HR (onboarding) only.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [apps, readers] = await Promise.all([ctx.apps.list(), readersNow(ctx)])
    return { items: apps.map((a) => ({ id: a.id, name: a.name, asks: a.asks.includes('onboarding-step@1'), allowed: readers.includes(a.id) })).sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name)) }
  },
)
