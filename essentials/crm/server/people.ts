import { defineAction } from '@openbase/app-sdk/server'
import { f, type CustomField } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  FORGET_ACTIVITY_BATCH,
  FORMS_OF_ADDRESS,
  LEGAL_BASES,
  MAX_EXTERNAL_IDS,
  PERSON_KINDS,
  PERSON_LOCKABLE_FIELDS,
  isLivePersonState,
} from '../shared/constants'
import { cleanText, normalizeEmail, normalizeExternalId, normalizeLinkedinKey, normalizePhone, uniqueStrings, updateLocks } from '../shared/normalize'
import { derivePersonOrganization } from './affiliations'
import { earliestTimestamp } from './consent'
import { assignCustomerNumberIfNeeded, setRecordCustomerNumber } from './customer-numbers'
import { matchPersonCore, updatePersonCore, upsertPersonCore } from './identity'
import {
  conflict,
  deleteAndPurge,
  forbidden,
  invalid,
  isAdmin,
  listAll,
  mergedPersonIds,
  notFound,
  refInput,
  requireAdmin,
  requireCallerOrEditor,
  requireEditor,
  requireReaderOrMember,
  type Ctx,
  type Rec,
} from './model'

export const upsertPerson = defineAction(
  app,
  {
    title: 'Upsert person',
    description:
      'Creates a person (private or business; name or givenName/familyName required unless person is given) or fills empty, non-locked fields on an existing person matched by explicit person first, then normalized external IDs, then unambiguous normalized email, phone or LinkedIn key (disambiguated by normalized name). Refuses with 409 conflict (details.reason = "ambiguous", details.candidates) when multiple live people match. Also backs person@1.upsert.',
    effect: 'write',
    api: true,
    input: {
      person: refInput('Person', 'Explicit person to update when email or phone may be shared'),
      name: f.string({ maxLength: 200, label: 'Name' }),
      givenName: f.string({ maxLength: 100, label: 'Given name' }),
      familyName: f.string({ maxLength: 100, label: 'Family name' }),
      salutation: f.string({ maxLength: 60, label: 'Salutation' }),
      formOfAddress: f.enum(FORMS_OF_ADDRESS, { label: 'Form of address' }),
      language: f.string({ maxLength: 35, label: 'Language' }),
      kind: f.enum(PERSON_KINDS, { label: 'Customer kind', description: 'private (individual customer) or business (company contact). Defaults to business when an organization is given, else private.' }),
      email: f.string({ maxLength: 320, label: 'Primary email' }),
      emails: f.json<string[]>({ label: 'Email addresses', description: 'Optional array of email addresses, e.g. ["ada@acme.com", "ada@home.org"].' }),
      externalIds: f.json<string[]>({
        label: 'External IDs',
        description: 'Optional array of normalized external IDs ("<source>:<id>"), e.g. ["hubspot:456"].',
      }),
      phone: f.string({ maxLength: 40, label: 'Phone' }),
      address: f.text({ maxLength: 1_000, label: 'Address' }),
      linkedinUrl: f.string({ maxLength: 500, format: 'url', label: 'LinkedIn URL' }),
      organization: refInput('Organization', 'Optional organization to link the person to; defaults kind to business on creation'),
      owner: f.person({ label: 'Owner' }),
    },
  },
  async (input, ctx) => {
    await requireCallerOrEditor(ctx)
    const res = await upsertPersonCore(ctx, input, { mode: 'fillEmpty' })
    return { id: res.id, created: res.created }
  },
)

