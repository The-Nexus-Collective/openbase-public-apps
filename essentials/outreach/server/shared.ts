import { OpenBaseError, type AccessClient, type ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'

export type AppCollections = typeof app.collections
export type Ctx = ActionContext<AppCollections>

export async function requireOperatorOrAdmin(role: string, access: AccessClient): Promise<void> {
  if (role === 'admin') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('operator')) return
  throw new OpenBaseError(403, 'forbidden', 'Only an outreach operator or workspace admin may perform this action.')
}

export function requireAdmin(ctx: Ctx, what: string): void {
  if (ctx.user.role !== 'admin') throw new OpenBaseError(403, 'forbidden', `Only a workspace admin may ${what}.`)
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

export function safeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_:./-]/g, '_').slice(0, 180)
}

export function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]!
    .split(':')[0]!
}

export function safeJsonParse<T>(raw: string): T | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return null
  }
}

export function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 280)
}

// The generated contract types only cover what this app declared at build time;
// the bridge reads results as plain records and every caller narrows them.
type RawFormatsBridge = {
  call: (format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }) => Promise<{ status: string; result?: unknown }>
  changes: (format: string, options?: { cursor?: string; limit?: number }) => Promise<{ items: Record<string, unknown>[]; cursor: string; more: boolean }>
  list: (format: string, query?: { limit?: number; cursor?: string; where?: Record<string, unknown> }) => Promise<{ items: Record<string, unknown>[]; next: string | null }>
  get: (ref: string) => Promise<Record<string, unknown> | null>
}

const bridge = (ctx: Ctx): RawFormatsBridge => ctx.formats as unknown as RawFormatsBridge

/** `null` when no app of the workspace holds the format (or the optional action). */
export async function callContract<T>(
  ctx: Ctx,
  format: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const res = await bridge(ctx).call(format, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

export async function readRecord(ctx: Ctx, ref: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (!ref) return null
  return bridge(ctx).get(ref).catch(() => null)
}

export async function readChanges(
  ctx: Ctx,
  format: string,
  options: { cursor?: string; limit?: number },
): Promise<{ items: Record<string, unknown>[]; cursor: string; more: boolean } | null> {
  return bridge(ctx).changes(format, options).catch(() => null)
}

export async function listRecords(
  ctx: Ctx,
  format: string,
  query: { limit?: number; cursor?: string; where?: Record<string, unknown> },
): Promise<{ items: Record<string, unknown>[]; next: string | null }> {
  return bridge(ctx).list(format, query).catch(() => ({ items: [], next: null }))
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : '')
