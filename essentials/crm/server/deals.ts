import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  CRM_LOCALES,
  DEFAULT_PIPELINE_KEY,
  DEFAULT_PIPELINE_LABELS,
  DEFAULT_STAGES,
  STAGE_KINDS,
  type LocalizedLabels,
  type StageKind,
} from '../shared/constants'
import { addDays, inEffect, isDate } from '../shared/dates'
import { cleanText, normalizeCurrency, normalizeKey } from '../shared/normalize'
import { assignCustomerNumberIfNeeded } from './customer-numbers'
import {
  canAppReadRecord,
  conflict,
  existingRecord,
  invalid,
  isConflictError,
  listAll,
  notFound,
  optionalOwnId,
  readerGrant,
  refInput,
  requireAdmin,
  requireCallerOrEditor,
  requireEditor,
  requireOwnId,
  requireReaderOrMember,
  requiredRefInput,
  resolveMergedOrganization,
  resolveMergedPerson,
  todayDate,
  type Ctx,
  type Rec,
} from './model'

function normalizeLabels(raw: unknown, field = 'labels'): LocalizedLabels {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid(`${field} must provide labels for en, de, pl and nb`)
  }
  const obj = raw as Record<string, unknown>
  const out: Partial<LocalizedLabels> = {}
  for (const locale of CRM_LOCALES) {
    const val = cleanText(obj[locale])
    if (!val || val.length > 120) {
      throw invalid(`Missing or invalid ${locale} label`, [`${field}.${locale}: required (1–120 chars)`])
    }
    out[locale] = val
  }
  return out as LocalizedLabels
}

export function validateAmountCurrency(amount: number | null | undefined, currency: string | null | undefined): { amount: number | null; currency: string | null } {
  const hasAmount = amount !== undefined && amount !== null
  const hasCurrency = currency !== undefined && currency !== null && currency.trim() !== ''
  if (hasAmount !== hasCurrency) {
    throw invalid('Amount and currency must both be provided or both be omitted', ['amount: pair with currency', 'currency: pair with amount'])
  }
  if (!hasAmount) return { amount: null, currency: null }
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0) {
    throw invalid('Amount must be a non-negative integer in minor units', ['amount: non-negative integer'])
  }
  const normCurrency = normalizeCurrency(currency)
  if (!normCurrency) {
    throw invalid('Currency must be a 3-letter ISO code', ['currency: 3 uppercase letters, e.g. EUR'])
  }
  return { amount, currency: normCurrency }
}

/** Seeds the default workspace pipeline and its stages in all four languages on first use. */
export async function ensureDefaultPipeline(ctx: Ctx): Promise<Rec<'pipelines'>> {
  const existing = await listAll(ctx, 'pipelines')
  if (existing.length > 0) {
    return existing.find((p) => p.isDefault) ?? existing.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0]!
  }
  try {
    const created = await ctx.db.collection('pipelines').insert({
      key: DEFAULT_PIPELINE_KEY,
      name: DEFAULT_PIPELINE_LABELS.en,
      labels: DEFAULT_PIPELINE_LABELS,
      isDefault: true,
      sortOrder: 0,
    })
    for (const s of DEFAULT_STAGES) {
      await ctx.db.collection('stages').insert({
        pipeline: created.id,
        key: s.key,
        sortOrder: s.sortOrder,
        probability: s.probability,
        labels: s.labels,
        kind: s.kind,
      })
    }
    return created
  } catch (err) {
    if (isConflictError(err)) {
      const raced = await listAll(ctx, 'pipelines')
      if (raced.length > 0) return raced.find((p) => p.isDefault) ?? raced[0]!
    }
    throw err
  }
}

async function resolvePipelineStage(ctx: Ctx, pipelineKey?: string | null, stageKey?: string | null): Promise<{ pipeline: Rec<'pipelines'>; stage: Rec<'stages'> }> {
  const defaultPipe = await ensureDefaultPipeline(ctx)
  const allPipelines = await listAll(ctx, 'pipelines')
  const pipe = pipelineKey ? allPipelines.find((p) => p.key === pipelineKey) : defaultPipe
  if (!pipe) throw invalid(`Unknown pipeline "${pipelineKey}"`, ['pipeline: does not exist'])
  const pipeStages = (await listAll(ctx, 'stages', { pipeline: pipe.id })).sort((a, b) => a.sortOrder - b.sortOrder)
  if (!pipeStages.length) throw conflict(`Pipeline "${pipe.key}" has no stages configured`)
  const stage = stageKey ? pipeStages.find((s) => s.key === stageKey) : pipeStages.find((s) => s.kind === 'open') ?? pipeStages[0]
  if (!stage) throw invalid(`Stage "${stageKey}" does not exist in pipeline "${pipe.key}"`, ['stage: must belong to the pipeline'])
  return { pipeline: pipe, stage }
}

