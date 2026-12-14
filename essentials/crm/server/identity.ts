import type { AtomicRecordOperation } from '@openbase/app-sdk/server'
import {
  FORMS_OF_ADDRESS,
  LEGAL_BASES,
  LIVE_ORGANIZATION_STATES,
  LIVE_PERSON_STATES,
  MAX_EXTERNAL_IDS,
  MAX_IDENTITY_RETRIES,
  MAX_MATCH_CANDIDATES,
  MAX_PARENT_DEPTH,
  ORGANIZATION_LOCKABLE_FIELDS,
  PERSON_KINDS,
  PERSON_LOCKABLE_FIELDS,
  isLivePersonState,
  type FormOfAddress,
  type LegalBasis,
  type PersonKind,
} from '../shared/constants'
import { linkAffiliationCore } from './affiliations'
import { ensureCrmSettings } from './customer-numbers'
import {
  cleanText,
  derivePersonName,
  normalizeCountry,
  normalizeDomain,
  normalizeEmail,
  normalizeExternalId,
  normalizeLanguage,
  normalizeLinkedinKey,
  normalizeNameKey,
  normalizePhone,
  normalizeUrl,
  uniqueStrings,
  updateLocks,
} from '../shared/normalize'
import {
  canAppReadRecord,
  conflict,
  deleteAndPurge,
  invalid,
  isConflictError,
  listAll,
  notFound,
  optionalOwnId,
  readerGrant,
  resolveMergedOrganization,
  resolveMergedPerson,
  type Collections,
  type Ctx,
  type Rec,
} from './model'

export type UpsertMode = 'fillEmpty' | 'overwrite'

export type UpsertOrganizationInput = {
  name: string
  domain?: string | null
  domains?: readonly string[] | null
  externalIds?: readonly string[] | null
  website?: string | null
  industry?: string | null
  sizeRange?: string | null
  country?: string | null
  address?: string | null
  phone?: string | null
  parent?: string | null
  owner?: string | null
}

export type UpsertPersonInput = {
  person?: string | null
  name?: string | null
  givenName?: string | null
  familyName?: string | null
  salutation?: string | null
  formOfAddress?: FormOfAddress | string | null
  language?: string | null
  kind?: PersonKind | string | null
  email?: string | null
  emails?: readonly string[] | null
  externalIds?: readonly string[] | null
  phone?: string | null
  address?: string | null
  linkedinUrl?: string | null
  organization?: string | null
  owner?: string | null
}

function collectDomains(domain?: string | null, domains?: readonly string[] | null): string[] {
  const rawList: string[] = []
  if (domain !== undefined && domain !== null && domain.trim() !== '') rawList.push(domain)
  for (const d of domains ?? []) {
    if (d.trim() !== '') rawList.push(d)
  }
  const normalized: string[] = []
  for (const raw of rawList) {
    const norm = normalizeDomain(raw)
    if (!norm) throw invalid('Invalid domain', [`domain: "${raw}" is not a valid hostname`])
    normalized.push(norm)
  }
  return uniqueStrings(normalized)
}

function collectEmails(email?: string | null, emails?: readonly string[] | null): string[] {
  const rawList: string[] = []
  if (email !== undefined && email !== null && email.trim() !== '') rawList.push(email)
  for (const e of emails ?? []) {
    if (e.trim() !== '') rawList.push(e)
  }
  const normalized: string[] = []
  for (const raw of rawList) {
    const norm = normalizeEmail(raw)
    if (!norm) throw invalid('Invalid email address', [`email: "${raw}" is not a valid email`])
    normalized.push(norm)
  }
  return uniqueStrings(normalized)
}

export function collectExternalIds(externalIds?: readonly string[] | null, single?: string | null): string[] {
  if (externalIds !== undefined && externalIds !== null && !Array.isArray(externalIds)) {
    throw invalid('externalIds must be a list of strings', ['externalIds: expected array'])
  }
  const rawList: string[] = []
  if (single !== undefined && single !== null && single.trim() !== '') rawList.push(single)
  for (const item of externalIds ?? []) {
    if (typeof item !== 'string') {
      throw invalid('Invalid external ID', ['externalIds: every item must be a string'])
    }
    if (item.trim() !== '') rawList.push(item)
  }
  const normalized: string[] = []
  for (const raw of rawList) {
    const norm = normalizeExternalId(raw)
    if (!norm) {
      throw invalid('Invalid external ID', ['externalIds: expected "<source>:<id>" with source [a-z0-9_-]{1,40} and id 1..200 chars'])
    }
    normalized.push(norm)
  }
  const unique = uniqueStrings(normalized)
  if (unique.length > MAX_EXTERNAL_IDS) {
    throw invalid(`At most ${MAX_EXTERNAL_IDS} external IDs are allowed`, [`externalIds: max ${MAX_EXTERNAL_IDS}`])
  }
  return unique
}

export function validateOptionalUrl(raw: string | null | undefined, field: string): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim() === '') return null
  const norm = normalizeUrl(raw)
  if (!norm) throw invalid(`Invalid ${field}`, [`${field}: must be an http(s) URL`])
  return norm
}

export function validateOptionalPhone(raw: string | null | undefined, field: string): { raw: string; normalized: string } | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim() === '') return null
  const norm = normalizePhone(raw)
  if (!norm) throw invalid(`Invalid ${field}`, [`${field}: must contain 5 to 20 digits`])
  return { raw: raw.trim(), normalized: norm }
}

function validateOptionalLanguage(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim() === '') return null
  const norm = normalizeLanguage(raw)
  if (!norm) throw invalid('Invalid language tag', ['language: expected a BCP 47 tag such as "de" or "pl-PL"'])
  return norm
}

