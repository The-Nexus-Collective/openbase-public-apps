import { f } from '@openbase/app-sdk'
import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import app, { LOCALES } from '../openbase.app'
import type { PageDoc } from '../shared/doc'
import { starterDoc } from '../shared/starter'
import { formFor, seatLimit, type RegistrationLinks } from '../shared/variants'
import { publicStrings } from '../shared/strings'
import { senderAccount } from './mail'
import { EMAIL, invalid, isUnique, newCode, newToken, normalizeEmail, notFound, requireEvent, requireOrganizer, type Ctx, type EventRecord } from './model'

export function original(event: EventRecord) {
  const page = event.page ?? starterDoc(event.language)
  return event.registrationForm ? { ...page, form: event.registrationForm } : page
}

// The raw published event is itself visitor-readable, including for static rendering.
export function liveFields(event: EventRecord, doc: PageDoc) {
  const links: RegistrationLinks = {}
  for (const { id, access } of doc.form.variants ?? []) {
    const prior = event.registrationLinks?.[id]
    links[id] = prior?.access === access ? prior : { key: access === 'public' ? id : newToken(), access }
  }
  return {
    page: { ...doc, form: formFor(doc.form) },
    registrationForm: doc.form.variants ? doc.form : null,
    registrationLinks: doc.form.variants ? links : null,
  }
}

function variantFor(event: EventRecord, entry?: string | null) {
  if (!entry) return event.registrationForm?.variants?.[0]
  const found = event.registrationForm?.variants?.find(v => v.id !== 'default' && event.registrationLinks?.[v.id]?.key === entry)
  if (!found) throw notFound('Registration')
  return found
}

type Admission = { entry?: string | null; email?: string | null; proof?: string | null }
export async function admission(ctx: Ctx, event: EventRecord, input: Admission) {
  const variant = variantFor(event, input.entry)
  if (variant?.access === 'invite') {
    const email = normalizeEmail(input.email ?? '')
    if (!input.proof || !event.registrationLinks?.[variant.id]?.emails?.includes(email)) return null
    const [row] = await ctx.db.collection('registrationProofs').list({ where: { event: event.id, entry: input.entry!, email }, limit: 1 })
    if (!row || row.code !== input.proof.trim().toUpperCase() || Date.parse(row.expires) <= Date.now()) return null
  }
  const doc = original(event)
  const form = formFor(doc.form, variant?.id)
  return { variant, doc: { ...doc, form }, maxSeats: seatLimit(doc.form, form, event.maxSeats ?? 1) }
}

export const setRegistrationAccess = defineAction(app, {
  description: 'Replace the email list for an invitation-only registration or revoke and replace a private link',
  effect: 'write',
  input: {
    event: f.string({ required: true, maxLength: 40 }), variant: f.string({ required: true, maxLength: 32 }),
    emails: f.text({ maxLength: 30000 }), rotate: f.boolean(),
  },
}, async (input, ctx) => {
  await requireOrganizer(ctx)
  const event = await requireEvent(ctx, input.event)
  const variant = event.registrationForm?.variants?.find(v => v.id === input.variant)
  const link = event.registrationLinks?.[input.variant]
  if (!variant || !link || variant.access === 'public') throw notFound('Registration')
  const next = { ...link }
  if (input.rotate) next.key = newToken()
  if (input.emails != null) {
    const emails = [...new Set(input.emails.split(/[\s,;]+/).filter(Boolean).map(normalizeEmail))]
    if (variant.access !== 'invite' || emails.some(email => email.length > 254 || !EMAIL.test(email))) throw invalid('Check the invitation addresses', ['emails: invalid'])
    next.emails = emails
  }
  await ctx.db.collection('events').update(event.id, { registrationLinks: { ...event.registrationLinks, [variant.id]: next } }, { expectedVersion: event.version })
  return { ok: true }
})

const lifetime = 30 * 60_000
export const requestRegistrationCode = defineAction(app, {
  description: 'Send a temporary registration code to an invited address', effect: 'write', public: true,
  input: { slug: f.string({ required: true, maxLength: 80 }), entry: f.string({ required: true, maxLength: 64 }), email: f.string({ required: true, maxLength: 254 }), language: f.enum(LOCALES) },
}, async (input, ctx) => {
  const ok = { ok: true }
  const [event] = await ctx.db.collection('events').list({ where: { slug: input.slug, published: true }, limit: 1 })
  if (!event) return ok
  const variant = variantFor(event, input.entry)
  const email = normalizeEmail(input.email)
  if (variant?.access !== 'invite' || !event.registrationLinks?.[variant.id]?.emails?.includes(email)) return ok
  const proofs = ctx.db.collection('registrationProofs')
  const where = { event: event.id, entry: input.entry, email }
  const [old] = await proofs.list({ where, limit: 1 })
  const now = Date.now()
  if (old && Date.parse(old.updatedAt) > now - 120_000) return ok
  // Re-sending a valid code must not invalidate a guest's open form.
  const data = old && Date.parse(old.expires) > now + 120_000
    ? { code: old.code, expires: old.expires }
    : { code: newCode().replace('-', '') + newCode().slice(0, 4), expires: new Date(now + lifetime).toISOString() }
  const row = { ...data, language: input.language ?? event.language }
  if (old) await proofs.update(old.id, row, { expectedVersion: old.version })
  else {
    try { await proofs.insert({ ...where, ...row }) }
    catch (err) { if (!isUnique(err)) throw err }
  }
  return ok
})

export const sendRegistrationCode = (change: 'created' | 'updated') => defineTrigger(app, {
  on: { collection: 'registrationProofs', event: change }, as: 'app', description: 'Email a verification code for invitation-only registration',
}, async (change, ctx) => {
  if (change.kind !== 'record') return
  const row = await ctx.db.collection('registrationProofs').get(change.recordId)
  if (!row) return
  if (Date.parse(row.expires) <= Date.now()) {
    await clearProof(ctx, row.id, row.version)
    return
  }
  await ctx.timers.set({ trigger: 'expireRegistrationCode', key: row.id, at: new Date(row.expires) })
  const event = await ctx.db.collection('events').get(row.event)
  if (!event?.published || !Object.values(event.registrationLinks ?? {}).some(link => link.key === row.entry && link.emails?.includes(row.email))) return
  const account = await senderAccount(ctx)
  if (!account) return
  const s = publicStrings(row.language)
  await ctx.mailboxes.send({
    account: account.id, ...(account.from ? { from: account.from } : {}), to: [row.email],
    subject: s.verification, text: [event.title, s.verification, row.code, s.expiry].join('\n\n'),
    idempotencyKey: 'registration-' + row.id + '-' + row.version,
  })
})

async function clearProof(ctx: Ctx, id: string, version: number) {
  // A renewed code can already occupy the same row when a timer fires.
  await ctx.db.atomic({ operations: [{ op: 'delete', collection: 'registrationProofs', id, expectedVersion: version }] })
}

export const expireRegistrationCode = defineTrigger(app, {
  on: { timer: true }, as: 'app', description: 'Remove expired email verification details',
}, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const row = await ctx.db.collection('registrationProofs').get(event.key)
  if (row && Date.parse(row.expires) <= Date.now()) await clearProof(ctx, row.id, row.version)
})
