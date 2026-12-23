export const DICTATION_STYLES = ['light', 'tidy', 'formal'] as const
export type DictationStyle = (typeof DICTATION_STYLES)[number]

export const DICTATION_SCOPES = ['mine', 'team'] as const
export type DictationScope = (typeof DICTATION_SCOPES)[number]

export const POLISH_MODEL = 'openbase:fast' as const

export const MAX_WORDS_PER_SCOPE = 500
export const MAX_SNIPPETS_PER_SCOPE = 200
export const MAX_WORD_LENGTH = 80
export const MAX_SOUNDS_LIKE_LENGTH = 200
export const MAX_CUE_LENGTH = 80
export const MAX_SNIPPET_TEXT_LENGTH = 4_000
export const MAX_POLISH_TEXT_LENGTH = 20_000
export const MAX_LANGUAGE_LENGTH = 20

export type DictationPrefs = {
  cleanup: boolean
  style: DictationStyle
}

export const DEFAULT_PREFS: DictationPrefs = {
  cleanup: true,
  style: 'tidy',
}

export type SessionWord = {
  word: string
  soundsLike: string | null
}

export type SessionSnippet = {
  cue: string
  text: string
}

export type DictationSession = {
  words: SessionWord[]
  snippets: SessionSnippet[]
  prefs: DictationPrefs
  locale: string
}

export type PolishResult = {
  text: string
}
