import { OpenBaseError } from '@openbase/app-sdk/server'
import { normalizeEmail, safeJsonParse, type Ctx } from './shared'

// The platform allows 120 requests a minute to one origin. A run of the
// autopilot spends at most this many per origin, and runs start at least a
// minute apart, so sending and reply checks together stay under the limit.
export const HTTP_CALLS_PER_ORIGIN_PER_RUN = 50

export class BudgetExhausted extends Error {
  constructor(readonly origin: string) {
    super(`Request budget for ${origin} is used up for this run.`)
  }
}

export class MailboxAuthError extends Error {}

/** The send request got no answer, so the message may or may not have gone out. */
export class SendOutcomeUnknown extends Error {}

export class HttpBudget {
  private readonly used = new Map<string, number>()
  constructor(private readonly perOrigin = HTTP_CALLS_PER_ORIGIN_PER_RUN) {}

  left(url: string): number {
    return this.perOrigin - (this.used.get(new URL(url).origin) ?? 0)
  }

  take(url: string): void {
    const origin = new URL(url).origin
    const used = this.used.get(origin) ?? 0
    if (used >= this.perOrigin) throw new BudgetExhausted(origin)
    this.used.set(origin, used + 1)
  }
}

type FetchInput = { method?: 'GET' | 'POST'; url: string; headers?: Record<string, string>; body?: string }

async function budgetedFetch(ctx: Ctx, budget: HttpBudget, req: FetchInput): Promise<{ status: number; body: string }> {
  budget.take(req.url)
  try {
    return await ctx.http.fetch({ method: req.method ?? 'GET', url: req.url, ...(req.headers ? { headers: req.headers } : {}), ...(req.body !== undefined ? { body: req.body } : {}), timeoutMs: 20_000 })
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'rate_limited') throw new BudgetExhausted(new URL(req.url).origin)
    throw err
  }
}

