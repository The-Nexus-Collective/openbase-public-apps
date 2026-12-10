import type { Ctx } from './model'

export type Line = { label: string; value: string; confidential?: boolean }

export type Step = { mode: 'all' | 'any'; sources: ({ type: 'manager' } | { type: 'person'; person: string })[] }
type Called<T> = { status: 'ok'; result: T } | { status: 'none' }

/** `ctx.formats` for approval@1, which the SDK does not type: HR Core asks it as its manifest says. */
type Approvals = {
  call(format: 'approval@1', action: 'request', input: { subject: string; requestedBy: string | null; kind: string; target: string; title: string; summary: Line[]; attributes?: Record<string, number | string>; observers?: string[]; fallback?: Step[] }, options: { idempotencyKey: string }): Promise<Called<{ id: string; state: string }>>
  call(format: 'approval@1', action: 'withdraw', input: { approval: string }, options: { idempotencyKey: string }): Promise<Called<{ id: string; state: string }>>
  call(format: 'approval@1', action: 'describe', input: { kinds: unknown[]; attributes?: unknown[]; values?: unknown[] }): Promise<Called<{ kinds: number }>>
  get(ref: string): Promise<Record<string, unknown> | null>
}
export const approvals = (ctx: Ctx): Approvals => ctx.formats as unknown as Approvals
