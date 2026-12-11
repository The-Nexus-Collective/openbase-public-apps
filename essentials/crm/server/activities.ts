import { defineAction, type ExternalMailAuth } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { ACTIVITY_DIRECTIONS, ACTIVITY_KINDS, type ActivityDirection, type ActivityKind } from '../shared/constants'
import { cleanText, normalizeEmail, normalizeUrl } from '../shared/normalize'
import {
  canAppReadRecord,
  conflict,
  existingRecord,
  invalid,
  isConflictError,
  listAll,
  mergedOrganizationIds,
  mergedPersonIds,
  notFound,
  optionalOwnId,
  readerGrant,
  refInput,
  requireCallerOrEditor,
  requireEditor,
  requireReaderOrMember,
  resolveMergedOrganization,
  resolveMergedPerson,
  type Ctx,
  type Rec,
} from './model'

type RecordActivityInput = {
  kind: ActivityKind
  title: string
  summary?: string | null
  direction?: ActivityDirection | null
  occurredAt?: string | null
  person?: string | null
  organization?: string | null
  deal?: string | null
  sourceApp?: string | null
  sourceUrl?: string | null
  externalId?: string | null
  author?: string | null
}

export async function recordActivityCore(ctx: Ctx, input: RecordActivityInput): Promise<{ id: string; created: boolean; record: Rec<'activities'> }> {
  const title = cleanText(input.title)
  if (!title) throw invalid('Activity title is required', ['title: required'])
  const personRef = optionalOwnId(input.person, 'person')
  const organizationRef = optionalOwnId(input.organization, 'organization')
  const dealRef = optionalOwnId(input.deal, 'deal')
  if (!personRef && !organizationRef && !dealRef) {
    throw invalid('An activity must name at least one of person, organization or deal', ['person: or organization or deal required'])
  }

  let personId: string | null = null
  if (personRef) {
    const p = await resolveMergedPerson(ctx, personRef, 'person')
    if (p.state === 'erased') throw conflict('Cannot record an activity for an erased person')
    personId = p.id
  }

  let organizationId: string | null = null
  if (organizationRef) {
    const o = await resolveMergedOrganization(ctx, organizationRef, 'organization')
    organizationId = o.id
  }

  let dealId: string | null = null
  if (dealRef) {
    const d = await existingRecord(ctx, 'deals', dealRef, 'deal', 'Deal')
    dealId = d.id
  }

  const sourceApp = cleanText(input.sourceApp) ?? (ctx.user.app ? ctx.user.app.id : 'crm')
  const externalId = cleanText(input.externalId)
  const sourceUrl = input.sourceUrl ? normalizeUrl(input.sourceUrl) : null
  if (input.sourceUrl && !sourceUrl) throw invalid('Invalid sourceUrl', ['sourceUrl: must be an http(s) URL'])

  const occurredAt = cleanText(input.occurredAt) ?? new Date().toISOString()
  if (Number.isNaN(Date.parse(occurredAt))) throw invalid('Invalid occurredAt timestamp', ['occurredAt: ISO 8601 datetime'])

  if (externalId) {
    const [existing] = await ctx.db.collection('activities').list({ where: { sourceApp, externalId }, limit: 1 })
    if (existing) return { id: existing.id, created: false, record: existing }
  }

  const { readers } = await readerGrant(ctx)
  try {
    const created = await ctx.db.collection('activities').insert({
      kind: input.kind,
      title,
      summary: cleanText(input.summary),
      direction: input.direction ?? null,
      occurredAt,
      person: personId,
      organization: organizationId,
      deal: dealId,
      sourceApp,
      sourceUrl,
      externalId,
      author: cleanText(input.author) ?? (ctx.user.app || ctx.user.id === APP_ACTOR_ID ? null : ctx.user.id),
      readerApps: readers,
    })
    return { id: created.id, created: true, record: created }
  } catch (err) {
    if (isConflictError(err) && externalId) {
      const [raced] = await ctx.db.collection('activities').list({ where: { sourceApp, externalId }, limit: 1 })
      if (raced) return { id: raced.id, created: false, record: raced }
    }
    throw err
  }
}

