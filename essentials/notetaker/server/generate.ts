import { OpenBaseError } from '@openbase/app-sdk/server'
import type { MeetingTranscriptPassage, MeetingTranscriptPassages } from '@openbase/app-sdk'
import { NOTES_MODEL } from '../openbase.app'
import { deliverNoteReady } from './notify'
import {
  ISO_DATE_RE,
  newToken,
  normalizeParticipants,
  readSettings,
  stringList,
  type Ctx,
  type NoteActionRecord,
  type NoteRecord,
  type StoredParticipant,
} from './model'

const MAX_TRANSCRIPT_CHARS = 200_000

export const NOTES_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    language: { type: 'string', description: 'BCP 47 language tag of the language spoken in the meeting' },
    summary: { type: 'string', description: 'Concise summary of the meeting' },
    decisions: { type: 'array', items: { type: 'string' }, description: 'Decisions reached in the meeting' },
    questions: { type: 'array', items: { type: 'string' }, description: 'Open questions left unresolved' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Concrete action item' },
          owner: { type: ['string', 'null'], description: 'Speaker name who took responsibility, or null' },
          due: { type: ['string', 'null'], description: 'Due date YYYY-MM-DD when explicitly stated, or null' },
        },
        required: ['text', 'owner', 'due'],
        additionalProperties: false,
      },
    },
  },
  required: ['language', 'summary', 'decisions', 'questions', 'actions'],
  additionalProperties: false,
}

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `[${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}]`
}

/** Builds `[HH:MM:SS] Name: text` lines from speaker-labelled passages, labelling media speakers from their name. */
export function buildTranscriptText(passages: readonly MeetingTranscriptPassage[]): string {
  const lines: string[] = []
  for (const p of passages) {
    const text = p.text.trim()
    if (!text) continue
    const speakerName = p.speaker.name.trim() || (p.speaker.kind === 'media' ? 'Media' : p.speaker.identity.trim() || 'Speaker')
    lines.push(`${formatTimestamp(p.start)} ${speakerName}: ${text}`)
  }
  return lines.join('\n')
}

export type ParsedAiNotes = {
  language: string | null
  summary: string
  decisions: string[]
  questions: string[]
  actions: { text: string; owner: string | null; due: string | null }[]
}

export function parseAiNotes(raw: unknown): ParsedAiNotes {
  if (!raw || typeof raw !== 'object') {
    return { language: null, summary: '', decisions: [], questions: [], actions: [] }
  }
  const obj = raw as Record<string, unknown>
  const languageRaw = typeof obj.language === 'string' ? obj.language.trim().slice(0, 35) : ''
  const language = languageRaw || null
  const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 20_000) : ''
  const decisions = stringList(obj.decisions, 100, 1_000)
  const questions = stringList(obj.questions, 100, 1_000)
  const actions: ParsedAiNotes['actions'] = []
  if (Array.isArray(obj.actions)) {
    for (const item of obj.actions) {
      if (!item || typeof item !== 'object') continue
      const a = item as Record<string, unknown>
      const text = typeof a.text === 'string' ? a.text.trim().slice(0, 1_000) : ''
      if (!text) continue
      const ownerRaw = typeof a.owner === 'string' ? a.owner.trim().slice(0, 200) : ''
      const dueRaw = typeof a.due === 'string' ? a.due.trim() : ''
      actions.push({
        text,
        owner: ownerRaw || null,
        due: ISO_DATE_RE.test(dueRaw) ? dueRaw : null,
      })
      if (actions.length >= 200) break
    }
  }
  return { language, summary, decisions, questions, actions }
}

/**
 * Maps an AI-extracted speaker name to a workspace member participant when it matches unambiguously;
 * guests and unmatched names keep the name with `ownerId: null`.
 */
