import type { Platform } from '../shared/trends'

export type TopicDraft = {
  name: string
  language: string
  keywords: string
  hashtags: string
  mustMatch: string
  exclude: string
  platforms: Platform[]
  ideasPerRun: string
  active: boolean
  market: string
  purpose: string
  website: string
  audience: string
  tone: string
  avoid: string
}

/**
 * What the topic form sends to `saveTopic`. A blank optional field is sent as `null`: an empty
 * address is not a valid website, and `null` clears a value that was saved before.
 */
export function topicPayload(draft: TopicDraft, id: string | null): Record<string, unknown> {
  const { active, ideasPerRun, market, website, ...rest } = draft
  const orNull = (v: string) => (v.trim() ? v.trim() : null)
  return {
    ...(id ? { id } : {}),
    ...rest,
    market: orNull(market),
    website: orNull(website),
    ideasPerRun: Math.max(0, Math.min(10, Math.round(Number(ideasPerRun) || 0))),
    state: active ? 'active' : 'paused',
  }
}
