import { defineAction, type AtomicRecordOperation } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  CRM_CUSTOMER_MODES,
  CRM_DEAL_TERMS,
  DEFAULT_CRM_CUSTOMERS,
  DEFAULT_CRM_DEAL_TERM,
  DEFAULT_CRM_INQUIRIES,
  DEFAULT_CUSTOMER_NUMBER_START,
  DEFAULT_PIPELINE_KEY,
  DEFAULT_PIPELINE_LABELS,
  DEFAULT_STAGES,
  MAX_COUNTER_RETRIES,
  isLivePersonState,
  type CrmCustomerMode,
  type CrmDealTerm,
  type LocalizedLabels,
  type StageKind,
} from '../shared/constants'
import { normalizeCustomerNumber } from '../shared/normalize'
import {
  conflict,
  invalid,
  isConflictError,
  listAll,
  notFound,
  requireAdmin,
  requireReaderOrMember,
  type Collections,
  type Ctx,
  type Rec,
} from './model'

export const SETTINGS_KEY = 'default'

export async function ensureCrmSettings(ctx: Ctx): Promise<Rec<'crmSettings'>> {
  const [existing] = await ctx.db.collection('crmSettings').list({ where: { key: SETTINGS_KEY }, limit: 1 })
  if (existing) return existing
  try {
    return await ctx.db.collection('crmSettings').insert({
      key: SETTINGS_KEY,
      customerNumberStart: DEFAULT_CUSTOMER_NUMBER_START,
      nextCustomerNumber: DEFAULT_CUSTOMER_NUMBER_START,
      customerNumberIssued: false,
    })
  } catch (err) {
    if (isConflictError(err)) {
      const [raced] = await ctx.db.collection('crmSettings').list({ where: { key: SETTINGS_KEY }, limit: 1 })
      if (raced) return raced
    }
    throw err
  }
}

