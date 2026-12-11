import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { MAX_EXTERNAL_IDS, ORGANIZATION_LOCKABLE_FIELDS } from '../shared/constants'
import { normalizeDomain, normalizeExternalId, uniqueStrings } from '../shared/normalize'
import { assignCustomerNumberIfNeeded, setRecordCustomerNumber } from './customer-numbers'
import { matchOrganizationCore, updateOrganizationCore, upsertOrganizationCore, wouldCreateParentCycle } from './identity'
import {
  conflict,
  deleteAndPurge,
  forbidden,
  invalid,
  isAdmin,
  listAll,
  notFound,
  optionalOwnId,
  refInput,
  requireAdmin,
  requireCallerOrEditor,
  requireEditor,
  requireReaderOrMember,
} from './model'

export const upsertOrganization = defineAction(
  app,
  {
    title: 'Upsert organization',
    description:
      'Creates an organization or fills empty, non-locked fields on an existing organization matched by normalized external IDs first, then normalized domain. Refuses with conflict when supplied identifiers point to two different organizations, and refuses parent cycles. Also backs organization@1.upsert.',
    effect: 'write',
    api: true,
    input: {
      name: f.string({ required: true, maxLength: 200, label: 'Name' }),
      domain: f.string({ maxLength: 253, label: 'Primary domain' }),
      domains: f.json<string[]>({ label: 'Domains', description: 'Optional array of normalized hostnames, e.g. ["acme.com", "acme.de"].' }),
      externalIds: f.json<string[]>({
        label: 'External IDs',
        description: 'Optional array of normalized external IDs ("<source>:<id>"), e.g. ["hubspot:123"].',
      }),
      website: f.string({ maxLength: 500, format: 'url', label: 'Website' }),
      industry: f.string({ maxLength: 120, label: 'Industry' }),
      sizeRange: f.string({ maxLength: 60, label: 'Size range' }),
      country: f.string({ maxLength: 10, label: 'Country' }),
      address: f.text({ maxLength: 1_000, label: 'Address' }),
      phone: f.string({ maxLength: 40, label: 'Phone' }),
      parent: refInput('Parent organization', 'Optional parent organization'),
      owner: f.person({ label: 'Owner' }),
    },
  },
  async (input, ctx) => {
    await requireCallerOrEditor(ctx)
    const parent = input.parent !== undefined ? optionalOwnId(input.parent, 'parent') : undefined
    const res = await upsertOrganizationCore(ctx, { ...input, ...(parent !== undefined ? { parent } : {}) }, { mode: 'fillEmpty' })
    return { id: res.id, created: res.created }
  },
)

