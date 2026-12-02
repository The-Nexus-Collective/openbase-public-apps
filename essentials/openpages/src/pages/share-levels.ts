export const SHARE_LEVELS = ['full', 'edit', 'content', 'create', 'comment', 'view'] as const
export const DATABASE_LEVELS: readonly ShareLevel[] = ['content', 'create']
export type ShareLevel = (typeof SHARE_LEVELS)[number]

export type ShareLists = {
  editors: string[]
  editorTeams: string[]
  contributors: string[]
  contributorTeams: string[]
  rowEditors: string[]
  rowEditorTeams: string[]
  adders: string[]
  adderTeams: string[]
  commenters: string[]
  commenterTeams: string[]
  viewers: string[]
  viewerTeams: string[]
}

export type Grant = { id: string; team: boolean; level: ShareLevel }

const PEOPLE = { full: 'editors', edit: 'contributors', content: 'rowEditors', create: 'adders', comment: 'commenters', view: 'viewers' } as const
const TEAMS = { full: 'editorTeams', edit: 'contributorTeams', content: 'rowEditorTeams', create: 'adderTeams', comment: 'commenterTeams', view: 'viewerTeams' } as const

const fieldOf = (level: ShareLevel, team: boolean): keyof ShareLists => (team ? TEAMS : PEOPLE)[level]

export function grantsOf(lists: ShareLists): Grant[] {
  const seen = new Set<string>()
  const out: Grant[] = []
  for (const team of [false, true]) {
    for (const level of SHARE_LEVELS) {
      for (const id of lists[fieldOf(level, team)]) {
        const key = `${team ? 't' : 'p'}:${id}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ id, team, level })
      }
    }
  }
  return out
}

export function withLevel<T extends ShareLists>(lists: T, id: string, team: boolean, level: ShareLevel | null): T {
  const next = { ...lists }
  for (const each of SHARE_LEVELS) {
    const field = fieldOf(each, team)
    next[field] = lists[field].filter((x) => x !== id) as T[typeof field]
  }
  if (level) {
    const field = fieldOf(level, team)
    next[field] = [...next[field], id] as T[typeof field]
  }
  return next
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

export function emailsOf(text: string): string[] | null {
  const parts = text.split(/[,;\s]+/).map((p) => p.trim()).filter(Boolean)
  return parts.length && parts.every((p) => EMAIL.test(p)) ? [...new Set(parts)] : null
}
