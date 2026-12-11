import { documentLink, invalid } from './model'
import type { Ctx, DocumentRecord } from './model'

const UUID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const SUBJECT_RE = new RegExp(`^(deal@2|organization@1):${UUID_RE}:${UUID_RE}$`)
const VALID_URL = /^https?:\/\/[^\s]+$/

export type ParsedSubject = {
  ref: string
  kind: 'deal' | 'organization'
}

export type CrmActivityEvent = 'sent' | 'completed'

export type CrmActivityPayload = {
  kind: 'signature'
  title: string
  occurredAt: string
  direction?: 'outbound'
  deal?: string
  organization?: string
  sourceUrl?: string
  externalId: string
}

type FormatsCaller = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: 'none' } | { status: 'ok'; result: Record<string, unknown> }>
}

/** Parses a `deal@2` or `organization@1` contract reference, or returns null. */
export function parseSubject(raw: string | null | undefined): ParsedSubject | null {
  if (typeof raw !== 'string') return null
  const ref = raw.trim()
  const match = SUBJECT_RE.exec(ref)
  if (!match) return null
  return { ref, kind: match[1] === 'deal@2' ? 'deal' : 'organization' }
}

/** Validates an optional CRM subject ref: empty/null returns null; malformed refs are refused. */
export function validateOptionalSubject(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = parseSubject(trimmed)
  if (!parsed) {
    throw invalid('subject must be a deal@2 or organization@1 reference', [
      'subject: expected deal@2:<appId>:<recordId> or organization@1:<appId>:<recordId>',
    ])
  }
  return parsed.ref
}

/** Validates a required CRM subject ref for queries. */
export function requireSubject(raw: string | null | undefined): string {
  const parsed = parseSubject(raw)
  if (!parsed) {
    throw invalid('subject must be a deal@2 or organization@1 reference', [
      'subject: expected deal@2:<appId>:<recordId> or organization@1:<appId>:<recordId>',
    ])
  }
  return parsed.ref
}

/**
 * Deterministic `activity@1.record` input and idempotency key for a sent or completed request.
 * `sourceApp` is omitted from the payload because `activity@1.record` derives it from the calling app (`ctx.user.app.id`).
 */
export function buildCrmActivityPayload(
  doc: Pick<DocumentRecord, 'id' | 'title' | 'sentAt' | 'completedAt' | 'updatedAt'>,
  subject: ParsedSubject,
  event: CrmActivityEvent,
  sourceUrl: string | null,
): { payload: CrmActivityPayload; idempotencyKey: string } {
  const externalId = `signature:${doc.id}:${event}`
  const occurredAt = event === 'sent' ? (doc.sentAt ?? doc.updatedAt) : (doc.completedAt ?? doc.updatedAt)
  const title = doc.title.trim().slice(0, 200) || 'Signature request'
  const cleanUrl = sourceUrl && sourceUrl.length <= 500 && VALID_URL.test(sourceUrl) ? sourceUrl : null
  const payload: CrmActivityPayload = {
    kind: 'signature',
    title,
    occurredAt,
    ...(event === 'sent' ? { direction: 'outbound' as const } : {}),
    ...(subject.kind === 'deal' ? { deal: subject.ref } : { organization: subject.ref }),
    ...(cleanUrl ? { sourceUrl: cleanUrl } : {}),
    externalId,
  }
  return { payload, idempotencyKey: externalId }
}

/**
 * Writes a sent or completed signature activity to OpenCRM's timeline (`activity@1.record`).
 * Called from the `documentMoved` trigger (`as: 'app'`) so OpenCRM verifies `readerGrants.callers`
 * and sets `sourceApp` to OpenSignature. Skips silently when OpenCRM is not installed (`none`),
 * refuses (`forbidden`), or is unavailable so signing is never affected.
 */
export async function recordCrmActivity(ctx: Ctx, doc: DocumentRecord, event: CrmActivityEvent): Promise<void> {
  const parsed = parseSubject(doc.subject)
  if (!parsed) return
  const url = await documentLink(ctx, doc)
  const { payload, idempotencyKey } = buildCrmActivityPayload(doc, parsed, event, url)
  const formats = ctx.formats as unknown as FormatsCaller
  try {
    await formats.call('activity@1', 'record', payload, { idempotencyKey })
  } catch {
    // Timeline writes must never fail sending or completing a document.
  }
}
