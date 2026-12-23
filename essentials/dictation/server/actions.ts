import { f, type RecordOf } from '@openbase/app-sdk'
import { defineAction, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import {
  DEFAULT_PREFS,
  DICTATION_SCOPES,
  DICTATION_STYLES,
  MAX_CUE_LENGTH,
  MAX_LANGUAGE_LENGTH,
  MAX_POLISH_TEXT_LENGTH,
  MAX_SNIPPETS_PER_SCOPE,
  MAX_SNIPPET_TEXT_LENGTH,
  MAX_SOUNDS_LIKE_LENGTH,
  MAX_WORDS_PER_SCOPE,
  MAX_WORD_LENGTH,
  POLISH_MODEL,
  type DictationPrefs,
  type DictationScope,
  type DictationSession,
  type DictationStyle,
  type PolishResult,
  type SessionSnippet,
  type SessionWord,
} from '../shared/dictation'
import { acceptPolishedText, buildPolishPrompt, POLISH_OUTPUT_SCHEMA, polishMaxTokens } from './prompt'

type Ctx = ActionContext<typeof app.collections>
type WordRecord = RecordOf<typeof app.collections.myWords> | RecordOf<typeof app.collections.teamWords>
type SnippetRecord = RecordOf<typeof app.collections.mySnippets> | RecordOf<typeof app.collections.teamSnippets>

const LANGUAGE_TAG = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/

export function normalizeKey(value: string): string {
  return value.trim().toLowerCase()
}

/** The program matches a spoken cue without case and punctuation, so its key ignores both too. */
export function normalizeCue(value: string): string {
  return value.toLowerCase().replace(/[^\p{Alphabetic}\p{N}]+/gu, ' ').trim()
}

function requireCueKey(cue: string): string {
  const key = normalizeCue(cue)
  if (!key) throw new OpenBaseError(400, 'invalid', 'Cue needs a letter or number', ['cue: invalid'])
  return key
}

function requireNonEmpty(value: string, field: string, label: string, maxLength: number): string {
  const trimmed = value.trim()
  if (!trimmed) throw new OpenBaseError(400, 'invalid', `${label} cannot be empty`, [`${field}: required`])
  if (trimmed.length > maxLength) {
    throw new OpenBaseError(400, 'invalid', `${label} is at most ${maxLength} characters`, [`${field}: at most ${maxLength} characters`])
  }
  return trimmed
}

function optionalTrimmed(value: string | null | undefined, field: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) {
    throw new OpenBaseError(400, 'invalid', `${field} is at most ${maxLength} characters`, [`${field}: at most ${maxLength} characters`])
  }
  return trimmed
}

function optionalId(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  if (!trimmed) throw new OpenBaseError(400, 'invalid', 'Record id cannot be empty', ['id: invalid'])
  return trimmed
}

function optionalLanguage(value: string | null | undefined): string | undefined {
  if (value === undefined || value === null) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (!LANGUAGE_TAG.test(trimmed)) {
    throw new OpenBaseError(400, 'invalid', 'Language must be a language code such as en or de', ['language: invalid'])
  }
  return trimmed
}

function isUniqueConflict(err: unknown): boolean {
  return err instanceof OpenBaseError && err.code === 'conflict' && Boolean(err.issues?.some((i) => i.startsWith('unique:')))
}

async function assertTeamEditor(ctx: Pick<Ctx, 'access'>): Promise<void> {
  const me = await ctx.access.me()
  if (!me.isAdmin && !me.roles.includes('editor')) {
    throw new OpenBaseError(403, 'forbidden', 'Only dictionary editors and workspace admins can change team entries')
  }
}

export function mergeWords(
  teamRows: readonly { word: string; wordKey?: string; soundsLike?: string | null }[],
  myRows: readonly { word: string; wordKey?: string; soundsLike?: string | null }[],
): SessionWord[] {
  const byKey = new Map<string, SessionWord>()
  for (const row of teamRows) {
    byKey.set(row.wordKey || normalizeKey(row.word), { word: row.word, soundsLike: row.soundsLike ?? null })
  }
  for (const row of myRows) {
    byKey.set(row.wordKey || normalizeKey(row.word), { word: row.word, soundsLike: row.soundsLike ?? null })
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, entry]) => entry)
}