/**
 * Writes a dated history snapshot for a deal. Closes any earlier open entry on the previous day
 * so queries for any past date `on` yield one unambiguous snapshot.
 */
export async function recordDealHistory(ctx: Ctx, deal: Rec<'deals'>, date: string = todayDate()): Promise<void> {
  const nowIso = new Date().toISOString()
  const entries = await listAll(ctx, 'dealHistory', { deal: deal.id })
  const openEntry = entries.find((e) => !e.validTo)
  if (openEntry && openEntry.validFrom === date) {
    await ctx.db.collection('dealHistory').update(openEntry.id, {
      recordedAt: nowIso,
      pipeline: deal.pipeline,
      stage: deal.stage,
      owner: deal.owner ?? null,
      amount: deal.amount ?? null,
      currency: deal.currency ?? null,
    })
    return
  }
  if (openEntry && openEntry.validFrom < date) {
    await ctx.db.collection('dealHistory').update(openEntry.id, { validTo: addDays(date, -1) })
  }
  await ctx.db.collection('dealHistory').insert({
    deal: deal.id,
    validFrom: date,
    validTo: null,
    recordedAt: nowIso,
    pipeline: deal.pipeline,
    stage: deal.stage,
    owner: deal.owner ?? null,
    amount: deal.amount ?? null,
    currency: deal.currency ?? null,
  })
}

export async function promoteOrganizationOnWonDeal(ctx: Ctx, organizationId: string | null | undefined): Promise<void> {
  if (!organizationId) return
  const org = await ctx.db.collection('organizations').get(organizationId)
  if (!org || org.state === 'merged') return
  if (org.state === 'prospect' || org.state === 'former') {
    await ctx.db.collection('organizations').transition(org.id, 'becomeCustomer')
  }
  await assignCustomerNumberIfNeeded(ctx, { kind: 'organization', id: org.id })
}

export async function promotePersonOnWonDeal(ctx: Ctx, personId: string | null | undefined): Promise<void> {
  if (!personId) return
  const person = await ctx.db.collection('people').get(personId)
  if (!person || person.state === 'merged' || person.state === 'erased') return
  if (person.state === 'prospect' || person.state === 'former') {
    await ctx.db.collection('people').transition(person.id, 'becomeCustomer')
  }
  await assignCustomerNumberIfNeeded(ctx, { kind: 'person', id: person.id })
}

export async function openDealCore(
  ctx: Ctx,
  input: {
    title: string
    organization?: string | null
    person?: string | null
    pipeline?: string | null
    stage?: string | null
    amount?: number | null
    currency?: string | null
    closeDate?: string | null
    owner?: string | null
    lostReason?: string | null
  },
): Promise<{ id: string; pipeline: string; stage: string; record: Rec<'deals'> }> {
  const title = cleanText(input.title)
  if (!title) throw invalid('Deal title is required', ['title: required'])
  const organizationId = optionalOwnId(input.organization, 'organization')
  const personId = optionalOwnId(input.person, 'person')
  if (!organizationId && !personId) {
    throw invalid('A deal must name an organization, a person, or both', ['organization: or person required'])
  }
  const organization = organizationId ? await resolveMergedOrganization(ctx, organizationId, 'organization') : null
  const person = personId ? await resolveMergedPerson(ctx, personId, 'person') : null
  if (person?.state === 'erased') throw conflict('Cannot open a deal for an erased person')

  const money = validateAmountCurrency(input.amount, input.currency)
  if (input.closeDate && !isDate(input.closeDate)) throw invalid('Invalid closeDate', ['closeDate: YYYY-MM-DD'])

  const { pipeline, stage } = await resolvePipelineStage(ctx, input.pipeline, input.stage)
  const lostReason = cleanText(input.lostReason)
  if (stage.kind === 'lost' && !lostReason) {
    throw invalid('Moving a deal to a lost stage requires a lostReason', ['lostReason: required for lost stage'])
  }

  const { readers } = await readerGrant(ctx)
  let deal = await ctx.db.collection('deals').insert({
    title,
    organization: organization?.id ?? null,
    person: person?.id ?? null,
    pipeline: pipeline.key,
    stage: stage.key,
    amount: money.amount,
    currency: money.currency,
    closeDate: input.closeDate ?? null,
    owner: input.owner ?? (ctx.user.app ? null : ctx.user.id),
    lostReason: stage.kind === 'lost' ? lostReason : null,
    state: 'open',
    readerApps: readers,
  })

  if (stage.kind === 'won') {
    deal = await ctx.db.collection('deals').transition(deal.id, 'win')
    await promoteOrganizationOnWonDeal(ctx, deal.organization)
    await promotePersonOnWonDeal(ctx, deal.person)
  } else if (stage.kind === 'lost') {
    deal = await ctx.db.collection('deals').transition(deal.id, 'lose')
  }

  await recordDealHistory(ctx, deal)
  return { id: deal.id, pipeline: deal.pipeline, stage: deal.stage, record: deal }
}

