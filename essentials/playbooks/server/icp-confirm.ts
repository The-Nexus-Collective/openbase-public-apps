import { OpenBaseError, type ActionContext, type AtomicRecordOperation } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import type { MarketPersona, StructuredIcp } from '../openbase.app'
import { renderIcpSummary, sanitizePersonas, sanitizeStructuredIcp } from './intelligence'

type PlaybooksCollections = (typeof app)['collections']
export type ConfirmIcpCtx = Pick<ActionContext<PlaybooksCollections>, 'db' | 'user'>

export type ConfirmIcpInput = {
  marketId: string
  suggestionId?: string | null
  icp?: StructuredIcp | null
  personas?: MarketPersona[] | null
  icpSummary?: string | null
  readers: string[]
}

async function loadPersonaRows(db: ConfirmIcpCtx['db'], icpVersionId: string) {
  return db.collection('icpPersonas').list({
    where: { icpVersion: icpVersionId },
    orderBy: { field: 'createdAt', direction: 'asc' },
    limit: 10,
  })
}

function toMarketPersonas(
  rows: readonly { role: string; pains?: string[] | null; objections?: string[] | null; language: string }[],
): MarketPersona[] {
  return rows.slice(0, 4).map((r) => ({
    role: r.role,
    pains: Array.isArray(r.pains) ? r.pains : [],
    objections: Array.isArray(r.objections) ? r.objections : [],
    language: r.language,
  }))
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Confirms an ICP version and updates the market pointer in a single atomic batch with expected-version checks.
 * - Retrying after a partial failure (version already confirmed, market pointer incomplete) completes the pointer.
 * - Edits made while confirming a suggestion are saved as a new revision; the suggested revision is never rewritten.
 */
export async function executeConfirmIcp(input: ConfirmIcpInput, ctx: ConfirmIcpCtx) {
  const market = await ctx.db.collection('markets').get(input.marketId)
  if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')

  const currentConfirmedRev = market.icpConfirmedRevision ?? 0
  const allVersions = await ctx.db.collection('icpVersions').list({ where: { market: market.id }, limit: 200 })

  if (input.suggestionId) {
    const suggestionRow = await ctx.db.collection('icpVersions').get(input.suggestionId)
    if (!suggestionRow || suggestionRow.market !== market.id) {
      throw new OpenBaseError(404, 'not_found', 'ICP suggestion not found for this market.')
    }

    const storedPersonaRows = await loadPersonaRows(ctx.db, suggestionRow.id)
    const storedPersonas = toMarketPersonas(storedPersonaRows)
    const suggestionIcp = sanitizeStructuredIcp(suggestionRow.icp)

    const finalIcp = input.icp !== undefined && input.icp !== null ? sanitizeStructuredIcp(input.icp) : suggestionIcp
    const finalPersonas =
      input.personas !== undefined && input.personas !== null ? sanitizePersonas(input.personas) : sanitizePersonas(storedPersonas)
    if (!finalIcp) throw new OpenBaseError(400, 'invalid', 'ICP must include at least one industry, size, region or buying trigger.')
    if (!finalPersonas) throw new OpenBaseError(400, 'invalid', 'Provide between 2 and 4 valid buying personas with role, pains and language.')

    const trimmedInputSummary = input.icpSummary !== undefined && input.icpSummary !== null ? input.icpSummary.trim() : undefined
    const finalSummary = trimmedInputSummary || suggestionRow.summary || renderIcpSummary(finalIcp, finalPersonas)

    const hasEdits =
      (input.icp !== undefined && input.icp !== null && !sameJson(finalIcp, suggestionIcp)) ||
      (input.personas !== undefined && input.personas !== null && !sameJson(finalPersonas, storedPersonas)) ||
      (trimmedInputSummary !== undefined && trimmedInputSummary !== (suggestionRow.summary ?? ''))

    if (suggestionRow.status === 'superseded') {
      throw new OpenBaseError(
        409,
        'conflict',
        'This ICP suggestion is stale because a newer ICP version has already been confirmed.',
      )
    }

    if (suggestionRow.status === 'confirmed' && !hasEdits) {
      if (suggestionRow.revision < currentConfirmedRev) {
        throw new OpenBaseError(
          409,
          'conflict',
          'This ICP version is stale because a newer ICP version has already been confirmed.',
        )
      }
      const pointerComplete =
        market.confirmedIcpVersion === suggestionRow.id &&
        market.icpConfirmedRevision === suggestionRow.revision &&
        Boolean(market.icpConfirmedAt) &&
        sameJson(sanitizeStructuredIcp(market.icpStructured), finalIcp) &&
        (market.icpSummary ?? '') === finalSummary
      if (pointerComplete) {
        return { market, version: { ...suggestionRow, personas: storedPersonas }, alreadyConfirmed: true }
      }

      // Partial failure recovery: version was marked confirmed before the market pointer completed.
      const now = suggestionRow.confirmedAt ?? new Date().toISOString()
      const supersedeOps: AtomicRecordOperation<PlaybooksCollections>[] = allVersions
        .filter((v) => v.id !== suggestionRow.id && v.status === 'confirmed' && v.revision < suggestionRow.revision)
        .map((v) => ({
          op: 'update',
          collection: 'icpVersions',
          id: v.id,
          patch: { status: 'superseded' },
          expectedVersion: v.version,
        }))

      const ops: AtomicRecordOperation<PlaybooksCollections>[] = [
        ...supersedeOps,
        {
          op: 'update',
          collection: 'markets',
          id: market.id,
          patch: {
            icpStructured: finalIcp,
            confirmedIcpVersion: suggestionRow.id,
            icpSummary: finalSummary,
            icpConfirmedAt: now,
            icpConfirmedRevision: suggestionRow.revision,
          },
          expectedVersion: market.version,
        },
      ]
      const checks = [
        { collection: 'icpVersions' as const, id: suggestionRow.id, expectedVersion: suggestionRow.version },
        ...storedPersonaRows.map((p) => ({ collection: 'icpPersonas' as const, id: p.id, expectedVersion: p.version })),
      ]
      const { results } = await ctx.db.atomic({ checks, operations: ops })
      const updatedMarket = results[results.length - 1] as typeof market
      return { market: updatedMarket, version: { ...suggestionRow, personas: storedPersonas }, alreadyConfirmed: false }
    }

    if (suggestionRow.status === 'confirmed' && hasEdits && suggestionRow.revision < currentConfirmedRev) {
      throw new OpenBaseError(
        409,
        'conflict',
        'This ICP version is stale because a newer ICP version has already been confirmed.',
      )
    }

    if (suggestionRow.status === 'suggested' && suggestionRow.baseConfirmedRevision < currentConfirmedRev) {
      try {
        await ctx.db.collection('icpVersions').update(
          suggestionRow.id,
          { status: 'superseded' },
          { expectedVersion: suggestionRow.version },
        )
      } catch {
        // Ignore concurrent status transition; conflict is still reported below.
      }
      throw new OpenBaseError(
        409,
        'conflict',
        'This ICP suggestion is stale because the confirmed ICP changed after it was generated. Derive a fresh suggestion instead.',
      )
    }

    const now = new Date().toISOString()

    // Edits made while confirming are saved as a new revision, leaving the suggested revision untouched.
    if (hasEdits) {
      const nextRevision = allVersions.reduce((max, v) => Math.max(max, v.revision), 0) + 1
      const versionsToSupersede = allVersions.filter(
        (v) =>
          v.id === suggestionRow.id ||
          v.status === 'confirmed' ||
          (v.status === 'suggested' && v.baseConfirmedRevision < nextRevision),
      )

      const ops: AtomicRecordOperation<PlaybooksCollections>[] = [
        ...versionsToSupersede.map((v) => ({
          op: 'update' as const,
          collection: 'icpVersions' as const,
          id: v.id,
          patch: { status: 'superseded' },
          expectedVersion: v.version,
        })),
        {
          op: 'insert',
          collection: 'icpVersions',
          as: 'confirmedVersion',
          data: {
            market: market.id,
            revision: nextRevision,
            baseConfirmedRevision: currentConfirmedRev,
            status: 'confirmed',
            icp: finalIcp,
            summary: finalSummary,
            rationale: suggestionRow.rationale ?? null,
            confirmedAt: now,
            confirmedBy: ctx.user.id,
            readers: input.readers,
          },
        },
        ...finalPersonas.map((persona) => ({
          op: 'insert' as const,
          collection: 'icpPersonas' as const,
          data: {
            market: market.id,
            icpVersion: { result: 'confirmedVersion' },
            role: persona.role,
            pains: persona.pains,
            objections: persona.objections,
            language: persona.language,
            readers: input.readers,
          },
        })),
        {
          op: 'update',
          collection: 'markets',
          id: market.id,
          patch: {
            icpStructured: finalIcp,
            confirmedIcpVersion: { result: 'confirmedVersion' },
            icpSummary: finalSummary,
            icpConfirmedAt: now,
            icpConfirmedRevision: nextRevision,
          },
          expectedVersion: market.version,
        },
      ]

      const insertIndex = versionsToSupersede.length
      const { results } = await ctx.db.atomic({ operations: ops })
      const confirmedRow = results[insertIndex] as typeof suggestionRow
      const updatedMarket = results[results.length - 1] as typeof market
      return { market: updatedMarket, version: { ...confirmedRow, personas: finalPersonas }, alreadyConfirmed: false }
    }

    // Confirming the suggested revision verbatim without edits.
    const versionsToSupersede = allVersions.filter(
      (v) =>
        v.id !== suggestionRow.id &&
        (v.status === 'confirmed' || (v.status === 'suggested' && v.baseConfirmedRevision < suggestionRow.revision)),
    )
    const ops: AtomicRecordOperation<PlaybooksCollections>[] = [
      ...versionsToSupersede.map((v) => ({
        op: 'update' as const,
        collection: 'icpVersions' as const,
        id: v.id,
        patch: { status: 'superseded' },
        expectedVersion: v.version,
      })),
      {
        op: 'update',
        collection: 'icpVersions',
        id: suggestionRow.id,
        patch: {
          status: 'confirmed',
          confirmedAt: now,
          confirmedBy: ctx.user.id,
        },
        expectedVersion: suggestionRow.version,
      },
      {
        op: 'update',
        collection: 'markets',
        id: market.id,
        patch: {
          icpStructured: finalIcp,
          confirmedIcpVersion: suggestionRow.id,
          icpSummary: finalSummary,
          icpConfirmedAt: now,
          icpConfirmedRevision: suggestionRow.revision,
        },
        expectedVersion: market.version,
      },
    ]
    const checks = storedPersonaRows.map((p) => ({
      collection: 'icpPersonas' as const,
      id: p.id,
      expectedVersion: p.version,
    }))
    const confirmIndex = versionsToSupersede.length
    const { results } = await ctx.db.atomic({ checks, operations: ops })
    const confirmedRow = results[confirmIndex] as typeof suggestionRow
    const updatedMarket = results[results.length - 1] as typeof market
    return { market: updatedMarket, version: { ...confirmedRow, personas: finalPersonas }, alreadyConfirmed: false }
  }

  // Direct edit & confirm (no suggestion id): always inserts a new revision atomically unless identical to current confirmed.
  const finalIcp = sanitizeStructuredIcp(input.icp)
  const finalPersonas = sanitizePersonas(input.personas)
  if (!finalIcp) throw new OpenBaseError(400, 'invalid', 'Provide a structured ICP or a suggestion id to confirm.')
  if (!finalPersonas) throw new OpenBaseError(400, 'invalid', 'Provide between 2 and 4 valid buying personas with role, pains and language.')

  const finalSummary = input.icpSummary?.trim() || renderIcpSummary(finalIcp, finalPersonas)
  const confirmedVersions = allVersions
    .filter((v) => v.status === 'confirmed')
    .sort((a, b) => b.revision - a.revision)
  const currentConfirmed = confirmedVersions[0] ?? null
  const currentConfirmedPersonaRows = currentConfirmed ? await loadPersonaRows(ctx.db, currentConfirmed.id) : []
  const currentConfirmedPersonas = toMarketPersonas(currentConfirmedPersonaRows)

  if (
    currentConfirmed &&
    sameJson(sanitizeStructuredIcp(currentConfirmed.icp), finalIcp) &&
    sameJson(currentConfirmedPersonas, finalPersonas) &&
    (currentConfirmed.summary ?? '') === finalSummary
  ) {
    const pointerComplete =
      market.confirmedIcpVersion === currentConfirmed.id &&
      market.icpConfirmedRevision === currentConfirmed.revision &&
      Boolean(market.icpConfirmedAt)
    if (pointerComplete) {
      return { market, version: { ...currentConfirmed, personas: currentConfirmedPersonas }, alreadyConfirmed: true }
    }
    if (currentConfirmed.revision >= currentConfirmedRev) {
      const now = currentConfirmed.confirmedAt ?? new Date().toISOString()
      const ops: AtomicRecordOperation<PlaybooksCollections>[] = [
        {
          op: 'update',
          collection: 'markets',
          id: market.id,
          patch: {
            icpStructured: finalIcp,
            confirmedIcpVersion: currentConfirmed.id,
            icpSummary: finalSummary,
            icpConfirmedAt: now,
            icpConfirmedRevision: currentConfirmed.revision,
          },
          expectedVersion: market.version,
        },
      ]
      const checks = [
        { collection: 'icpVersions' as const, id: currentConfirmed.id, expectedVersion: currentConfirmed.version },
        ...currentConfirmedPersonaRows.map((p) => ({ collection: 'icpPersonas' as const, id: p.id, expectedVersion: p.version })),
      ]
      const { results } = await ctx.db.atomic({ checks, operations: ops })
      const updatedMarket = results[0] as typeof market
      return { market: updatedMarket, version: { ...currentConfirmed, personas: currentConfirmedPersonas }, alreadyConfirmed: false }
    }
  }

  const now = new Date().toISOString()
  const nextRevision = allVersions.reduce((max, v) => Math.max(max, v.revision), 0) + 1
  const versionsToSupersede = allVersions.filter((v) => v.status === 'confirmed' || v.status === 'suggested')
  const ops: AtomicRecordOperation<PlaybooksCollections>[] = [
    ...versionsToSupersede.map((v) => ({
      op: 'update' as const,
      collection: 'icpVersions' as const,
      id: v.id,
      patch: { status: 'superseded' },
      expectedVersion: v.version,
    })),
    {
      op: 'insert',
      collection: 'icpVersions',
      as: 'confirmedVersion',
      data: {
        market: market.id,
        revision: nextRevision,
        baseConfirmedRevision: currentConfirmedRev,
        status: 'confirmed',
        icp: finalIcp,
        summary: finalSummary,
        rationale: null,
        confirmedAt: now,
        confirmedBy: ctx.user.id,
        readers: input.readers,
      },
    },
    ...finalPersonas.map((persona) => ({
      op: 'insert' as const,
      collection: 'icpPersonas' as const,
      data: {
        market: market.id,
        icpVersion: { result: 'confirmedVersion' },
        role: persona.role,
        pains: persona.pains,
        objections: persona.objections,
        language: persona.language,
        readers: input.readers,
      },
    })),
    {
      op: 'update',
      collection: 'markets',
      id: market.id,
      patch: {
        icpStructured: finalIcp,
        confirmedIcpVersion: { result: 'confirmedVersion' },
        icpSummary: finalSummary,
        icpConfirmedAt: now,
        icpConfirmedRevision: nextRevision,
      },
      expectedVersion: market.version,
    },
  ]

  const insertIndex = versionsToSupersede.length
  const { results } = await ctx.db.atomic({ operations: ops })
  const confirmedRow = results[insertIndex] as (typeof allVersions)[number]
  const updatedMarket = results[results.length - 1] as typeof market
  return { market: updatedMarket, version: { ...confirmedRow, personas: finalPersonas }, alreadyConfirmed: false }
}
