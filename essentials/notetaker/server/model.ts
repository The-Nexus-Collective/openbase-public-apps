import type { ActionContext } from '@openbase/app-sdk/server'
import type { AppDefinition, FileRef, Language } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { ActionItem, MeetAccess, Mode, NoteReason, NoteStatus, NoteSummary, NoteView, PersonRef, Settings, ShareLimit } from '../shared/notes'

export type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

export type StoredParticipant = {
  id: string | null
  name: string
  kind: 'member' | 'guest' | 'phone'
}

export type NoteRecord = {
  id: string
  version: number
  createdAt: string
  updatedAt: string
  meeting: string
  meetingTitle?: string | null
  session: string
  capture: string
  host: string
  status: NoteStatus
  reason?: NoteReason | null
  startedAt: string
  endedAt?: string | null
  language?: string | null
  summary?: string | null
  decisions?: unknown
  questions?: unknown
  transcript?: FileRef | null
  passages?: FileRef | null
  participants?: unknown
  partial?: boolean | null
  generation: string
  instruction?: string | null
  editedAt?: string | null
  viewers?: string[] | null
  recapSent?: string[] | null
}

export type NoteActionRecord = {
  id: string
  version: number
  createdAt: string
  updatedAt: string
  note: string
  text: string
  ownerId?: string | null
  ownerName?: string | null
  due?: string | null
  done: boolean
  position: number
}

export type SettingsRecord = {
  id: string
  version: number
  scope: 'workspace'
  mode: Mode
  limit: ShareLimit
  instruction?: string | null
  meetAccess?: 'allowed' | 'denied' | null
}

export type CallStateRecord = {
  id: string
  version: number
  meeting: string
  live?: boolean | null
  capturing?: boolean | null
  captureSession?: string | null
  optedOut?: boolean | null
  optOutSession?: string | null
}

export const DEFAULT_SETTINGS: Settings = {
  mode: 'off',
  limit: 'host',
  instruction: '',
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function newToken(): string {
  return crypto.randomUUID()
}

export function uniqueIds(ids: Iterable<string>): string[] {
  return [...new Set(ids)]
}

export function stringList(raw: unknown, maxItems = 100, maxLength = 1_000): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim().slice(0, maxLength)
    if (trimmed) out.push(trimmed)
    if (out.length >= maxItems) break
  }
  return out
}

