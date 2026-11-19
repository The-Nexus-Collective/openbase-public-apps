import type { Category } from './project'

export type JiraUser = { accountId: string; displayName?: string; emailAddress?: string }
export type AdfNode = { type: string; text?: string; content?: AdfNode[]; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[] }
export type JiraIssue = {
  id: string
  key: string
  fields: {
    summary?: string
    description?: AdfNode | null
    status?: { name: string; statusCategory?: { key: string } }
    priority?: { name: string } | null
    assignee?: JiraUser | null
    creator?: JiraUser | null
    reporter?: JiraUser | null
    labels?: string[]
    duedate?: string | null
    parent?: { id: string; key: string; fields?: { summary?: string; issuetype?: { name: string; subtask?: boolean; hierarchyLevel?: number } } } | null
    issuetype?: { name: string; subtask?: boolean; hierarchyLevel?: number }
    created: string
    updated?: string
    comment?: { comments?: JiraComment[]; total?: number }
    attachment?: JiraAttachment[]
    [custom: string]: unknown
  }
}
export type JiraComment = { id: string; author?: JiraUser | null; body?: AdfNode | null; created: string; updated?: string }
export type JiraAttachment = { id: string; filename: string; content: string; size?: number }

export const SITE = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/
export const MEDIA_ORIGIN = 'https://api.media.atlassian.com'
export const ISSUE_FIELDS = ['summary', 'description', 'status', 'priority', 'assignee', 'creator', 'reporter', 'labels', 'duedate', 'parent', 'issuetype', 'created', 'updated', 'resolutiondate', 'comment', 'attachment']

export function siteOf(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, '').toLowerCase()
  const site = /^https?:\/\//.test(trimmed) ? trimmed.replace(/^http:/, 'https:') : `https://${trimmed}`
  return SITE.test(site) ? site : null
}

export function categoryOf(status: { name: string; statusCategory?: { key: string } } | undefined): Category {
  const name = (status?.name ?? '').toLowerCase()
  const key = status?.statusCategory?.key
  if (key === 'done') return /cancel|won.?t|reject|duplicate|declin|obsolete|invalid/.test(name) ? 'cancelled' : 'done'
  if (key === 'indeterminate') return 'started'
  return /backlog/.test(name) ? 'backlog' : 'todo'
}

export function priorityOf(name: string | undefined): number {
  switch ((name ?? '').toLowerCase()) {
    case 'highest':
    case 'blocker':
    case 'critical':
      return 4
    case 'high':
    case 'major':
      return 3
    case 'medium':
      return 2
    case 'low':
    case 'lowest':
    case 'minor':
    case 'trivial':
      return 1
    default:
      return 0
  }
}

export function numberOf(key: string): string | null {
  const m = /-(\d{1,9})$/.exec(key)
  return m && Number(m[1]) > 0 ? String(Number(m[1])) : null
}

