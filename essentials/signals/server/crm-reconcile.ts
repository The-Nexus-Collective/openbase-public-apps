import { PIPELINE_CRM_REQUIRED_HINT, type LocalizedHint } from '../shared/crm-hints'
import { contracts, textOf } from './contracts'
import { handleLeadChangedForDossierRefresh } from './dossier'
import type { Ctx } from './sourcing-pipeline'

export const DEFAULT_RECONCILE_BATCH = 50
const WINDOW_PAGE_SIZE = 100
const MAX_SCAN_PAGES = 20
const MAX_CHANGES_PAGES = 10

type ResolvedLegacyAccount = {
  targetAccountRef: string
  organizationRef: string | null
}

type ResolvedLegacyLead = {
  leadV2Ref: string
  personRef: string | null
  organizationRef: string | null
  targetAccountRef: string | null
}

export type ReconcileRefsResult = {
  mapped: {
    tamCandidates: number
    sourcedPeople: number
    dossierRefreshes: number
  }
  unmapped: {
    tamCandidates: number
    sourcedPeople: number
    dossierRefreshes: number
  }
  hasMore: boolean
  leadChangesHandled: number
  holderMissing: boolean
  hint?: LocalizedHint
}

function isLegacyAccountRef(ref: string | null | undefined): ref is string {
  return typeof ref === 'string' && ref.startsWith('account@1:')
}

function isLegacyLeadRef(ref: string | null | undefined): ref is string {
  return typeof ref === 'string' && ref.startsWith('lead@1:')
}

async function ensureSyncState(
  ctx: Ctx,
  patch?: { leadSyncCursor?: string | null; lastReconciledAt?: string },
) {
  const [existing] = await ctx.db.collection('crmSyncState').list({ where: { scope: 'workspace' }, limit: 1 })
  if (existing) {
    if (!patch) return existing
    return ctx.db.collection('crmSyncState').update(existing.id, {
      ...(patch.leadSyncCursor !== undefined ? { leadSyncCursor: patch.leadSyncCursor } : {}),
      ...(patch.lastReconciledAt !== undefined ? { lastReconciledAt: patch.lastReconciledAt } : {}),
    })
  }
  return ctx.db.collection('crmSyncState').insert({
    scope: 'workspace',
    leadSyncCursor: patch?.leadSyncCursor ?? null,
    lastReconciledAt: patch?.lastReconciledAt ?? null,
  })
}

async function lookupLegacyAccount(
  ctx: Ctx,
  legacyRef: string,
  cache: Map<string, ResolvedLegacyAccount | null>,
): Promise<ResolvedLegacyAccount | null> {
  if (cache.has(legacyRef)) return cache.get(legacyRef) ?? null
  const res = await contracts(ctx.formats)
    .list('target-account@1', { where: { legacyAccount: legacyRef }, limit: 1 })
    .catch(() => null)
  const hit = res?.items[0]
  const resolved: ResolvedLegacyAccount | null = hit
    ? { targetAccountRef: hit.ref, organizationRef: textOf(hit.organization) }
    : null
  cache.set(legacyRef, resolved)
  return resolved
}

async function lookupLegacyLead(
  ctx: Ctx,
  legacyRef: string,
  cache: Map<string, ResolvedLegacyLead | null>,
): Promise<ResolvedLegacyLead | null> {
  if (cache.has(legacyRef)) return cache.get(legacyRef) ?? null
  const res = await contracts(ctx.formats)
    .list('lead@2', { where: { legacyLead: legacyRef }, limit: 1 })
    .catch(() => null)
  const hit = res?.items[0]
  const resolved: ResolvedLegacyLead | null = hit
    ? {
        leadV2Ref: hit.ref,
        personRef: textOf(hit.person),
        organizationRef: textOf(hit.organization),
        targetAccountRef: textOf(hit.targetAccount),
      }
    : null
  cache.set(legacyRef, resolved)
  return resolved
}

