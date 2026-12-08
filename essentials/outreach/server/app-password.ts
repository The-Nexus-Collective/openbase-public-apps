import { OpenBaseError } from '@openbase/app-sdk/server'
import {
  extractInboxKitMessage,
  INBOXKIT_REFUSED,
  isConnectorRevokedError,
  readInboxKitStatus,
  resolveInboxKitWorkspace,
  SMTP_GMAIL_HOST,
  SMTP_GMAIL_ORIGIN,
  SMTP_GMAIL_PORT,
  workspaceConfig,
  type InboxKitRequestStatus,
} from './pool'
import { normalizeMessageId } from './replies'
import { normalizeEmail, safeJsonParse, type Ctx } from './shared'
import { BudgetExhausted, generateRfcMessageId, HttpBudget, MailboxAuthError, SendOutcomeUnknown, type InboundMail } from './transport'

export const MAX_APP_PASSWORD_CHECKS_PER_RUN = 3
export const MAX_APP_PASSWORD_SENDS_PER_RUN = 3
export const MAX_INBOXKIT_REPLY_PAGES = 40
export const MAX_THREAD_ID_LOOKUPS_PER_RUN = 10

const INBOXKIT_LIST_LIMIT = 5
const NOT_CONNECTED_CODES = new Set(['forbidden', 'not_found', 'conflict'])
const CTL_RE = /[\x00-\x1f\x7f]+/g

export type InboxKitAppPasswordConnection = {
  accountId: string
  workspaceId: string
  baseUrl: string
  origin: string
  status: InboxKitRequestStatus
}

export type AppPasswordMailbox = {
  id: string
  address: string
  senderName?: string | null
  provider: 'GOOGLE' | 'MICROSOFT' | 'AZURE'
  inboxkitMailboxId?: string | null
  appPassword?: boolean | null
  oauthRefreshToken?: string | null
  oauthStatus: string
}

export function isAppPasswordMailbox(mbx: Pick<AppPasswordMailbox, 'appPassword' | 'oauthRefreshToken'>): boolean {
  return mbx.appPassword === true && !mbx.oauthRefreshToken?.trim()
}

export function isAppPasswordCandidate(
  mbx: Pick<AppPasswordMailbox, 'provider' | 'inboxkitMailboxId' | 'oauthRefreshToken' | 'oauthStatus'>,
): boolean {
  return (
    mbx.provider === 'GOOGLE' &&
    Boolean(mbx.inboxkitMailboxId?.trim()) &&
    !mbx.oauthRefreshToken?.trim() &&
    mbx.oauthStatus !== 'connected'
  )
}

export function inboxkitExternalMailAuth(
  conn: Pick<InboxKitAppPasswordConnection, 'accountId' | 'workspaceId' | 'baseUrl'>,
  inboxkitMailboxId: string,
) {
  return {
    connector: 'http_api',
    account: conn.accountId,
    url: `${conn.baseUrl}/api/mailboxes/show-credentials?uid=${encodeURIComponent(inboxkitMailboxId)}`,
    headers: { 'X-Workspace-Id': conn.workspaceId },
  }
}

/** Resolves the granted InboxKit account and workspace ID once per run (not per mailbox). */
export async function resolveInboxKitConnection(ctx: Ctx, budget?: HttpBudget): Promise<InboxKitAppPasswordConnection> {
  const cfg = await workspaceConfig(ctx)
  const { status, accountId } = await readInboxKitStatus(ctx, cfg)
  if (!accountId) {
    throw new OpenBaseError(
      400,
      'not_connected',
      status.nextStep ?? 'Connect InboxKit in Settings → Connections → REST API and grant it to Outreach.',
    )
  }
  if (!status.originApproved) {
    throw new OpenBaseError(
      403,
      'not_approved',
      status.nextStep ?? `Approve ${status.origin} on the approval card the assistant shows in the chat, or under Admin → Outgoing requests.`,
    )
  }
  if (budget) budget.take(`${status.baseUrl}/api/workspaces/list`)
  let workspaceId: string
  try {
    workspaceId = await resolveInboxKitWorkspace(ctx, cfg, accountId, status)
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'rate_limited') throw new BudgetExhausted(status.origin)
    throw err
  }
  return {
    accountId,
    workspaceId,
    baseUrl: status.baseUrl,
    origin: status.origin,
    status,
  }
}

/**
 * Turns `ctx.externalMail` errors into Outreach's own. Whatever is wrong with
 * the connection, not with this mail, pauses these mailboxes for the run
 * (`BudgetExhausted`), so an outage never uses up an enrollment's attempts.
 */