export function normalizeParticipants(raw: unknown): StoredParticipant[] {
  if (!Array.isArray(raw)) return []
  const out: StoredParticipant[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const p = item as Record<string, unknown>
    const kind = p.kind === 'member' || p.kind === 'guest' || p.kind === 'phone' ? p.kind : null
    if (!kind) continue
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 64) : null
    const name = typeof p.name === 'string' ? p.name.trim().slice(0, 200) : ''
    const key = id ? `${kind}:${id}` : `${kind}:name:${name.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ id, name, kind })
    if (out.length >= 500) break
  }
  return out
}

export function memberParticipantIds(raw: unknown): Set<string> {
  const out = new Set<string>()
  for (const p of normalizeParticipants(raw)) {
    if (p.kind === 'member' && p.id) out.add(p.id)
  }
  return out
}

export function isViewerAllowedByLimit(note: Pick<NoteRecord, 'host' | 'participants'>, viewerId: string, limit: ShareLimit): boolean {
  if (viewerId === note.host) return true
  if (limit === 'host') return false
  if (limit === 'participants') return memberParticipantIds(note.participants).has(viewerId)
  return true
}

export async function readSettings(ctx: Ctx): Promise<{ row: SettingsRecord | null; settings: Settings; access: MeetAccess }> {
  const rows = (await ctx.db.collection('settings').list({ where: { scope: 'workspace' }, limit: 1 })) as unknown as SettingsRecord[]
  const row = rows[0] ?? null
  if (!row) return { row: null, settings: { ...DEFAULT_SETTINGS }, access: 'unknown' }
  const access: MeetAccess = row.meetAccess === 'allowed' || row.meetAccess === 'denied' ? row.meetAccess : 'unknown'
  return {
    row,
    settings: {
      mode: row.mode,
      limit: row.limit,
      instruction: row.instruction ?? '',
    },
    access,
  }
}

export async function callerLanguage(ctx: Ctx): Promise<Language> {
  if (ctx.user.app || !ctx.user.id) return 'en'
  const person = await ctx.people.get(ctx.user.id).catch(() => null)
  return person?.locale ?? 'en'
}

export async function resolvePersonNames(ctx: Ctx, ids: readonly string[]): Promise<Map<string, string>> {
  const list = uniqueIds(ids.filter((id) => Boolean(id)))
  if (!list.length) return new Map()
  const out = new Map<string, string>()
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200)
    const people = await ctx.people.list({ ids: chunk, limit: chunk.length }).catch(() => [])
    for (const p of people) out.set(p.id, p.name)
  }
  return out
}

export function toNoteSummary(row: NoteRecord, viewerId: string | null): NoteSummary {
  return {
    id: row.id,
    meeting: row.meeting,
    meetingTitle: row.meetingTitle ?? '',
    startedAt: row.startedAt,
    endedAt: row.endedAt ?? null,
    status: row.status,
    reason: row.reason ?? null,
    summary: row.summary ?? '',
    isHost: Boolean(viewerId && row.host === viewerId),
  }
}

export async function buildNoteView(ctx: Ctx, row: NoteRecord, viewerId: string | null): Promise<NoteView> {
  const actionRows = (await ctx.db.collection('noteActions').list({
    where: { note: row.id },
    orderBy: { field: 'position', direction: 'asc' },
    limit: 200,
  })) as unknown as NoteActionRecord[]

  const viewerIds = row.viewers ?? []
  const personIds: string[] = [row.host, ...viewerIds]
  for (const a of actionRows) {
    if (a.ownerId) personIds.push(a.ownerId)
  }
  const names = await resolvePersonNames(ctx, personIds)
  const isHost = Boolean(viewerId && row.host === viewerId)

  const actions: ActionItem[] = actionRows.map((a) => ({
    id: a.id,
    text: a.text,
    owner: a.ownerId
      ? { id: a.ownerId, name: names.get(a.ownerId) ?? a.ownerName ?? '' }
      : a.ownerName
        ? { id: null, name: a.ownerName }
        : null,
    due: a.due ?? null,
    done: Boolean(a.done),
    canTick: isHost || Boolean(viewerId && a.ownerId && a.ownerId === viewerId),
  }))

  const host: PersonRef = { id: row.host, name: names.get(row.host) ?? '' }
  const viewers: PersonRef[] = viewerIds.map((id) => ({ id, name: names.get(id) ?? '' }))

  return {
    ...toNoteSummary(row, viewerId),
    session: row.session,
    language: row.language ?? null,
    decisions: stringList(row.decisions),
    questions: stringList(row.questions),
    actions,
    transcript: row.transcript ?? null,
    partial: Boolean(row.partial),
    host,
    viewers,
    editedAt: row.editedAt ?? null,
    canEdit: isHost,
  }
}

export async function getCallState(ctx: Ctx, meeting: string): Promise<CallStateRecord | null> {
  const rows = (await ctx.db.collection('callStates').list({ where: { meeting }, limit: 1 })) as unknown as CallStateRecord[]
  return rows[0] ?? null
}

export async function upsertCallState(
  ctx: Ctx,
  meeting: string,
  patch: Partial<Pick<CallStateRecord, 'live' | 'capturing' | 'captureSession' | 'optedOut' | 'optOutSession'>>,
): Promise<CallStateRecord> {
  const existing = await getCallState(ctx, meeting)
  if (existing) {
    return (await ctx.db.collection('callStates').update(existing.id, patch)) as unknown as CallStateRecord
  }
  try {
    return (await ctx.db.collection('callStates').insert({
      meeting,
      live: patch.live ?? false,
      capturing: patch.capturing ?? false,
      ...(patch.captureSession !== undefined ? { captureSession: patch.captureSession } : {}),
      optedOut: patch.optedOut ?? false,
      ...(patch.optOutSession !== undefined ? { optOutSession: patch.optOutSession } : {}),
    })) as unknown as CallStateRecord
  } catch {
    const again = await getCallState(ctx, meeting)
    if (again) return (await ctx.db.collection('callStates').update(again.id, patch)) as unknown as CallStateRecord
    throw new Error('Failed to upsert call state')
  }
}
