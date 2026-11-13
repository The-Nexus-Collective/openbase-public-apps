import type { FileRef } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { CAMPAIGN_LIMITS, fillTemplate } from '../shared/catalog'
import { parseContacts } from '../shared/csv'
import { mailStrings } from '../shared/mail-strings'
import { campaignMail, deliver, knownSender, optedOut, senderFor } from './mail'
import { campaignCard, checkBase, newToken, normalEmail, sendsOf, type CampaignRecord, type ContactRecord, type Ctx } from './model'
import { publish } from './publish'

export const BATCH_TRIGGER = 'sendBatch'
export type BatchData = { campaign: string; batch?: number; test?: boolean }
const batchKey = (campaign: string, batch: number) => `batch:${campaign}:${batch}`

function requireDraft(c: CampaignRecord): void {
  if (c.status !== 'draft') throw new OpenBaseError(409, 'released', 'The links of this campaign are released; its audience and card no longer change')
}

/** A contact's placeholders as they are now: the built-in ones and their own fields. */
export function contactValues(c: ContactRecord): Record<string, string> {
  return {
    ...(c.values ?? {}),
    FIRST_NAME: c.firstName ?? '',
    LAST_NAME: c.lastName ?? '',
    COMPANY_NAME: c.company ?? '',
    PERSONAL_LINE: c.personalLine ?? '',
    ...(c.language ? { LANGUAGE: c.language } : {}),
  }
}

/** Recipients of a draft campaign: the contacts named and the members of the groups named, each once; contacts already in keep their own message. */
export async function setAudience(ctx: Ctx, campaign: CampaignRecord, input: { contacts: string[]; groups: string[] }) {
  requireDraft(campaign)
  const card = await campaignCard(ctx, campaign.id)
  const ids = new Set(input.contacts)
  for (const group of input.groups) {
    const members = await ctx.db.collection('memberships').list({ where: { group }, limit: CAMPAIGN_LIMITS.contacts })
    for (const m of members) ids.add(m.contact)
  }
  if (ids.size > CAMPAIGN_LIMITS.recipients) throw new OpenBaseError(422, 'too_many', `A campaign reaches at most ${CAMPAIGN_LIMITS.recipients} recipients`)
  const existing = await sendsOf(ctx, card.id)
  const byContact = new Map(existing.filter((s) => s.contact).map((s) => [s.contact!, s]))
  for (const s of existing) if (!s.contact || !ids.has(s.contact)) await ctx.db.collection('sends').delete(s.id)
  let added = 0
  for (const id of ids) {
    const contact = await ctx.db.collection('contacts').get(id)
    if (!contact) continue
    const values = contactValues(contact)
    const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.emailAddress
    const known = byContact.get(id)
    if (known) await ctx.db.collection('sends').update(known.id, { values, name, emailAddress: contact.emailAddress })
    else {
      await ctx.db.collection('sends').insert({ card: card.id, contact: id, name, emailAddress: contact.emailAddress, values, token: newToken(), status: 'draft' })
      added++
    }
  }
  return { recipients: ids.size, added }
}

/**
 * Opens the links: the card is published as drawn, every recipient's back
 * gets the template filled with their values, and the links close after
 * `availabilityDays`. No mail leaves yet.
 */
export async function release(ctx: Ctx, campaign: CampaignRecord, input: { front: FileRef; base: string }) {
  requireDraft(campaign)
  const base = checkBase(input.base)
  const card = await campaignCard(ctx, campaign.id)
  const sends = await sendsOf(ctx, card.id)
  if (!sends.length) throw new OpenBaseError(422, 'no_audience', 'Choose who gets the card first')
  const template = (campaign.template ?? card.backMessage ?? '').trim()
  if (card.backEnabled && !template) throw new OpenBaseError(422, 'no_message', 'Write the message of the back first')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + (campaign.availabilityDays ?? CAMPAIGN_LIMITS.availabilityDays) * 86_400_000).toISOString()
  for (const s of sends) {
    await ctx.db.collection('sends').update(s.id, { message: fillTemplate(template, { ...(s.values ?? {}), EMAIL: s.emailAddress ?? '' }, campaign.fallbacks ?? {}).slice(0, 2300) })
  }
  await publish(ctx, card, { front: input.front, expiresAt })
  await ctx.db.collection('campaigns').update(campaign.id, { status: 'released', releasedAt: now.toISOString(), expiresAt, linkBase: base })
  return { recipients: sends.length, expiresAt }
}

