import { isConflict, notFound, type Ctx } from './engine'
import { budgetOf, createStep, failureOf, fillStep, holdLease, IMPORT_STOPPED, planOf, prepare, type Cursor, type ImportRecord } from './notion'

export const importState = (r: ImportRecord) => ({ id: r.id, place: r.parent, phase: r.phase, total: r.total ?? 0, made: r.made ?? 0, filled: r.filled ?? 0, error: r.error ?? null, resumable: r.phase === 'failed' && !!r.failedIn, skipped: r.skipped ?? [] })

export const imports = (ctx: Ctx) => ctx.db.collection('imports')

export async function importById(ctx: Ctx, id: string): Promise<ImportRecord> {
  const record = (await imports(ctx).get(id)) as unknown as ImportRecord | null
  if (!record) throw notFound('Import')
  return record
}

const IMPORT_RETRY_WAITS_MS = [30_000, 120_000, 600_000]
const IMPORT_BUSY_WAIT_MS = 15_000
const IMPORT_RUN_LIMIT_MS = 150_000

export type Importing = { id: string; attempt?: number; at?: Cursor }

export const importLater = (ctx: Ctx, work: Importing, wait = 0) => ctx.timers.set({ trigger: 'continueWork', key: `import:${work.id}`, at: new Date(Date.now() + wait), data: { importing: work } })

const going = (phase: ImportRecord['phase']): phase is 'planning' | 'creating' | 'filling' => phase === 'planning' || phase === 'creating' || phase === 'filling'

async function stopImport(ctx: Ctx, id: string): Promise<void> {
  const record = await importById(ctx, id)
  if (!going(record.phase)) return
  try {
    await imports(ctx).update(id, { phase: 'failed', error: IMPORT_STOPPED, failedIn: record.phase, running: null }, { expectedVersion: record.version })
  } catch (err) {
    if (!isConflict(err)) throw err
  }
}

export async function continueImport(ctx: Ctx, work: Importing): Promise<void> {
  const attempt = work.attempt ?? 0
  if (attempt > IMPORT_RETRY_WAITS_MS.length) return stopImport(ctx, work.id)
  const retryWait = IMPORT_RETRY_WAITS_MS[attempt]
  const retry = { ...work, attempt: attempt + 1 }
  await importLater(ctx, retry, IMPORT_RUN_LIMIT_MS + (retryWait ?? 0))
  let step: Awaited<ReturnType<typeof importStep>>
  try {
    step = await importStep(ctx, work.id, work.at)
  } catch (err) {
    console.error('openpages: an import step could not run', err)
    if (retryWait !== undefined) await importLater(ctx, retry, retryWait)
    else await stopImport(ctx, work.id)
    return
  }
  const { state, ran, limited } = step
  const at = ran ? step.at : work.at
  if (going(state.phase)) return void (await importLater(ctx, { id: work.id, ...(at ? { at } : {}) }, ran && !limited ? 0 : IMPORT_BUSY_WAIT_MS))
  if (state.phase !== 'failed' || !state.resumable) return
  const record = await importById(ctx, work.id)
  if (retryWait === undefined || !record.failedIn) return
  await imports(ctx).update(work.id, { phase: record.failedIn, error: null, failedIn: null }, { expectedVersion: record.version })
  await importLater(ctx, retry, retryWait)
}

async function importStep(ctx: Ctx, id: string, after?: Cursor): Promise<{ state: ReturnType<typeof importState>; ran: boolean; limited?: boolean; at?: Cursor }> {
  const record = await importById(ctx, id)
  if (!going(record.phase)) return { state: importState(record), ran: false }
  const held = await holdLease(ctx, record)
  if (!held) return { state: importState(record), ran: false }
  const budget = budgetOf(held)
  const save = (patch: Record<string, unknown>) => imports(ctx).update(held.id, { ...patch, running: null, unpacked: budget.bytes, read: budget.input } as never) as unknown as Promise<ImportRecord>
  try {
    if (held.phase === 'planning') {
      const prepared = await prepare(ctx, held, budget)
      if (!('plan' in prepared)) return { state: importState(await save({})), ran: true }
      const { total, plan, archive, skipped } = prepared
      return { state: importState(await save({ phase: 'creating', total, plan, archive, skipped })), ran: true }
    }
    const plan = await planOf(ctx, held)
    if (held.phase === 'creating') {
      const { made, done, at } = await createStep(ctx, held, plan, after)
      return { state: importState(await save({ made, phase: done ? 'filling' : 'creating' })), ran: true, ...(done ? {} : { at }) }
    }
    const { filled, done, left, limited, at } = await fillStep(ctx, held, plan, budget, after)
    const skipped = left.length ? { skipped: [...new Set([...(held.skipped ?? []), ...left])].slice(0, 20) } : {}
    return { state: importState(await save({ filled, phase: done ? 'done' : 'filling', ...skipped })), ran: true, limited, ...(done ? {} : { at }) }
  } catch (err) {
    const { error, resumable } = failureOf(err)
    return { state: importState(await save({ phase: 'failed', error, failedIn: resumable ? held.phase : null })), ran: true }
  }
}