export function mergeSnippets(
  teamRows: readonly { cue: string; cueKey?: string; text: string }[],
  myRows: readonly { cue: string; cueKey?: string; text: string }[],
): SessionSnippet[] {
  const byKey = new Map<string, SessionSnippet>()
  for (const row of teamRows) {
    byKey.set(row.cueKey || normalizeCue(row.cue), { cue: row.cue, text: row.text })
  }
  for (const row of myRows) {
    byKey.set(row.cueKey || normalizeCue(row.cue), { cue: row.cue, text: row.text })
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, entry]) => entry)
}

export async function saveWordCore(
  input: { id?: string | null; scope: DictationScope; word: string; soundsLike?: string | null },
  ctx: Pick<Ctx, 'user' | 'db' | 'access'>,
): Promise<WordRecord> {
  const id = optionalId(input.id)
  const word = requireNonEmpty(input.word, 'word', 'Word', MAX_WORD_LENGTH)
  const wordKey = normalizeKey(word)
  const soundsLike = optionalTrimmed(input.soundsLike, 'soundsLike', MAX_SOUNDS_LIKE_LENGTH)
  const col = input.scope === 'mine' ? ctx.db.collection('myWords') : ctx.db.collection('teamWords')

  try {
    if (id) {
      const existing = await col.get(id)
      if (!existing) {
        if (input.scope === 'team') await assertTeamEditor(ctx)
        throw new OpenBaseError(404, 'not_found', 'Word not found')
      }
      if (existing.word === word && existing.wordKey === wordKey && (existing.soundsLike ?? null) === soundsLike) {
        if (input.scope === 'team') await assertTeamEditor(ctx)
        return existing
      }
      return await col.update(existing.id, { word, wordKey, soundsLike }, { expectedVersion: existing.version })
    }

    const count = await col.count()
    if (count >= MAX_WORDS_PER_SCOPE) {
      if (input.scope === 'team') await assertTeamEditor(ctx)
      throw new OpenBaseError(413, 'limit', `At most ${MAX_WORDS_PER_SCOPE} words per scope`, ['word: limit reached'])
    }

    if (input.scope === 'mine') {
      return await ctx.db.collection('myWords').insert({
        person: ctx.user.id,
        word,
        wordKey,
        ...(soundsLike !== null ? { soundsLike } : {}),
      })
    }
    return await ctx.db.collection('teamWords').insert({
      word,
      wordKey,
      ...(soundsLike !== null ? { soundsLike } : {}),
    })
  } catch (err) {
    if (isUniqueConflict(err)) {
      throw new OpenBaseError(409, 'duplicate', 'This word already exists in this scope', ['word: duplicate'])
    }
    throw err
  }
}

export async function saveSnippetCore(
  input: { id?: string | null; scope: DictationScope; cue: string; text: string },
  ctx: Pick<Ctx, 'user' | 'db' | 'access'>,
): Promise<SnippetRecord> {
  const id = optionalId(input.id)
  const cue = requireNonEmpty(input.cue, 'cue', 'Cue', MAX_CUE_LENGTH)
  const cueKey = requireCueKey(cue)
  const text = requireNonEmpty(input.text, 'text', 'Snippet text', MAX_SNIPPET_TEXT_LENGTH)
  const col = input.scope === 'mine' ? ctx.db.collection('mySnippets') : ctx.db.collection('teamSnippets')

  try {
    if (id) {
      const existing = await col.get(id)
      if (!existing) {
        if (input.scope === 'team') await assertTeamEditor(ctx)
        throw new OpenBaseError(404, 'not_found', 'Snippet not found')
      }
      if (existing.cue === cue && existing.cueKey === cueKey && existing.text === text) {
        if (input.scope === 'team') await assertTeamEditor(ctx)
        return existing
      }
      return await col.update(existing.id, { cue, cueKey, text }, { expectedVersion: existing.version })
    }

    const count = await col.count()
    if (count >= MAX_SNIPPETS_PER_SCOPE) {
      if (input.scope === 'team') await assertTeamEditor(ctx)
      throw new OpenBaseError(413, 'limit', `At most ${MAX_SNIPPETS_PER_SCOPE} snippets per scope`, ['cue: limit reached'])
    }

    if (input.scope === 'mine') {
      return await ctx.db.collection('mySnippets').insert({
        person: ctx.user.id,
        cue,
        cueKey,
        text,
      })
    }
    return await ctx.db.collection('teamSnippets').insert({
      cue,
      cueKey,
      text,
    })
  } catch (err) {
    if (isUniqueConflict(err)) {
      throw new OpenBaseError(409, 'duplicate', 'A snippet with this cue already exists in this scope', ['cue: duplicate'])
    }
    throw err
  }
}