/** Plans a test mail of the first recipient's card to the sending mailbox itself. */
export async function sendTest(ctx: Ctx, campaign: CampaignRecord, base: string) {
  const link = checkBase(base)
  const card = await campaignCard(ctx, campaign.id)
  const [first] = await sendsOf(ctx, card.id)
  if (!first) throw new OpenBaseError(422, 'no_audience', 'Choose who gets the card first')
  const sender = await knownSender(ctx, campaign.senderAccount, campaign.fromAddress)
  if (!sender.address) throw new OpenBaseError(422, 'no_mailbox', 'The mailbox has no address to send the test to')
  const now = new Date().toISOString()
  await ctx.db.collection('campaigns').update(campaign.id, { linkBase: campaign.linkBase ?? link, testMail: null, testAt: now })
  await ctx.timers.set({ trigger: BATCH_TRIGGER, key: `test:${campaign.id}`, at: now, data: { campaign: campaign.id, test: true } satisfies BatchData })
  return { to: sender.address }
}

export async function runTest(ctx: Ctx, id: string): Promise<void> {
  const campaign = await ctx.db.collection('campaigns').get(id)
  if (!campaign?.linkBase) return
  const card = await campaignCard(ctx, campaign.id)
  const [first] = await sendsOf(ctx, card.id)
  const sender = await senderFor(ctx, campaign.senderAccount, campaign.fromAddress).catch(() => null)
  const account = sender ? (await ctx.mailboxes.accounts()).find((a) => a.id === sender.account) : undefined
  const to = sender?.from ?? account?.primary ?? account?.addresses[0]
  if (!first || !sender || !to) {
    await ctx.db.collection('campaigns').update(campaign.id, { testMail: 'failed: The app no longer reaches this mailbox' })
    return
  }
  const mail = campaignMail(campaign, card, first, campaign.linkBase)
  const state = await deliver(ctx, sender, to, { ...mail, subject: `${mailStrings(card.language ?? 'de').test} ${mail.subject}` }, `test:${campaign.id}:${campaign.testAt ?? ''}`)
  await ctx.db.collection('campaigns').update(campaign.id, { testMail: state === 'sent' ? `sent: ${to}` : `failed: ${state}` })
}

/**
 * Plans the mails in batches from `startAt`: recipients without an address,
 * marked "no mail" or unsubscribed are suppressed and never mailed. The
 * last batch must leave before the links close.
 */