async function probePipelineAndCrmHolders(ctx: Ctx): Promise<boolean> {
  // Probing via an optional action (`lead@2.dossier` or `lead@2.checkDomain` would fail without a target/market);
  // instead check whether `target-account@1` or `lead@2` has any holder records or `lead@2.checkDomain` answers non-`none`.
  const client = contracts(ctx.formats)
  const [taList, leadList] = await Promise.all([
    client.list('target-account@1', { limit: 1 }).catch(() => ({ items: [], next: null })),
    client.list('lead@2', { limit: 1 }).catch(() => ({ items: [], next: null })),
  ])
  if (taList.items.length > 0 || leadList.items.length > 0) return true
  const domainProbe = await client
    .call('lead@2', 'checkDomain', { market: 'market@1:00000000-0000-4000-8000-000000000000:00000000-0000-4000-8000-000000000000', domain: 'probe.invalid' })
    .catch((err: unknown) => {
      // A holder-scoped error (e.g. forbidden/not_found) still proves a holder is installed.
      return err ? { status: 'ok' as const, result: {} } : { status: 'none' as const }
    })
  return domainProbe.status !== 'none'
}

type LegacyRefRow = {
  id: string
  accountRef?: string | null
  leadRef?: string | null
  organizationRef?: string | null
  personRef?: string | null
  targetAccountRef?: string | null
  leadV2Ref?: string | null
}

async function reconcileCollection(
  ctx: Ctx,
  collection: 'tamCandidates' | 'sourcedPeople' | 'dossierRefreshes',
  budget: { remaining: number },
  accountCache: Map<string, ResolvedLegacyAccount | null>,
  leadCache: Map<string, ResolvedLegacyLead | null>,
): Promise<{ mapped: number; unmapped: number; hasMore: boolean }> {
  let mapped = 0
  let unmapped = 0
  let hasMore = false
  let after: string | undefined

  for (let page = 0; page < MAX_SCAN_PAGES; page++) {
    const win = await ctx.db.collection(collection).window({
      limit: WINDOW_PAGE_SIZE,
      ...(after ? { after } : {}),
    })
    const rows = win.items as unknown as LegacyRefRow[]

    for (const row of rows) {
      const needsAccount = isLegacyAccountRef(row.accountRef) && !row.targetAccountRef
      const needsLead = isLegacyLeadRef(row.leadRef) && !row.leadV2Ref
      if (!needsAccount && !needsLead) continue

      if (budget.remaining <= 0) {
        hasMore = true
        return { mapped, unmapped, hasMore }
      }
      budget.remaining -= 1

      const accResolved = needsAccount && isLegacyAccountRef(row.accountRef)
        ? await lookupLegacyAccount(ctx, row.accountRef, accountCache)
        : null
      const leadResolved = needsLead && isLegacyLeadRef(row.leadRef)
        ? await lookupLegacyLead(ctx, row.leadRef, leadCache)
        : null

      const targetAccountRef = row.targetAccountRef ?? accResolved?.targetAccountRef ?? leadResolved?.targetAccountRef ?? null
      const organizationRef = row.organizationRef ?? accResolved?.organizationRef ?? leadResolved?.organizationRef ?? null
      const leadV2Ref = row.leadV2Ref ?? leadResolved?.leadV2Ref ?? null
      const personRef = row.personRef ?? leadResolved?.personRef ?? null

      const changed =
        (targetAccountRef && targetAccountRef !== row.targetAccountRef) ||
        (organizationRef && organizationRef !== row.organizationRef) ||
        (leadV2Ref && leadV2Ref !== row.leadV2Ref) ||
        (personRef && personRef !== row.personRef)

      if (changed) {
        await ctx.db.collection(collection).update(row.id, {
          ...(targetAccountRef ? { targetAccountRef } : {}),
          ...(organizationRef ? { organizationRef } : {}),
          ...(leadV2Ref ? { leadV2Ref } : {}),
          ...(personRef ? { personRef } : {}),
        })
        mapped += 1
      } else {
        unmapped += 1
      }
    }

    if (!win.hasAfter || !win.after) break
    after = win.after
  }

  return { mapped, unmapped, hasMore }
}

