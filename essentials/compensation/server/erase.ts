import { defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import type { Ctx } from './model'

/** Records one run deletes; with more, the next run goes on right after it. Two calls each, inside the budget of 40. */
const BUDGET = 14
/** Timers reach at most 400 days ahead; a later keep-until day is waited for in steps. */
const TIMER_DAYS = 390

type Name = 'participants' | 'changes' | 'ownBands' | 'statements' | 'requests' | 'councilRequests' | 'gapQuestions'

type Job = { employee: string; accounts: string[]; held: string[]; keptUntil: string | null }
type Row = { name: Name; id: string; deleted: boolean }

/** The day a refusal says the platform keeps the record until, or null for any other refusal. */
function retainedUntil(err: unknown): string | null {
  if (!(err instanceof OpenBaseError)) return null
  for (const issue of err.issues ?? []) {
    const m = /retained until (\d{4}-\d{2}-\d{2})/.exec(issue)
    if (m) return m[1]!
  }
  return null
}

/** A record another run already purged is gone, which is what was asked (OPEN-295: "No deleted record with this id"). */
const gone = (err: unknown) => err instanceof OpenBaseError && (err.status === 404 || err.code === 'not_found')

/**
 * Deletes and purges one record; a record already in the trash is only purged. Answers the day the platform keeps
 * it until when it refuses because of its retention, else null.
 */
async function drop(ctx: Ctx, row: Row): Promise<string | null> {
  const col = ctx.db.collection(row.name)
  try {
    if (!row.deleted) await col.delete(row.id)
    await col.purge(row.id)
    return null
  } catch (err) {
    if (gone(err)) return null
    const until = retainedUntil(err)
    if (until) return until
    throw err
  }
}

/**
 * Everything Compensation holds of a person HR Core reduced or erased (OPEN-295): their rows in review cycles (name,
 * pay, band position, letters), pay changes, own-band copies (also those already deleted), statements, pay
 * information requests, requests through the works council and questions on gap reports, each purged with its
 * history and files. Compensation keeps no second personnel file: what the law asks to keep was filed in HR Core
 * (reward letters among it). Requests the works council passed on without the name name no one and stay.
 *
 * Their questions on gap reports name only their account, so the accounts are read first, from the records that name
 * both, and carried on to the next run. A record the platform still retains is left and tried again on the day it
 * says, so nothing stays past it.
 */
async function erase(ctx: Ctx, job: Job): Promise<void> {
  const { employee } = job
  const where = { employee }
  const db = ctx.db
  const [participants, changes, ownBands, statements, requests, councilRequests, trashed] = await Promise.all([
    db.collection('participants').list({ where, limit: 500 }),
    db.collection('changes').list({ where, limit: 500 }),
    db.collection('ownBands').list({ where, limit: 500 }),
    db.collection('statements').list({ where, limit: 500 }),
    db.collection('requests').list({ where, limit: 500 }),
    db.collection('councilRequests').list({ where, limit: 500 }),
    db.collection('ownBands').list({ where, deleted: true, limit: 500 }),
  ])
  const accounts = [
    ...new Set([
      ...job.accounts,
      ...changes.map((c) => c.subject),
      ...[...ownBands, ...trashed, ...statements].map((c) => c.person),
      ...[...requests, ...councilRequests].map((r) => r.requester),
    ]),
  ].filter((a): a is string => Boolean(a))
  const questions = accounts.length ? await ctx.db.collection('gapQuestions').list({ where: { asker: { in: accounts.slice(0, 50) } }, limit: 500 }) : []
  const rows: Row[] = [
    ...questions.map((q) => ({ name: 'gapQuestions' as const, id: q.id, deleted: false })),
    ...([['participants', participants], ['changes', changes], ['ownBands', ownBands], ['statements', statements], ['requests', requests], ['councilRequests', councilRequests]] as const).flatMap(([name, list]) => list.map((r) => ({ name, id: r.id, deleted: false }))),
    ...trashed.map((r) => ({ name: 'ownBands' as const, id: r.id, deleted: true })),
  ].filter((r) => !job.held.includes(r.id))
  let keptUntil = job.keptUntil
  const held = [...job.held]
  // One record at a time: `ctx.db.atomic` refuses revision-safe collections and files, and `purge` takes one id.
  for (const row of rows.slice(0, BUDGET)) {
    const until = await drop(ctx, row)
    if (!until) continue
    held.push(row.id)
    if (!keptUntil || until > keptUntil) keptUntil = until
  }
  const key = `erase:${employee.split(':').pop() ?? employee}`.slice(0, 160)
  if (rows.length > BUDGET) {
    await ctx.timers.set({ trigger: 'eraseLater', key, at: new Date().toISOString(), data: { employee, accounts, held, keptUntil } })
    return
  }
  if (keptUntil) {
    // What the platform still retains goes on the day it names; only then is everything of the person gone.
    const latest = new Date(Date.now() + TIMER_DAYS * 86_400_000).toISOString().slice(0, 10)
    await ctx.timers.set({ trigger: 'eraseLater', key, at: `${keptUntil < latest ? keptUntil : latest}T00:00:00Z`, data: { employee, accounts, held: [], keptUntil: null } })
  }
}

/** HR Core reduced a former person to the small record once their retention ended. */
export const employeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Removes what Compensation holds of a person HR Core reduces to the small record: cycle rows, pay changes, own band, statements and requests (OPEN-295)' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await erase(ctx, { employee: event.ref, accounts: [], held: [], keptUntil: null })
})

/** HR Core deleted the person for good. */
export const employeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Removes what Compensation holds of a person HR Core erases: cycle rows, pay changes, own band, statements and requests (OPEN-295)' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await erase(ctx, { employee: event.ref, accounts: [], held: [], keptUntil: null })
})

/** An erasure goes on where its last run stopped, or on the day the platform no longer retains what was left. */
export const eraseLater = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Goes on removing what Compensation holds of a person HR Core reduced or erased, also once the platform no longer retains a record (OPEN-295)' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const d = (event.data ?? {}) as Record<string, unknown>
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  if (typeof d.employee === 'string') await erase(ctx, { employee: d.employee, accounts: ids(d.accounts), held: ids(d.held), keptUntil: typeof d.keptUntil === 'string' ? d.keptUntil : null })
})