export async function listPipelinesCore(ctx: Ctx) {
  await ensureDefaultPipeline(ctx)
  const [allPipelines, allStages] = await Promise.all([listAll(ctx, 'pipelines'), listAll(ctx, 'stages')])
  const sortedPipelines = [...allPipelines].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.key.localeCompare(b.key))
  const keyById = new Map(sortedPipelines.map((p) => [p.id, p.key]))
  const pipelineOrder = new Map(sortedPipelines.map((p, i) => [p.key, i]))
  const stagesOut = allStages
    .filter((s) => keyById.has(s.pipeline))
    .map((s) => ({
      pipeline: keyById.get(s.pipeline)!,
      key: s.key,
      order: s.sortOrder,
      probability: s.probability,
      kind: s.kind as StageKind,
      labels: normalizeLabels(s.labels),
    }))
    .sort((a, b) => (pipelineOrder.get(a.pipeline) ?? 0) - (pipelineOrder.get(b.pipeline) ?? 0) || a.order - b.order || a.key.localeCompare(b.key))

  return {
    pipelines: sortedPipelines.map((p) => ({
      key: p.key,
      isDefault: Boolean(p.isDefault),
      labels: normalizeLabels(p.labels),
    })),
    stages: stagesOut,
  }
}

export const listPipelines = defineAction(
  app,
  {
    title: 'List deal pipelines',
    description:
      'Lists every deal pipeline and its ordered stages with probabilities, kinds (open, won, lost) and localized labels in en, de, pl and nb. Seeds the default pipeline on first use. Also backs deal@2.pipelines.',
    effect: 'read',
    api: true,
    input: {},
  },
  async (_input, ctx) => {
    await requireReaderOrMember(ctx)
    return listPipelinesCore(ctx)
  },
)

export const ensurePipeline = defineAction(app, {
  description: 'Adds a pipeline with ordered, localized stages once. Existing pipelines must already contain all the requested stages with matching kinds. CRM admins only.',
  effect: 'write',
  input: {
    key: f.string({ required: true, maxLength: 60 }),
    labels: f.json({ required: true, description: 'Localized pipeline name as an object with en, de, pl and nb string values, e.g. {"en":"Sales","de":"Vertrieb","pl":"Sprzedaż","nb":"Salg"}.' }),
    stages: f.json({ required: true, description: 'Ordered array of up to 20 stages, each with a string key, a kind (open, won or lost) and labels in the same four languages as the pipeline.' }),
  },
}, async (input, ctx) => {
  await requireAdmin(ctx)
  const key = normalizeKey(input.key)
  const labels = normalizeLabels(input.labels)
  if (!key || !Array.isArray(input.stages) || !input.stages.length || input.stages.length > 20) throw invalid('Invalid pipeline')
  const stages = input.stages.map((s: unknown, sortOrder) => {
    if (!s || typeof s !== 'object' || !('key' in s) || !('kind' in s) || !('labels' in s)) throw invalid('Invalid stage')
    const stage = normalizeKey(s.key)
    const kind = STAGE_KINDS.find(value => value === s.kind)
    if (!stage || !kind) throw invalid('Invalid stage')
    return { key: stage, kind, labels: normalizeLabels(s.labels), sortOrder, probability: kind === 'won' ? 100 : 0 }
  })
  if (new Set(stages.map(s => s.key)).size !== stages.length) throw invalid('Duplicate stages')
  await ensureDefaultPipeline(ctx)
  const [existing] = await ctx.db.collection('pipelines').list({ where: { key }, limit: 1 })
  if (existing) {
    const current = await listAll(ctx, 'stages', { pipeline: existing.id })
    if (!stages.every(s => current.some(c => c.key === s.key && c.kind === s.kind))) throw conflict('Incompatible pipeline')
  } else {
    await ctx.db.atomic({ operations: [
      { op: 'insert', collection: 'pipelines', as: 'pipe', data: { key, labels, name: labels.en, isDefault: false, sortOrder: 10 } },
      ...stages.map(s => ({ op: 'insert' as const, collection: 'stages' as const, data: { ...s, pipeline: { result: 'pipe' } } })),
    ] })
  }
  return { key }
})