export async function schedule(ctx: Ctx, campaign: CampaignRecord, input: { startAt?: string; batchSize: number; intervalMinutes: number }) {
  if (campaign.status !== 'released') throw new OpenBaseError(409, campaign.status === 'draft' ? 'not_released' : 'already_sending', campaign.status === 'draft' ? 'Release the links first' : 'This campaign is already sending')
  if (!(campaign.subject ?? '').trim()) throw new OpenBaseError(422, 'no_subject', 'Write the subject of the mail first')
  await knownSender(ctx, campaign.senderAccount, campaign.fromAddress)
  const card = await campaignCard(ctx, campaign.id)
  const now = Date.now()
  const start = input.startAt ? Date.parse(input.startAt) : now
  if (!Number.isFinite(start) || start < now - 60_000) throw new OpenBaseError(422, 'past', 'Sending cannot start in the past')
  const sends = await sendsOf(ctx, card.id)
  const contacts = new Map<string, ContactRecord | null>()
  const mailable = []
  for (const s of sends) {
    const contact = s.contact ? (contacts.get(s.contact) ?? (await ctx.db.collection('contacts').get(s.contact))) : null
    if (s.contact) contacts.set(s.contact, contact)
    const email = normalEmail(s.emailAddress)
    if (!email || contact?.doNotEmail || (await optedOut(ctx, email))) await ctx.db.collection('sends').update(s.id, { status: 'suppressed' })
    else mailable.push(s)
  }
  const batches = Math.ceil(mailable.length / input.batchSize)
  const lastAt = start + Math.max(0, batches - 1) * input.intervalMinutes * 60_000
  if (campaign.expiresAt && lastAt > Date.parse(campaign.expiresAt) - 5 * 60_000) throw new OpenBaseError(422, 'too_late', 'The last batch would leave after the links close')
  for (const [i, s] of mailable.entries()) {
    const batch = Math.floor(i / input.batchSize)
    await ctx.db.collection('sends').update(s.id, { status: 'scheduled', batch, scheduledAt: new Date(start + batch * input.intervalMinutes * 60_000).toISOString() })
  }
  for (let b = 0; b < batches; b++) {
    await ctx.timers.set({ trigger: BATCH_TRIGGER, key: batchKey(campaign.id, b), at: new Date(start + b * input.intervalMinutes * 60_000).toISOString(), data: { campaign: campaign.id, batch: b } satisfies BatchData })
  }
  await ctx.db.collection('campaigns').update(campaign.id, {
    status: batches ? 'sending' : 'done',
    startAt: new Date(start).toISOString(),
    batchSize: input.batchSize,
    intervalMinutes: input.intervalMinutes,
    consentAt: new Date().toISOString(),
  })
  return { mails: mailable.length, suppressed: sends.length - mailable.length, batches }
}

/** Sends one batch; a mailbox at its limit pushes the rest of the batch back by a quarter of an hour. */
export async function runBatch(ctx: Ctx, data: { campaign: string; batch: number }): Promise<void> {
  const campaign = await ctx.db.collection('campaigns').get(data.campaign)
  if (!campaign || campaign.status !== 'sending' || !campaign.linkBase) return
  const card = await campaignCard(ctx, campaign.id)
  const due = await ctx.db.collection('sends').list({ where: { card: card.id, batch: data.batch, status: 'scheduled' }, limit: 100 })
  const sender = await senderFor(ctx, campaign.senderAccount, campaign.fromAddress).catch(() => null)
  for (const [i, s] of due.entries()) {
    const email = normalEmail(s.emailAddress)
    if (!sender || !email) {
      await ctx.db.collection('sends').update(s.id, { status: 'failed', error: sender ? 'No valid address' : 'The mailbox can no longer send' })
      continue
    }
    if (await optedOut(ctx, email)) {
      await ctx.db.collection('sends').update(s.id, { status: 'suppressed' })
      continue
    }
    const state = await deliver(ctx, sender, email, campaignMail(campaign, card, s, campaign.linkBase), `campaign:${s.id}`)
    if (state === 'limit') {
      const later = new Date(Date.now() + 15 * 60_000).toISOString()
      for (const rest of due.slice(i)) await ctx.db.collection('sends').update(rest.id, { scheduledAt: later })
      await ctx.timers.set({ trigger: BATCH_TRIGGER, key: `${batchKey(campaign.id, data.batch)}:${Date.now()}`, at: later, data })
      return
    }
    await ctx.db.collection('sends').update(s.id, state === 'sent' ? { status: 'sent', sentAt: new Date().toISOString(), error: null } : state === 'suppressed' ? { status: 'suppressed' } : { status: 'failed', error: state === 'not_set_up' ? 'The mailbox can no longer send' : 'The mail could not be sent' })
  }
  await finishIfDone(ctx, campaign.id, card.id)
}

async function finishIfDone(ctx: Ctx, campaign: string, card: string): Promise<void> {
  const [left] = await ctx.db.collection('sends').list({ where: { card, status: 'scheduled' }, limit: 1 })
  if (!left) await ctx.db.collection('campaigns').update(campaign, { status: 'done' })
}

async function batchesOf(ctx: Ctx, card: string): Promise<number[]> {
  const scheduled = await ctx.db.collection('sends').list({ where: { card, status: 'scheduled' }, limit: CAMPAIGN_LIMITS.recipients })
  return [...new Set(scheduled.map((s) => s.batch ?? 0))].sort((a, b) => a - b)
}

