import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isLivePersonState } from '../shared/constants'
import { isActiveOn, isDate } from '../shared/dates'
import { cleanText } from '../shared/normalize'
import {
  conflict,
  invalid,
  listAll,
  notFound,
  readerGrant,
  requireCallerOrEditor,
  requireEditor,
  requireOwnId,
  requiredRefInput,
  resolveMergedOrganization,
  resolveMergedPerson,
  todayDate,
  type Ctx,
  type Rec,
} from './model'

function isCurrentAffiliation(a: Rec<'affiliations'>, date: string): boolean {
  if (a.ended) return false
  return isActiveOn(a, date)
}

/**
 * Copies the organization of a person's current primary affiliation onto `people.organization` (ADR 0095 §2).
 */
export async function derivePersonOrganization(ctx: Ctx, personId: string, date: string = todayDate()): Promise<string | null> {
  const person = await ctx.db.collection('people').get(personId)
  if (!person || !isLivePersonState(person.state)) return null
  const all = await listAll(ctx, 'affiliations', { person: personId })
  const active = all.filter((a) => isCurrentAffiliation(a, date))
  const primaries = active
    .filter((a) => a.primary)
    .sort((a, b) => (b.validFrom ?? '').localeCompare(a.validFrom ?? '') || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
  const nextOrg = primaries[0]?.organization ?? null
  if ((person.organization ?? null) !== nextOrg) {
    await ctx.db.collection('people').update(person.id, { organization: nextOrg })
  }
  return nextOrg
}

export async function linkAffiliationCore(
  ctx: Ctx,
  input: {
    person: string
    organization: string
    title?: string | null
    primary?: boolean | null
    validFrom?: string | null
    validTo?: string | null
  },
): Promise<{ id: string; created: boolean }> {
  const person = await resolveMergedPerson(ctx, input.person, 'person')
  if (person.state === 'erased') throw conflict('Cannot link an erased person to an organization')
  const organization = await resolveMergedOrganization(ctx, input.organization, 'organization')
  if (input.validFrom && !isDate(input.validFrom)) throw invalid('Invalid validFrom date', ['validFrom: YYYY-MM-DD'])
  if (input.validTo && !isDate(input.validTo)) throw invalid('Invalid validTo date', ['validTo: YYYY-MM-DD'])
  if (input.validFrom && input.validTo && input.validTo < input.validFrom) {
    throw invalid('validTo must not be before validFrom', ['validTo: on or after validFrom'])
  }

  const today = todayDate()
  const ended = Boolean(input.validTo && input.validTo < today)
  const existing = await listAll(ctx, 'affiliations', { person: person.id })
  const activeExisting = existing.filter((a) => isCurrentAffiliation(a, today))
  const sameActive = activeExisting.find((a) => a.organization === organization.id)
  const title = input.title !== undefined ? cleanText(input.title) : undefined

  const primaryGiven = input.primary !== undefined && input.primary !== null
  const shouldBePrimary = ended
    ? false
    : primaryGiven
      ? Boolean(input.primary)
      : sameActive
        ? Boolean(sameActive.primary)
        : !activeExisting.some((a) => a.primary)

  if (shouldBePrimary) {
    for (const other of existing) {
      if (other.id !== sameActive?.id && other.primary) {
        await ctx.db.collection('affiliations').update(other.id, { primary: false })
      }
    }
  }

  if (sameActive && !ended) {
    const patch: Record<string, unknown> = {}
    if (title !== undefined && (!ctx.user.app || !sameActive.title)) patch.title = title
    if (input.primary !== undefined && Boolean(sameActive.primary) !== shouldBePrimary) patch.primary = shouldBePrimary
    if (input.validFrom !== undefined && (!ctx.user.app || !sameActive.validFrom)) patch.validFrom = input.validFrom
    if (input.validTo !== undefined) patch.validTo = input.validTo
    if (Object.keys(patch).length > 0) {
      await ctx.db.collection('affiliations').update(sameActive.id, patch as never)
    }
    await derivePersonOrganization(ctx, person.id, today)
    return { id: sameActive.id, created: false }
  }

  const { readers } = await readerGrant(ctx)
  const created = await ctx.db.collection('affiliations').insert({
    person: person.id,
    organization: organization.id,
    title: title ?? null,
    primary: shouldBePrimary,
    validFrom: input.validFrom ?? null,
    validTo: input.validTo ?? null,
    ended,
    readerApps: readers,
  })
  await derivePersonOrganization(ctx, person.id, today)
  return { id: created.id, created: true }
}

export const linkAffiliation = defineAction(
  app,
  {
    title: 'Link person to organization',
    description:
      'Links a person to an organization with an optional title, primary role flag and validity dates, updating the person’s current organization. Also backs affiliation@1.link.',
    effect: 'write',
    api: true,
    input: {
      person: requiredRefInput('Person', 'Person to link'),
      organization: requiredRefInput('Organization', 'Organization to link'),
      title: f.string({ maxLength: 200, label: 'Job title' }),
      primary: f.boolean({ label: 'Primary role' }),
      validFrom: f.date({ label: 'Valid from' }),
      validTo: f.date({ label: 'Valid to' }),
    },
  },
  async (input, ctx) => {
    await requireCallerOrEditor(ctx)
    const person = requireOwnId(input.person, 'person')
    const organization = requireOwnId(input.organization, 'organization')
    return linkAffiliationCore(ctx, { ...input, person, organization })
  },
)

export const updateAffiliation = defineAction(
  app,
  {
    title: 'Update affiliation',
    description: 'Updates a person’s role title, primary flag or validity dates at an organization and re-derives the person’s current organization.',
    effect: 'write',
    api: true,
    input: {
      affiliation: f.ref('affiliations', { required: true, label: 'Affiliation' }),
      title: f.string({ maxLength: 200, label: 'Job title' }),
      primary: f.boolean({ label: 'Primary role' }),
      validFrom: f.date({ label: 'Valid from' }),
      validTo: f.date({ label: 'Valid to' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const current = await ctx.db.collection('affiliations').get(input.affiliation)
    if (!current) throw notFound('Affiliation')
    const validFrom = input.validFrom !== undefined ? (input.validFrom || null) : (current.validFrom ?? null)
    const validTo = input.validTo !== undefined ? (input.validTo || null) : (current.validTo ?? null)
    if (validFrom && validTo && validTo < validFrom) {
      throw invalid('validTo must not be before validFrom', ['validTo: on or after validFrom'])
    }

    const today = todayDate()
    const ended = Boolean(validTo && validTo < today)
    const primary = ended ? false : input.primary !== undefined ? Boolean(input.primary) : Boolean(current.primary)

    if (primary) {
      const siblings = await listAll(ctx, 'affiliations', { person: current.person })
      for (const s of siblings) {
        if (s.id !== current.id && s.primary) {
          await ctx.db.collection('affiliations').update(s.id, { primary: false })
        }
      }
    }

    const updated = await ctx.db.collection('affiliations').update(current.id, {
      ...(input.title !== undefined ? { title: cleanText(input.title) } : {}),
      primary,
      validFrom,
      validTo,
      ended,
    })
    await derivePersonOrganization(ctx, current.person, today)
    return updated
  },
)

export const endAffiliation = defineAction(
  app,
  {
    title: 'End affiliation',
    description: 'Ends a person’s role at an organization on a given date (default today) while preserving history, and re-derives the person’s current organization.',
    effect: 'write',
    api: true,
    input: {
      affiliation: f.ref('affiliations', { required: true, label: 'Affiliation' }),
      validTo: f.date({ label: 'End date' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const current = await ctx.db.collection('affiliations').get(input.affiliation)
    if (!current) throw notFound('Affiliation')
    const today = todayDate()
    const validTo = input.validTo ?? today
    if (!isDate(validTo)) throw invalid('Invalid validTo date', ['validTo: YYYY-MM-DD'])
    if (current.validFrom && validTo < current.validFrom) {
      throw invalid('End date cannot be before the role started', ['validTo: on or after validFrom'])
    }
    const ended = validTo <= today
    const updated = await ctx.db.collection('affiliations').update(current.id, {
      validTo,
      ended,
      ...(ended ? { primary: false } : {}),
    })
    await derivePersonOrganization(ctx, current.person, today)
    return updated
  },
)