export const dealFollowUp = defineAction(app, {
  description: 'Creates a follow-up task on a deal for the current CRM editor, linked to the deal’s person and organization.',
  effect: 'write',
  input: {
    deal: requiredRefInput('Deal', 'Deal to follow up'),
    title: f.string({ required: true, maxLength: 200 }),
    dueDate: f.date({ required: true }),
  },
}, async (input, ctx) => {
  await requireEditor(ctx)
  const title = cleanText(input.title)
  if (!title || !isDate(input.dueDate)) throw invalid('Invalid follow-up')
  const deal = await existingRecord(ctx, 'deals', input.deal, 'deal', 'Deal')
  const person = deal.person ? await resolveMergedPerson(ctx, deal.person) : null
  if (person?.state === 'erased') throw conflict('Cannot link a task to an erased person')
  await ctx.db.collection('tasks').insert({
    title, dueDate: input.dueDate, completed: false, completedAt: null, assignee: ctx.user.id,
    deal: deal.id, organization: deal.organization ?? null, person: person?.id ?? null,
  })
  return { created: true }
})

export const savePipeline = defineAction(
  app,
  {
    title: 'Save deal pipeline',
    description: 'Creates or updates a deal pipeline with localized labels (en, de, pl, nb) and optional default flag (admin only). Pipeline keys are immutable once created.',
    effect: 'write',
    api: true,
    input: {
      key: f.string({ required: true, maxLength: 60, label: 'Pipeline key' }),
      labels: f.json<Record<string, string>>({ required: true, label: 'Localized labels', description: 'Object with en, de, pl and nb string labels, e.g. {"en":"Sales","de":"Vertrieb","pl":"Sprzedaż","nb":"Salg"}.' }),
      isDefault: f.boolean({ label: 'Default pipeline' }),
      sortOrder: f.number({ integer: true, min: 0, label: 'Sort order' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const key = normalizeKey(input.key)
    if (!key) throw invalid('Pipeline key must start with a letter and use lowercase letters, digits, _ or -', ['key: invalid format'])
    const labels = normalizeLabels(input.labels)
    const all = await listAll(ctx, 'pipelines')
    const existing = all.find((p) => p.key === key)

    if (input.isDefault) {
      for (const other of all) {
        if (other.id !== existing?.id && other.isDefault) {
          await ctx.db.collection('pipelines').update(other.id, { isDefault: false })
        }
      }
    }

    if (existing) {
      return ctx.db.collection('pipelines').update(existing.id, {
        name: labels.en,
        labels,
        ...(input.isDefault !== undefined ? { isDefault: Boolean(input.isDefault) } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      })
    }

    return ctx.db.collection('pipelines').insert({
      key,
      name: labels.en,
      labels,
      isDefault: input.isDefault ?? all.length === 0,
      sortOrder: input.sortOrder ?? all.length * 10,
    })
  },
)

export const saveStage = defineAction(
  app,
  {
    title: 'Save pipeline stage',
    description: 'Creates or updates a stage within a pipeline with order, probability (0–100), kind (open, won, lost) and localized labels in en, de, pl and nb (admin only).',
    effect: 'write',
    api: true,
    input: {
      pipeline: f.string({ required: true, maxLength: 60, label: 'Pipeline key' }),
      key: f.string({ required: true, maxLength: 60, label: 'Stage key' }),
      sortOrder: f.number({ required: true, integer: true, min: 0, label: 'Order' }),
      probability: f.number({ required: true, min: 0, max: 100, label: 'Probability (%)' }),
      kind: f.enum(STAGE_KINDS, { required: true, label: 'Kind' }),
      labels: f.json<Record<string, string>>({ required: true, label: 'Localized labels', description: 'Object with en, de, pl and nb string labels, e.g. {"en":"Sales","de":"Vertrieb","pl":"Sprzedaż","nb":"Salg"}.' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const key = normalizeKey(input.key)
    if (!key) throw invalid('Stage key must start with a letter and use lowercase letters, digits, _ or -', ['key: invalid format'])
    const labels = normalizeLabels(input.labels)
    const [pipe] = await ctx.db.collection('pipelines').list({ where: { key: input.pipeline }, limit: 1 })
    if (!pipe) throw notFound('Pipeline')
    const [existing] = await ctx.db.collection('stages').list({ where: { pipeline: pipe.id, key }, limit: 1 })

    if (existing) {
      return ctx.db.collection('stages').update(existing.id, {
        sortOrder: input.sortOrder,
        probability: input.probability,
        kind: input.kind,
        labels,
      })
    }

    return ctx.db.collection('stages').insert({
      pipeline: pipe.id,
      key,
      sortOrder: input.sortOrder,
      probability: input.probability,
      kind: input.kind,
      labels,
    })
  },
)

export const deleteStage = defineAction(
  app,
  {
    title: 'Delete pipeline stage',
    description: 'Deletes a stage from a pipeline when no deals currently sit in it (admin only).',
    effect: 'write',
    api: true,
    input: {
      pipeline: f.string({ required: true, maxLength: 60, label: 'Pipeline key' }),
      key: f.string({ required: true, maxLength: 60, label: 'Stage key' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const [pipe] = await ctx.db.collection('pipelines').list({ where: { key: input.pipeline }, limit: 1 })
    if (!pipe) throw notFound('Pipeline')
    const [stage] = await ctx.db.collection('stages').list({ where: { pipeline: pipe.id, key: input.key }, limit: 1 })
    if (!stage) throw notFound('Stage')
    const dealsInStage = await ctx.db.collection('deals').list({ where: { pipeline: pipe.key, stage: stage.key }, limit: 1 })
    if (dealsInStage.length > 0) {
      throw conflict('Cannot delete a stage while deals are still in it; move those deals first')
    }
    await ctx.db.collection('stages').delete(stage.id)
    return { deleted: true, pipeline: pipe.key, key: stage.key }
  },
)

export const openDeal = defineAction(
  app,
  {
    title: 'Open deal',
    description:
      'Opens a deal on an organization and/or a person (at least one required) in a workspace pipeline and stage, with optional amount in minor units and 3-letter ISO currency (both or neither). Also backs deal@2.open.',
    effect: 'write',
    api: true,
    input: {
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      organization: refInput('Organization', 'Organization this deal belongs to'),
      person: refInput('Person', 'Person this deal belongs to'),
      pipeline: f.string({ maxLength: 60, label: 'Pipeline' }),
      stage: f.string({ maxLength: 60, label: 'Stage' }),
      amount: f.number({ integer: true, min: 0, label: 'Amount (minor units)' }),
      currency: f.string({ maxLength: 3, label: 'Currency' }),
      closeDate: f.date({ label: 'Close date' }),
      owner: f.person({ label: 'Owner' }),
    },
  },
  async (input, ctx) => {
    await requireCallerOrEditor(ctx)
    const organization = input.organization !== undefined ? optionalOwnId(input.organization, 'organization') : undefined
    const person = input.person !== undefined ? optionalOwnId(input.person, 'person') : undefined
    const res = await openDealCore(ctx, {
      ...input,
      ...(organization !== undefined ? { organization } : {}),
      ...(person !== undefined ? { person } : {}),
    })
    return { id: res.id, pipeline: res.pipeline, stage: res.stage }
  },
)

export const moveDeal = defineAction(
  app,
  {
    title: 'Move deal',
    description:
      'Moves a deal to another stage (optionally another pipeline), validates pipeline and stage together, writes dated dealHistory, transitions state via stage kind (lost requires lostReason; won moves the organization to customer; reopen allowed). Also backs deal@2.move.',
    effect: 'write',
    api: true,
    input: {
      deal: requiredRefInput('Deal', 'Deal to move'),
      pipeline: f.string({ maxLength: 60, label: 'Pipeline' }),
      stage: f.string({ required: true, maxLength: 60, label: 'Stage' }),
      lostReason: f.string({ maxLength: 500, label: 'Lost reason' }),
      amount: f.number({ integer: true, min: 0, label: 'Amount (minor units)' }),
      currency: f.string({ maxLength: 3, label: 'Currency' }),
      owner: f.person({ label: 'Owner' }),
      closeDate: f.date({ label: 'Close date' }),
    },
  },
  async (input, ctx) => {
    await requireCallerOrEditor(ctx)
    const current = await existingRecord(ctx, 'deals', input.deal, 'deal', 'Deal')

    const targetPipelineKey = input.pipeline ?? current.pipeline
    const { pipeline, stage } = await resolvePipelineStage(ctx, targetPipelineKey, input.stage)

    const lostReason = input.lostReason !== undefined ? cleanText(input.lostReason) : (current.lostReason ?? null)
    if (stage.kind === 'lost' && !lostReason) {
      throw invalid('Moving a deal to a lost stage requires a lostReason', ['lostReason: required for lost stage'])
    }

    const moneyUpdated = input.amount !== undefined || input.currency !== undefined
    const money = moneyUpdated
      ? validateAmountCurrency(input.amount, input.currency)
      : { amount: current.amount ?? null, currency: current.currency ?? null }

    if (input.closeDate && !isDate(input.closeDate)) throw invalid('Invalid closeDate', ['closeDate: YYYY-MM-DD'])

    const nextOwner = input.owner !== undefined ? (input.owner ?? null) : (current.owner ?? null)
    const nextLostReason = stage.kind === 'lost' ? lostReason : null

    const patch: Record<string, unknown> = {
      pipeline: pipeline.key,
      stage: stage.key,
      amount: money.amount,
      currency: money.currency,
      owner: nextOwner,
      lostReason: nextLostReason,
      ...(input.closeDate !== undefined ? { closeDate: input.closeDate } : {}),
    }

    let updated = await ctx.db.collection('deals').update(current.id, patch as never)

    if (stage.kind === 'won' && updated.state !== 'won') {
      updated = await ctx.db.collection('deals').transition(updated.id, 'win')
      await promoteOrganizationOnWonDeal(ctx, updated.organization)
      await promotePersonOnWonDeal(ctx, updated.person)
    } else if (stage.kind === 'lost' && updated.state !== 'lost') {
      updated = await ctx.db.collection('deals').transition(updated.id, 'lose')
    } else if (stage.kind === 'open' && updated.state !== 'open') {
      updated = await ctx.db.collection('deals').transition(updated.id, 'reopen')
    }

    const historyChanged =
      current.pipeline !== updated.pipeline ||
      current.stage !== updated.stage ||
      (current.owner ?? null) !== (updated.owner ?? null) ||
      (current.amount ?? null) !== (updated.amount ?? null) ||
      (current.currency ?? null) !== (updated.currency ?? null)

    if (historyChanged) {
      await recordDealHistory(ctx, updated)
    }

    return { id: updated.id, pipeline: updated.pipeline, stage: updated.stage, state: updated.state }
  },
)

export const dealHistory = defineAction(
  app,
  {
    title: 'Read deal history',
    description:
      'Returns the dated stage, owner, amount and currency history of a deal and, when `on` (YYYY-MM-DD) is supplied, the snapshot in effect on that day. Answers only for deals the caller may read. Also backs deal@2.history.',
    effect: 'read',
    api: true,
    input: {
      deal: requiredRefInput('Deal', 'Deal whose history to read'),
      on: f.date({ label: 'On date' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    const dealId = requireOwnId(input.deal, 'deal')
    if (input.on && !isDate(input.on)) throw invalid('Invalid date', ['on: YYYY-MM-DD'])
    const deal = await existingRecord(ctx, 'deals', dealId, 'deal', 'Deal')
    if (!canAppReadRecord(ctx, deal)) throw notFound('Deal')
    const raw = await listAll(ctx, 'dealHistory', { deal: deal.id })
    const sorted = [...raw].sort(
      (a, b) => a.validFrom.localeCompare(b.validFrom) || String(a.recordedAt).localeCompare(String(b.recordedAt)),
    )
    const entries = sorted.map((e) => ({
      validFrom: e.validFrom,
      validTo: e.validTo ?? null,
      pipeline: e.pipeline,
      stage: e.stage,
      owner: e.owner ?? null,
      amount: e.amount ?? null,
      currency: e.currency ?? null,
    }))
    const asOfRow = input.on ? inEffect(sorted, input.on) : null
    const asOf = asOfRow
      ? {
          validFrom: asOfRow.validFrom,
          validTo: asOfRow.validTo ?? null,
          pipeline: asOfRow.pipeline,
          stage: asOfRow.stage,
          owner: asOfRow.owner ?? null,
          amount: asOfRow.amount ?? null,
          currency: asOfRow.currency ?? null,
        }
      : undefined
    return { deal: deal.id, entries, ...(asOf ? { asOf } : {}) }
  },
)
