import type { RecordOf } from '@openbase/app-sdk'
import { OpenBaseError, type ActionContext, type FormatsClient } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import type { creators, ideas, jobs, posts, runs, settings, topics } from '../openbase.app'
import { DEFAULT_RETENTION_DAYS, type Provider, type Refusal } from '../shared/trends'

export type Ctx = ActionContext<(typeof app)['collections']>
export type Topic = RecordOf<typeof topics>
export type Creator = RecordOf<typeof creators>
export type Post = RecordOf<typeof posts>
export type Run = RecordOf<typeof runs>
export type Job = RecordOf<typeof jobs>
export type Idea = RecordOf<typeof ideas>
export type Settings = RecordOf<typeof settings>

const REFUSED: Record<Refusal, [number, string]> = {
  key_missing: [400, 'Paste the key or token first.'],
  topic_not_found: [404, 'No such topic'],
  post_not_found: [404, 'No such post'],
  creator_not_found: [404, 'No such creator'],
  idea_not_found: [404, 'No such idea'],
  topic_paused: [400, 'The topic is paused; resume it first.'],
  run_not_started: [409, 'The run could not be started; try again.'],
  not_a_post_address: [400, 'This is not the address of a YouTube, Instagram or TikTok post.'],
  not_approved: [400, 'Only an approved revision can be handed over; approve the idea first.'],
  idea_changed: [409, 'The idea changed since it was opened; look at the new revision first.'],
  people_only: [403, 'Only a person approves and hands over ideas, not an agent acting for them. Agents may read, edit and dismiss ideas.'],
  no_draft: [502, 'The post app answered without a draft.'],
  strategists_only: [403, 'Only strategists and workspace admins change topics, sources and the watch list.'],
  reviewers_only: [403, 'Only reviewers and workspace admins approve, edit, dismiss and hand over ideas.'],
  admins_only: [403, 'Only workspace admins save source keys and their limits.'],
  nothing_to_save: [400, 'Nothing to save.'],
  spend_busy: [409, 'The spend counter is busy; the step tries again.'],
}

/** One of the app's own refusals: its code is what the screens put into words. */
export function refuse(code: Refusal): OpenBaseError {
  const [status, message] = REFUSED[code]
  return new OpenBaseError(status, code, message)
}

export const YOUTUBE_ORIGIN = 'https://www.googleapis.com'
export const APIFY_ORIGIN = 'https://api.apify.com'
export const ORIGIN_OF: Record<Provider, string> = { youtube: YOUTUBE_ORIGIN, apify: APIFY_ORIGIN }
export const PURPOSE_OF: Record<Provider, string> = {
  youtube: 'Searches YouTube for short videos about the workspace\'s topics and measures their views with the workspace\'s own YouTube Data API key.',
  apify: 'Starts Apify actors with the workspace\'s own token to find and measure public Instagram Reels and TikTok videos about the workspace\'s topics.',
}

export type OriginStatus = 'approved' | 'pending' | 'rejected' | 'missing'

export function isConflict(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'conflict'
}

export function codeOf(err: unknown): string {
  return err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : ''
}

async function hasRole(ctx: Ctx, role: 'strategist' | 'reviewer'): Promise<boolean> {
  if (ctx.user.role === 'admin') return true
  const me = await ctx.access.me().catch(() => null)
  return !!me && (me.isAdmin || me.roles.includes(role))
}

export async function requireStrategist(ctx: Ctx): Promise<void> {
  if (!(await hasRole(ctx, 'strategist'))) throw refuse('strategists_only')
}

export async function requireReviewer(ctx: Ctx): Promise<void> {
  if (!(await hasRole(ctx, 'reviewer'))) throw refuse('reviewers_only')
}

/** Approving and handing over is a person's own decision; an agent connected for them may not take it. */
export function requirePerson(ctx: Ctx): void {
  if (ctx.user.agent) throw refuse('people_only')
}

export function requireAdmin(ctx: Ctx): void {
  if (ctx.user.role !== 'admin') throw refuse('admins_only')
}

export async function loadSettings(ctx: Ctx): Promise<Settings | null> {
  const [row] = await ctx.db.collection('settings').list({ where: { scope: 'workspace' }, limit: 1 })
  return row ?? null
}

export function retentionDays(s: Settings | null): number {
  return s?.retentionDays ?? DEFAULT_RETENTION_DAYS
}

export async function originStatuses(ctx: Ctx): Promise<Record<Provider, OriginStatus>> {
  const list = await ctx.http.origins.list().catch(() => [])
  const status = (origin: string): OriginStatus => (list.find((o) => o.origin === origin)?.status as OriginStatus | undefined) ?? 'missing'
  return { youtube: status(YOUTUBE_ORIGIN), apify: status(APIFY_ORIGIN) }
}

export type ProviderAccess = { key: string; monthlyUsd: number | null; dailyUnits: number | null }

/** The key and limits of a provider, only once an admin approved its origin. Readable by admins and the app. */
export async function providerAccess(ctx: Ctx, provider: Provider): Promise<ProviderAccess | null> {
  const [row] = await ctx.db.collection('providers').list({ where: { provider }, limit: 1 }).catch(() => [])
  if (!row?.key) return null
  if ((await originStatuses(ctx))[provider] !== 'approved') return null
  return { key: row.key, monthlyUsd: row.monthlyUsd ?? null, dailyUnits: row.dailyUnits ?? null }
}

// The SDK types only the platform's own formats; the contracts this app asks for are read through this view.
type ContractCall = { status: 'ok'; result: Record<string, unknown> } | { status: 'none' }
export type ContractItem = { ref: string; format: string; state: string | null } & Record<string, unknown>
type Contracts = {
  get(ref: string): Promise<ContractItem | null>
  list(format: string, query?: { limit?: number }): Promise<{ items: ContractItem[]; next: string | null }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<ContractCall>
}

export function contracts(formats: FormatsClient): Contracts {
  return formats as unknown as Contracts
}

export function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function numberOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

export function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** People told about new ideas: assigned reviewers and the workspace admins, who hold the role by default. */
export async function reviewersOf(ctx: Ctx): Promise<string[]> {
  const [assigned, people] = await Promise.all([ctx.access.members('reviewer').catch(() => []), ctx.people.list({ limit: 200 }).catch(() => [])])
  return [...new Set([...assigned.map((r) => r.userId), ...people.filter((p) => p.role === 'admin').map((p) => p.id)])]
}