export function mapExternalMailError(err: unknown, op: 'check' | 'send'): never {
  if (!(err instanceof OpenBaseError)) {
    if (op === 'check') throw err
    throw new SendOutcomeUnknown(`The mail server did not answer the send (${err instanceof Error ? err.name : 'error'}).`)
  }
  const reason = err.details?.reason
  const status = err.details?.status
  if (reason === 'auth' || reason === 'paused') throw new MailboxAuthError(err.message)
  // InboxKit answered, but does not know this mailbox or has no password for it.
  if (reason === 'credentials' && typeof status === 'number' && (status < 300 || status === 400 || status === 404)) {
    throw new MailboxAuthError(err.message)
  }
  if (err.code === 'rate_limited') throw new BudgetExhausted(SMTP_GMAIL_ORIGIN)
  if (op === 'check' || err.code === 'invalid' || reason === 'rejected') throw err
  if (NOT_CONNECTED_CODES.has(err.code) || reason === 'connect' || reason === 'credentials' || reason === 'limiter') {
    throw new BudgetExhausted(SMTP_GMAIL_ORIGIN)
  }
  throw new SendOutcomeUnknown(err.message)
}

/** Google refused for now (SMTP 4xx), so the mail can go out later unchanged. */
export function isTemporaryRefusal(err: unknown): boolean {
  if (!(err instanceof OpenBaseError) || err.details?.reason !== 'rejected') return false
  const code = err.details.smtpCode
  return typeof code === 'number' && code >= 400 && code < 500
}

function cleanHeaderValue(raw: string | null | undefined, maxLen: number): string {
  return (raw ?? '').replace(CTL_RE, ' ').trim().slice(0, maxLen)
}

function bracketMessageId(raw: string): string {
  const norm = normalizeMessageId(raw)
  return `<${norm}>`
}

export async function checkAppPasswordMailbox(
  ctx: Ctx,
  conn: InboxKitAppPasswordConnection,
  mbx: Pick<AppPasswordMailbox, 'address' | 'inboxkitMailboxId'>,
): Promise<{ ok: true }> {
  const uid = mbx.inboxkitMailboxId?.trim()
  if (!uid) throw new MailboxAuthError('The mailbox is missing its InboxKit ID.')
  try {
    return await ctx.externalMail.check({
      host: SMTP_GMAIL_HOST,
      port: SMTP_GMAIL_PORT,
      user: normalizeEmail(mbx.address),
      auth: inboxkitExternalMailAuth(conn, uid),
    })
  } catch (err) {
    mapExternalMailError(err, 'check')
  }
}

export type AppPasswordOutgoingMail = {
  fromName?: string | null
  toAddress: string
  toName?: string | null
  subject: string
  body: string
  rfcMessageId?: string
  inReplyTo?: string
  references?: string[]
  unsubscribe: string
}

export async function sendAppPasswordMail(
  ctx: Ctx,
  conn: InboxKitAppPasswordConnection,
  mbx: Pick<AppPasswordMailbox, 'address' | 'inboxkitMailboxId'>,
  mail: AppPasswordOutgoingMail,
): Promise<{ messageId: string; rfcMessageId: string; threadId: null }> {
  const uid = mbx.inboxkitMailboxId?.trim()
  if (!uid) throw new MailboxAuthError('The mailbox is missing its InboxKit ID.')
  const user = normalizeEmail(mbx.address)
  const messageId = mail.rfcMessageId?.trim() ? bracketMessageId(mail.rfcMessageId) : generateRfcMessageId(user)
  const fromName = cleanHeaderValue(mail.fromName, 200)
  const toName = cleanHeaderValue(mail.toName, 200)
  const subject = cleanHeaderValue(mail.subject, 998)
  const inReplyTo = mail.inReplyTo?.trim() ? bracketMessageId(mail.inReplyTo) : undefined
  const references =
    mail.references && mail.references.length > 0
      ? mail.references
          .map((r) => normalizeMessageId(r))
          .filter((r) => r.includes('@'))
          .slice(-50)
          .map((r) => `<${r}>`)
      : undefined
  try {
    const res = await ctx.externalMail.send({
      host: SMTP_GMAIL_HOST,
      port: SMTP_GMAIL_PORT,
      user,
      auth: inboxkitExternalMailAuth(conn, uid),
      ...(fromName ? { fromName } : {}),
      to: [normalizeEmail(mail.toAddress)],
      ...(toName ? { toName } : {}),
      subject,
      text: mail.body,
      messageId,
      ...(inReplyTo ? { inReplyTo } : {}),
      ...(references && references.length > 0 ? { references } : {}),
      listUnsubscribe: mail.unsubscribe,
    })
    const returnedId = res.messageId?.trim() || messageId
    return {
      messageId: returnedId,
      rfcMessageId: normalizeMessageId(returnedId),
      threadId: null,
    }
  } catch (err) {
    mapExternalMailError(err, 'send')
  }
}