export function matchOwnerToParticipant(
  ownerName: string | null,
  participants: readonly StoredParticipant[],
): { ownerId: string | null; ownerName: string | null } {
  const clean = ownerName?.trim() ?? ''
  if (!clean) return { ownerId: null, ownerName: null }
  const needle = clean.toLowerCase()
  const members = participants.filter((p) => p.kind === 'member' && Boolean(p.id) && Boolean(p.name.trim()))

  // A name that also fits a guest, or more than one member, names nobody for sure: keep it as text and notify no one.
  const named = participants.filter((p) => Boolean(p.name.trim()))
  const exactAll = named.filter((p) => p.name.trim().toLowerCase() === needle)
  const exact = members.filter((p) => p.name.trim().toLowerCase() === needle)
  if (exact.length === 1 && exactAll.length === 1) {
    return { ownerId: exact[0]!.id, ownerName: exact[0]!.name.trim() }
  }

  const firstAll = named.filter((p) => p.name.trim().toLowerCase().split(/\s+/)[0] === needle)
  const firstNameMatches = members.filter((p) => p.name.trim().toLowerCase().split(/\s+/)[0] === needle)
  if (!exactAll.length && firstNameMatches.length === 1 && firstAll.length === 1) {
    return { ownerId: firstNameMatches[0]!.id, ownerName: firstNameMatches[0]!.name.trim() }
  }

  return { ownerId: null, ownerName: clean }
}

function buildSystemPrompt(adminInstruction: string, regenerateInstruction: string): string {
  const parts = [
    'You write structured meeting notes from a speaker-labelled transcript.',
    'Follow these principles strictly:',
    '- Write every field (summary, decisions, open questions, and action items) in the language spoken in the meeting, and report that language as a BCP 47 tag in `language`.',
    '- Use only what was actually said in the transcript. Never invent facts, decisions, commitments, or attendees.',
    '- Assign an action item `owner` only when a specific person clearly took responsibility for it, using their name from the transcript; otherwise set `owner` to null.',
    '- Set a `due` date (`YYYY-MM-DD`) only when a concrete date or timeframe anchored to the meeting date was explicitly stated; otherwise set `due` to null.',
    '- Leave `decisions`, `questions`, or `actions` empty if none occurred.',
  ]
  if (adminInstruction.trim()) {
    parts.push('', 'Workspace instruction:', adminInstruction.trim())
  }
  if (regenerateInstruction.trim()) {
    parts.push('', 'Additional instruction for this version:', regenerateInstruction.trim())
  }
  return parts.join('\n')
}

async function readStoredTranscript(ctx: Ctx, note: NoteRecord): Promise<string> {
  if (note.transcript?.id) {
    const { text } = await ctx.files.readText(note.transcript.id)
    return text
  }
  if (note.passages?.id) {
    const { text } = await ctx.files.readText(note.passages.id)
    const parsed = JSON.parse(text) as Partial<MeetingTranscriptPassages>
    if (Array.isArray(parsed.passages)) return buildTranscriptText(parsed.passages)
  }
  return ''
}