export const session = defineAction(
  app,
  {
    title: 'Load dictation session',
    description:
      'Returns the calling person’s merged dictionary words (personal over team), merged snippets (personal over team), dictation preferences with defaults, and locale.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<DictationSession> => {
    const [myWordRows, teamWordRows, mySnippetRows, teamSnippetRows, prefsRows, person] = await Promise.all([
      ctx.db.collection('myWords').list({ limit: MAX_WORDS_PER_SCOPE }),
      ctx.db.collection('teamWords').list({ limit: MAX_WORDS_PER_SCOPE }),
      ctx.db.collection('mySnippets').list({ limit: MAX_SNIPPETS_PER_SCOPE }),
      ctx.db.collection('teamSnippets').list({ limit: MAX_SNIPPETS_PER_SCOPE }),
      ctx.db.collection('prefs').list({ limit: 1 }),
      ctx.people.get(ctx.user.id),
    ])
    const storedPrefs = prefsRows[0]
    return {
      words: mergeWords(teamWordRows, myWordRows),
      snippets: mergeSnippets(teamSnippetRows, mySnippetRows),
      prefs: {
        cleanup: storedPrefs?.cleanup ?? DEFAULT_PREFS.cleanup,
        style: storedPrefs?.style ?? DEFAULT_PREFS.style,
      },
      locale: person?.locale ?? person?.language ?? 'en',
    }
  },
)

export const polish = defineAction(
  app,
  {
    title: 'Clean up dictation',
    description:
      'Cleans up a dictated transcript using the calling person’s style and merged vocabulary via openbase:fast without storing or logging the text.',
    effect: 'read',
    input: {
      text: f.text({ required: true, maxLength: MAX_POLISH_TEXT_LENGTH, description: 'Raw dictated transcript' }),
      language: f.string({ maxLength: MAX_LANGUAGE_LENGTH, description: 'Optional language code hint' }),
    },
  },
  async (input, ctx): Promise<PolishResult> => {
    const raw = requireNonEmpty(input.text, 'text', 'Transcript text', MAX_POLISH_TEXT_LENGTH)
    const language = optionalLanguage(input.language)

    const [myWordRows, teamWordRows, prefsRows] = await Promise.all([
      ctx.db.collection('myWords').list({ limit: MAX_WORDS_PER_SCOPE }),
      ctx.db.collection('teamWords').list({ limit: MAX_WORDS_PER_SCOPE }),
      ctx.db.collection('prefs').list({ limit: 1 }),
    ])

    if (!(prefsRows[0]?.cleanup ?? DEFAULT_PREFS.cleanup)) return { text: raw }

    const style: DictationStyle = prefsRows[0]?.style ?? DEFAULT_PREFS.style
    const words = mergeWords(teamWordRows, myWordRows)
    const built = buildPolishPrompt({ text: raw, style, words, language })

    const answer = await ctx.ai.text({
      model: POLISH_MODEL,
      system: built.system,
      prompt: built.prompt,
      output: { schema: POLISH_OUTPUT_SCHEMA },
      maxTokens: polishMaxTokens(raw.length),
      variant: { reasoning: 'off' },
    })

    const parsed = answer.json as { text?: unknown } | null
    return { text: acceptPolishedText(raw, parsed?.text, words) }
  },
)

export const saveWord = defineAction(
  app,
  {
    title: 'Save word',
    description: 'Adds or updates a word in the calling person’s personal dictionary or the shared team dictionary.',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 60, description: 'Existing word id when updating' }),
      scope: f.enum(DICTATION_SCOPES, { required: true, description: 'mine or team' }),
      word: f.string({ required: true, maxLength: MAX_WORD_LENGTH, description: 'Preferred spelling of the word' }),
      soundsLike: f.string({ maxLength: MAX_SOUNDS_LIKE_LENGTH, description: 'Optional comma-separated misheard spellings' }),
    },
  },
  async (input, ctx): Promise<WordRecord> => saveWordCore(input, ctx),
)