export const setCustomerNumberStart = defineAction(
  app,
  {
    title: 'Set customer number start',
    description:
      'Sets the starting integer for the workspace-wide customer number counter (admin only). Never moves the next number backwards once numbers have been issued.',
    effect: 'write',
    api: true,
    input: {
      start: f.number({ required: true, integer: true, min: 1, label: 'Start value' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    if (!Number.isInteger(input.start) || input.start < 1) {
      throw invalid('Customer number start must be a positive whole number', ['start: positive integer'])
    }
    for (let attempt = 0; attempt < MAX_COUNTER_RETRIES; attempt++) {
      const current = await ensureCrmSettings(ctx)
      const nextCustomerNumber = current.customerNumberIssued
        ? Math.max(current.nextCustomerNumber, input.start)
        : input.start
      try {
        return await ctx.db.collection('crmSettings').update(
          current.id,
          {
            customerNumberStart: input.start,
            nextCustomerNumber,
          },
          { expectedVersion: current.version },
        )
      } catch (err) {
        if (isConflictError(err)) continue
        throw err
      }
    }
    throw conflict('Could not update customer number start due to concurrent changes; retry the request')
  },
)

/**
 * Assigns the next unique customer number from the workspace-wide counter when a record first
 * becomes `customer`: always for organizations, and for people when `kind === 'private'`
 * (whether or not they also have an affiliation). Retries on version/uniqueness conflicts and
 * never reuses issued numbers.
 */
export async function assignCustomerNumberIfNeeded(
  ctx: Ctx,
  target: { kind: 'organization'; id: string } | { kind: 'person'; id: string },
): Promise<string | null> {
  for (let attempt = 0; attempt < MAX_COUNTER_RETRIES; attempt++) {
    const record =
      target.kind === 'organization'
        ? await ctx.db.collection('organizations').get(target.id)
        : await ctx.db.collection('people').get(target.id)
    if (!record) return null
    if (record.customerNumber) return record.customerNumber
    if (target.kind === 'person') {
      const person = record as Rec<'people'>
      if (!isLivePersonState(person.state) || person.kind !== 'private') return null
    } else if ((record as Rec<'organizations'>).state === 'merged') {
      return null
    }

    const settings = await ensureCrmSettings(ctx)
    const candidateNum = settings.nextCustomerNumber
    const candidate = String(candidateNum)

    const [taken] = await ctx.db.collection('customerNumbers').list({ where: { number: candidate }, limit: 1 })
    if (taken) {
      try {
        await ctx.db.collection('crmSettings').update(
          settings.id,
          { nextCustomerNumber: candidateNum + 1 },
          { expectedVersion: settings.version },
        )
      } catch (err) {
        if (!isConflictError(err)) throw err
      }
      continue
    }

    const ops: AtomicRecordOperation<Collections>[] = [
      {
        op: 'update',
        collection: 'crmSettings',
        id: settings.id,
        patch: {
          nextCustomerNumber: candidateNum + 1,
          customerNumberIssued: true,
        },
        expectedVersion: settings.version,
      },
      {
        op: 'insert',
        collection: 'customerNumbers',
        data: {
          number: candidate,
          organization: target.kind === 'organization' ? record.id : null,
          person: target.kind === 'person' ? record.id : null,
        },
      },
      target.kind === 'organization'
        ? {
            op: 'update',
            collection: 'organizations',
            id: record.id,
            patch: { customerNumber: candidate },
            expectedVersion: record.version,
          }
        : {
            op: 'update',
            collection: 'people',
            id: record.id,
            patch: { customerNumber: candidate },
            expectedVersion: record.version,
          },
    ]

    try {
      await ctx.db.atomic({ operations: ops })
      return candidate
    } catch (err) {
      if (isConflictError(err)) continue
      throw err
    }
  }
  throw conflict('Could not assign a customer number due to concurrent updates; retry the request')
}

/**
 * Sets a specific digits-only customer number on an organization or person (admin edit or import).
 * Enforces uniqueness across organizations and people via `customerNumbers`, and keeps any
 * previously held number reserved so issued numbers are never reused.
 */
export async function setRecordCustomerNumber(
  ctx: Ctx,
  target: { kind: 'organization'; id: string } | { kind: 'person'; id: string },
  rawNumber: string | null,
): Promise<{ number: string; indexId: string | null }> {
  const num = normalizeCustomerNumber(rawNumber)
  if (!num) {
    throw invalid('Customer number must contain digits only', ['customerNumber: digits only (1–30 digits)'])
  }

  const record =
    target.kind === 'organization'
      ? await ctx.db.collection('organizations').get(target.id)
      : await ctx.db.collection('people').get(target.id)
  if (!record) throw notFound(target.kind === 'organization' ? 'Organization' : 'Person')
  if (target.kind === 'organization' && (record as Rec<'organizations'>).state === 'merged') {
    throw conflict('Cannot edit customer number on a merged organization')
  }
  if (target.kind === 'person' && !isLivePersonState((record as Rec<'people'>).state)) {
    throw conflict('Cannot edit customer number on a merged or erased person')
  }
  if (record.customerNumber === num) {
    return { number: num, indexId: null }
  }

  const [existingByNum] = await ctx.db.collection('customerNumbers').list({ where: { number: num }, limit: 1 })
  if (existingByNum) {
    throw conflict(`Customer number "${num}" is already in use or reserved`)
  }

  const currentHeld = await ctx.db.collection('customerNumbers').list({
    where: target.kind === 'organization' ? { organization: record.id } : { person: record.id },
    limit: 10,
  })

  const ops: AtomicRecordOperation<Collections>[] = []
  for (const row of currentHeld) {
    ops.push({
      op: 'update',
      collection: 'customerNumbers',
      id: row.id,
      patch: { organization: null, person: null },
      expectedVersion: row.version,
    })
  }
  ops.push({
    op: 'insert',
    collection: 'customerNumbers',
    data: {
      number: num,
      organization: target.kind === 'organization' ? record.id : null,
      person: target.kind === 'person' ? record.id : null,
    },
    as: 'cn',
  })
  ops.push(
    target.kind === 'organization'
      ? {
          op: 'update',
          collection: 'organizations',
          id: record.id,
          patch: { customerNumber: num },
          expectedVersion: record.version,
        }
      : {
          op: 'update',
          collection: 'people',
          id: record.id,
          patch: { customerNumber: num },
          expectedVersion: record.version,
        },
  )

  try {
    const res = await ctx.db.atomic({ operations: ops })
    const inserted = res.results[currentHeld.length] as Rec<'customerNumbers'>
    return { number: num, indexId: inserted.id }
  } catch (err) {
    if (isConflictError(err)) {
      throw conflict(`Customer number "${num}" is already in use or record changed concurrently`)
    }
    throw err
  }
}

export type CrmSetupStage = {
  key: string
  order: number
  probability: number
  kind: StageKind
  labels: LocalizedLabels
}

export type CrmSetupPipeline = {
  key: string
  isDefault: boolean
  labels: LocalizedLabels
  stages: CrmSetupStage[]
}

export type CrmSetupView = {
  customers: CrmCustomerMode
  inquiries: boolean
  dealTerm: CrmDealTerm
  hasDeals: boolean
  /** Whether anyone has said how the company works yet; until then OpenCRM shows its small default and suggests the setup. */
  configured: boolean
  pipelines: CrmSetupPipeline[]
  options: {
    customers: {
      description: string
      values: Record<CrmCustomerMode, string>
    }
    inquiries: {
      description: string
      values: {
        false: string
        true: string
      }
    }
    dealTerm: {
      description: string
      values: Record<CrmDealTerm, string>
    }
  }
}

const SETUP_OPTIONS: CrmSetupView['options'] = {
  customers: {
    description:
      'Who the company serves. Controls whether OpenCRM screens focus on private customers, business organizations and their contacts, or both.',
    values: {
      private: 'Private customers only — shows People as the customer list and hides Companies.',
      business: 'Companies and contacts only — shows Organizations and People as business contacts.',
      both: 'Both private customers and companies — shows People and Organizations.',
    },
  },
  inquiries: {
    description:
      'Whether OpenCRM shows the inquiries or deals board and list in navigation. Starts off so OpenCRM begins with customers, follow-ups and history only; deals created by other apps are still accepted and shown whenever any exist.',
    values: {
      false: 'Off — keep OpenCRM focused on customers, follow-ups and history (unless deals already exist).',
      true: 'On — show the inquiries/deals board and list to track quotes and stages.',
    },
  },
  dealTerm: {
    description:
      'The word OpenCRM uses on its screens for tracked inquiries or deals. Changes screen labels only; stored data and app contracts stay unchanged.',
    values: {
      inquiries: 'Inquiries — natural for trades, services and quote requests.',
      opportunities: 'Opportunities — natural for consultative or project sales.',
      deals: 'Deals — natural for classic sales funnels.',
    },
  },
}

/**
 * Pure read of the current OpenCRM setup: never writes to the database so regular members can
 * call `crmSetup` on a fresh workspace before any admin has opened settings or pipelines.
 */
export async function readCrmSetup(ctx: Ctx): Promise<CrmSetupView> {
  const [[settings], allPipelines, allStages, existingDeals] = await Promise.all([
    ctx.db.collection('crmSettings').list({ where: { key: SETTINGS_KEY }, limit: 1 }),
    listAll(ctx, 'pipelines'),
    listAll(ctx, 'stages'),
    ctx.db.collection('deals').list({ limit: 1 }),
  ])

  const customers: CrmCustomerMode = (settings?.customers as CrmCustomerMode | null | undefined) ?? DEFAULT_CRM_CUSTOMERS
  const inquiries: boolean = settings?.inquiries ?? DEFAULT_CRM_INQUIRIES
  const dealTerm: CrmDealTerm = (settings?.dealTerm as CrmDealTerm | null | undefined) ?? DEFAULT_CRM_DEAL_TERM
  const hasDeals = existingDeals.length > 0
  const configured = Boolean(settings && (settings.customers != null || settings.inquiries != null || settings.dealTerm != null))

  let pipelinesOut: CrmSetupPipeline[]
  if (allPipelines.length === 0) {
    pipelinesOut = [
      {
        key: DEFAULT_PIPELINE_KEY,
        isDefault: true,
        labels: { ...DEFAULT_PIPELINE_LABELS },
        stages: DEFAULT_STAGES.map((s) => ({
          key: s.key,
          order: s.sortOrder,
          probability: s.probability,
          kind: s.kind,
          labels: { ...s.labels },
        })),
      },
    ]
  } else {
    const sortedPipelines = [...allPipelines].sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.key.localeCompare(b.key),
    )
    pipelinesOut = sortedPipelines.map((p) => {
      const stagesForPipe = allStages
        .filter((s) => s.pipeline === p.id)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))
        .map((s) => ({
          key: s.key,
          order: s.sortOrder,
          probability: s.probability,
          kind: s.kind as StageKind,
          labels: s.labels as LocalizedLabels,
        }))
      return {
        key: p.key,
        isDefault: Boolean(p.isDefault),
        labels: p.labels as LocalizedLabels,
        stages: stagesForPipe,
      }
    })
  }

  return {
    customers,
    inquiries,
    dealTerm,
    hasDeals,
    configured,
    pipelines: pipelinesOut,
    options: SETUP_OPTIONS,
  }
}