/**
 * Reconciles missed `lead@2` changes via `ctx.formats.changes('lead@2', { cursor })` (ADR 0013)
 * so dossier refreshes requested via `dossierRequestedAt` are never lost if a contract event was missed.
 */
export async function reconcileLeadChanges(ctx: Ctx): Promise<number> {
  const client = contracts(ctx.formats)
  if (typeof client.changes !== 'function') return 0

  const state = await ensureSyncState(ctx)
  let cursor = state.leadSyncCursor ?? undefined
  let handled = 0

  for (let page = 0; page < MAX_CHANGES_PAGES; page++) {
    const res = await client
      .changes('lead@2', { ...(cursor ? { cursor } : {}), limit: 100 })
      .catch(() => null)
    if (!res) break

    for (const item of res.items) {
      if (typeof item.ref !== 'string') continue
      if (item.removed === true) {
        await handleLeadChangedForDossierRefresh(ctx, item.ref)
        continue
      }
      const requestedAt = textOf(item.dossierRequestedAt)
      if (requestedAt) {
        const started = await handleLeadChangedForDossierRefresh(ctx, item.ref)
        if (started) handled += 1
      } else {
        // Also check whether an existing in-flight refresh needs to be superseded on erasure/suppression.
        const [existing] = await ctx.db.collection('dossierRefreshes').list({ where: { leadV2Ref: item.ref }, limit: 1 })
        if (existing && (existing.status === 'running' || existing.refreshState !== null)) {
          await handleLeadChangedForDossierRefresh(ctx, item.ref)
        }
      }
    }

    cursor = res.cursor
    if (!res.more) break
  }

  if (cursor && cursor !== state.leadSyncCursor) {
    await ensureSyncState(ctx, { leadSyncCursor: cursor })
  }
  return handled
}

/**
 * Resumable legacy-ref reconciliation across `tamCandidates`, `sourcedPeople`, and `dossierRefreshes`,
 * mapping legacy `account@1` refs via `target-account@1` (`where: { legacyAccount }`) and legacy
 * `lead@1` refs via `lead@2` (`where: { legacyLead }`), plus `lead@2` changes-feed catch-up.
 */
export async function reconcileLegacyRefs(
  ctx: Ctx,
  opts: { batchSize?: number; includeLeadChanges?: boolean } = {},
): Promise<ReconcileRefsResult> {
  const batchSize = Math.max(1, Math.min(200, Math.trunc(opts.batchSize ?? DEFAULT_RECONCILE_BATCH)))
  const hasHolder = await probePipelineAndCrmHolders(ctx)
  if (!hasHolder) {
    return {
      mapped: { tamCandidates: 0, sourcedPeople: 0, dossierRefreshes: 0 },
      unmapped: { tamCandidates: 0, sourcedPeople: 0, dossierRefreshes: 0 },
      hasMore: false,
      leadChangesHandled: 0,
      holderMissing: true,
      hint: PIPELINE_CRM_REQUIRED_HINT,
    }
  }

  const budget = { remaining: batchSize }
  const accountCache = new Map<string, ResolvedLegacyAccount | null>()
  const leadCache = new Map<string, ResolvedLegacyLead | null>()

  const tam = await reconcileCollection(ctx, 'tamCandidates', budget, accountCache, leadCache)
  const sourced = await reconcileCollection(ctx, 'sourcedPeople', budget, accountCache, leadCache)
  const refreshes = await reconcileCollection(ctx, 'dossierRefreshes', budget, accountCache, leadCache)

  const leadChangesHandled = opts.includeLeadChanges === false ? 0 : await reconcileLeadChanges(ctx)

  await ensureSyncState(ctx, {
    lastReconciledAt: new Date().toISOString(),
  })

  return {
    mapped: {
      tamCandidates: tam.mapped,
      sourcedPeople: sourced.mapped,
      dossierRefreshes: refreshes.mapped,
    },
    unmapped: {
      tamCandidates: tam.unmapped,
      sourcedPeople: sourced.unmapped,
      dossierRefreshes: refreshes.unmapped,
    },
    hasMore: tam.hasMore || sourced.hasMore || refreshes.hasMore,
    leadChangesHandled,
    holderMissing: false,
  }
}