export async function pause(ctx: Ctx, campaign: CampaignRecord) {
  if (campaign.status !== 'sending') throw new OpenBaseError(409, 'not_sending', 'Only a campaign that is sending can pause')
  const card = await campaignCard(ctx, campaign.id)
  for (const b of await batchesOf(ctx, card.id)) await ctx.timers.cancel({ trigger: BATCH_TRIGGER, key: batchKey(campaign.id, b) })
  await ctx.db.collection('campaigns').update(campaign.id, { status: 'paused' })
  return { status: 'paused' as const }
}

/** Plans the batches still waiting again from now, at the same interval. */
export async function resume(ctx: Ctx, campaign: CampaignRecord) {
  if (campaign.status !== 'paused') throw new OpenBaseError(409, 'not_paused', 'Only a paused campaign can resume')
  const card = await campaignCard(ctx, campaign.id)
  const interval = (campaign.intervalMinutes ?? 15) * 60_000
  const batches = await batchesOf(ctx, card.id)
  const now = Date.now()
  if (campaign.expiresAt && now + Math.max(0, batches.length - 1) * interval > Date.parse(campaign.expiresAt) - 5 * 60_000) {
    throw new OpenBaseError(422, 'too_late', 'The last batch would leave after the links close')
  }
  for (const [i, b] of batches.entries()) {
    const at = new Date(now + i * interval).toISOString()
    const waiting = await ctx.db.collection('sends').list({ where: { card: card.id, status: 'scheduled', batch: b }, limit: 100 })
    for (const s of waiting) await ctx.db.collection('sends').update(s.id, { scheduledAt: at })
    await ctx.timers.set({ trigger: BATCH_TRIGGER, key: batchKey(campaign.id, b), at, data: { campaign: campaign.id, batch: b } satisfies BatchData })
  }
  await ctx.db.collection('campaigns').update(campaign.id, { status: batches.length ? 'sending' : 'done' })
  return { status: batches.length ? ('sending' as const) : ('done' as const), batches: batches.length }
}

/** No further mail: what is waiting is cancelled; the links stay open until they close. */
export async function stop(ctx: Ctx, campaign: CampaignRecord) {
  if (campaign.status !== 'sending' && campaign.status !== 'paused') throw new OpenBaseError(409, 'not_sending', 'Only a campaign that is sending or paused can stop')
  const card = await campaignCard(ctx, campaign.id)
  for (const b of await batchesOf(ctx, card.id)) await ctx.timers.cancel({ trigger: BATCH_TRIGGER, key: batchKey(campaign.id, b) })
  const waiting = await ctx.db.collection('sends').list({ where: { card: card.id, status: 'scheduled' }, limit: CAMPAIGN_LIMITS.recipients })
  for (const s of waiting) await ctx.db.collection('sends').update(s.id, { status: 'cancelled' })
  await ctx.db.collection('campaigns').update(campaign.id, { status: 'stopped' })
  return { status: 'stopped' as const, cancelled: waiting.length }
}

/** Mails that failed go out again in one batch now. */
export async function retryFailed(ctx: Ctx, campaign: CampaignRecord) {
  if (campaign.status !== 'done' && campaign.status !== 'sending') throw new OpenBaseError(409, 'not_sending', 'Only a sending or finished campaign retries')
  const card = await campaignCard(ctx, campaign.id)
  const failed = await ctx.db.collection('sends').list({ where: { card: card.id, status: 'failed' }, limit: CAMPAIGN_LIMITS.recipients })
  if (!failed.length) return { retried: 0 }
  const all = await sendsOf(ctx, card.id)
  const batch = Math.max(0, ...all.map((s) => s.batch ?? 0)) + 1
  const at = new Date().toISOString()
  for (const s of failed) await ctx.db.collection('sends').update(s.id, { status: 'scheduled', batch, scheduledAt: at, error: null })
  await ctx.timers.set({ trigger: BATCH_TRIGGER, key: batchKey(campaign.id, batch), at, data: { campaign: campaign.id, batch } satisfies BatchData })
  await ctx.db.collection('campaigns').update(campaign.id, { status: 'sending' })
  return { retried: failed.length }
}