type InboxKitMessageRow = {
  id?: unknown
  threadId?: unknown
  thread_id?: unknown
  from?: unknown
  subject?: unknown
  date?: unknown
  snippet?: unknown
  labels?: unknown
  body?: { text?: unknown; html?: unknown } | null
}

type InboxKitMessageListEnvelope = {
  messages?: unknown
  data?: unknown
  pagination?: { next_page_token?: unknown } | null
  next_page_token?: unknown
}

function extractMessageList(parsed: InboxKitMessageListEnvelope | null): {
  messages: InboxKitMessageRow[]
  nextPageToken: string | null
} {
  if (!parsed || typeof parsed !== 'object') return { messages: [], nextPageToken: null }
  let rawList: unknown = parsed.messages
  let rawPagination: { next_page_token?: unknown } | null | undefined = parsed.pagination
  if (!Array.isArray(rawList)) {
    if (Array.isArray(parsed.data)) {
      rawList = parsed.data
    } else if (parsed.data && typeof parsed.data === 'object') {
      const inner = parsed.data as InboxKitMessageListEnvelope
      if (Array.isArray(inner.messages)) rawList = inner.messages
      if (!rawPagination && inner.pagination) rawPagination = inner.pagination
    }
  }
  const messages = Array.isArray(rawList)
    ? rawList.filter((item): item is InboxKitMessageRow => Boolean(item && typeof item === 'object'))
    : []
  const tokenCandidate =
    typeof rawPagination?.next_page_token === 'string'
      ? rawPagination.next_page_token
      : typeof parsed.next_page_token === 'string'
        ? parsed.next_page_token
        : ''
  return { messages, nextPageToken: tokenCandidate.trim() || null }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
}

