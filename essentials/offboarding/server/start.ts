import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { LOCALES } from '../shared/offboarding'
import { strings, type Key } from '../shared/strings'
import { listAll, type Ctx } from './model'
import { hrPeople, tryStartRun, type Started } from './runs'

type Missed = { problem: 'unread' | 'noTemplate'; name: string | null; employee: string | null; legalEntity?: string | null }

/**
 * How long the app waits before asking HR Core again when it did not answer for an exit: a holder being installed,
 * or a format nobody may read yet, answers later. After the last try HR is told (OPEN-224).
 */
export const RETRY_MINUTES = [5, 30, 120] as const

/** The retry timer of an exit; a ref carries characters a timer key does not take. */
export const startKey = (employment: string) => `start:${employment.replace(/[^A-Za-z0-9_./-]/g, '_')}`

/** Title and body of the notice to HR, in every platform language; the name is the person's where HR Core gave it. */
function missTexts(started: Missed) {
  const one = (lang: (typeof LOCALES)[number]) => {
    const t = strings.for(lang)
    const name = started.name ?? t('someoneLeaving')
    return { title: t('startMissedTitle', { name }).slice(0, 200), body: t(`startMissed_${started.problem}` as Key).slice(0, 4000) }
  }
  return { ...one('en'), translations: Object.fromEntries(LOCALES.filter((l) => l !== 'en').map((l) => [l, one(l)])) }
}

/** Keeps why the exit has no run and tells HR once per exit and reason. */
async function recordMiss(ctx: Ctx, employment: string, started: Missed): Promise<void> {
  const employee = started.employee
  const [had] = await ctx.db.collection('starts').list({ where: { employment }, limit: 1 })
  const miss = had
    ? had.problem === started.problem
      ? had
      : await ctx.db.collection('starts').update(had.id, { problem: started.problem, ...(employee ? { employee } : {}) }, { expectedVersion: had.version })
    : await ctx.db.collection('starts').insert({ employment, employee, problem: started.problem })
  await ctx.notify({ to: await hrPeople(ctx, started.legalEntity), ...missTexts(started), key: `start-missed:${employment}:${started.problem}`, path: '/runs', record: { collection: 'starts', id: miss.id } })
}

/** An exit's run started, by the app or by HR: what was kept about the miss goes. */
export async function forgetMiss(ctx: Ctx, where: { employment: string } | { employee: string }): Promise<void> {
  for (const m of await listAll(ctx, 'starts', where)) await ctx.db.collection('starts').delete(m.id)
  if ('employment' in where) await ctx.timers.cancel({ trigger: 'startTimer', key: startKey(where.employment) })
}

/**
 * Starts an exit's offboarding as the app (O8). It never ends silently: when HR Core did not answer, it asks again
 * later; when it still does not, or no template fits, HR is told. An exit HR Core took back meanwhile starts nothing.
 */
export async function startOnItsOwn(ctx: Ctx, employment: string, attempt: number): Promise<Started> {
  const started = await tryStartRun(ctx, employment, null, { auto: true })
  if ('run' in started) return started
  const wait = RETRY_MINUTES[attempt]
  if (started.problem === 'noExit') return started
  // An exit already in the past (OPEN-246): no run, no notice, and nothing kept from an earlier try.
  if (started.problem === 'past') {
    await forgetMiss(ctx, { employment })
    return started
  }
  if (started.problem === 'unread' && wait !== undefined) {
    await ctx.timers.set({ trigger: 'startTimer', key: startKey(employment), at: new Date(Date.now() + wait * 60_000).toISOString(), data: { employment, attempt: attempt + 1 } })
    return started
  }
  await recordMiss(ctx, employment, { ...started, problem: started.problem })
  return started
}

/** HR Core recorded an exit (O8): the run starts with the first template whose rules match (O7), not yet released to the leaver (O19). */
export const onLeaving = defineTrigger(app, { on: { contract: 'employment@1', event: 'leaving' }, as: 'app', description: 'Starts the offboarding of an exit HR Core records' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await startOnItsOwn(ctx, event.ref, 0)
})

/** HR Core did not answer for an exit: the app asks again (OPEN-224). */
export const startTimer = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Tries again to start the offboarding of an exit HR Core did not answer for' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const data = (event.data ?? {}) as { employment?: unknown; attempt?: unknown }
  if (typeof data.employment !== 'string' || typeof data.attempt !== 'number') return
  await startOnItsOwn(ctx, data.employment, data.attempt)
})