function validateOptionalFormOfAddress(raw: string | null | undefined): FormOfAddress | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim() === '') return null
  const norm = raw.trim().toLowerCase()
  if (!(FORMS_OF_ADDRESS as readonly string[]).includes(norm)) {
    throw invalid('Invalid form of address', [`formOfAddress: one of ${FORMS_OF_ADDRESS.join(', ')}`])
  }
  return norm as FormOfAddress
}

function validateOptionalPersonKind(raw: string | null | undefined): PersonKind | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim() === '') return null
  const norm = raw.trim().toLowerCase()
  if (!(PERSON_KINDS as readonly string[]).includes(norm)) {
    throw invalid('Invalid person kind', [`kind: one of ${PERSON_KINDS.join(', ')}`])
  }
  return norm as PersonKind
}

async function resolveLivePeopleByIds(ctx: Ctx, personIds: readonly string[]): Promise<Rec<'people'>[]> {
  const byId = new Map<string, Rec<'people'>>()
  for (const pid of personIds) {
    const survivor = await resolveMergedPerson(ctx, pid)
    if (isLivePersonState(survivor.state)) {
      byId.set(survivor.id, survivor)
    }
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * `sameName`: a phone number is shared too often (a switchboard, a family line) to stand for one
 * person on its own, so a single holder with a different name is not a match.
 */
function disambiguateByName(
  candidates: readonly Rec<'people'>[],
  nameKey: string | null,
  sameName = false,
): { matched: Rec<'people'> | null; ambiguous: Rec<'people'>[] } {
  if (candidates.length === 0) return { matched: null, ambiguous: [] }
  if (candidates.length === 1) {
    const only = candidates[0]!
    return { matched: sameName && nameKey && only.nameKey !== nameKey ? null : only, ambiguous: [] }
  }
  if (nameKey) {
    const narrowed = candidates.filter((c) => c.nameKey === nameKey)
    if (narrowed.length === 1) return { matched: narrowed[0]!, ambiguous: [] }
    if (narrowed.length > 1) return { matched: null, ambiguous: narrowed }
  }
  return { matched: null, ambiguous: [...candidates] }
}

function throwAmbiguousPerson(ctx: Ctx, candidates: readonly Rec<'people'>[]): never {
  const visible = candidates.filter((c) => canAppReadRecord(ctx, c)).slice(0, MAX_MATCH_CANDIDATES).map((c) => c.id)
  throw conflict(
    'Multiple people match these identifiers (ambiguous); pass an explicit person reference',
    ['person: ambiguous match; pass person to choose which person to update'],
    { reason: 'ambiguous', candidates: visible },
  )
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i])

/**
 * Bounded ancestor walk from `candidateParentId` to prevent self-parenting, cycles and unbounded chains.
 */
export async function wouldCreateParentCycle(ctx: Ctx, selfId: string | null, candidateParentId: string): Promise<boolean> {
  if (selfId && candidateParentId === selfId) return true
  const seen = new Set<string>(selfId ? [selfId] : [])
  let cursorId: string | null = candidateParentId
  for (let hop = 0; hop < MAX_PARENT_DEPTH && cursorId; hop++) {
    if (seen.has(cursorId)) return true
    seen.add(cursorId)
    const node = await ctx.db.collection('organizations').get(cursorId)
    if (!node) return false
    const nextParent: string | null = node.state === 'merged' && node.mergedInto ? node.mergedInto : (node.parent ?? null)
    if (!nextParent) return false
    cursorId = nextParent
  }
  return cursorId !== null
}

export async function assertNoParentCycle(ctx: Ctx, selfId: string | null, candidateParentId: string): Promise<void> {
  if (selfId && candidateParentId === selfId) {
    throw invalid('An organization cannot be its own parent', ['parent: cannot reference itself'])
  }
  const seen = new Set<string>(selfId ? [selfId] : [])
  let cursorId: string | null = candidateParentId
  for (let hop = 0; hop < MAX_PARENT_DEPTH && cursorId; hop++) {
    if (seen.has(cursorId)) {
      throw invalid('Parent organization would create a cycle', ['parent: cycle detected'])
    }
    seen.add(cursorId)
    const node = await ctx.db.collection('organizations').get(cursorId)
    if (!node) return
    const nextParent: string | null = node.state === 'merged' && node.mergedInto ? node.mergedInto : (node.parent ?? null)
    if (!nextParent) return
    cursorId = nextParent
  }
  if (cursorId) {
    throw invalid(`Parent organization hierarchy exceeds maximum depth of ${MAX_PARENT_DEPTH}`, [`parent: max depth ${MAX_PARENT_DEPTH}`])
  }
}

async function resolveOptionalParent(ctx: Ctx, rawParent: string | null | undefined): Promise<string | null | undefined> {
  if (rawParent === undefined) return undefined
  if (rawParent === null) return null
  const survivor = await resolveMergedOrganization(ctx, rawParent, 'parent')
  if (survivor.state === 'merged') {
    throw conflict('Parent organization is merged without a live survivor')
  }
  return survivor.id
}

/**
 * Unified organization upsert path for manual creation, contract upserts and imports (ADR 0095 §6).
 * Matches on normalized external IDs first, then normalized domains. Creates organization + identity
 * rows in one atomic write, retries on unique conflict or version race, fills only empty non-locked
 * fields in fillEmpty mode, refuses ambiguous multi-record inputs and refuses parent cycles.
 */
export async function upsertOrganizationCore(
  ctx: Ctx,
  input: UpsertOrganizationInput,
  opts: { mode: UpsertMode },
): Promise<{ id: string; created: boolean; record: Rec<'organizations'>; inserted?: Array<{ collection: string; id: string; version: number }> }> {
  const name = cleanText(input.name)
  if (!name) throw invalid('Organization name is required', ['name: required'])
  const domains = collectDomains(input.domain, input.domains)
  const externalIds = collectExternalIds(input.externalIds)
  const website = validateOptionalUrl(input.website, 'website')
  const industry = input.industry !== undefined ? cleanText(input.industry) : undefined
  const sizeRange = input.sizeRange !== undefined ? cleanText(input.sizeRange) : undefined
  const country = input.country !== undefined ? normalizeCountry(input.country) : undefined
  const address = input.address !== undefined ? cleanText(input.address) : undefined
  const phone = validateOptionalPhone(input.phone, 'phone')
  const owner = input.owner !== undefined ? (cleanText(input.owner) ?? null) : undefined
  const [parent, { readers }] = await Promise.all([resolveOptionalParent(ctx, input.parent), readerGrant(ctx)])

  for (let attempt = 0; attempt < MAX_IDENTITY_RETRIES; attempt++) {
    const [extRows, domainRows] = await Promise.all([
      externalIds.length
        ? ctx.db.collection('organizationExternalIds').list({ where: { externalId: { in: externalIds } }, limit: externalIds.length })
        : [],
      domains.length ? ctx.db.collection('organizationDomains').list({ where: { domain: { in: domains } }, limit: domains.length }) : [],
    ])

    const survivorIds = new Set<string>()
    for (const row of extRows) {
      const survivor = await resolveMergedOrganization(ctx, row.organization)
      survivorIds.add(survivor.id)
    }
    for (const row of domainRows) {
      const survivor = await resolveMergedOrganization(ctx, row.organization)
      survivorIds.add(survivor.id)
    }

    if (survivorIds.size > 1) {
      throw conflict('Supplied identifiers point to different organizations; merge them manually instead')
    }

    const matchedId = [...survivorIds][0]
    if (matchedId) {
      const current = await ctx.db.collection('organizations').get(matchedId)
      if (!current) continue
      if (parent) {
        await assertNoParentCycle(ctx, current.id, parent)
      }

      const locked = new Set(current.locked ?? [])
      const existingDomains = new Set(domainRows.map((d) => d.domain))
      const missingDomains = domains.filter((d) => !existingDomains.has(d))
      const existingExtIds = new Set(extRows.map((e) => e.externalId))
      const missingExtIds = externalIds.filter((e) => !existingExtIds.has(e))

      const currentExtList = [...(current.externalIds ?? [])].sort()
      const nextExtList = uniqueStrings([...currentExtList, ...externalIds]).sort()
      if (nextExtList.length > MAX_EXTERNAL_IDS) {
        throw invalid(`At most ${MAX_EXTERNAL_IDS} external IDs are allowed per organization`, [`externalIds: max ${MAX_EXTERNAL_IDS}`])
      }

      const candidateValues: Record<string, string | null | undefined> = {
        website,
        industry,
        sizeRange,
        country,
        address,
        phone: phone ? phone.raw : undefined,
        parent,
        owner,
      }
      const patch: Record<string, unknown> = {}
      const unlocked: string[] = []

      if (opts.mode === 'overwrite' && name !== current.name) {
        patch.name = name
        patch.nameKey = normalizeNameKey(name)
      }

      if (domains[0] && !current.primaryDomain && (!locked.has('primaryDomain') || opts.mode === 'overwrite')) {
        patch.primaryDomain = domains[0]
        if (opts.mode === 'overwrite') unlocked.push('primaryDomain')
      }

      if (!sameList(currentExtList, nextExtList)) {
        patch.externalIds = nextExtList
      }

      for (const field of ORGANIZATION_LOCKABLE_FIELDS) {
        const val = candidateValues[field]
        if (val === undefined || val === null) continue
        const currentVal = current[field]
        if (opts.mode === 'fillEmpty') {
          if ((currentVal === null || currentVal === undefined || currentVal === '') && !locked.has(field)) {
            patch[field] = val
          }
        } else if (val !== currentVal) {
          patch[field] = val
          unlocked.push(field)
        }
      }

      if (unlocked.length) {
        patch.locked = updateLocks(current.locked, [], unlocked)
      }

      const ops: AtomicRecordOperation<Collections>[] = []
      if (Object.keys(patch).length > 0) {
        ops.push({ op: 'update', collection: 'organizations', id: current.id, patch, expectedVersion: current.version })
      }
      for (const externalId of missingExtIds) {
        ops.push({
          op: 'insert',
          collection: 'organizationExternalIds',
          data: { organization: current.id, externalId },
        })
      }
      for (let i = 0; i < missingDomains.length; i++) {
        ops.push({
          op: 'insert',
          collection: 'organizationDomains',
          data: {
            organization: current.id,
            domain: missingDomains[i]!,
            primary: !current.primaryDomain && i === 0,
          },
        })
      }

      if (!ops.length) {
        return { id: current.id, created: false, record: current }
      }

      try {
        const res = await ctx.db.atomic({
          checks: Object.keys(patch).length === 0 ? [{ collection: 'organizations', id: current.id, expectedVersion: current.version }] : [],
          operations: ops,
        })
        const updated = Object.keys(patch).length > 0 ? (res.results[0] as Rec<'organizations'>) : current
        return { id: current.id, created: false, record: updated }
      } catch (err) {
        if (isConflictError(err)) continue
        throw err
      }
    }

    if (parent) {
      await assertNoParentCycle(ctx, null, parent)
    }

    const sortedExternalIds = [...externalIds].sort()
    const createData: Record<string, unknown> = {
      name,
      nameKey: normalizeNameKey(name),
      primaryDomain: domains[0] ?? null,
      website: website ?? null,
      industry: industry ?? null,
      sizeRange: sizeRange ?? null,
      country: country ?? null,
      address: address ?? null,
      phone: phone ? phone.raw : null,
      parent: parent ?? null,
      externalIds: sortedExternalIds,
      owner: owner ?? (ctx.user.app ? null : ctx.user.id),
      state: 'prospect',
      locked: [],
      readerApps: readers,
    }
    const ops: AtomicRecordOperation<Collections>[] = [
      { op: 'insert', collection: 'organizations', data: createData, as: 'org' },
      ...sortedExternalIds.map((externalId) => ({
        op: 'insert' as const,
        collection: 'organizationExternalIds' as const,
        data: { organization: { result: 'org' }, externalId },
      })),
      ...domains.map((domain, i) => ({
        op: 'insert' as const,
        collection: 'organizationDomains' as const,
        data: { organization: { result: 'org' }, domain, primary: i === 0 },
      })),
    ]

    try {
      const res = await ctx.db.atomic({ operations: ops })
      const created = res.results[0] as Rec<'organizations'>
      const inserted = ops.map((op, i) => {
        const r = res.results[i] as { id: string; version: number }
        return { collection: op.collection, id: r.id, version: r.version }
      })
      return { id: created.id, created: true, record: created, inserted }
    } catch (err) {
      if (isConflictError(err) && (domains.length > 0 || externalIds.length > 0)) continue
      throw err
    }
  }

  throw conflict('Could not upsert organization due to concurrent identity changes; retry the request')
}

/**
 * Manual organization edit by a person: tracks cleared fields in `locked` so apps never refill them.
 */
export async function updateOrganizationCore(
  ctx: Ctx,
  id: string,
  input: {
    name?: string | null
    website?: string | null
    industry?: string | null
    sizeRange?: string | null
    country?: string | null
    address?: string | null
    phone?: string | null
    parent?: string | null
    owner?: string | null
  },
): Promise<Rec<'organizations'>> {
  const current = await ctx.db.collection('organizations').get(id)
  if (!current) throw notFound('Organization')
  if (current.state === 'merged') throw conflict('Cannot edit a merged organization; edit the survivor instead')

  const patch: Record<string, unknown> = {}
  const cleared: string[] = []
  const filled: string[] = []

  if (input.name !== undefined) {
    const name = cleanText(input.name)
    if (!name) throw invalid('Organization name cannot be empty', ['name: required'])
    patch.name = name
    patch.nameKey = normalizeNameKey(name)
  }

  const phone = validateOptionalPhone(input.phone, 'phone')
  const parent = await resolveOptionalParent(ctx, input.parent)
  if (parent) {
    await assertNoParentCycle(ctx, current.id, parent)
  }

  const nextValues: Record<string, string | null | undefined> = {
    website: validateOptionalUrl(input.website, 'website'),
    industry: input.industry !== undefined ? cleanText(input.industry) : undefined,
    sizeRange: input.sizeRange !== undefined ? cleanText(input.sizeRange) : undefined,
    country: input.country !== undefined ? normalizeCountry(input.country) : undefined,
    address: input.address !== undefined ? cleanText(input.address) : undefined,
    phone: phone === undefined ? undefined : phone ? phone.raw : null,
    parent,
    owner: input.owner !== undefined ? (cleanText(input.owner) ?? null) : undefined,
  }

  for (const field of ORGANIZATION_LOCKABLE_FIELDS) {
    const val = nextValues[field]
    if (val === undefined) continue
    patch[field] = val
    if (val === null) cleared.push(field)
    else filled.push(field)
  }

  const nextLocked = updateLocks(current.locked, cleared, filled)
  patch.locked = nextLocked

  return ctx.db.collection('organizations').update(current.id, patch as never, { expectedVersion: current.version })
}

export async function matchOrganizationCore(
  ctx: Ctx,
  input: { externalId?: string | null; domain?: string | null; domains?: readonly string[] | null; name?: string | null },
): Promise<{ id: string | null; matchedBy: 'externalId' | 'domain' | 'name' | null }> {
  const externalIds = collectExternalIds(undefined, input.externalId)
  const domains = collectDomains(input.domain, input.domains)
  const name = cleanText(input.name)
  if (!externalIds.length && !domains.length && !name) {
    throw invalid('Provide at least one externalId, domain or organization name')
  }

  let extSurvivor: Rec<'organizations'> | null = null
  if (externalIds.length) {
    const rows = await ctx.db.collection('organizationExternalIds').list({ where: { externalId: externalIds[0]! }, limit: 1 })
    if (rows[0]) {
      extSurvivor = await resolveMergedOrganization(ctx, rows[0].organization)
    }
  }

  let domainSurvivor: Rec<'organizations'> | null = null
  if (domains.length) {
    const rows = await ctx.db.collection('organizationDomains').list({ where: { domain: { in: domains } }, limit: domains.length })
    const survivors = new Map<string, Rec<'organizations'>>()
    for (const row of rows) {
      const s = await resolveMergedOrganization(ctx, row.organization)
      survivors.set(s.id, s)
    }
    if (survivors.size > 1) {
      throw conflict('Supplied domains point to different organizations')
    }
    domainSurvivor = [...survivors.values()][0] ?? null
  }

  if (extSurvivor && domainSurvivor && extSurvivor.id !== domainSurvivor.id) {
    throw conflict('Supplied externalId and domains point to different organizations')
  }

  if (extSurvivor) {
    return canAppReadRecord(ctx, extSurvivor) ? { id: extSurvivor.id, matchedBy: 'externalId' } : { id: null, matchedBy: null }
  }

  if (domainSurvivor) {
    return canAppReadRecord(ctx, domainSurvivor) ? { id: domainSurvivor.id, matchedBy: 'domain' } : { id: null, matchedBy: null }
  }

  if (name) {
    const key = normalizeNameKey(name)
    if (key) {
      const hits = await ctx.db.collection('organizations').list({
        where: { nameKey: key, state: { in: [...LIVE_ORGANIZATION_STATES] } },
        limit: 2,
      })
      if (hits.length === 1 && canAppReadRecord(ctx, hits[0]!)) {
        return { id: hits[0]!.id, matchedBy: 'name' }
      }
    }
  }

  return { id: null, matchedBy: null }
}

/**
 * The person that contact details point to, as upsert and import both decide it: emails, then the
 * phone (only with the same name), then the LinkedIn profile, each narrowed by name. Throws
 * `ambiguous` when several people remain.
 */
export async function matchByContact(
  ctx: Ctx,
  input: { emails: readonly string[]; phone: string | null; linkedinKey: string | null; nameKey: string | null },
): Promise<string | null> {
  const { emails, phone, linkedinKey, nameKey } = input
  if (emails.length > 0) {
    const emailRows = await listAll(ctx, 'personEmails', { address: { in: [...emails] } })
    const live = await resolveLivePeopleByIds(ctx, emailRows.map((r) => r.person))
    const { matched, ambiguous } = disambiguateByName(live, nameKey)
    if (ambiguous.length > 1) throwAmbiguousPerson(ctx, ambiguous)
    if (matched) return matched.id
  }
  if (phone) {
    const phoneRows = await listAll(ctx, 'personPhones', { normalized: phone })
    const live = await resolveLivePeopleByIds(ctx, phoneRows.map((r) => r.person))
    const { matched, ambiguous } = disambiguateByName(live, nameKey, true)
    if (ambiguous.length > 1) throwAmbiguousPerson(ctx, ambiguous)
    if (matched) return matched.id
  }
  if (linkedinKey) {
    const hits = await ctx.db.collection('people').list({ where: { linkedinKey, state: { in: [...LIVE_PERSON_STATES] } }, limit: 20 })
    const { matched, ambiguous } = disambiguateByName(hits, nameKey)
    if (ambiguous.length > 1) throwAmbiguousPerson(ctx, ambiguous)
    if (matched) return matched.id
  }
  return null
}

/**
 * Unified person upsert path for manual creation, contract upserts and imports (ADR 0095 §6).
 * Matches in order: explicit `person`, normalized `externalIds` (globally unique), then unambiguous
 * normalized `email`/`emails`, `phone`, or `linkedinUrl` (disambiguated by normalized `nameKey`).
 * Refuses ambiguous multi-person matches with 409 conflict (`details.reason: 'ambiguous'`, `details.candidates`).
 */
export async function upsertPersonCore(
  ctx: Ctx,
  input: UpsertPersonInput,
  opts: { mode: UpsertMode; defaultKind?: PersonKind },
): Promise<{ id: string; created: boolean; record: Rec<'people'> }> {
  const explicitPersonId = input.person !== undefined ? optionalOwnId(input.person, 'person') : null
  const givenName = input.givenName !== undefined ? cleanText(input.givenName) : undefined
  const familyName = input.familyName !== undefined ? cleanText(input.familyName) : undefined
  const name = derivePersonName(input.name, givenName, familyName)
  if (!explicitPersonId && !name) throw invalid('Person name (or givenName / familyName) is required', ['name: required'])
  const nameKey = name ? normalizeNameKey(name) : null
  const salutation = input.salutation !== undefined ? cleanText(input.salutation) : undefined
  const formOfAddress = validateOptionalFormOfAddress(input.formOfAddress)
  const language = validateOptionalLanguage(input.language)
  const kind = validateOptionalPersonKind(input.kind)
  const emails = collectEmails(input.email, input.emails)
  const externalIds = collectExternalIds(input.externalIds)
  const phone = validateOptionalPhone(input.phone, 'phone')
  const address = input.address !== undefined ? cleanText(input.address) : undefined
  const linkedinUrl = validateOptionalUrl(input.linkedinUrl, 'linkedinUrl')
  const linkedinKey = linkedinUrl ? normalizeLinkedinKey(linkedinUrl) : null
  const organizationId = input.organization !== undefined ? optionalOwnId(input.organization, 'organization') : null
  const organization = organizationId ? await resolveMergedOrganization(ctx, organizationId, 'organization') : null
  const owner = input.owner !== undefined ? (cleanText(input.owner) ?? null) : undefined
  const { readers } = await readerGrant(ctx)

  for (let attempt = 0; attempt < MAX_IDENTITY_RETRIES; attempt++) {
    // Emails and phones are not unique, so two callers creating the same new person at once would
    // both find no one; creating a person changes one settings row, and the later commit rereads and matches.
    const guard = !explicitPersonId && !externalIds.length && (emails.length > 0 || phone) ? await ensureCrmSettings(ctx) : null
    const extRows = externalIds.length
      ? await ctx.db.collection('personExternalIds').list({ where: { externalId: { in: externalIds } }, limit: externalIds.length })
      : []

    let matchedId: string | null = null

    if (explicitPersonId) {
      const survivor = await resolveMergedPerson(ctx, explicitPersonId, 'person')
      if (survivor.state === 'erased') throw conflict('Cannot update an erased person')
      for (const row of extRows) {
        const extSurvivor = await resolveMergedPerson(ctx, row.person)
        if (extSurvivor.id !== survivor.id) {
          throw conflict('Supplied external ID already belongs to another person')
        }
      }
      matchedId = survivor.id
    } else if (extRows.length > 0) {
      const extSurvivorIds = new Set<string>()
      for (const row of extRows) {
        const survivor = await resolveMergedPerson(ctx, row.person)
        extSurvivorIds.add(survivor.id)
      }
      if (extSurvivorIds.size > 1) {
        throw conflict('Supplied external IDs point to different people; merge them manually instead')
      }
      matchedId = [...extSurvivorIds][0] ?? null
    } else {
      matchedId = await matchByContact(ctx, { emails, phone: phone?.normalized ?? null, linkedinKey, nameKey })
    }

    if (matchedId) {
      const current = await ctx.db.collection('people').get(matchedId)
      if (!current) continue
      if (current.state === 'erased') throw conflict('Cannot update an erased person')

      const locked = new Set(current.locked ?? [])
      const currentEmailRows = emails.length
        ? await ctx.db.collection('personEmails').list({ where: { person: current.id, address: { in: emails } }, limit: emails.length })
        : []
      const existingEmails = new Set(currentEmailRows.map((e) => e.address))
      const missingEmails = emails.filter((e) => !existingEmails.has(e))
      const existingExtIds = new Set(extRows.map((e) => e.externalId))
      const missingExtIds = externalIds.filter((e) => !existingExtIds.has(e))

      const currentExtList = [...(current.externalIds ?? [])].sort()
      const nextExtList = uniqueStrings([...currentExtList, ...externalIds]).sort()
      if (nextExtList.length > MAX_EXTERNAL_IDS) {
        throw invalid(`At most ${MAX_EXTERNAL_IDS} external IDs are allowed per person`, [`externalIds: max ${MAX_EXTERNAL_IDS}`])
      }

      const candidateValues: Record<string, string | null | undefined> = {
        givenName,
        familyName,
        salutation,
        formOfAddress,
        language,
        primaryPhone: phone ? phone.raw : undefined,
        address,
        linkedinUrl,
        owner,
      }
      const patch: Record<string, unknown> = {}
      const unlocked: string[] = []

      if (opts.mode === 'overwrite' && name && name !== current.name) {
        patch.name = name
        patch.nameKey = normalizeNameKey(name)
      }

      if (kind) {
        if (opts.mode === 'fillEmpty') {
          if (!current.kind) patch.kind = kind
        } else if (kind !== current.kind) {
          patch.kind = kind
        }
      }

      if (emails[0] && !current.primaryEmail && (!locked.has('primaryEmail') || opts.mode === 'overwrite')) {
        patch.primaryEmail = emails[0]
        if (opts.mode === 'overwrite') unlocked.push('primaryEmail')
      }

      if (!sameList(currentExtList, nextExtList)) {
        patch.externalIds = nextExtList
      }

      for (const field of PERSON_LOCKABLE_FIELDS) {
        const val = candidateValues[field]
        if (val === undefined || val === null) continue
        const currentVal = current[field]
        if (opts.mode === 'fillEmpty') {
          if ((currentVal === null || currentVal === undefined || currentVal === '') && !locked.has(field)) {
            patch[field] = val
          }
        } else if (val !== currentVal) {
          patch[field] = val
          unlocked.push(field)
        }
      }

      if (typeof patch.linkedinUrl === 'string') {
        patch.linkedinKey = normalizeLinkedinKey(patch.linkedinUrl)
      }

      if (unlocked.length) {
        patch.locked = updateLocks(current.locked, [], unlocked)
      }

      const ops: AtomicRecordOperation<Collections>[] = []
      if (Object.keys(patch).length > 0) {
        ops.push({ op: 'update', collection: 'people', id: current.id, patch, expectedVersion: current.version })
      }
      for (const externalId of missingExtIds) {
        ops.push({
          op: 'insert',
          collection: 'personExternalIds',
          data: { person: current.id, externalId },
        })
      }
      const skipLockedEmail = !current.primaryEmail && locked.has('primaryEmail') && opts.mode === 'fillEmpty'
      if (!skipLockedEmail) {
        for (let i = 0; i < missingEmails.length; i++) {
          ops.push({
            op: 'insert',
            collection: 'personEmails',
            data: {
              person: current.id,
              address: missingEmails[i]!,
              primary: !current.primaryEmail && i === 0,
            },
          })
        }
      }

      if (phone) {
        const existingPhones = await ctx.db.collection('personPhones').list({
          where: { person: current.id, normalized: phone.normalized },
          limit: 1,
        })
        if (!existingPhones.length && (!locked.has('primaryPhone') || opts.mode === 'overwrite')) {
          ops.push({
            op: 'insert',
            collection: 'personPhones',
            data: {
              person: current.id,
              number: phone.raw,
              normalized: phone.normalized,
              primary: !current.primaryPhone,
            },
          })
        }
      }

      let updated = current
      if (ops.length > 0) {
        try {
          const res = await ctx.db.atomic({
            checks: Object.keys(patch).length === 0 ? [{ collection: 'people', id: current.id, expectedVersion: current.version }] : [],
            operations: ops,
          })
          updated = Object.keys(patch).length > 0 ? (res.results[0] as Rec<'people'>) : current
        } catch (err) {
          if (isConflictError(err)) continue
          throw err
        }
      }
      if (organization) {
        await linkAffiliationCore(ctx, { person: updated.id, organization: organization.id })
        updated = (await ctx.db.collection('people').get(updated.id)) ?? updated
      }
      return { id: updated.id, created: false, record: updated }
    }

    const sortedExternalIds = [...externalIds].sort()
    const resolvedKind: PersonKind = kind ?? (organization ? 'business' : (opts.defaultKind ?? 'private'))
    const createData: Record<string, unknown> = {
      name: name!,
      nameKey: normalizeNameKey(name!),
      givenName: givenName ?? null,
      familyName: familyName ?? null,
      salutation: salutation ?? null,
      formOfAddress: formOfAddress ?? null,
      language: language ?? null,
      kind: resolvedKind,
      primaryEmail: emails[0] ?? null,
      primaryPhone: phone ? phone.raw : null,
      address: address ?? null,
      linkedinUrl: linkedinUrl ?? null,
      linkedinKey,
      externalIds: sortedExternalIds,
      owner: owner ?? (ctx.user.app ? null : ctx.user.id),
      state: 'prospect',
      locked: [],
      activitiesPendingForget: false,
      readerApps: readers,
    }
    const ops: AtomicRecordOperation<Collections>[] = [
      { op: 'insert', collection: 'people', data: createData, as: 'person' },
      ...sortedExternalIds.map((externalId) => ({
        op: 'insert' as const,
        collection: 'personExternalIds' as const,
        data: { person: { result: 'person' }, externalId },
      })),
      ...emails.map((addressItem, i) => ({
        op: 'insert' as const,
        collection: 'personEmails' as const,
        data: { person: { result: 'person' }, address: addressItem, primary: i === 0 },
      })),
    ]
    if (phone) {
      ops.push({
        op: 'insert',
        collection: 'personPhones',
        data: {
          person: { result: 'person' },
          number: phone.raw,
          normalized: phone.normalized,
          primary: true,
        },
      })
    }
    if (guard) {
      ops.push({ op: 'update', collection: 'crmSettings', id: guard.id, patch: { identityStamp: crypto.randomUUID() }, expectedVersion: guard.version })
    }

    try {
      const res = await ctx.db.atomic({ operations: ops })
      let created = res.results[0] as Rec<'people'>
      if (organization) {
        await linkAffiliationCore(ctx, { person: created.id, organization: organization.id })
        created = (await ctx.db.collection('people').get(created.id)) ?? created
      }
      return { id: created.id, created: true, record: created }
    } catch (err) {
      if (isConflictError(err) && (externalIds.length > 0 || guard)) continue
      throw err
    }
  }

  throw conflict('Could not upsert person due to concurrent identity changes; retry the request')
}

/**
 * Manual person edit by a person: tracks cleared fields in `locked` so apps never refill them.
 */
export async function updatePersonCore(
  ctx: Ctx,
  id: string,
  input: {
    name?: string | null
    givenName?: string | null
    familyName?: string | null
    salutation?: string | null
    formOfAddress?: FormOfAddress | string | null
    language?: string | null
    kind?: PersonKind | string | null
    primaryPhone?: string | null
    address?: string | null
    linkedinUrl?: string | null
    owner?: string | null
    source?: string | null
    legalBasis?: LegalBasis | null
    privatePhone?: string | null
    birthday?: string | null
  },
): Promise<Rec<'people'>> {
  const current = await ctx.db.collection('people').get(id)
  if (!current) throw notFound('Person')
  if (current.state === 'merged') throw conflict('Cannot edit a merged person; edit the survivor instead')
  if (current.state === 'erased') throw conflict('Cannot edit an erased person')

  const patch: Record<string, unknown> = {}
  const cleared: string[] = []
  const filled: string[] = []

  if (input.name !== undefined) {
    const name = cleanText(input.name)
    if (!name) throw invalid('Person name cannot be empty', ['name: required'])
    patch.name = name
    patch.nameKey = normalizeNameKey(name)
  }

  if (input.kind !== undefined) {
    const kind = validateOptionalPersonKind(input.kind)
    if (!kind) throw invalid('Invalid person kind', [`kind: one of ${PERSON_KINDS.join(', ')}`])
    patch.kind = kind
  }

  const givenName = input.givenName !== undefined ? cleanText(input.givenName) : undefined
  const familyName = input.familyName !== undefined ? cleanText(input.familyName) : undefined
  const salutation = input.salutation !== undefined ? cleanText(input.salutation) : undefined
  const formOfAddress = validateOptionalFormOfAddress(input.formOfAddress)
  const language = validateOptionalLanguage(input.language)
  const phone = validateOptionalPhone(input.primaryPhone, 'primaryPhone')
  const address = input.address !== undefined ? cleanText(input.address) : undefined
  const linkedinUrl = validateOptionalUrl(input.linkedinUrl, 'linkedinUrl')
  const owner = input.owner !== undefined ? (cleanText(input.owner) ?? null) : undefined

  const nextValues: Record<string, string | null | undefined> = {
    givenName,
    familyName,
    salutation,
    formOfAddress,
    language,
    primaryPhone: phone === undefined ? undefined : phone ? phone.raw : null,
    address,
    linkedinUrl,
    owner,
  }

  for (const field of PERSON_LOCKABLE_FIELDS) {
    const val = nextValues[field]
    if (val === undefined) continue
    patch[field] = val
    if (val === null) cleared.push(field)
    else filled.push(field)
  }

  if (linkedinUrl !== undefined) {
    patch.linkedinKey = linkedinUrl ? normalizeLinkedinKey(linkedinUrl) : null
  }

  if (input.source !== undefined) {
    patch.source = cleanText(input.source)
  }
  if (input.legalBasis !== undefined) {
    if (input.legalBasis === null || (input.legalBasis as string) === '') {
      patch.legalBasis = null
    } else if (!(LEGAL_BASES as readonly string[]).includes(input.legalBasis)) {
      throw invalid('Invalid legal basis', [`legalBasis: one of ${LEGAL_BASES.join(', ')}`])
    } else {
      patch.legalBasis = input.legalBasis
    }
  }

  if (input.privatePhone !== undefined) {
    const priv = validateOptionalPhone(input.privatePhone, 'privatePhone')
    patch.privatePhone = priv ? priv.raw : null
  }
  if (input.birthday !== undefined) {
    patch.birthday = input.birthday ? input.birthday.trim() : null
  }

  patch.locked = updateLocks(current.locked, cleared, filled)

  if (phone === undefined) {
    return ctx.db.collection('people').update(current.id, patch as never, { expectedVersion: current.version })
  }

  // Keep personPhones in sync with primaryPhone edits. Phones are unique per person only: colleagues may share a switchboard.
  const currentPhones = await listAll(ctx, 'personPhones', { person: current.id })
  const oldNorm = normalizePhone(current.primaryPhone)

  if (phone === null) {
    const replaced = currentPhones.filter((p) => p.primary || (oldNorm !== null && p.normalized === oldNorm))
    const updated = await ctx.db.collection('people').update(current.id, patch as never, { expectedVersion: current.version })
    for (const old of replaced) {
      await deleteAndPurge(ctx, 'personPhones', old.id)
    }
    return updated
  }

  const existingSame = currentPhones.find((p) => p.normalized === phone.normalized)
  const replaced = currentPhones.filter((p) => p.id !== existingSame?.id && (p.primary || (oldNorm !== null && p.normalized === oldNorm)))
  const ops: AtomicRecordOperation<Collections>[] = [
    { op: 'update', collection: 'people', id: current.id, patch, expectedVersion: current.version },
  ]
  if (existingSame) {
    if (existingSame.number !== phone.raw || !existingSame.primary) {
      ops.push({
        op: 'update',
        collection: 'personPhones',
        id: existingSame.id,
        patch: { number: phone.raw, primary: true },
        expectedVersion: existingSame.version,
      })
    }
  } else {
    ops.push({
      op: 'insert',
      collection: 'personPhones',
      data: {
        person: current.id,
        number: phone.raw,
        normalized: phone.normalized,
        primary: true,
      },
    })
  }

  const res = await ctx.db.atomic({ operations: ops })
  const updated = res.results[0] as Rec<'people'>
  for (const old of replaced) {
    await deleteAndPurge(ctx, 'personPhones', old.id)
  }
  return updated
}

export type MatchPersonResult = {
  id: string | null
  matchedBy: 'person' | 'externalId' | 'email' | 'phone' | 'linkedinUrl' | 'name' | null
  candidates?: string[]
}

function ambiguousMatchResult(ctx: Ctx, candidates: readonly Rec<'people'>[]): MatchPersonResult {
  const visible = candidates
    .filter((c) => canAppReadRecord(ctx, c))
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, MAX_MATCH_CANDIDATES)
    .map((c) => c.id)
  return visible.length > 0 ? { id: null, matchedBy: null, candidates: visible } : { id: null, matchedBy: null }
}