export const matchPerson = defineAction(
  app,
  {
    title: 'Match person',
    description:
      'Matches a person by explicit person ref first, then normalized external ID, then unambiguous normalized email, phone, LinkedIn URL or exact name (disambiguating shared emails or phones by normalized name), resolving merges to the survivor. When ambiguous, returns id: null, matchedBy: null and up to 10 readable candidates. Answers only with people the caller may read. Also backs person@1.match.',
    effect: 'read',
    api: true,
    input: {
      person: refInput('Person', 'Explicit person ref or ID to resolve'),
      externalId: f.string({ maxLength: 241, label: 'External ID' }),
      email: f.string({ maxLength: 320, label: 'Email' }),
      emails: f.json<string[]>({ label: 'Email addresses', description: 'Optional array of email addresses, e.g. ["ada@acme.com", "ada@home.org"].' }),
      phone: f.string({ maxLength: 40, label: 'Phone' }),
      linkedinUrl: f.string({ maxLength: 500, format: 'url', label: 'LinkedIn URL' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    return matchPersonCore(ctx, input)
  },
)

export const updatePerson = defineAction(
  app,
  {
    title: 'Update person',
    description:
      'Edits a person’s fields (including kind, address, source and legalBasis); fields explicitly cleared by a person are locked so companion apps never refill them. Sensitive fields (privatePhone, birthday) and customerNumber require CRM admin access.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
      givenName: f.string({ maxLength: 100, label: 'Given name' }),
      familyName: f.string({ maxLength: 100, label: 'Family name' }),
      salutation: f.string({ maxLength: 60, label: 'Salutation' }),
      formOfAddress: f.enum(FORMS_OF_ADDRESS, { label: 'Form of address' }),
      language: f.string({ maxLength: 35, label: 'Language' }),
      kind: f.enum(PERSON_KINDS, { label: 'Customer kind', description: 'private (individual customer) or business (company contact).' }),
      primaryPhone: f.string({ maxLength: 40, label: 'Phone' }),
      address: f.text({ maxLength: 1_000, label: 'Address' }),
      linkedinUrl: f.string({ maxLength: 500, label: 'LinkedIn URL' }),
      owner: f.person({ label: 'Owner' }),
      source: f.string({ maxLength: 200, label: 'Source' }),
      legalBasis: f.enum(LEGAL_BASES, { label: 'Legal basis' }),
      customerNumber: f.string({ maxLength: 40, label: 'Customer number' }),
      privatePhone: f.string({ maxLength: 40, label: 'Private phone' }),
      birthday: f.date({ label: 'Birthday' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    if ((input.privatePhone !== undefined || input.birthday !== undefined) && !(await isAdmin(ctx))) {
      throw forbidden('Only CRM admins may change sensitive person fields (privatePhone, birthday)')
    }
    if (input.customerNumber !== undefined && !(await isAdmin(ctx))) {
      throw forbidden('Only CRM admins may edit customer numbers')
    }
    let updated = await updatePersonCore(ctx, input.person, input)
    if (input.customerNumber !== undefined) {
      await setRecordCustomerNumber(ctx, { kind: 'person', id: updated.id }, input.customerNumber)
      updated = (await ctx.db.collection('people').get(updated.id)) ?? updated
    }
    return updated
  },
)

export const addPersonEmail = defineAction(
  app,
  {
    title: 'Add person email',
    description: 'Adds a normalized email identity to a person and optionally promotes it to primary.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      email: f.string({ required: true, maxLength: 320, label: 'Email address' }),
      primary: f.boolean({ label: 'Primary email' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    if (!isLivePersonState(person.state)) throw conflict('Can only add emails to a live person')
    const address = normalizeEmail(input.email)
    if (!address) throw invalid('Invalid email address', ['email: must be a valid email'])

    const existing = await ctx.db.collection('personEmails').list({ where: { person: person.id, address }, limit: 1 })

    const makePrimary = Boolean(input.primary) || !person.primaryEmail
    if (makePrimary) {
      const currentEmails = await listAll(ctx, 'personEmails', { person: person.id })
      for (const e of currentEmails) {
        if (e.primary && e.address !== address) {
          await ctx.db.collection('personEmails').update(e.id, { primary: false })
        }
      }
    }

    let row = existing[0]
    if (row) {
      if (makePrimary && !row.primary) {
        row = await ctx.db.collection('personEmails').update(row.id, { primary: true })
      }
    } else {
      row = await ctx.db.collection('personEmails').insert({
        person: person.id,
        address,
        primary: makePrimary,
      })
    }

    if (makePrimary && (person.primaryEmail !== address || (person.locked ?? []).includes('primaryEmail'))) {
      await ctx.db.collection('people').update(person.id, {
        primaryEmail: address,
        locked: updateLocks(person.locked, [], ['primaryEmail']),
      })
    }
    return row
  },
)

export const removePersonEmail = defineAction(
  app,
  {
    title: 'Remove person email',
    description: 'Removes an email identity from a person and promotes another remaining email to primary if needed.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      email: f.string({ required: true, maxLength: 320, label: 'Email address' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    const address = normalizeEmail(input.email)
    if (!address) throw invalid('Invalid email address', ['email: must be a valid email'])
    const [row] = await ctx.db.collection('personEmails').list({ where: { person: person.id, address }, limit: 1 })
    if (!row) throw notFound('Person email')
    await deleteAndPurge(ctx, 'personEmails', row.id)

    if (person.primaryEmail === address) {
      const remaining = await listAll(ctx, 'personEmails', { person: person.id })
      const next = remaining[0] ?? null
      if (next && !next.primary) {
        await ctx.db.collection('personEmails').update(next.id, { primary: true })
      }
      const nextEmail = next?.address ?? null
      const locked = updateLocks(person.locked, nextEmail === null ? ['primaryEmail'] : [], nextEmail !== null ? ['primaryEmail'] : [])
      await ctx.db.collection('people').update(person.id, { primaryEmail: nextEmail, locked })
    }
    return { removed: true, email: address }
  },
)

export const addPersonPhone = defineAction(
  app,
  {
    title: 'Add person phone',
    description: 'Adds a phone number to a person and optionally sets it as primary.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      number: f.string({ required: true, maxLength: 40, label: 'Phone number' }),
      label: f.string({ maxLength: 40, label: 'Label' }),
      primary: f.boolean({ label: 'Primary phone' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    if (!isLivePersonState(person.state)) throw conflict('Can only add phone numbers to a live person')
    const normalized = normalizePhone(input.number)
    if (!normalized) throw invalid('Invalid phone number', ['number: must contain 5 to 20 digits'])
    const raw = input.number.trim()

    const [existing] = await ctx.db.collection('personPhones').list({ where: { person: person.id, normalized }, limit: 1 })
    const makePrimary = Boolean(input.primary) || !person.primaryPhone
    if (makePrimary) {
      const all = await listAll(ctx, 'personPhones', { person: person.id })
      for (const p of all) {
        if (p.primary && p.normalized !== normalized) {
          await ctx.db.collection('personPhones').update(p.id, { primary: false })
        }
      }
    }

    const row = existing
      ? await ctx.db.collection('personPhones').update(existing.id, {
          number: raw,
          ...(input.label !== undefined ? { label: cleanText(input.label) } : {}),
          primary: makePrimary,
        })
      : await ctx.db.collection('personPhones').insert({
          person: person.id,
          number: raw,
          normalized,
          label: cleanText(input.label),
          primary: makePrimary,
        })

    if (makePrimary && (person.primaryPhone !== raw || (person.locked ?? []).includes('primaryPhone'))) {
      await ctx.db.collection('people').update(person.id, {
        primaryPhone: raw,
        locked: updateLocks(person.locked, [], ['primaryPhone']),
      })
    }
    return row
  },
)

export const removePersonPhone = defineAction(
  app,
  {
    title: 'Remove person phone',
    description: 'Removes a phone number from a person and updates primaryPhone if needed.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      phone: f.ref('personPhones', { required: true, label: 'Phone record' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    const row = await ctx.db.collection('personPhones').get(input.phone)
    if (!row || row.person !== person.id) throw notFound('Person phone')
    await deleteAndPurge(ctx, 'personPhones', row.id)

    if (row.primary || person.primaryPhone === row.number) {
      const remaining = await listAll(ctx, 'personPhones', { person: person.id })
      const next = remaining[0] ?? null
      if (next && !next.primary) {
        await ctx.db.collection('personPhones').update(next.id, { primary: true })
      }
      const nextPhone = next?.number ?? null
      const locked = updateLocks(person.locked, nextPhone === null ? ['primaryPhone'] : [], nextPhone !== null ? ['primaryPhone'] : [])
      await ctx.db.collection('people').update(person.id, { primaryPhone: nextPhone, locked })
    }
    return { removed: true, id: row.id }
  },
)

export const addPersonExternalId = defineAction(
  app,
  {
    title: 'Add person external ID',
    description: 'Adds a unique normalized external ID ("<source>:<id>") to a person.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      externalId: f.string({ required: true, maxLength: 241, label: 'External ID' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    if (!isLivePersonState(person.state)) throw conflict('Can only add external IDs to a live person')
    const externalId = normalizeExternalId(input.externalId)
    if (!externalId) {
      throw invalid('Invalid external ID', ['externalId: expected "<source>:<id>" with source [a-z0-9_-]{1,40} and id 1..200 chars'])
    }

    const existing = await ctx.db.collection('personExternalIds').list({ where: { externalId }, limit: 1 })
    if (existing[0] && existing[0].person !== person.id) {
      throw conflict('External ID already belongs to another person')
    }

    const nextExtIds = uniqueStrings([...(person.externalIds ?? []), externalId]).sort()
    if (nextExtIds.length > MAX_EXTERNAL_IDS) {
      throw invalid(`At most ${MAX_EXTERNAL_IDS} external IDs are allowed per person`, [`externalIds: max ${MAX_EXTERNAL_IDS}`])
    }

    if (existing[0]) {
      if (!(person.externalIds ?? []).includes(externalId)) {
        await ctx.db.collection('people').update(person.id, { externalIds: nextExtIds }, { expectedVersion: person.version })
      }
      return existing[0]
    }

    const res = await ctx.db.atomic({
      operations: [
        { op: 'insert', collection: 'personExternalIds', data: { person: person.id, externalId } },
        { op: 'update', collection: 'people', id: person.id, patch: { externalIds: nextExtIds }, expectedVersion: person.version },
      ],
    })
    return res.results[0]
  },
)

export const removePersonExternalId = defineAction(
  app,
  {
    title: 'Remove person external ID',
    description: 'Removes a normalized external ID from a person.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
      externalId: f.string({ required: true, maxLength: 241, label: 'External ID' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    const externalId = normalizeExternalId(input.externalId)
    if (!externalId) {
      throw invalid('Invalid external ID', ['externalId: expected "<source>:<id>"'])
    }
    const [row] = await ctx.db.collection('personExternalIds').list({ where: { person: person.id, externalId }, limit: 1 })
    if (!row) throw notFound('Person external ID')
    await deleteAndPurge(ctx, 'personExternalIds', row.id)

    const remaining = await listAll(ctx, 'personExternalIds', { person: person.id })
    const nextExtIds = uniqueStrings(remaining.map((r) => r.externalId)).sort()
    await ctx.db.collection('people').update(person.id, { externalIds: nextExtIds })
    return { removed: true, externalId }
  },
)

export const markPersonCustomer = defineAction(
  app,
  {
    title: 'Mark person as customer',
    description:
      'Marks a person as a customer without needing a deal, and assigns a customer number if the person is a private customer (kind is private) and does not have one yet. Available to CRM editors and admins.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person', description: 'Person ID to mark as a customer.' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    if (!isLivePersonState(person.state)) throw conflict('Cannot mark a merged or erased person as customer')
    let updated = person
    if (person.state !== 'customer') {
      updated = await ctx.db.collection('people').transition(person.id, 'becomeCustomer')
    }
    await assignCustomerNumberIfNeeded(ctx, { kind: 'person', id: updated.id })
    return (await ctx.db.collection('people').get(updated.id)) ?? updated
  },
)

export const revertPersonToProspect = defineAction(
  app,
  {
    title: 'Return customer person to prospect',
    description:
      'Returns a person from customer back to prospect without deleting deals or clearing an already issued customer number. Available to CRM editors and admins.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person', description: 'Person ID to return from customer to prospect.' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    if (person.state !== 'customer') throw conflict('Person is not currently a customer')
    return ctx.db.collection('people').transition(person.id, 'revertToProspect')
  },
)

export const markPersonFormer = defineAction(
  app,
  {
    title: 'Mark person former',
    description: 'Moves one or more people to the former lifecycle state (admin only; bulk-capable). Never clears customerNumber.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { label: 'Person' }),
      people: f.json<string[]>({ label: 'People', description: 'Optional array of person IDs for bulk former transitions.' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const hasSingle = Boolean(input.person)
    const hasBulk = Array.isArray(input.people) && input.people.length > 0
    if (hasSingle === hasBulk) {
      throw invalid('Provide either person or a non-empty people list')
    }
    if (hasSingle) {
      const person = await ctx.db.collection('people').get(input.person!)
      if (!person) throw notFound('Person')
      return ctx.db.collection('people').transition(person.id, 'markFormer')
    }

    const ids = [...new Set(input.people!)]
    const updated: string[] = []
    const skipped: string[] = []
    for (const id of ids) {
      const person = await ctx.db.collection('people').get(id)
      if (!person) throw notFound('Person')
      if (!isLivePersonState(person.state)) throw conflict('Cannot mark a merged or erased person former')
      if (person.state === 'former') {
        skipped.push(id)
        continue
      }
      await ctx.db.collection('people').transition(id, 'markFormer')
      updated.push(id)
    }
    return { updated, skipped }
  },
)

export const reactivatePerson = defineAction(
  app,
  {
    title: 'Return former person to prospect',
    description: 'Returns a former person back to prospect (admin only).',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const person = await ctx.db.collection('people').get(input.person)
    if (!person) throw notFound('Person')
    return ctx.db.collection('people').transition(person.id, 'reopenProspect')
  },
)

export const mergePeople = defineAction(
  app,
  {
    title: 'Merge people',
    description:
      'Permanently merges a source person into a target survivor (not undoable): moves emails, phones, external IDs and consents, preserves objections, re-points affiliations, deals, notes and tasks, leaves activities untouched for provenance, sets mergedInto and moves source to merged.',
    effect: 'write',
    api: true,
    input: {
      source: f.ref('people', { required: true, label: 'Source person (merged away)' }),
      target: f.ref('people', { required: true, label: 'Target person (survivor)' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    if (input.source === input.target) throw invalid('Cannot merge a person into themselves')
    const [source, target] = await Promise.all([
      ctx.db.collection('people').get(input.source),
      ctx.db.collection('people').get(input.target),
    ])
    if (!source) throw notFound('Source person')
    if (!target) throw notFound('Target person')
    if (!isLivePersonState(source.state)) throw conflict('Source person must not be merged or erased')
    if (!isLivePersonState(target.state)) throw conflict('Target person must not be merged or erased; merge into the live survivor')

    const [sourceEmails, targetEmails, sourceExtIds] = await Promise.all([
      listAll(ctx, 'personEmails', { person: source.id }),
      listAll(ctx, 'personEmails', { person: target.id }),
      listAll(ctx, 'personExternalIds', { person: source.id }),
    ])
    const targetEmailSet = new Set(targetEmails.map((e) => e.address))
    let promotedEmail: string | null = null
    const movedEmails: Rec<'personEmails'>[] = []
    for (const e of sourceEmails) {
      if (targetEmailSet.has(e.address)) {
        await deleteAndPurge(ctx, 'personEmails', e.id)
        continue
      }
      const makePrimary = !target.primaryEmail && !promotedEmail && Boolean(e.primary)
      if (makePrimary) promotedEmail = e.address
      await ctx.db.collection('personEmails').update(e.id, { person: target.id, primary: makePrimary })
      movedEmails.push(e)
    }
    if (!target.primaryEmail && !promotedEmail && movedEmails[0]) {
      promotedEmail = movedEmails[0].address
      await ctx.db.collection('personEmails').update(movedEmails[0].id, { primary: true })
    }

    for (const ext of sourceExtIds) {
      await ctx.db.collection('personExternalIds').update(ext.id, { person: target.id })
    }

    const [sourcePhones, targetPhones] = await Promise.all([
      listAll(ctx, 'personPhones', { person: source.id }),
      listAll(ctx, 'personPhones', { person: target.id }),
    ])
    const targetPhoneSet = new Set(targetPhones.map((p) => p.normalized))
    let promotedPhone: string | null = null
    for (const p of sourcePhones) {
      if (targetPhoneSet.has(p.normalized)) {
        await deleteAndPurge(ctx, 'personPhones', p.id)
        continue
      }
      const makePrimary = !target.primaryPhone && !promotedPhone && Boolean(p.primary)
      if (makePrimary) promotedPhone = p.number
      await ctx.db.collection('personPhones').update(p.id, { person: target.id, primary: makePrimary })
    }

    const targetLocked = new Set(target.locked ?? [])
    const targetPatch: Record<string, unknown> = {}
    if (promotedEmail) targetPatch.primaryEmail = promotedEmail
    if (promotedPhone) targetPatch.primaryPhone = promotedPhone
    if (sourceExtIds.length) {
      targetPatch.externalIds = uniqueStrings([...(target.externalIds ?? []), ...sourceExtIds.map((e) => e.externalId)]).sort()
    }
    for (const field of PERSON_LOCKABLE_FIELDS) {
      if ((target[field] === null || target[field] === undefined || target[field] === '') && !targetLocked.has(field) && source[field]) {
        targetPatch[field] = source[field]
      }
    }
    if (typeof targetPatch.linkedinUrl === 'string') {
      targetPatch.linkedinKey = normalizeLinkedinKey(targetPatch.linkedinUrl)
    }
    if (!target.kind && source.kind) targetPatch.kind = source.kind
    if (!target.source && source.source) targetPatch.source = source.source
    if (!target.legalBasis && source.legalBasis) targetPatch.legalBasis = source.legalBasis

    // Preserve earliest objection timestamps per channel (Art. 21(3) GDPR).
    const nextEmailObj = earliestTimestamp(target.objectedEmailAt, source.objectedEmailAt)
    const nextPhoneObj = earliestTimestamp(target.objectedPhoneAt, source.objectedPhoneAt)
    const nextPostObj = earliestTimestamp(target.objectedPostAt, source.objectedPostAt)
    if (nextEmailObj !== (target.objectedEmailAt ?? null)) targetPatch.objectedEmailAt = nextEmailObj
    if (nextPhoneObj !== (target.objectedPhoneAt ?? null)) targetPatch.objectedPhoneAt = nextPhoneObj
    if (nextPostObj !== (target.objectedPostAt ?? null)) targetPatch.objectedPostAt = nextPostObj

    let transferredCustomerNumber = false
    if (source.customerNumber && !target.customerNumber) {
      const cnRows = await ctx.db.collection('customerNumbers').list({ where: { person: source.id }, limit: 5 })
      for (const row of cnRows) {
        if (row.number === source.customerNumber) {
          await ctx.db.collection('customerNumbers').update(row.id, { person: target.id })
        }
      }
      targetPatch.customerNumber = source.customerNumber
      transferredCustomerNumber = true
    }

    if (Object.keys(targetPatch).length > 0) {
      await ctx.db.collection('people').update(target.id, targetPatch as never)
    }

    const [affs, deals, notes, tasks, consentRows] = await Promise.all([
      listAll(ctx, 'affiliations', { person: source.id }),
      listAll(ctx, 'deals', { person: source.id }),
      listAll(ctx, 'notes', { person: source.id }),
      listAll(ctx, 'tasks', { person: source.id }),
      listAll(ctx, 'consents', { person: source.id }),
    ])

    const targetHasPrimaryAff = (await listAll(ctx, 'affiliations', { person: target.id })).some((a) => !a.ended && a.primary)
    for (const a of affs) {
      await ctx.db.collection('affiliations').update(a.id, {
        person: target.id,
        ...(targetHasPrimaryAff && a.primary ? { primary: false } : {}),
      })
    }
    for (const d of deals) await ctx.db.collection('deals').update(d.id, { person: target.id })
    for (const n of notes) await ctx.db.collection('notes').update(n.id, { person: target.id })
    for (const t of tasks) await ctx.db.collection('tasks').update(t.id, { person: target.id })
    for (const c of consentRows) await ctx.db.collection('consents').update(c.id, { person: target.id })

    // Activities stay untouched with their original person ref for provenance (ADR 0095 §7).
    await ctx.db.collection('people').update(source.id, {
      mergedInto: target.id,
      primaryEmail: null,
      primaryPhone: null,
      externalIds: [],
      organization: null,
      nameKey: null,
      linkedinKey: null,
      ...(transferredCustomerNumber ? { customerNumber: null } : {}),
    })
    await ctx.db.collection('people').transition(source.id, 'merge')
    await derivePersonOrganization(ctx, target.id)

    if (source.state === 'customer' && (target.state === 'prospect' || target.state === 'former')) {
      await ctx.db.collection('people').transition(target.id, 'becomeCustomer')
      await assignCustomerNumberIfNeeded(ctx, { kind: 'person', id: target.id })
    }

    return { survivor: target.id, merged: source.id }
  },
)

async function clearPersonCustomValues(ctx: Ctx, person: Rec<'people'>, customFields: readonly CustomField[]): Promise<Record<string, null>> {
  const key = (c: CustomField) => `$${c.key}`
  const rec = person as unknown as Record<string, unknown> & { masked?: string[] }
  const held = customFields.filter((c) => c.collection === 'people' && ((rec[key(c)] ?? null) !== null || (rec.masked ?? []).includes(key(c))))
  const sensitive = held.filter((c) => c.sensitive).map(key)
  if (sensitive.length) {
    await ctx.db.collection('people').erase(person.id, { fields: sensitive as never })
  }
  return Object.fromEntries(held.filter((c) => !c.sensitive).map((c) => [key(c), null]))
}

const PURGE_PERSON_COLLECTIONS = [
  'personEmails',
  'personPhones',
  'personExternalIds',
  'notes',
  'affiliations',
  'consents',
] as const

/**
 * Purges live and already-deleted dependents of erased people and detaches deals, tasks and customer numbers.
 * Safe to re-run after an interrupted erasure or from the daily cleanup safety net.
 */
export async function purgeErasedPersonDependents(ctx: Ctx, personIds: readonly string[]): Promise<void> {
  for (let i = 0; i < personIds.length; i += 50) await purgeDependentsOfBatch(ctx, personIds.slice(i, i + 50))
}

async function purgeDependentsOfBatch(ctx: Ctx, personIds: string[]): Promise<void> {
  const where = { person: personIds.length === 1 ? personIds[0]! : { in: personIds } }
  const [liveGroups, deletedGroups, cnRows, deals, tasks] = await Promise.all([
    Promise.all(PURGE_PERSON_COLLECTIONS.map((name) => listAll(ctx, name, where).then((rows) => ({ name, rows })))),
    Promise.all(
      PURGE_PERSON_COLLECTIONS.map((name) => listAll(ctx, name, where, { deleted: true }).then((rows) => ({ name, rows }))),
    ),
    listAll(ctx, 'customerNumbers', where),
    listAll(ctx, 'deals', where),
    listAll(ctx, 'tasks', where),
  ])

  const liveIdsByCollection = new Map<string, Set<string>>()
  for (const { name, rows } of liveGroups) {
    const ids = new Set<string>()
    liveIdsByCollection.set(name, ids)
    for (const row of rows) {
      ids.add(row.id)
      await deleteAndPurge(ctx, name, row.id)
    }
  }
  for (const { name, rows } of deletedGroups) {
    const seenLive = liveIdsByCollection.get(name)
    for (const row of rows) {
      if (seenLive?.has(row.id)) continue
      await ctx.db.collection(name).purge(row.id)
    }
  }

  // Keep customer number reserved so it is never reused while removing the link to the erased person.
  for (const cn of cnRows) await ctx.db.collection('customerNumbers').update(cn.id, { person: null })
  // Deals keep their amounts and lose the erased party (ADR 0095 §4).
  for (const d of deals) await ctx.db.collection('deals').update(d.id, { person: null })
  for (const t of tasks) await ctx.db.collection('tasks').update(t.id, { person: null })
}

/**
 * Purges live and deleted activities naming an erased person in bounded batches and schedules
 * a follow-up timer while `more` remains (ADR 0095 §8).
 */
export async function forgetErasedActivitiesFor(
  ctx: Ctx,
  personId: string,
  batchSize: number = FORGET_ACTIVITY_BATCH,
): Promise<{ forgotten: number; more: boolean }> {
  const person = await ctx.db.collection('people').get(personId)
  if (!person || person.state !== 'erased') return { forgotten: 0, more: false }

  const liveBatch = await ctx.db.collection('activities').list({ where: { person: personId }, limit: batchSize + 1 })
  const liveToPurge = liveBatch.slice(0, batchSize)
  const liveMore = liveBatch.length > batchSize

  for (const act of liveToPurge) {
    await deleteAndPurge(ctx, 'activities', act.id)
  }

  let forgotten = liveToPurge.length
  let deletedMore = false
  const remaining = batchSize - liveToPurge.length
  if (!liveMore) {
    const liveIds = new Set(liveToPurge.map((a) => a.id))
    const deletedLimit = remaining > 0 ? remaining + 1 : 1
    const deletedBatch = (
      await ctx.db.collection('activities').list({ where: { person: personId }, deleted: true, limit: deletedLimit })
    ).filter((a) => !liveIds.has(a.id))
    const deletedToPurge = remaining > 0 ? deletedBatch.slice(0, remaining) : []
    deletedMore = deletedBatch.length > remaining
    for (const act of deletedToPurge) {
      await ctx.db.collection('activities').purge(act.id)
    }
    forgotten += deletedToPurge.length
  }

  const more = liveMore || deletedMore
  if (more) {
    await ctx.timers.set({
      trigger: 'forgetActivities',
      key: `forget:${personId}:${Date.now()}`,
      at: new Date(Date.now() + 1_000),
      data: { person: personId },
    })
  } else if (person.activitiesPendingForget) {
    await ctx.db.collection('people').update(personId, { activitiesPendingForget: false })
  }

  return { forgotten, more }
}

/**
 * Daily cleanup for erased people (HR Core `dropErased` pattern):
 * re-runs dependent purges as a safety net, finishes pending activity purges, and once
 * activities are forgotten and the `erasedAt` day is before `today`, clears `mergedInto`
 * self-references and deletes+purges the person record together with its history.
 */
export async function dropErasedPeople(
  ctx: Ctx,
  today: string,
): Promise<{ forgottenActivities: number; purgedPeople: number }> {
  let forgottenActivities = 0
  let purgedPeople = 0

  const erasedLive = await listAll(ctx, 'people', { state: 'erased' })
  const liveIds = new Set(erasedLive.map((p) => p.id))

  for (const person of erasedLive) {
    await purgeErasedPersonDependents(ctx, [person.id])

    let pending = Boolean(person.activitiesPendingForget)
    if (pending) {
      const res = await forgetErasedActivitiesFor(ctx, person.id)
      forgottenActivities += res.forgotten
      pending = res.more
    }

    const erasedDay = person.erasedAt ? person.erasedAt.slice(0, 10) : null
    if (pending || (erasedDay && erasedDay >= today)) continue

    // Final check for any remaining live or deleted activities before purging the person record.
    const finalCheck = await forgetErasedActivitiesFor(ctx, person.id)
    forgottenActivities += finalCheck.forgotten
    if (finalCheck.more) continue

    const referrers = await listAll(ctx, 'people', { mergedInto: person.id })
    // An erasure that stopped part way leaves merged people unerased; finish it before the link that finds them goes.
    if (referrers.some((ref) => ref.id !== person.id && ref.state !== 'erased')) {
      await eraseFamily(ctx, person.id)
      continue
    }
    for (const ref of referrers) {
      if (ref.id !== person.id) {
        await ctx.db.collection('people').update(ref.id, { mergedInto: null })
      }
    }

    await deleteAndPurge(ctx, 'people', person.id)
    purgedPeople++
  }

  // Finish any interrupted drop where the person record was deleted but not yet purged.
  const erasedDeleted = (await listAll(ctx, 'people', { state: 'erased' }, { deleted: true })).filter((p) => !liveIds.has(p.id))
  for (const person of erasedDeleted) {
    if (person.activitiesPendingForget) continue
    const erasedDay = person.erasedAt ? person.erasedAt.slice(0, 10) : null
    if (erasedDay && erasedDay >= today) continue

    await purgeErasedPersonDependents(ctx, [person.id])
    const referrers = await listAll(ctx, 'people', { mergedInto: person.id })
    for (const ref of referrers) {
      if (ref.id !== person.id) {
        await ctx.db.collection('people').update(ref.id, { mergedInto: null })
      }
    }
    await ctx.db.collection('people').purge(person.id)
    purgedPeople++
  }

  return { forgottenActivities, purgedPeople }
}

/**
 * Erases a person and every person merged into them. Idempotent: a rerun finishes an erasure that
 * stopped part way, and the daily cleanup calls it before purging a root whose merged people are not
 * all erased yet.
 */
async function eraseFamily(ctx: Ctx, rootId: string): Promise<{ erased: string[]; activitiesForgotten: number; more: boolean }> {
  const allIds = await mergedPersonIds(ctx, rootId)
  const customFields = await ctx.customFields.list()
  const nowIso = new Date().toISOString()

  // Purge live and deleted identities, phones, notes, consents and affiliations before entering `erased` (ADR 0095 §8).
  await purgeErasedPersonDependents(ctx, allIds)

  for (const id of allIds) {
    const person = await ctx.db.collection('people').get(id)
    if (!person) continue

    const clearedCustom = await clearPersonCustomValues(ctx, person, customFields)
    await ctx.db.collection('people').erase(id, { fields: ['privatePhone', 'birthday'] })
    await ctx.db.collection('people').update(id, {
      ...clearedCustom,
      name: '[Erased]',
      nameKey: null,
      givenName: null,
      familyName: null,
      salutation: null,
      formOfAddress: null,
      language: null,
      kind: null,
      primaryEmail: null,
      primaryPhone: null,
      address: null,
      linkedinUrl: null,
      linkedinKey: null,
      externalIds: [],
      owner: null,
      organization: null,
      customerNumber: null,
      source: null,
      legalBasis: null,
      objectedEmailAt: null,
      objectedPhoneAt: null,
      objectedPostAt: null,
      locked: [],
      erasedAt: person.erasedAt ?? nowIso,
      activitiesPendingForget: true,
    } as never)

    if (person.state !== 'erased') {
      await ctx.db.collection('people').transition(id, 'erase')
    }
  }

  let activitiesForgotten = 0
  let more = false
  for (const id of allIds) {
    const res = await forgetErasedActivitiesFor(ctx, id)
    activitiesForgotten += res.forgotten
    if (res.more) more = true
  }

  return { erased: allIds, activitiesForgotten, more }
}

export const erasePerson = defineAction(
  app,
  {
    title: 'Erase person (GDPR)',
    description:
      'Irreversibly erases a person and every person merged into them (admin only): purges live and deleted emails, phones, external IDs, notes, consents and affiliations, clears personal and custom fields, detaches deals (preserving amounts), keeps customer numbers reserved, transitions to erased (raising person@1 erased), and forgets activities in batches with scheduled follow-up. Idempotent so reruns finish interrupted purges; the daily run purges the stripped person record and its history on the following day.',
    effect: 'write',
    api: true,
    input: {
      person: f.ref('people', { required: true, label: 'Person' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const root = await ctx.db.collection('people').get(input.person)
    if (!root) throw notFound('Person')

    return eraseFamily(ctx, root.id)
  },
)