export function htmlToPlainText(html: string): string {
  const withoutBlocks = html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article|header|footer)>/gi, '\n')
    .replace(/<(?:p|div|li|tr|h[1-6]|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  const decoded = decodeHtmlEntities(withoutBlocks)
  return decoded
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parseFromAddress(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const match = /<([^>]+)>/.exec(raw)
  return normalizeEmail(match?.[1] ?? raw)
}

function parseDateIso(raw: unknown): { dateHeader: string | null; receivedAt: string | null } {
  if (typeof raw !== 'string' || !raw.trim()) return { dateHeader: null, receivedAt: null }
  const trimmed = raw.trim()
  const ms = Date.parse(trimmed)
  return {
    dateHeader: trimmed,
    receivedAt: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
  }
}

function isResponseOverLimitError(err: unknown): boolean {
  return err instanceof OpenBaseError && err.code === 'limit'
}

/**
 * Calls InboxKit's `/api/email/message/list` over `ctx.connectors.request`.
 * Every call counts against `HttpBudget` for `https://api.inboxkit.com`.
 * 429 / platform `rate_limited` -> `BudgetExhausted`.
 * 401 / 403 -> ordinary `OpenBaseError` (an InboxKit connection problem, never `MailboxAuthError`).
 */
async function fetchInboxKitMessageListPage(
  ctx: Ctx,
  budget: HttpBudget,
  conn: InboxKitAppPasswordConnection,
  params: { mailboxUid: string; limit: number; q: string; pageToken?: string | null },
): Promise<{ messages: InboxKitMessageRow[]; nextPageToken: string | null }> {
  const qs = new URLSearchParams({
    mailbox_uid: params.mailboxUid,
    limit: String(params.limit),
    q: params.q,
    ...(params.pageToken ? { page_token: params.pageToken } : {}),
  })
  const url = `${conn.baseUrl}/api/email/message/list?${qs.toString()}`
  budget.take(url)
  let res: { status: number; body: string }
  try {
    res = await ctx.connectors.request({
      connector: 'http_api',
      account: conn.accountId,
      method: 'GET',
      url,
      headers: {
        Accept: 'application/json',
        'X-Workspace-Id': conn.workspaceId,
      },
    })
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'rate_limited') throw new BudgetExhausted(conn.origin)
    if (isConnectorRevokedError(err)) {
      throw new OpenBaseError(409, 'not_connected', 'InboxKit connection needs attention; reconnect or approve it under Admin → Outgoing requests.')
    }
    throw err
  }
  if (res.status === 429) throw new BudgetExhausted(conn.origin)
  if (res.status === 401 || res.status === 403) {
    const detail = extractInboxKitMessage(res.body)
    throw new OpenBaseError(
      INBOXKIT_REFUSED,
      'inboxkit_unauthorized',
      `InboxKit refused the reply check (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}.`,
    )
  }
  if (res.status >= 400) {
    const detail = extractInboxKitMessage(res.body)
    throw new OpenBaseError(502, 'poll_failed', `InboxKit inbox could not be read (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}.`)
  }
  return extractMessageList(safeJsonParse<InboxKitMessageListEnvelope>(res.body))
}

/** Finds a sent message's Gmail threadId via InboxKit's message list (`q=rfc822msgid:<id>`). */
export async function findInboxKitThreadId(
  ctx: Ctx,
  budget: HttpBudget,
  conn: InboxKitAppPasswordConnection,
  inboxkitMailboxId: string,
  rfcMessageId: string,
): Promise<string | null> {
  const normalized = normalizeMessageId(rfcMessageId)
  if (!normalized) return null
  const { messages } = await fetchInboxKitMessageListPage(ctx, budget, conn, {
    mailboxUid: inboxkitMailboxId,
    limit: 1,
    q: `rfc822msgid:${normalized}`,
  })
  const first = messages[0]
  const rawThread = typeof first?.threadId === 'string' ? first.threadId : typeof first?.thread_id === 'string' ? first.thread_id : ''
  return rawThread.trim() || null
}

/**
 * Lists inbox messages received after `since` (and before `until`) via InboxKit's HTTPS message API.
 * Collects all pages (at most 40, newest first; older ones are not read), retries any page that exceeds
 * the platform's 1 MB limit with `limit=1`, drops seen messages, and returns the
 * remaining ones oldest first.
 */
export async function listInboxKitInbox(
  ctx: Ctx,
  budget: HttpBudget,
  conn: InboxKitAppPasswordConnection,
  inboxkitMailboxId: string,
  since: Date,
  seen: (id: string) => Promise<boolean>,
  until: Date | null = null,
): Promise<InboundMail[]> {
  const after = Math.floor(since.getTime() / 1000)
  const q = `in:inbox after:${after}${until ? ` before:${Math.ceil(until.getTime() / 1000)}` : ''}`
  const collected: InboxKitMessageRow[] = []
  const seenTokens = new Set<string>()
  let pageToken: string | null = null

  for (let page = 0; page < MAX_INBOXKIT_REPLY_PAGES; page += 1) {
    let result: { messages: InboxKitMessageRow[]; nextPageToken: string | null }
    try {
      result = await fetchInboxKitMessageListPage(ctx, budget, conn, {
        mailboxUid: inboxkitMailboxId,
        limit: INBOXKIT_LIST_LIMIT,
        q,
        pageToken,
      })
    } catch (err) {
      if (isResponseOverLimitError(err)) {
        result = await fetchInboxKitMessageListPage(ctx, budget, conn, {
          mailboxUid: inboxkitMailboxId,
          limit: 1,
          q,
          pageToken,
        })
      } else {
        throw err
      }
    }
    collected.push(...result.messages)
    const next = result.nextPageToken
    if (!next || seenTokens.has(next) || result.messages.length === 0) break
    seenTokens.add(next)
    pageToken = next
  }

  const ordered = collected.reverse()
  const items: InboundMail[] = []
  const batchIds = new Set<string>()
  for (const row of ordered) {
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    if (!id || batchIds.has(id)) continue
    batchIds.add(id)
    if (await seen(id)) continue
    const threadRaw = typeof row.threadId === 'string' ? row.threadId : typeof row.thread_id === 'string' ? row.thread_id : ''
    const snippet = typeof row.snippet === 'string' ? row.snippet : ''
    const rawText = typeof row.body?.text === 'string' ? row.body.text : ''
    const rawHtml = typeof row.body?.html === 'string' ? row.body.html : ''
    const bodyText = rawText.trim() ? rawText : rawHtml.trim() ? htmlToPlainText(rawHtml) : ''
    const { dateHeader, receivedAt } = parseDateIso(row.date)
    items.push({
      id,
      threadId: threadRaw.trim() || null,
      fromEmail: parseFromAddress(row.from),
      subject: typeof row.subject === 'string' ? row.subject : '',
      snippet,
      bodyText: bodyText || snippet,
      bodyIsPreview: false,
      dateHeader,
      receivedAt,
    })
  }
  return items
}