export async function matchPersonCore(
  ctx: Ctx,
  input: {
    person?: string | null
    externalId?: string | null
    email?: string | null
    emails?: readonly string[] | null
    phone?: string | null
    linkedinUrl?: string | null
    name?: string | null
  },
): Promise<MatchPersonResult> {
  const explicitPersonId = input.person !== undefined ? optionalOwnId(input.person, 'person') : null
  const externalIds = collectExternalIds(undefined, input.externalId)
  const emails = collectEmails(input.email, input.emails)
  const phone = validateOptionalPhone(input.phone, 'phone')
  const linkedinUrl = validateOptionalUrl(input.linkedinUrl, 'linkedinUrl')
  const name = cleanText(input.name)
  const nameKey = name ? normalizeNameKey(name) : null
  if (!explicitPersonId && !externalIds.length && !emails.length && !phone && !linkedinUrl && !name) {
    throw invalid('Provide at least one person, externalId, email, phone, LinkedIn URL or name')
  }

  if (explicitPersonId) {
    const raw = await ctx.db.collection('people').get(explicitPersonId)
    if (!raw) return { id: null, matchedBy: null }
    const survivor = await resolveMergedPerson(ctx, raw.id, 'person')
    if (!isLivePersonState(survivor.state) || !canAppReadRecord(ctx, survivor)) {
      return { id: null, matchedBy: null }
    }
    return { id: survivor.id, matchedBy: 'person' }
  }

  if (externalIds.length) {
    const rows = await ctx.db.collection('personExternalIds').list({ where: { externalId: externalIds[0]! }, limit: 1 })
    if (rows[0]) {
      const s = await resolveMergedPerson(ctx, rows[0].person)
      if (isLivePersonState(s.state)) {
        return canAppReadRecord(ctx, s) ? { id: s.id, matchedBy: 'externalId' } : { id: null, matchedBy: null }
      }
    }
  }

  if (emails.length) {
    const rows = await listAll(ctx, 'personEmails', { address: { in: emails } })
    const live = await resolveLivePeopleByIds(ctx, rows.map((r) => r.person))
    const { matched, ambiguous } = disambiguateByName(live, nameKey)
    if (ambiguous.length > 1) return ambiguousMatchResult(ctx, ambiguous)
    if (matched) {
      return canAppReadRecord(ctx, matched) ? { id: matched.id, matchedBy: 'email' } : { id: null, matchedBy: null }
    }
  }

  if (phone) {
    const phoneRows = await listAll(ctx, 'personPhones', { normalized: phone.normalized })
    const live = await resolveLivePeopleByIds(ctx, phoneRows.map((r) => r.person))
    const { matched, ambiguous } = disambiguateByName(live, nameKey, true)
    if (ambiguous.length > 1) return ambiguousMatchResult(ctx, ambiguous)
    if (matched) {
      return canAppReadRecord(ctx, matched) ? { id: matched.id, matchedBy: 'phone' } : { id: null, matchedBy: null }
    }
  }

  if (linkedinUrl) {
    const key = normalizeLinkedinKey(linkedinUrl)
    if (key) {
      const hits = await ctx.db.collection('people').list({
        where: { linkedinKey: key, state: { in: [...LIVE_PERSON_STATES] } },
        limit: 20,
      })
      const { matched, ambiguous } = disambiguateByName(hits, nameKey)
      if (ambiguous.length > 1) return ambiguousMatchResult(ctx, ambiguous)
      if (matched) {
        return canAppReadRecord(ctx, matched) ? { id: matched.id, matchedBy: 'linkedinUrl' } : { id: null, matchedBy: null }
      }
    }
  }

  if (nameKey) {
    const hits = await ctx.db.collection('people').list({
      where: { nameKey, state: { in: [...LIVE_PERSON_STATES] } },
      limit: 20,
    })
    if (hits.length > 1) return ambiguousMatchResult(ctx, hits)
    if (hits.length === 1 && canAppReadRecord(ctx, hits[0]!)) {
      return { id: hits[0]!.id, matchedBy: 'name' }
    }
  }

  return { id: null, matchedBy: null }
}