export type TransportMailbox = {
  id: string
  provider: 'GOOGLE' | 'MICROSOFT' | 'AZURE'
  oauthClientId?: string | null
  oauthClientSecret?: string | null
  oauthRefreshToken?: string | null
  oauthTenantId?: string | null
}

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const graphTokenUrl = (tenant: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`

/** A short-lived access token, once per mailbox and run. */
export async function accessToken(ctx: Ctx, budget: HttpBudget, mbx: TransportMailbox, cache: Map<string, string>): Promise<string> {
  const cached = cache.get(mbx.id)
  if (cached) return cached
  if (!mbx.oauthClientId || !mbx.oauthRefreshToken) throw new MailboxAuthError('The mailbox is not connected yet.')
  const google = mbx.provider === 'GOOGLE'
  const url = google ? GOOGLE_TOKEN_URL : graphTokenUrl(mbx.oauthTenantId?.trim() || 'common')
  const form = new URLSearchParams({
    client_id: mbx.oauthClientId,
    refresh_token: mbx.oauthRefreshToken,
    grant_type: 'refresh_token',
    ...(mbx.oauthClientSecret ? { client_secret: mbx.oauthClientSecret } : {}),
    ...(google ? {} : { scope: 'https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Mail.ReadWrite offline_access' }),
  })
  const res = await budgetedFetch(ctx, budget, { method: 'POST', url, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() })
  const token = safeJsonParse<{ access_token?: string }>(res.body)?.access_token
  if (res.status === 400 || res.status === 401) throw new MailboxAuthError(`The mailbox sign-in was refused (${res.status}); connect it again.`)
  if (res.status >= 400 || !token) throw new OpenBaseError(502, 'oauth_refresh_failed', `Token exchange failed (${res.status}).`)
  cache.set(mbx.id, token)
  return token
}

function headerSafe(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim()
}

function encodeWord(text: string): string {
  const clean = headerSafe(text)
  if (/^[\x20-\x7e]*$/.test(clean)) return clean
  return encodedWord(clean)
}

/** A display name for From and To: quoted when plain ASCII, so a comma or a dot in it cannot split the address. */
function displayName(text: string): string {
  const clean = headerSafe(text).replace(/["\\]/g, '')
  if (/^[\x20-\x7e]*$/.test(clean)) return `"${clean}"`
  return encodedWord(clean)
}

function encodedWord(clean: string): string {
  const bytes = new TextEncoder().encode(clean)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return `=?UTF-8?B?${btoa(binary)}?=`
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function toBase64Url(text: string): string {
  return toBase64(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export type OutgoingMail = {
  fromAddress: string
  fromName: string
  toAddress: string
  toName: string
  subject: string
  body: string
  threadId: string | null
  /** `mailto:` or `https:` address for the List-Unsubscribe header. */
  unsubscribe: string
}

/** One plain-text message in MIME, with the List-Unsubscribe headers. */
function mimeMessage(mail: OutgoingMail): string {
  const oneClick = mail.unsubscribe.startsWith('https://')
  return [
    `From: ${displayName(mail.fromName)} <${mail.fromAddress}>`,
    `To: ${displayName(mail.toName)} <${mail.toAddress}>`,
    `Subject: ${encodeWord(mail.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    `List-Unsubscribe: <${mail.unsubscribe}>`,
    ...(oneClick ? ['List-Unsubscribe-Post: List-Unsubscribe=One-Click'] : []),
    '',
    mail.body,
  ].join('\r\n')
}

const REFUSED_BEFORE_DISPATCH = new Set(['invalid', 'forbidden', 'rate_limited'])

/** The send request itself: a refusal is an answer, a request that got none may have delivered. */
async function sendRequest(ctx: Ctx, budget: HttpBudget, req: FetchInput): Promise<{ status: number; body: string }> {
  try {
    return await budgetedFetch(ctx, budget, req)
  } catch (err) {
    if (err instanceof BudgetExhausted) throw err
    // The platform refuses these before it contacts the provider, so nothing went out.
    if (err instanceof OpenBaseError && REFUSED_BEFORE_DISPATCH.has(err.code)) throw err
    throw new SendOutcomeUnknown(`The mailbox provider did not answer the send (${errorName(err)}).`)
  }
}

function errorName(err: unknown): string {
  return err instanceof OpenBaseError ? err.code : err instanceof Error ? err.name : 'error'
}

/** Sends one message to one recipient; answers the provider's ids. */
export async function sendMail(
  ctx: Ctx,
  budget: HttpBudget,
  provider: TransportMailbox['provider'],
  token: string,
  mail: OutgoingMail,
): Promise<{ messageId: string; threadId: string | null }> {
  if (provider === 'GOOGLE') {
    const res = await sendRequest(ctx, budget, {
      method: 'POST',
      url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: toBase64Url(mimeMessage(mail)), ...(mail.threadId ? { threadId: mail.threadId } : {}) }),
    })
    if (res.status === 401) throw new MailboxAuthError('Gmail refused the sign-in; connect the mailbox again.')
    if (res.status >= 400) throw new OpenBaseError(502, 'send_failed', `Gmail did not take the message (${res.status}).`)
    const data = safeJsonParse<{ id?: string; threadId?: string }>(res.body)
    return { messageId: data?.id ?? `gmail_${Date.now()}`, threadId: data?.threadId ?? mail.threadId }
  }
  // Graph's JSON form takes only custom headers named x-*, so List-Unsubscribe goes through the MIME form.
  const res = await sendRequest(ctx, budget, {
    method: 'POST',
    url: 'https://graph.microsoft.com/v1.0/me/sendMail',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
    body: toBase64(mimeMessage(mail)),
  })
  if (res.status === 401) throw new MailboxAuthError('Microsoft refused the sign-in; connect the mailbox again.')
  if (res.status >= 400) throw new OpenBaseError(502, 'send_failed', `Microsoft Graph did not take the message (${res.status}).`)
  return { messageId: `graph_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`, threadId: mail.threadId }
}

export type InboundMail = { id: string; threadId: string | null; fromEmail: string; subject: string; snippet: string; receivedAt: string | null }

