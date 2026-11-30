import { OpenBaseError, type AccessClient, type ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'

export type Ctx = ActionContext<(typeof app)['collections']>

type RawFormatsBridge = {
  call: (format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }) => Promise<{ status: string; result?: unknown }>
  list: (format: string, query?: { limit?: number }) => Promise<{ items: Record<string, unknown>[] }>
}

export async function callContract<T = Record<string, unknown>>(
  formats: unknown,
  contract: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const res = await (formats as RawFormatsBridge).call(contract, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

export async function listContract(formats: unknown, contract: string): Promise<Record<string, unknown>[]> {
  const res = await (formats as RawFormatsBridge).list(contract, { limit: 100 }).catch(() => ({ items: [] }))
  return res.items ?? []
}

export async function requireEditorOrAdmin(userRole: string, access: AccessClient, hasCallingApp: boolean): Promise<void> {
  if (hasCallingApp || userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('editor')) return
  throw new OpenBaseError(403, 'forbidden', 'Only SEO & Authority Editors or workspace admins can do this.')
}

export function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can change the brand, the search data account and app permissions.')
  }
}

export function safeJsonParse<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return fallback
  }
}
