import { defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { employmentsOfEmployee } from './hr'
import { dropWaits } from './import'
import { listAll, type Ctx } from './model'

/**
 * Everything Leave keeps about one employment, gone (OPEN-263), once HR Core's retention of the person ended:
 * absences, sick notes, births, notices, reductions, the facts and policies for the person, the account's sync
 * record, the holidays kept ahead and the returns from leave. Records HR marked as kept (a dispute) stay. Each purge is in the platform's
 * audit log (who purged which id, never what it held). Answers how many records went.
 *
 * Once HR Core erased the person (`erased`), the leave account's journal goes too: the platform lets a journal
 * forget an employment its holder erased with the person (ADR 0093). After `reduced` it stays, as HR Core still
 * keeps the employment.
 */
export async function forgetEmployment(ctx: Ctx, employment: string, erased = false): Promise<number> {
  let purged = 0
  const gone = async (name: 'absences' | 'certificates' | 'births' | 'notices' | 'reductions' | 'facts' | 'policies' | 'accountSyncs' | 'holidaysAhead' | 'leaveReturns', id: string) => {
    const col = ctx.db.collection(name)
    await col.delete(id)
    purged += await col.purge(id)
  }
  for (const c of await listAll(ctx, 'certificates', { employment })) if (!c.kept) await gone('certificates', c.id)
  for (const b of await listAll(ctx, 'births', { employment })) await gone('births', b.id)
  for (const a of await listAll(ctx, 'absences', { employment })) if (!a.kept) await gone('absences', a.id)
  for (const n of await listAll(ctx, 'notices', { employment })) if (!n.kept) await gone('notices', n.id)
  for (const r of await listAll(ctx, 'reductions', { employment })) await gone('reductions', r.id)
  for (const f of await listAll(ctx, 'facts', { employment })) await gone('facts', f.id)
  for (const p of await listAll(ctx, 'policies', { employment })) await gone('policies', p.id)
  for (const h of await listAll(ctx, 'holidaysAhead', { employment })) await gone('holidaysAhead', h.id)
  for (const s of await listAll(ctx, 'accountSyncs', { employment })) await gone('accountSyncs', s.id)
  for (const r of await listAll(ctx, 'leaveReturns', { employment })) await gone('leaveReturns', r.id)
  if (erased) purged += await forgetLedger(ctx, employment)
  await ctx.timers.cancel({ trigger: 'syncTimer', key: `sync:${employment.replace(/[^A-Za-z0-9_:./-]/g, '_')}`.slice(0, 160) })
  return purged
}

/** Every entry of the employment's leave account, purged in batches; refused while HR Core has not erased the employment. */
async function forgetLedger(ctx: Ctx, employment: string): Promise<number> {
  let forgotten = 0
  for (let more = true; more; ) {
    const r = await ctx.db.collection('ledger').forget({ field: 'employment', value: employment, because: 'erased' })
    forgotten += r.forgotten
    more = r.more
  }
  return forgotten
}

/** The employments of an HR Core person Leave keeps an account for: those it named on the account, and those HR Core still shows. */
async function employmentsOf(ctx: Ctx, employee: string): Promise<string[]> {
  const named = (await listAll(ctx, 'accountSyncs', { employee })).map((s) => s.employment)
  const shown = await employmentsOfEmployee(ctx, employee).then(
    (list) => list.map((e) => e.ref),
    (err: unknown) => {
      // HR Core may already have removed them: what Leave named is enough.
      if (err instanceof OpenBaseError) return []
      throw err
    },
  )
  return [...new Set([...named, ...shown])]
}

export async function forgetEmployee(ctx: Ctx, employee: string, erased = false): Promise<number> {
  let purged = 0
  // Rows an import kept until the person's account came (F3) hold what the file said of them: they go with the rest.
  purged += await dropWaits(ctx, await listAll(ctx, 'importWaits', { employee }))
  for (const employment of await employmentsOf(ctx, employee)) purged += await forgetEmployment(ctx, employment, erased)
  return purged
}

/** HR Core reduced a former person to the small record after the retention period. */
export const onEmployeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Removes a person’s leave records when HR Core’s retention ends' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})

/** HR Core deleted the person for good: the leave account goes with the rest. */
export const onEmployeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Removes a person’s leave records and leave account when HR Core erases the person' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref, true)
})