/**
 * Inbox messages received after `since`, oldest first, skipping ids the app
 * has already handled. Gmail answers ids first, so details are fetched only
 * for new ones, and only while the run's request budget lasts: `complete` is
 * false when some were left for the next run.
 */
export async function listInbox(
  ctx: Ctx,
  budget: HttpBudget,
  provider: TransportMailbox['provider'],
  token: string,
  since: Date,
  seen: (id: string) => Promise<boolean>,
): Promise<{ items: InboundMail[]; complete: boolean }> {
  const auth = { Authorization: `Bearer ${token}` }
  const out: InboundMail[] = []
  if (provider === 'GOOGLE') {
    const after = Math.floor(since.getTime() / 1000)
    const listRes = await budgetedFetch(ctx, budget, {
      url: `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=in:inbox%20after:${after}&maxResults=500`,
      headers: auth,
    })
    if (listRes.status === 401) throw new MailboxAuthError('Gmail refused the sign-in; connect the mailbox again.')
    if (listRes.status >= 400) throw new OpenBaseError(502, 'poll_failed', `Gmail inbox could not be read (${listRes.status}).`)
    const page = safeJsonParse<{ messages?: { id: string; threadId?: string }[]; nextPageToken?: string }>(listRes.body)
    // Gmail lists newest first; reading the page oldest first lets a partial read resume where it stopped.
    // More than one page between two checks (over 500 inbox messages) is not read past the first page.
    const listed = (page?.messages ?? []).reverse()
    for (const m of listed) {
      if (await seen(m.id)) continue
      const url = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`
      if (budget.left(url) <= 0) return { items: out, complete: false }
      const res = await budgetedFetch(ctx, budget, { url, headers: auth })
      if (res.status >= 400) continue
      const detail = safeJsonParse<{ id?: string; threadId?: string; snippet?: string; internalDate?: string; payload?: { headers?: { name: string; value: string }[] } }>(res.body)
      const headers = detail?.payload?.headers ?? []
      const header = (name: string) => headers.find((h) => h.name.toLowerCase() === name)?.value ?? ''
      const from = header('from')
      out.push({
        id: detail?.id ?? m.id,
        threadId: detail?.threadId ?? m.threadId ?? null,
        fromEmail: normalizeEmail(/<([^>]+)>/.exec(from)?.[1] ?? from),
        subject: header('subject'),
        snippet: detail?.snippet ?? '',
        receivedAt: detail?.internalDate ? new Date(Number(detail.internalDate)).toISOString() : null,
      })
    }
    return { items: out, complete: !page?.nextPageToken }
  }
  const filter = encodeURIComponent(`receivedDateTime ge ${since.toISOString()}`)
  const res = await budgetedFetch(ctx, budget, {
    url: `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=200&$select=id,conversationId,subject,bodyPreview,from,receivedDateTime&$filter=${filter}&$orderby=receivedDateTime%20asc`,
    headers: auth,
  })
  if (res.status === 401) throw new MailboxAuthError('Microsoft refused the sign-in; connect the mailbox again.')
  if (res.status >= 400) throw new OpenBaseError(502, 'poll_failed', `Microsoft inbox could not be read (${res.status}).`)
  type GraphMessage = { id: string; conversationId?: string; subject?: string; bodyPreview?: string; receivedDateTime?: string; from?: { emailAddress?: { address?: string } } }
  const page = safeJsonParse<{ value?: GraphMessage[]; '@odata.nextLink'?: string }>(res.body)
  for (const m of page?.value ?? []) {
    if (await seen(m.id)) continue
    out.push({
      id: m.id,
      threadId: m.conversationId ?? null,
      fromEmail: normalizeEmail(m.from?.emailAddress?.address ?? ''),
      subject: m.subject ?? '',
      snippet: m.bodyPreview ?? '',
      receivedAt: m.receivedDateTime ?? null,
    })
  }
  // Oldest first: with more pages, the mark moves to the last message read and the next run reads on from there.
  return { items: out, complete: !page?.['@odata.nextLink'] }
}