export const crmSetup = defineAction(
  app,
  {
    title: 'Read OpenCRM setup',
    description:
      'Read how OpenCRM is currently set up for the company before configuring it or answering setup questions. OpenCRM starts simple with customers, follow-ups and history only; use this when interviewing the person about whether they serve private customers, companies or both, and whether they want to track inquiries, opportunities or deals. Returns current customer mode, inquiries switch, screen wording, pipelines with stages and labels, whether any deals already exist, and plain-English explanations of each option. Use configureCrm to change these settings, and savePipeline, saveStage or deleteStage for custom stages.',
    effect: 'read',
    api: true,
    input: {},
  },
  async (_input, ctx) => {
    await requireReaderOrMember(ctx)
    return readCrmSetup(ctx)
  },
)

export const configureCrm = defineAction(
  app,
  {
    title: 'Configure OpenCRM setup',
    description:
      'Configure OpenCRM for how the company works (CRM admins only). Use after asking whether the company serves private customers, companies or both, and whether they want to track inquiries or deals — OpenCRM starts with customers, follow-ups and history only and switches more on when needed. Sets any of customers (private, business, both), inquiries (on or off on screens) and dealTerm (inquiries, opportunities, deals), and returns the full updated setup. Use savePipeline, saveStage and deleteStage to add, rename or remove custom pipeline stages.',
    effect: 'write',
    api: true,
    input: {
      customers: f.enum(CRM_CUSTOMER_MODES, {
        label: 'Customer types',
        description: 'Who the company serves: private (individuals), business (companies and contacts), or both.',
      }),
      inquiries: f.boolean({
        label: 'Track inquiries or deals',
        description: 'Switch on to show inquiries or deals on screens; off keeps OpenCRM focused on customers, follow-ups and history.',
      }),
      dealTerm: f.enum(CRM_DEAL_TERMS, {
        label: 'Screen wording for inquiries or deals',
        description: 'Word shown on screens for tracked deals: inquiries, opportunities, or deals.',
      }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    for (let attempt = 0; attempt < MAX_COUNTER_RETRIES; attempt++) {
      const current = await ensureCrmSettings(ctx)
      const patch: Record<string, unknown> = {}
      if (input.customers !== undefined) patch.customers = input.customers
      if (input.inquiries !== undefined) patch.inquiries = input.inquiries
      if (input.dealTerm !== undefined) patch.dealTerm = input.dealTerm

      if (Object.keys(patch).length > 0) {
        try {
          await ctx.db.collection('crmSettings').update(current.id, patch as never, { expectedVersion: current.version })
        } catch (err) {
          if (isConflictError(err)) continue
          throw err
        }
      }
      return readCrmSetup(ctx)
    }
    throw conflict('Could not update OpenCRM setup due to concurrent changes; retry the request')
  },
)