export async function stableId(...parts: string[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\u0000')))).slice(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function inline(nodes: AdfNode[] | undefined, people: (accountId: string) => string | null): string {
  return (nodes ?? [])
    .map((n) => {
      if (n.type === 'text') {
        const whole = n.text ?? ''
        const lead = /^\s*/.exec(whole)![0]
        const tail = whole.length > lead.length ? /\s*$/.exec(whole)![0] : ''
        let t = whole.slice(lead.length, whole.length - tail.length)
        if (!t) return whole
        for (const m of n.marks ?? []) {
          if (m.type === 'strong') t = `**${t}**`
          else if (m.type === 'em') t = `_${t}_`
          else if (m.type === 'code') t = `\`${t}\``
          else if (m.type === 'strike') t = `~~${t}~~`
          else if (m.type === 'link' && typeof m.attrs?.href === 'string') t = `[${t}](${m.attrs.href})`
        }
        return `${lead}${t}${tail}`
      }
      if (n.type === 'hardBreak') return '\n'
      if (n.type === 'mention') {
        const id = typeof n.attrs?.id === 'string' ? n.attrs.id : ''
        const name = String(n.attrs?.text ?? '').replace(/^@/, '')
        const person = people(id)
        return person ? `@[${name}](person:${person})` : `@${name}`
      }
      if (n.type === 'emoji') return String(n.attrs?.text ?? n.attrs?.shortName ?? '')
      if (n.type === 'inlineCard') return String(n.attrs?.url ?? '')
      return inline(n.content, people)
    })
    .join('')
}

function block(n: AdfNode, people: (accountId: string) => string | null, depth: number): string {
  const indent = '  '.repeat(depth)
  switch (n.type) {
    case 'paragraph':
      return inline(n.content, people)
    case 'heading':
      return `${'#'.repeat(Math.min(6, Number(n.attrs?.level ?? 1)))} ${inline(n.content, people)}`
    case 'bulletList':
    case 'orderedList':
      return (n.content ?? [])
        .map((item, i) => {
          const [first, ...rest] = (item.content ?? []).map((c) => block(c, people, depth + 1))
          return `${indent}${n.type === 'bulletList' ? '-' : `${i + 1}.`} ${(first ?? '').trimStart()}${rest.length ? `\n${rest.join('\n')}` : ''}`
        })
        .join('\n')
    case 'codeBlock':
      return `\`\`\`${typeof n.attrs?.language === 'string' ? n.attrs.language : ''}\n${inline(n.content, people)}\n\`\`\``
    case 'blockquote':
      return (n.content ?? []).map((c) => block(c, people, depth)).join('\n\n').split('\n').map((l) => `> ${l}`).join('\n')
    case 'rule':
      return '---'
    case 'panel':
      return (n.content ?? []).map((c) => block(c, people, depth)).join('\n\n')
    case 'table':
      return (n.content ?? [])
        .map((row, r) => {
          const cells = (row.content ?? []).map((cell) => (cell.content ?? []).map((c) => block(c, people, 0)).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' '))
          const line = `| ${cells.join(' | ')} |`
          return r === 0 ? `${line}\n|${cells.map(() => ' --- ').join('|')}|` : line
        })
        .join('\n')
    case 'mediaSingle':
    case 'mediaGroup':
      return ''
    default:
      return n.content ? (n.content ?? []).map((c) => block(c, people, depth)).join('\n\n') : inline([n], people)
  }
}

export function adfToMarkdown(doc: AdfNode | null | undefined, people: (accountId: string) => string | null = () => null): string {
  if (!doc) return ''
  return (doc.content ?? [])
    .map((n) => block(n, people, 0))
    .filter((s) => s.trim() !== '')
    .join('\n\n')
    .trim()
}

export function mentionedUsers(doc: AdfNode | null | undefined): JiraUser[] {
  const out: JiraUser[] = []
  const walk = (n: AdfNode) => {
    if (n.type === 'mention' && typeof n.attrs?.id === 'string') out.push({ accountId: n.attrs.id, displayName: String(n.attrs.text ?? '').replace(/^@/, '') })
    for (const c of n.content ?? []) walk(c)
  }
  if (doc) walk(doc)
  return out
}

export type JiraSprint = { id: number; name: string; state?: string; goal?: string | null; startDate?: string | null; endDate?: string | null; completeDate?: string | null }

export function sprintsOf(value: unknown): JiraSprint[] {
  if (!Array.isArray(value)) return []
  return value.filter((s): s is JiraSprint => !!s && typeof s === 'object' && typeof (s as JiraSprint).id === 'number' && typeof (s as JiraSprint).name === 'string')
}

export function sprintOf(sprints: JiraSprint[]): JiraSprint | null {
  return sprints.filter((s) => s.state !== 'closed').at(-1) ?? sprints.at(-1) ?? null
}

export function cycleFrom(sprint: JiraSprint): { name: string; description: string | null; start: string | null; end: string | null; completedAt: string | null } {
  const start = sprint.startDate ? sprint.startDate.slice(0, 10) : null
  const end = sprint.endDate ? sprint.endDate.slice(0, 10) : null
  const dated = !!start && !!end && start <= end
  const closed = sprint.completeDate ?? (sprint.state === 'closed' ? sprint.endDate : null)
  return {
    name: sprint.name.trim().slice(0, 80) || `Sprint ${sprint.id}`,
    description: sprint.goal?.trim() ? sprint.goal.trim().slice(0, 2000) : null,
    start: dated ? start : null,
    end: dated ? end : null,
    completedAt: closed ? new Date(closed).toISOString() : null,
  }
}