export const recordActivity = defineAction(
  app,
  {
    title: 'Record activity',
    description:
      'Appends an activity to the shared CRM timeline for one or more of a person, organization or deal. Idempotent on source app + externalId so retries write one entry. Optional author names a workspace member and defaults to the calling person when not recorded by an app. Also backs activity@1.record.',
    effect: 'write',
    api: true,
    input: {
      kind: f.enum(ACTIVITY_KINDS, { required: true, label: 'Kind' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      summary: f.text({ maxLength: 4_000, label: 'Summary' }),
      direction: f.enum(ACTIVITY_DIRECTIONS, { label: 'Direction' }),
      occurredAt: f.datetime({ label: 'Occurred at' }),
      person: refInput('Person', 'Person this activity is about'),
      organization: refInput('Organization', 'Organization this activity is about'),
      deal: refInput('Deal', 'Deal this activity is about'),
      sourceUrl: f.string({ maxLength: 500, format: 'url', label: 'Source URL' }),
      externalId: f.string({ maxLength: 200, label: 'External ID' }),
      author: f.person({ label: 'Author' }),
    },
  },
  async (input, ctx) => {
    await requireCallerOrEditor(ctx)
    const person = input.person !== undefined ? optionalOwnId(input.person, 'person') : undefined
    const organization = input.organization !== undefined ? optionalOwnId(input.organization, 'organization') : undefined
    const deal = input.deal !== undefined ? optionalOwnId(input.deal, 'deal') : undefined
    const res = await recordActivityCore(ctx, {
      ...input,
      ...(person !== undefined ? { person } : {}),
      ...(organization !== undefined ? { organization } : {}),
      ...(deal !== undefined ? { deal } : {}),
    })
    return { id: res.id, created: res.created }
  },
)

export const addActivity = defineAction(
  app,
  {
    title: 'Log manual activity',
    description: 'Logs a manual note, call, meeting or other interaction directly on a person, organization or deal.',
    effect: 'write',
    api: true,
    input: {
      kind: f.enum(ACTIVITY_KINDS, { required: true, label: 'Kind' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      summary: f.text({ maxLength: 4_000, label: 'Summary' }),
      direction: f.enum(ACTIVITY_DIRECTIONS, { label: 'Direction' }),
      occurredAt: f.datetime({ label: 'Occurred at' }),
      person: f.ref('people', { label: 'Person' }),
      organization: f.ref('organizations', { label: 'Organization' }),
      deal: f.ref('deals', { label: 'Deal' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const res = await recordActivityCore(ctx, { ...input, sourceApp: 'crm', author: ctx.user.id })
    return res.record
  },
)

export const listTimeline = defineAction(
  app,
  {
    title: 'List record timeline',
    description:
      'Returns the activity timeline for a person, organization or deal, newest first. For a person or organization, includes activities written on records merged into it so provenance stays intact.',
    effect: 'read',
    api: true,
    input: {
      person: f.ref('people', { label: 'Person' }),
      organization: f.ref('organizations', { label: 'Organization' }),
      deal: f.ref('deals', { label: 'Deal' }),
      limit: f.number({ integer: true, min: 1, max: 200, label: 'Limit' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    if (!input.person && !input.organization && !input.deal) {
      throw invalid('Specify at least one of person, organization or deal')
    }
    const limit = input.limit ?? 100
    let rows: Rec<'activities'>[] = []

    if (input.person) {
      const survivor = await resolveMergedPerson(ctx, input.person)
      if (!canAppReadRecord(ctx, survivor)) throw notFound('Person')
      const ids = await mergedPersonIds(ctx, survivor.id)
      rows = await listAll(ctx, 'activities', { person: { in: ids } })
    } else if (input.organization) {
      const survivor = await resolveMergedOrganization(ctx, input.organization)
      if (!canAppReadRecord(ctx, survivor)) throw notFound('Organization')
      const ids = await mergedOrganizationIds(ctx, survivor.id)
      rows = await listAll(ctx, 'activities', { organization: { in: ids } })
    } else if (input.deal) {
      const deal = await ctx.db.collection('deals').get(input.deal)
      if (!deal || !canAppReadRecord(ctx, deal)) throw notFound('Deal')
      rows = await listAll(ctx, 'activities', { deal: deal.id })
    }

    const filtered = rows
      .filter((r) => canAppReadRecord(ctx, r))
      .sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt)) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      .slice(0, limit)

    return { items: filtered }
  },
)

type ExternalMailConfig = {
  host: string
  port?: 587 | 465
  user: string
  fromName?: string
  toName?: string
  auth: ExternalMailAuth
  inReplyTo?: string
  references?: string[]
}

function parseExternalConfig(raw: unknown): ExternalMailConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid('Invalid external mailbox configuration')
  }
  const obj = raw as Record<string, unknown>
  const host = cleanText(obj.host)
  const user = cleanText(obj.user)
  const port = obj.port === undefined ? undefined : obj.port === 587 || obj.port === 465 ? obj.port : null
  if (!host) throw invalid('external.host is required', ['external.host: required'])
  if (!user) throw invalid('external.user is required', ['external.user: required'])
  if (port === null) throw invalid('external.port must be 587 or 465', ['external.port: 587 or 465'])
  const authRaw = obj.auth
  if (!authRaw || typeof authRaw !== 'object' || Array.isArray(authRaw)) {
    throw invalid('external.auth is required', ['external.auth: connector, account and url required'])
  }
  const authObj = authRaw as Record<string, unknown>
  const connector = cleanText(authObj.connector)
  const account = cleanText(authObj.account)
  const url = cleanText(authObj.url)
  if (!connector || !account || !url) {
    throw invalid('external.auth requires connector, account and url', ['external.auth: missing fields'])
  }
  const auth: ExternalMailAuth = {
    connector,
    account,
    url,
    ...(typeof authObj.field === 'string' && authObj.field.trim() ? { field: authObj.field.trim() } : {}),
    ...(authObj.headers && typeof authObj.headers === 'object' && !Array.isArray(authObj.headers)
      ? { headers: authObj.headers as Record<string, string> }
      : {}),
  }
  return {
    host,
    ...(port ? { port } : {}),
    user,
    ...(typeof obj.fromName === 'string' && obj.fromName.trim() ? { fromName: obj.fromName.trim() } : {}),
    ...(typeof obj.toName === 'string' && obj.toName.trim() ? { toName: obj.toName.trim() } : {}),
    auth,
    ...(typeof obj.inReplyTo === 'string' && obj.inReplyTo.trim() ? { inReplyTo: obj.inReplyTo.trim() } : {}),
    ...(Array.isArray(obj.references) ? { references: obj.references.filter((r): r is string => typeof r === 'string') } : {}),
  }
}

function parseEmailList(raw: unknown, field: string, required: boolean): string[] {
  if (raw === undefined || raw === null) {
    if (required) throw invalid(`${field} is required`, [`${field}: at least one email address`])
    return []
  }
  const arr = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : null
  if (!arr) throw invalid(`${field} must be an email or list of emails`, [`${field}: invalid`])
  if (required && arr.length === 0) throw invalid(`${field} must contain at least one recipient`, [`${field}: required`])
  if (arr.length > 50) throw invalid('At most 50 recipients per message', [`${field}: max 50`])
  const out: string[] = []
  for (const item of arr) {
    const email = normalizeEmail(item)
    if (!email) throw invalid(`Invalid recipient email "${String(item)}"`, [`${field}: invalid email`])
    out.push(email)
  }
  return out
}

export const sendMail = defineAction(
  app,
  {
    title: 'Send 1:1 email',
    description:
      'Sends a 1:1 email from a person, organization or deal record via the sender’s workspace mailbox (ctx.mail) or a connected outside mailbox (ctx.externalMail when `external` is given), and logs an outbound email activity on the timeline.',
    effect: 'write',
    api: true,
    input: {
      to: f.json<string[]>({ required: true, label: 'To', description: 'Non-empty array of recipient email addresses, e.g. ["ada@acme.com"].' }),
      cc: f.json<string[]>({ label: 'Cc', description: 'Optional array of CC email addresses, e.g. ["team@acme.com"].' }),
      bcc: f.json<string[]>({ label: 'Bcc', description: 'Optional array of BCC email addresses, e.g. ["archive@acme.com"].' }),
      subject: f.string({ required: true, maxLength: 300, label: 'Subject' }),
      text: f.text({ required: true, maxLength: 20_000, label: 'Body' }),
      html: f.text({ maxLength: 50_000, label: 'HTML body' }),
      from: f.string({ maxLength: 100, label: 'Mailbox sender ID' }),
      address: f.string({ maxLength: 320, label: 'From address' }),
      person: f.ref('people', { label: 'Person' }),
      organization: f.ref('organizations', { label: 'Organization' }),
      deal: f.ref('deals', { label: 'Deal' }),
      external: f.json<Record<string, unknown>>({ label: 'External SMTP mailbox config', description: 'Optional SMTP config object: { host, port (587|465), user, fromName?, toName?, auth: { connector, account, url, field?, headers? }, inReplyTo?, references? }.' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    if (!input.person && !input.organization && !input.deal) {
      throw invalid('Link the email to at least one person, organization or deal', ['person: or organization or deal required'])
    }
    const to = parseEmailList(input.to, 'to', true)
    const cc = parseEmailList(input.cc, 'cc', false)
    const bcc = parseEmailList(input.bcc, 'bcc', false)
    const subject = cleanText(input.subject)
    const text = cleanText(input.text)
    if (!subject) throw invalid('Email subject is required', ['subject: required'])
    if (!text) throw invalid('Email body is required', ['text: required'])

    const person = input.person ? await resolveMergedPerson(ctx, input.person) : null
    if (person?.state === 'erased') throw conflict('Cannot send email for an erased person')
    const organization = input.organization ? await resolveMergedOrganization(ctx, input.organization) : null
    const deal = input.deal ? await ctx.db.collection('deals').get(input.deal) : null
    if (input.deal && !deal) throw notFound('Deal')

    let messageId: string
    let channel: 'mail' | 'externalMail'

    if (input.external) {
      const ext = parseExternalConfig(input.external)
      const res = await ctx.externalMail.send({
        host: ext.host,
        ...(ext.port ? { port: ext.port } : {}),
        user: ext.user,
        auth: ext.auth,
        ...(ext.fromName ? { fromName: ext.fromName } : {}),
        to,
        ...(ext.toName ? { toName: ext.toName } : {}),
        subject,
        text,
        ...(input.html ? { html: input.html } : {}),
        ...(ext.inReplyTo ? { inReplyTo: ext.inReplyTo } : {}),
        ...(ext.references ? { references: ext.references } : {}),
      })
      messageId = res.messageId
      channel = 'externalMail'
    } else {
      const res = await ctx.mail.send({
        ...(input.from ? { from: input.from } : {}),
        ...(input.address ? { address: input.address } : {}),
        to,
        ...(cc.length ? { cc } : {}),
        ...(bcc.length ? { bcc } : {}),
        subject,
        text,
        ...(input.html ? { html: input.html } : {}),
        ...(ctx.idempotencyKey ? { idempotencyKey: ctx.idempotencyKey.slice(0, 120) } : {}),
      })
      messageId = res.messageId
      channel = 'mail'
    }

    const logged = await recordActivityCore(ctx, {
      kind: 'email',
      title: subject.slice(0, 200),
      summary: text.slice(0, 4_000),
      direction: 'outbound',
      person: person?.id ?? null,
      organization: organization?.id ?? person?.organization ?? deal?.organization ?? null,
      deal: deal?.id ?? null,
      sourceApp: 'crm',
      externalId: `mail:${messageId}`.slice(0, 200),
      author: ctx.user.id,
    })

    return {
      messageId,
      channel,
      activityId: logged.id,
      to,
    }
  },
)