export const removeWord = defineAction(
  app,
  {
    title: 'Remove word',
    description: 'Removes a word from the calling person’s personal dictionary or the shared team dictionary.',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 60, description: 'Word record id to remove' }),
      scope: f.enum(DICTATION_SCOPES, { required: true, description: 'mine or team' }),
    },
  },
  async (input, ctx): Promise<void> => {
    const id = requireNonEmpty(input.id, 'id', 'Record id', 60)
    const col = input.scope === 'mine' ? ctx.db.collection('myWords') : ctx.db.collection('teamWords')
    const deleted = await col.delete(id)
    if (!deleted) {
      if (input.scope === 'team') await assertTeamEditor(ctx)
      throw new OpenBaseError(404, 'not_found', 'Word not found')
    }
  },
)

export const saveSnippet = defineAction(
  app,
  {
    title: 'Save snippet',
    description: 'Adds or updates a text snippet in the calling person’s personal list or the shared team list.',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 60, description: 'Existing snippet id when updating' }),
      scope: f.enum(DICTATION_SCOPES, { required: true, description: 'mine or team' }),
      cue: f.string({ required: true, maxLength: MAX_CUE_LENGTH, description: 'Spoken trigger cue' }),
      text: f.text({ required: true, maxLength: MAX_SNIPPET_TEXT_LENGTH, description: 'Expanded snippet text' }),
    },
  },
  async (input, ctx): Promise<SnippetRecord> => saveSnippetCore(input, ctx),
)

export const removeSnippet = defineAction(
  app,
  {
    title: 'Remove snippet',
    description: 'Removes a text snippet from the calling person’s personal list or the shared team list.',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 60, description: 'Snippet record id to remove' }),
      scope: f.enum(DICTATION_SCOPES, { required: true, description: 'mine or team' }),
    },
  },
  async (input, ctx): Promise<void> => {
    const id = requireNonEmpty(input.id, 'id', 'Record id', 60)
    const col = input.scope === 'mine' ? ctx.db.collection('mySnippets') : ctx.db.collection('teamSnippets')
    const deleted = await col.delete(id)
    if (!deleted) {
      if (input.scope === 'team') await assertTeamEditor(ctx)
      throw new OpenBaseError(404, 'not_found', 'Snippet not found')
    }
  },
)

export const savePrefs = defineAction(
  app,
  {
    title: 'Save preferences',
    description: 'Creates or updates the calling person’s dictation preferences, keeping a single record per person.',
    effect: 'write',
    input: {
      cleanup: f.boolean({ description: 'Whether clean-up is enabled' }),
      style: f.enum(DICTATION_STYLES, { description: 'Clean-up style: light, tidy or formal' }),
    },
  },
  async (input, ctx): Promise<DictationPrefs> => {
    const col = ctx.db.collection('prefs')
    const writeOnce = async (): Promise<DictationPrefs> => {
      const [existing] = await col.list({ limit: 1 })
      const next: DictationPrefs = {
        cleanup: input.cleanup ?? existing?.cleanup ?? DEFAULT_PREFS.cleanup,
        style: input.style ?? existing?.style ?? DEFAULT_PREFS.style,
      }
      if (!existing) {
        const created = await col.insert({ person: ctx.user.id, cleanup: next.cleanup, style: next.style })
        return { cleanup: created.cleanup, style: created.style }
      }
      if (existing.cleanup === next.cleanup && existing.style === next.style) {
        return { cleanup: existing.cleanup, style: existing.style }
      }
      const updated = await col.update(
        existing.id,
        { cleanup: next.cleanup, style: next.style },
        { expectedVersion: existing.version },
      )
      return { cleanup: updated.cleanup, style: updated.style }
    }

    // Two devices saving simultaneously can race on the first insert or on version;
    // unique(['person']) and expectedVersion serialize them so a retry converges cleanly.
    try {
      return await writeOnce()
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
      try {
        return await writeOnce()
      } catch (err2) {
        if (!(err2 instanceof OpenBaseError && err2.code === 'conflict')) throw err2
        return await writeOnce()
      }
    }
  },
)

export const dictationActions = {
  session,
  polish,
  saveWord,
  removeWord,
  saveSnippet,
  removeSnippet,
  savePrefs,
}