export async function generateNotes(
  ctx: Ctx,
  noteId: string,
  options: { expectedGeneration?: string } = {},
): Promise<'written' | 'dropped' | 'skipped' | 'failed'> {
  const existing = (await ctx.db.collection('notes').get(noteId)) as unknown as NoteRecord | null
  if (!existing) return 'dropped'

  let token: string
  let claimed: NoteRecord
  if (options.expectedGeneration) {
    if (existing.generation !== options.expectedGeneration) return 'dropped'
    token = options.expectedGeneration
    claimed = existing
  } else {
    token = newToken()
    try {
      claimed = (await ctx.db.collection('notes').update(
        existing.id,
        { status: 'writing', reason: null, generation: token },
        { expectedVersion: existing.version },
      )) as unknown as NoteRecord
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'conflict') return 'dropped'
      throw err
    }
  }

  let transcriptText = ''
  try {
    transcriptText = await readStoredTranscript(ctx, claimed)
  } catch {
    const fresh = (await ctx.db.collection('notes').get(claimed.id)) as unknown as NoteRecord | null
    if (!fresh || fresh.generation !== token) return 'dropped'
    await ctx.db.collection('notes').update(fresh.id, { status: 'failed', reason: 'error' }, { expectedVersion: fresh.version }).catch(() => null)
    return 'failed'
  }

  const participants = normalizeParticipants(claimed.participants)
  const { settings } = await readSettings(ctx)

  let parsed: ParsedAiNotes
  if (!transcriptText.trim()) {
    parsed = { language: null, summary: '', decisions: [], questions: [], actions: [] }
  } else {
    const participantLine = participants.map((p) => p.name).filter(Boolean).join(', ')
    const promptLines = [
      `Meeting title: ${claimed.meetingTitle || 'Untitled meeting'}`,
      `Meeting date: ${claimed.startedAt.slice(0, 10)}`,
      ...(participantLine ? [`Participants: ${participantLine}`] : []),
      '',
      'Transcript:',
      transcriptText.slice(0, MAX_TRANSCRIPT_CHARS),
    ]
    try {
      const res = await ctx.ai.text({
        model: NOTES_MODEL,
        system: buildSystemPrompt(settings.instruction, claimed.instruction ?? ''),
        prompt: promptLines.join('\n'),
        output: { schema: NOTES_OUTPUT_SCHEMA },
      })
      parsed = parseAiNotes(res.json)
    } catch (err) {
      const fresh = (await ctx.db.collection('notes').get(claimed.id)) as unknown as NoteRecord | null
      if (!fresh || fresh.generation !== token) return 'dropped'
      const isBudget = err instanceof OpenBaseError && err.code === 'limit'
      await ctx.db
        .collection('notes')
        .update(
          fresh.id,
          isBudget ? { status: 'skipped', reason: 'budget' } : { status: 'failed', reason: 'error' },
          { expectedVersion: fresh.version },
        )
        .catch(() => null)
      return isBudget ? 'skipped' : 'failed'
    }
  }

  // Re-read before writing so any concurrent edit or newer regenerate drops this stale result.
  const fresh = (await ctx.db.collection('notes').get(claimed.id)) as unknown as NoteRecord | null
  if (!fresh || fresh.generation !== token) return 'dropped'

  const previousActions = (await ctx.db.collection('noteActions').list({
    where: { note: fresh.id },
    limit: 200,
  })) as unknown as NoteActionRecord[]

  const doneByText = new Map<string, boolean>()
  for (const prev of previousActions) {
    const key = prev.text.trim().toLowerCase()
    if (prev.done) doneByText.set(key, true)
  }

  // Items are replaced while the note still reads `writing`, when the host cannot edit it; only then does it turn `ready`.
  for (const prev of previousActions) {
    await ctx.db.collection('noteActions').delete(prev.id)
  }

  const savedActions: NoteActionRecord[] = []
  for (let i = 0; i < parsed.actions.length; i++) {
    const item = parsed.actions[i]!
    const mapped = matchOwnerToParticipant(item.owner, participants)
    const done = doneByText.get(item.text.trim().toLowerCase()) ?? false
    const inserted = (await ctx.db.collection('noteActions').insert({
      note: fresh.id,
      text: item.text,
      ...(mapped.ownerId ? { ownerId: mapped.ownerId } : {}),
      ...(mapped.ownerName ? { ownerName: mapped.ownerName } : {}),
      ...(item.due ? { due: item.due } : {}),
      done,
      position: i,
    })) as unknown as NoteActionRecord
    savedActions.push(inserted)
  }

  let savedNote: NoteRecord | null = null
  let current: NoteRecord = fresh
  // A share or a tick changes the version but not the token: try again; a new token means an edit or regenerate won.
  for (let tries = 0; tries < 3 && !savedNote; tries++) {
    try {
      savedNote = (await ctx.db.collection('notes').update(
        current.id,
        { status: 'ready', reason: null, language: parsed.language, summary: parsed.summary, decisions: parsed.decisions, questions: parsed.questions },
        { expectedVersion: current.version },
      )) as unknown as NoteRecord
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
      const again = (await ctx.db.collection('notes').get(current.id)) as unknown as NoteRecord | null
      if (!again || again.generation !== token) return 'dropped'
      current = again
    }
  }
  if (!savedNote) return 'dropped'

  await deliverNoteReady(ctx, savedNote, savedActions)
  return 'written'
}
