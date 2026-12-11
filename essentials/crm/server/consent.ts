import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  CONSENT_CHANNELS,
  MAX_IDENTITY_RETRIES,
  OBJECTION_CHANNELS,
  isLivePersonState,
  type ConsentChannel,
  type LegalBasis,
  type MayContactReason,
  type ObjectionChannel,
} from '../shared/constants'
import { cleanText, normalizeEmail } from '../shared/normalize'
import { recordActivityCore } from './activities'
import {
  canAppReadRecord,
  conflict,
  invalid,
  isConflictError,
  listAll,
  notFound,
  optionalOwnId,
  refInput,
  requireCallerOrEditor,
  requireEditor,
  requireOwnId,
  requireReaderOrMember,
  resolveMergedPerson,
  type Ctx,
  type Rec,
} from './model'

function isIsoDateTime(value: string): boolean {
  return !Number.isNaN(Date.parse(value))
}

async function resolvePeopleByRefOrEmail(
  ctx: Ctx,
  input: { person?: string | null; email?: string | null },
  opts: { allowUnknown: boolean },
): Promise<Rec<'people'>[]> {
  const hasPerson = input.person !== undefined && input.person !== null
  const hasEmail = Boolean(input.email && input.email.trim())
  if (hasPerson === hasEmail) {
    throw invalid('Provide either person or email, not both', ['person: or email (exactly one)'])
  }

  if (hasPerson) {
    const id = requireOwnId(input.person!, 'person')
    const raw = await ctx.db.collection('people').get(id)
    if (!raw) {
      if (opts.allowUnknown) return []
      throw notFound('Person')
    }
    const resolved = await resolveMergedPerson(ctx, raw.id, 'person')
    return [resolved]
  }

  const addr = normalizeEmail(input.email)
  if (!addr) throw invalid('Invalid email address', ['email: must be a valid email'])
  const emailRows = await listAll(ctx, 'personEmails', { address: addr })
  if (!emailRows.length) {
    if (opts.allowUnknown) return []
    throw notFound('Person')
  }
  const byId = new Map<string, Rec<'people'>>()
  for (const row of emailRows) {
    const resolved = await resolveMergedPerson(ctx, row.person)
    byId.set(resolved.id, resolved)
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export const recordConsent = defineAction(
  app,
  {
    title: 'Record consent',
    description:
      'Records a new dated direct-marketing consent entry for a person on email, phone or post with the consent wording or source text. Always creates a new row and never overwrites earlier entries.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      channel: f.enum(CONSENT_CHANNELS, { required: true, label: 'Channel' }),
      sourceText: f.text({ required: true, maxLength: 4_000, label: 'Wording or source' }),
      givenAt: f.datetime({ label: 'Given at' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const sourceText = cleanText(input.sourceText)
    if (!sourceText) throw invalid('Consent wording or source text is required', ['sourceText: required'])

    const givenAt = cleanText(input.givenAt) ?? new Date().toISOString()
    if (!isIsoDateTime(givenAt)) throw invalid('Invalid givenAt timestamp', ['givenAt: ISO 8601 datetime'])

    const person = await resolveMergedPerson(ctx, input.person)
    if (person.state === 'erased') throw conflict('Cannot record consent for an erased person')

    return ctx.db.collection('consents').insert({
      person: person.id,
      channel: input.channel,
      givenAt,
      sourceText,
      withdrawnAt: null,
      recordedBy: ctx.user.id,
    })
  },
)

export const withdrawConsent = defineAction(
  app,
  {
    title: 'Withdraw consent',
    description:
      'Sets withdrawnAt once on a consent entry without overwriting any other field. Refuses if the consent was already withdrawn.',
    effect: 'write',
    api: true,
    input: {
      consent: f.ref('consents', { required: true, label: 'Consent' }),
      withdrawnAt: f.datetime({ label: 'Withdrawn at' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const existing = await ctx.db.collection('consents').get(input.consent)
    if (!existing) throw notFound('Consent')
    if (existing.withdrawnAt) {
      throw conflict('Consent has already been withdrawn and cannot be modified')
    }

    const withdrawnAt = cleanText(input.withdrawnAt) ?? new Date().toISOString()
    if (!isIsoDateTime(withdrawnAt)) throw invalid('Invalid withdrawnAt timestamp', ['withdrawnAt: ISO 8601 datetime'])
    if (Date.parse(withdrawnAt) < Date.parse(existing.givenAt)) {
      throw invalid('withdrawnAt must not be before givenAt', ['withdrawnAt: on or after givenAt'])
    }

    return ctx.db.collection('consents').update(
      existing.id,
      { withdrawnAt },
      { expectedVersion: existing.version },
    )
  },
)

export const objectPerson = defineAction(
  app,
  {
    title: 'Record direct marketing objection',
    description:
      'Records a direct marketing objection on all, email, phone or post with source text. Sets objection timestamps once without moving earlier timestamps and writes an activity. When given only an email address, applies the objection to every live person holding that address and returns all affected people. Also backs person@1.object.',
    effect: 'write',
    api: true,
    input: {
      person: refInput('Person', 'Person to record the objection for'),
      email: f.string({ maxLength: 320, label: 'Email' }),
      channel: f.enum(OBJECTION_CHANNELS, { required: true, label: 'Channel' }),
      source: f.text({ required: true, maxLength: 1_000, label: 'Source' }),
    },
  },
  async (input, ctx) => {
    await requireCallerOrEditor(ctx)
    const personRef = input.person !== undefined ? optionalOwnId(input.person, 'person') : undefined
    const source = cleanText(input.source)
    if (!source) throw invalid('Objection source is required', ['source: required'])

    const channels: readonly ConsentChannel[] =
      input.channel === 'all' ? CONSENT_CHANNELS : [input.channel]
    const nowIso = new Date().toISOString()

    const resolved = await resolvePeopleByRefOrEmail(ctx, { person: personRef, email: input.email }, { allowUnknown: false })
    const liveTargets = resolved.filter((p) => isLivePersonState(p.state))
    if (!liveTargets.length) {
      if (resolved.some((p) => p.state === 'erased')) {
        throw conflict('Cannot record objection for an erased person')
      }
      throw notFound('Person')
    }

    const updatedPeople: Rec<'people'>[] = []
    for (const target of liveTargets) {
      let updated: Rec<'people'> | null = null
      for (let attempt = 0; attempt < MAX_IDENTITY_RETRIES; attempt++) {
        // A merge between the read and the write moves the objection to the survivor.
        const current = attempt === 0 ? target : await resolveMergedPerson(ctx, target.id)
        if (current.state === 'erased') throw conflict('Cannot record objection for an erased person')

        const patch: Record<string, unknown> = {}
        if (channels.includes('email') && !current.objectedEmailAt) patch.objectedEmailAt = nowIso
        if (channels.includes('phone') && !current.objectedPhoneAt) patch.objectedPhoneAt = nowIso
        if (channels.includes('post') && !current.objectedPostAt) patch.objectedPostAt = nowIso

        if (Object.keys(patch).length === 0) {
          updated = current
          break
        }
        try {
          updated = await ctx.db.collection('people').update(
            current.id,
            patch as never,
            { expectedVersion: current.version },
          )
          break
        } catch (err) {
          if (isConflictError(err)) continue
          throw err
        }
      }
      if (!updated) {
        throw conflict('Could not record objection due to concurrent updates; retry the request')
      }

      await recordActivityCore(ctx, {
        kind: 'other',
        title: `Direct marketing objection (${input.channel})`,
        summary: source,
        direction: 'inbound',
        person: updated.id,
        organization: updated.organization ?? null,
      })
      updatedPeople.push(updated)
    }

    const first = updatedPeople[0]!
    return {
      id: first.id,
      objectedEmailAt: first.objectedEmailAt ?? null,
      objectedPhoneAt: first.objectedPhoneAt ?? null,
      objectedPostAt: first.objectedPostAt ?? null,
      people: updatedPeople.map((p) => p.id),
    }
  },
)

export const clearObjection = defineAction(
  app,
  {
    title: 'Clear direct marketing objection',
    description:
      'Clears a person’s direct marketing objection on one or all channels with a required reason (CRM editors/admins only; apps cannot clear objections) and writes an activity.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      channel: f.enum(OBJECTION_CHANNELS, { required: true, label: 'Channel' }),
      reason: f.text({ required: true, maxLength: 1_000, label: 'Reason' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const reason = cleanText(input.reason)
    if (!reason) throw invalid('A reason is required to clear a direct marketing objection', ['reason: required'])

    const person = await resolveMergedPerson(ctx, input.person)
    if (person.state === 'erased') throw conflict('Cannot clear objection on an erased person')

    const channels: readonly ConsentChannel[] =
      input.channel === 'all' ? CONSENT_CHANNELS : [input.channel]

    const patch: Record<string, null> = {}
    if (channels.includes('email')) patch.objectedEmailAt = null
    if (channels.includes('phone')) patch.objectedPhoneAt = null
    if (channels.includes('post')) patch.objectedPostAt = null

    const updated = await ctx.db.collection('people').update(
      person.id,
      patch as never,
      { expectedVersion: person.version },
    )

    await recordActivityCore(ctx, {
      kind: 'other',
      title: `Cleared direct marketing objection (${input.channel})`,
      summary: reason,
      direction: 'internal',
      person: updated.id,
      organization: updated.organization ?? null,
      sourceApp: 'crm',
      author: ctx.user.id,
    })

    return {
      id: updated.id,
      objectedEmailAt: updated.objectedEmailAt ?? null,
      objectedPhoneAt: updated.objectedPhoneAt ?? null,
      objectedPostAt: updated.objectedPostAt ?? null,
    }
  },
)

function hasObjectionForChannel(person: Rec<'people'>, channel: ConsentChannel): boolean {
  if (channel === 'email') return Boolean(person.objectedEmailAt)
  if (channel === 'phone') return Boolean(person.objectedPhoneAt)
  return Boolean(person.objectedPostAt)
}

type MayContactAnswer = {
  allowed: boolean
  basis: LegalBasis | null
  consumer: boolean
  reason: MayContactReason
}

async function evaluateMayContactForPerson(
  ctx: Ctx,
  person: Rec<'people'>,
  channel: ConsentChannel,
): Promise<MayContactAnswer> {
  const basis = (person.legalBasis ?? null) as LegalBasis | null
  const consumer = person.kind ? person.kind === 'private' : !person.organization

  if (hasObjectionForChannel(person, channel)) {
    return { allowed: false, basis, consumer, reason: 'objected' }
  }

  const hasActiveConsent = async (): Promise<boolean> => {
    const rows = await listAll(ctx, 'consents', { person: person.id, channel })
    return rows.some((r) => !r.withdrawnAt)
  }

  if (consumer) {
    if (channel === 'email' || channel === 'phone') {
      if (channel === 'email' && basis === 'legitimate_interest_customer') {
        return { allowed: true, basis, consumer: true, reason: 'allowed' }
      }
      if (await hasActiveConsent()) {
        return { allowed: true, basis, consumer: true, reason: 'allowed' }
      }
      return { allowed: false, basis, consumer: true, reason: 'consent_missing' }
    }

    // Postal direct marketing for consumers does not require UWG § 7 opt-in,
    // but still requires a GDPR legal basis (or active postal consent).
    if (await hasActiveConsent()) {
      return { allowed: true, basis, consumer: true, reason: 'allowed' }
    }
    if (!basis) {
      return { allowed: false, basis: null, consumer: true, reason: 'no_basis' }
    }
    if (basis === 'consent') {
      return { allowed: false, basis, consumer: true, reason: 'consent_missing' }
    }
    return { allowed: true, basis, consumer: true, reason: 'allowed' }
  }

  // Business contact (kind === 'business'): requires a legal basis.
  if (!basis) {
    return { allowed: false, basis: null, consumer: false, reason: 'no_basis' }
  }
  if (basis === 'consent' && !(await hasActiveConsent())) {
    return { allowed: false, basis, consumer: false, reason: 'consent_missing' }
  }
  return { allowed: true, basis, consumer: false, reason: 'allowed' }
}

export const mayContact = defineAction(
  app,
  {
    title: 'Check whether person may be contacted',
    description:
      'Answers whether direct marketing is allowed for a person (by ref or email) on email, phone or post, checking objections, private customer status (kind === "private"), legal basis and active consents (UWG § 7 / § 7(3)). When checked by email across shared holders, answers allowed: false if any holder objected or is disallowed. Answers only for people the caller may read. Also backs person@1.mayContact.',
    effect: 'read',
    api: true,
    input: {
      person: refInput('Person', 'Person to check direct-marketing eligibility for'),
      email: f.string({ maxLength: 320, label: 'Email' }),
      channel: f.enum(CONSENT_CHANNELS, { required: true, label: 'Channel' }),
    },
  },
  async (input, ctx): Promise<MayContactAnswer> => {
    await requireReaderOrMember(ctx)
    const personRef = input.person !== undefined ? optionalOwnId(input.person, 'person') : undefined
    const people = await resolvePeopleByRefOrEmail(ctx, { person: personRef, email: input.email }, { allowUnknown: true })
    const live = people.filter((p) => isLivePersonState(p.state))
    const readableLive = live.filter((p) => canAppReadRecord(ctx, p))

    // A holder the caller may not read still counts: their objection blocks the shared address, without saying whose it is.
    const hidden = await Promise.all(live.filter((p) => !canAppReadRecord(ctx, p)).map((p) => evaluateMayContactForPerson(ctx, p, input.channel)))
    const hiddenRefusal = hidden.find((a) => a.reason === 'objected') ?? hidden.find((a) => !a.allowed)
    if (hiddenRefusal) return { allowed: false, basis: null, consumer: true, reason: hiddenRefusal.reason }

    if (!readableLive.length) {
      return { allowed: false, basis: null, consumer: true, reason: 'unknown_person' }
    }

    const answers = await Promise.all(readableLive.map((p) => evaluateMayContactForPerson(ctx, p, input.channel)))
    const objected = answers.find((a) => a.reason === 'objected')
    if (objected) return objected
    const disallowed = answers.find((a) => !a.allowed)
    if (disallowed) return disallowed
    const first = answers[0]!
    return {
      allowed: true,
      basis: first.basis,
      consumer: answers.some((a) => a.consumer),
      reason: 'allowed',
    }
  },
)

export function earliestTimestamp(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return Date.parse(a) <= Date.parse(b) ? a : b
}

export type { ObjectionChannel }