/** Contacts from a CSV text: new addresses are added, known ones skipped; groups named in a `groups` column are made as needed. */
export async function importContacts(ctx: Ctx, csv: string, group?: string) {
  if (new TextEncoder().encode(csv).length > CAMPAIGN_LIMITS.importBytes) throw new OpenBaseError(413, 'too_large', 'The file is larger than 1 MB')
  const parsed = parseContacts(csv, CAMPAIGN_LIMITS.fields)
  if (!parsed.columns.length) throw new OpenBaseError(422, 'empty', 'The file has no rows')
  if (!parsed.columns.some((c) => /mail/i.test(c))) throw new OpenBaseError(422, 'no_email_column', 'The file needs an email column')
  if (!parsed.rows.length && !parsed.invalid.length) throw new OpenBaseError(422, 'empty', 'The file has no contacts')
  const groups = new Map((await ctx.db.collection('groups').list({ limit: 200 })).map((g) => [g.name.toLowerCase(), g.id]))
  const groupId = async (name: string): Promise<string> => {
    const key = name.toLowerCase()
    const known = groups.get(key)
    if (known) return known
    const made = await ctx.db.collection('groups').insert({ name })
    groups.set(key, made.id)
    return made.id
  }
  const extra = group ? await groupId(group) : null
  let created = 0
  let skipped = 0
  const seen = new Set<string>()
  for (const row of parsed.rows) {
    if (seen.has(row.emailAddress)) {
      skipped++
      continue
    }
    seen.add(row.emailAddress)
    const [known] = await ctx.db.collection('contacts').list({ where: { emailAddress: row.emailAddress }, limit: 1 })
    if (known) {
      skipped++
      continue
    }
    const contact = await ctx.db.collection('contacts').insert({
      emailAddress: row.emailAddress,
      ...(row.firstName ? { firstName: row.firstName } : {}),
      ...(row.lastName ? { lastName: row.lastName } : {}),
      ...(row.company ? { company: row.company } : {}),
      ...(row.language ? { language: row.language } : {}),
      ...(row.personalLine ? { personalLine: row.personalLine } : {}),
      ...(Object.keys(row.values).length ? { values: row.values } : {}),
    })
    created++
    const ids = new Set([...(extra ? [extra] : []), ...(await Promise.all(row.groups.map(groupId)))])
    for (const g of ids) await ctx.db.collection('memberships').insert({ group: g, contact: contact.id })
  }
  return { created, skipped, invalidRows: parsed.invalid }
}

export async function deleteContacts(ctx: Ctx, ids: string[]) {
  let deleted = 0
  for (const id of ids) {
    const contact = await ctx.db.collection('contacts').get(id)
    if (!contact) continue
    for (const m of await ctx.db.collection('memberships').list({ where: { contact: id }, limit: 200 })) await ctx.db.collection('memberships').delete(m.id)
    await ctx.db.collection('contacts').delete(id)
    deleted++
  }
  return { deleted }
}

export async function setGroupMembers(ctx: Ctx, group: string, input: { add: string[]; remove: string[] }) {
  const found = await ctx.db.collection('groups').get(group)
  if (!found) throw new OpenBaseError(404, 'not_found', 'Group not found')
  const members = await ctx.db.collection('memberships').list({ where: { group }, limit: CAMPAIGN_LIMITS.contacts })
  const have = new Map(members.map((m) => [m.contact, m.id]))
  let added = 0
  for (const id of new Set(input.add)) {
    if (have.has(id) || !(await ctx.db.collection('contacts').get(id))) continue
    await ctx.db.collection('memberships').insert({ group, contact: id })
    added++
  }
  let removed = 0
  for (const id of new Set(input.remove)) {
    const m = have.get(id)
    if (!m) continue
    await ctx.db.collection('memberships').delete(m)
    removed++
  }
  return { added, removed }
}

export async function deleteGroup(ctx: Ctx, group: string) {
  for (const m of await ctx.db.collection('memberships').list({ where: { group }, limit: CAMPAIGN_LIMITS.contacts })) await ctx.db.collection('memberships').delete(m.id)
  await ctx.db.collection('groups').delete(group)
  return { deleted: true }
}