export const matchOrganization = defineAction(
  app,
  {
    title: 'Match organization',
    description:
      'Matches an organization by normalized external ID first, then any of its normalized domains or exact normalized name (returns null when ambiguous), resolving merges to the survivor. Answers only with organizations the caller may read. Also backs organization@1.match.',
    effect: 'read',
    api: true,
    input: {
      externalId: f.string({ maxLength: 241, label: 'External ID' }),
      domain: f.string({ maxLength: 253, label: 'Domain' }),
      domains: f.json<string[]>({ label: 'Domains', description: 'Optional array of normalized hostnames, e.g. ["acme.com", "acme.de"].' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    return matchOrganizationCore(ctx, input)
  },
)

export const updateOrganization = defineAction(
  app,
  {
    title: 'Update organization',
    description:
      'Edits an organization’s fields; fields explicitly cleared by a person are locked so companion apps never refill them. Editing customerNumber requires CRM admin access and enforces uniqueness.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
      website: f.string({ maxLength: 500, label: 'Website' }),
      industry: f.string({ maxLength: 120, label: 'Industry' }),
      sizeRange: f.string({ maxLength: 60, label: 'Size range' }),
      country: f.string({ maxLength: 10, label: 'Country' }),
      address: f.text({ maxLength: 1_000, label: 'Address' }),
      phone: f.string({ maxLength: 40, label: 'Phone' }),
      parent: f.ref('organizations', { label: 'Parent organization' }),
      owner: f.person({ label: 'Owner' }),
      customerNumber: f.string({ maxLength: 40, label: 'Customer number' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    if (input.customerNumber !== undefined && !(await isAdmin(ctx))) {
      throw forbidden('Only CRM admins may edit customer numbers')
    }
    let updated = await updateOrganizationCore(ctx, input.organization, input)
    if (input.customerNumber !== undefined) {
      await setRecordCustomerNumber(ctx, { kind: 'organization', id: updated.id }, input.customerNumber)
      updated = (await ctx.db.collection('organizations').get(updated.id)) ?? updated
    }
    return updated
  },
)

export const addOrganizationDomain = defineAction(
  app,
  {
    title: 'Add organization domain',
    description: 'Adds a normalized domain to an organization and optionally promotes it to primary.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization' }),
      domain: f.string({ required: true, maxLength: 253, label: 'Domain' }),
      primary: f.boolean({ label: 'Primary domain' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const org = await ctx.db.collection('organizations').get(input.organization)
    if (!org) throw notFound('Organization')
    if (org.state === 'merged') throw conflict('Cannot add a domain to a merged organization')
    const domain = normalizeDomain(input.domain)
    if (!domain) throw invalid('Invalid domain', ['domain: must be a valid hostname'])

    const existing = await ctx.db.collection('organizationDomains').list({ where: { domain }, limit: 1 })
    if (existing[0] && existing[0].organization !== org.id) {
      throw conflict('Domain already belongs to another organization')
    }

    const makePrimary = Boolean(input.primary) || !org.primaryDomain
    if (makePrimary) {
      const currentDomains = await listAll(ctx, 'organizationDomains', { organization: org.id })
      for (const d of currentDomains) {
        if (d.primary && d.domain !== domain) {
          await ctx.db.collection('organizationDomains').update(d.id, { primary: false })
        }
      }
    }

    let row = existing[0]
    if (row) {
      if (makePrimary && !row.primary) {
        row = await ctx.db.collection('organizationDomains').update(row.id, { primary: true })
      }
    } else {
      row = await ctx.db.collection('organizationDomains').insert({
        organization: org.id,
        domain,
        primary: makePrimary,
      })
    }

    if (makePrimary && org.primaryDomain !== domain) {
      await ctx.db.collection('organizations').update(org.id, { primaryDomain: domain })
    }
    return row
  },
)

export const removeOrganizationDomain = defineAction(
  app,
  {
    title: 'Remove organization domain',
    description: 'Removes a domain identity from an organization and promotes a remaining domain to primary if needed.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization' }),
      domain: f.string({ required: true, maxLength: 253, label: 'Domain' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const org = await ctx.db.collection('organizations').get(input.organization)
    if (!org) throw notFound('Organization')
    const domain = normalizeDomain(input.domain)
    if (!domain) throw invalid('Invalid domain', ['domain: must be a valid hostname'])
    const [row] = await ctx.db.collection('organizationDomains').list({ where: { organization: org.id, domain }, limit: 1 })
    if (!row) throw notFound('Organization domain')
    await deleteAndPurge(ctx, 'organizationDomains', row.id)

    if (org.primaryDomain === domain) {
      const remaining = await listAll(ctx, 'organizationDomains', { organization: org.id })
      const next = remaining[0] ?? null
      if (next && !next.primary) {
        await ctx.db.collection('organizationDomains').update(next.id, { primary: true })
      }
      await ctx.db.collection('organizations').update(org.id, { primaryDomain: next?.domain ?? null })
    }
    return { removed: true, domain }
  },
)

export const addOrganizationExternalId = defineAction(
  app,
  {
    title: 'Add organization external ID',
    description: 'Adds a unique normalized external ID ("<source>:<id>") to an organization.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization' }),
      externalId: f.string({ required: true, maxLength: 241, label: 'External ID' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const org = await ctx.db.collection('organizations').get(input.organization)
    if (!org) throw notFound('Organization')
    if (org.state === 'merged') throw conflict('Cannot add an external ID to a merged organization')
    const externalId = normalizeExternalId(input.externalId)
    if (!externalId) {
      throw invalid('Invalid external ID', ['externalId: expected "<source>:<id>" with source [a-z0-9_-]{1,40} and id 1..200 chars'])
    }

    const existing = await ctx.db.collection('organizationExternalIds').list({ where: { externalId }, limit: 1 })
    if (existing[0] && existing[0].organization !== org.id) {
      throw conflict('External ID already belongs to another organization')
    }

    const nextExtIds = uniqueStrings([...(org.externalIds ?? []), externalId]).sort()
    if (nextExtIds.length > MAX_EXTERNAL_IDS) {
      throw invalid(`At most ${MAX_EXTERNAL_IDS} external IDs are allowed per organization`, [`externalIds: max ${MAX_EXTERNAL_IDS}`])
    }

    if (existing[0]) {
      if (!(org.externalIds ?? []).includes(externalId)) {
        await ctx.db.collection('organizations').update(org.id, { externalIds: nextExtIds }, { expectedVersion: org.version })
      }
      return existing[0]
    }

    const res = await ctx.db.atomic({
      operations: [
        { op: 'insert', collection: 'organizationExternalIds', data: { organization: org.id, externalId } },
        { op: 'update', collection: 'organizations', id: org.id, patch: { externalIds: nextExtIds }, expectedVersion: org.version },
      ],
    })
    return res.results[0]
  },
)

export const removeOrganizationExternalId = defineAction(
  app,
  {
    title: 'Remove organization external ID',
    description: 'Removes a normalized external ID from an organization.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization' }),
      externalId: f.string({ required: true, maxLength: 241, label: 'External ID' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const org = await ctx.db.collection('organizations').get(input.organization)
    if (!org) throw notFound('Organization')
    const externalId = normalizeExternalId(input.externalId)
    if (!externalId) {
      throw invalid('Invalid external ID', ['externalId: expected "<source>:<id>"'])
    }
    const [row] = await ctx.db.collection('organizationExternalIds').list({ where: { organization: org.id, externalId }, limit: 1 })
    if (!row) throw notFound('Organization external ID')
    await deleteAndPurge(ctx, 'organizationExternalIds', row.id)

    const remaining = await listAll(ctx, 'organizationExternalIds', { organization: org.id })
    const nextExtIds = uniqueStrings(remaining.map((r) => r.externalId)).sort()
    await ctx.db.collection('organizations').update(org.id, { externalIds: nextExtIds })
    return { removed: true, externalId }
  },
)

export const markOrganizationCustomer = defineAction(
  app,
  {
    title: 'Mark organization as customer',
    description:
      'Marks an organization as a customer without needing a deal, and assigns a customer number if it does not have one yet. Available to CRM editors and admins.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization', description: 'Organization ID to mark as a customer.' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const org = await ctx.db.collection('organizations').get(input.organization)
    if (!org) throw notFound('Organization')
    if (org.state === 'merged') throw conflict('Cannot mark a merged organization as customer')
    let updated = org
    if (org.state !== 'customer') {
      updated = await ctx.db.collection('organizations').transition(org.id, 'becomeCustomer')
    }
    await assignCustomerNumberIfNeeded(ctx, { kind: 'organization', id: updated.id })
    return (await ctx.db.collection('organizations').get(updated.id)) ?? updated
  },
)

export const revertOrganizationToProspect = defineAction(
  app,
  {
    title: 'Return customer organization to prospect',
    description:
      'Returns an organization from customer back to prospect without deleting deals or clearing an already issued customer number. Available to CRM editors and admins.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization', description: 'Organization ID to return from customer to prospect.' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const org = await ctx.db.collection('organizations').get(input.organization)
    if (!org) throw notFound('Organization')
    if (org.state !== 'customer') throw conflict('Organization is not currently a customer')
    return ctx.db.collection('organizations').transition(org.id, 'revertToProspect')
  },
)

export const markOrganizationFormer = defineAction(
  app,
  {
    title: 'Mark organization former',
    description: 'Moves one or more organizations to the former lifecycle state (admin only; bulk-capable). Never clears customerNumber.',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { label: 'Organization' }),
      organizations: f.json<string[]>({ label: 'Organizations', description: 'Optional array of organization IDs for bulk former transitions.' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const hasSingle = Boolean(input.organization)
    const hasBulk = Array.isArray(input.organizations) && input.organizations.length > 0
    if (hasSingle === hasBulk) {
      throw invalid('Provide either organization or a non-empty organizations list')
    }
    if (hasSingle) {
      const org = await ctx.db.collection('organizations').get(input.organization!)
      if (!org) throw notFound('Organization')
      return ctx.db.collection('organizations').transition(org.id, 'markFormer')
    }

    const ids = [...new Set(input.organizations!)]
    const updated: string[] = []
    const skipped: string[] = []
    for (const id of ids) {
      const org = await ctx.db.collection('organizations').get(id)
      if (!org) throw notFound('Organization')
      if (org.state === 'merged') throw conflict('Cannot mark a merged organization former')
      if (org.state === 'former') {
        skipped.push(id)
        continue
      }
      await ctx.db.collection('organizations').transition(id, 'markFormer')
      updated.push(id)
    }
    return { updated, skipped }
  },
)

export const reactivateOrganization = defineAction(
  app,
  {
    title: 'Return former organization to prospect',
    description: 'Returns a former organization back to prospect (admin only).',
    effect: 'write',
    api: true,
    input: {
      organization: f.ref('organizations', { required: true, label: 'Organization' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const org = await ctx.db.collection('organizations').get(input.organization)
    if (!org) throw notFound('Organization')
    return ctx.db.collection('organizations').transition(org.id, 'reopenProspect')
  },
)

export const mergeOrganizations = defineAction(
  app,
  {
    title: 'Merge organizations',
    description:
      'Permanently merges a source organization into a target survivor (not undoable): moves domains and external IDs, re-points affiliations, deals, notes, tasks, child organizations and people, leaves activities untouched for provenance, sets mergedInto and moves source to merged.',
    effect: 'write',
    api: true,
    input: {
      source: f.ref('organizations', { required: true, label: 'Source organization (merged away)' }),
      target: f.ref('organizations', { required: true, label: 'Target organization (survivor)' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    if (input.source === input.target) throw invalid('Cannot merge an organization into itself')
    const [source, target] = await Promise.all([
      ctx.db.collection('organizations').get(input.source),
      ctx.db.collection('organizations').get(input.target),
    ])
    if (!source) throw notFound('Source organization')
    if (!target) throw notFound('Target organization')
    if (source.state === 'merged') throw conflict('Source organization is already merged')
    if (target.state === 'merged') throw conflict('Target organization is already merged; merge into its survivor')

    const [sourceDomains, sourceExtIds] = await Promise.all([
      listAll(ctx, 'organizationDomains', { organization: source.id }),
      listAll(ctx, 'organizationExternalIds', { organization: source.id }),
    ])
    let promotedPrimary: string | null = null
    for (const d of sourceDomains) {
      const makePrimary = !target.primaryDomain && !promotedPrimary && Boolean(d.primary)
      if (makePrimary) promotedPrimary = d.domain
      await ctx.db.collection('organizationDomains').update(d.id, {
        organization: target.id,
        primary: makePrimary,
      })
    }
    if (!target.primaryDomain && !promotedPrimary && sourceDomains[0]) {
      promotedPrimary = sourceDomains[0].domain
      await ctx.db.collection('organizationDomains').update(sourceDomains[0].id, { primary: true })
    }

    for (const ext of sourceExtIds) {
      await ctx.db.collection('organizationExternalIds').update(ext.id, { organization: target.id })
    }

    const targetLocked = new Set(target.locked ?? [])
    const targetPatch: Record<string, unknown> = {}
    if (promotedPrimary) targetPatch.primaryDomain = promotedPrimary
    if (sourceExtIds.length) {
      targetPatch.externalIds = uniqueStrings([...(target.externalIds ?? []), ...sourceExtIds.map((e) => e.externalId)]).sort()
    }
    for (const field of ORGANIZATION_LOCKABLE_FIELDS) {
      if (field === 'parent') continue
      if ((target[field] === null || target[field] === undefined || target[field] === '') && !targetLocked.has(field) && source[field]) {
        targetPatch[field] = source[field]
      }
    }

    // Handle parent links without creating a self-parent or ancestor cycle.
    if (target.parent === source.id) {
      const forwardedParent =
        source.parent && source.parent !== target.id && !(await wouldCreateParentCycle(ctx, target.id, source.parent)) ? source.parent : null
      targetPatch.parent = forwardedParent
    } else if (
      !target.parent &&
      !targetLocked.has('parent') &&
      source.parent &&
      source.parent !== target.id &&
      !(await wouldCreateParentCycle(ctx, target.id, source.parent))
    ) {
      targetPatch.parent = source.parent
    }

    let transferredCustomerNumber = false
    if (source.customerNumber && !target.customerNumber) {
      const cnRows = await ctx.db.collection('customerNumbers').list({ where: { organization: source.id }, limit: 5 })
      for (const row of cnRows) {
        if (row.number === source.customerNumber) {
          await ctx.db.collection('customerNumbers').update(row.id, { organization: target.id })
        }
      }
      targetPatch.customerNumber = source.customerNumber
      transferredCustomerNumber = true
    }

    if (Object.keys(targetPatch).length > 0) {
      await ctx.db.collection('organizations').update(target.id, targetPatch as never)
    }

    if (source.state === 'customer' && target.state === 'prospect') {
      await ctx.db.collection('organizations').transition(target.id, 'becomeCustomer')
      await assignCustomerNumberIfNeeded(ctx, { kind: 'organization', id: target.id })
    }

    const [affs, deals, notes, tasks, peopleAtSource, childOrgs] = await Promise.all([
      listAll(ctx, 'affiliations', { organization: source.id }),
      listAll(ctx, 'deals', { organization: source.id }),
      listAll(ctx, 'notes', { organization: source.id }),
      listAll(ctx, 'tasks', { organization: source.id }),
      listAll(ctx, 'people', { organization: source.id }),
      listAll(ctx, 'organizations', { parent: source.id }),
    ])

    for (const a of affs) await ctx.db.collection('affiliations').update(a.id, { organization: target.id })
    for (const d of deals) await ctx.db.collection('deals').update(d.id, { organization: target.id })
    for (const n of notes) await ctx.db.collection('notes').update(n.id, { organization: target.id })
    for (const t of tasks) await ctx.db.collection('tasks').update(t.id, { organization: target.id })
    for (const p of peopleAtSource) await ctx.db.collection('people').update(p.id, { organization: target.id })
    for (const child of childOrgs) {
      if (child.id === target.id) continue
      const nextParent = (await wouldCreateParentCycle(ctx, child.id, target.id)) ? null : target.id
      await ctx.db.collection('organizations').update(child.id, { parent: nextParent })
    }

    // Activities stay untouched with their original organization ref for provenance (ADR 0095 §7).
    await ctx.db.collection('organizations').update(source.id, {
      mergedInto: target.id,
      primaryDomain: null,
      parent: null,
      externalIds: [],
      nameKey: null,
      ...(transferredCustomerNumber ? { customerNumber: null } : {}),
    })
    await ctx.db.collection('organizations').transition(source.id, 'merge')

    return { survivor: target.id, merged: source.id }
  },
)
