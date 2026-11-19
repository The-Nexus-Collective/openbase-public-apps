export const CATEGORIES = ['backlog', 'todo', 'started', 'done', 'cancelled'] as const
export type Category = (typeof CATEGORIES)[number]
export const CLOSED: readonly Category[] = ['done', 'cancelled']
export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const
export const KEY = /^[A-Z]{2,6}$/
export const TASK_KEY = /^([A-Z]{2,6})-(\d{1,9})$/
export const BOARD_DAYS = 14
export const MAX_STAGES = 20
export const OPEN: readonly Category[] = ['started', 'todo', 'backlog']
export const TASK_GROUPS = ['active', 'backlog', 'closed', 'all'] as const
export type TaskGroup = (typeof TASK_GROUPS)[number]
export const GROUP_STATES: Record<TaskGroup, readonly Category[]> = { active: ['todo', 'started'], backlog: ['backlog'], closed: ['done', 'cancelled'], all: CATEGORIES }

export const ESTIMATE_KINDS = ['points', 'categories'] as const
export type EstimateKind = (typeof ESTIMATE_KINDS)[number]
export const MAX_ESTIMATES = 20
export const ESTIMATE_PRESETS: Record<EstimateKind, Record<string, string[]>> = {
  points: { linear: ['1', '2', '3', '4', '5', '6'], fibonacci: ['1', '2', '3', '5', '8', '13'], squares: ['1', '4', '9', '16', '25', '36'] },
  categories: { tshirt: ['XS', 'S', 'M', 'L', 'XL', 'XXL'], difficulty: ['Easy', 'Medium', 'Hard', 'Very hard'] },
}

export const CYCLE_STATUSES = ['active', 'upcoming', 'completed'] as const
export type CycleStatus = 'draft' | (typeof CYCLE_STATUSES)[number]
export const TRANSFER_BATCH = 200

export function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export function cycleStatus(cycle: Pick<Cycle, 'start' | 'end' | 'completedAt'>, on: string = today()): CycleStatus {
  if (cycle.completedAt) return 'completed'
  if (!cycle.start || !cycle.end) return 'draft'
  if (cycle.end < on) return 'completed'
  return cycle.start > on ? 'upcoming' : 'active'
}

export const DEFAULT_STAGES: ReadonlyArray<{ name: string; category: Category }> = [
  { name: 'Backlog', category: 'backlog' },
  { name: 'To do', category: 'todo' },
  { name: 'In progress', category: 'started' },
  { name: 'In review', category: 'started' },
  { name: 'Done', category: 'done' },
  { name: 'Cancelled', category: 'cancelled' },
]

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'

const WIDTH = 9

function head(rank: string): number {
  let n = 0
  for (const c of rank.slice(0, WIDTH)) n = n * DIGITS.length + DIGITS.indexOf(c)
  return n
}

function fromHead(n: number): string {
  let out = ''
  for (let i = 0; i < WIDTH; i++) {
    out = DIGITS[n % DIGITS.length] + out
    n = Math.floor(n / DIGITS.length)
  }
  return out
}

function fractionBetween(a: string, b: string | null): string {
  let out = ''
  for (let i = 0; ; i++) {
    const lo = i < a.length ? DIGITS.indexOf(a[i]!) : 0
    const hi = b !== null && i < b.length ? DIGITS.indexOf(b[i]!) : DIGITS.length
    if (hi - lo > 1) return out + DIGITS[lo + Math.floor((hi - lo) / 2)]
    out += DIGITS[lo]
    if (hi > lo) {
      const rest = a.slice(i + 1)
      for (let j = 0; ; j++) {
        const d = j < rest.length ? DIGITS.indexOf(rest[j]!) : 0
        if (d < DIGITS.length - 1) return out + rest.slice(0, j) + DIGITS[d + Math.ceil((DIGITS.length - 1 - d) / 2)]
      }
    }
  }
}

export function rankBetween(before: string | null, after: string | null): string {
  if (!before && !after) return fromHead(Math.floor(DIGITS.length ** WIDTH / 2))
  if (!after) return fromHead(head(before!) + 1)
  if (!before) return fromHead(head(after) - 1)
  if (before === after) return before + DIGITS[DIGITS.length / 2]
  if (before > after) throw new Error('rankBetween: before must sort below after')
  const lo = head(before)
  const hi = head(after)
  if (hi - lo > 1) return fromHead(lo + Math.floor((hi - lo) / 2))
  return before.slice(0, WIDTH) + fractionBetween(before.slice(WIDTH), hi === lo ? after.slice(WIDTH) : null)
}

export function rankAfter(before: string | null): string {
  if (!before) return rankBetween(null, null)
  return fromHead(head(before) + 1 + Math.floor(Math.random() * DIGITS.length ** 3))
}

export function taskKey(spaceKey: string, number: string | null | undefined): string {
  return number ? `${spaceKey}-${number}` : spaceKey
}

export function mentionsIn(text: string): string[] {
  return [...new Set([...text.matchAll(/@\[[^\]]*\]\(person:([0-9a-f-]{36})\)/g)].map((m) => m[1]!))]
}

export type FileRef = { id: string; name: string; size: number; contentType: string }
export type Space = { id: string; version: number; name: string; key: string; description?: string | null; open?: boolean | null; archived?: boolean | null; owners: string[]; project?: string | null; estimates?: EstimateKind | null; cycles?: boolean | null }
export type Cycle = { id: string; version: number; createdBy?: string | null; space: string; name: string; description?: string | null; start?: string | null; end?: string | null; completedAt?: string | null; archived?: boolean | null; transferred?: boolean | null }
export type Progress = { total: number; done: number; points: number; donePoints: number }
export type CycleSummary = { cycle: Cycle; status: CycleStatus; progress: Progress }
export type CycleList = { space: Space; cycles: CycleSummary[] }
export type Burndown = { days: string[]; tasks: Array<number | null>; points: Array<number | null> }
export type CycleDetail = CycleSummary & { space: Space; tasks: KeyedTask[]; burndown: Burndown | null; open: number }
export type Estimate = { id: string; version: number; space: string; name: string; points?: number | null; position: number }
export type Member = { id: string; version: number; space: string; person: string; role: 'admin' | 'member' }
export type Stage = { id: string; version: number; space: string; name: string; category: Category; position: number }
export type Task = {
  id: string
  version: number
  createdAt: string
  createdBy?: string | null
  space: string
  number?: string | null
  title: string
  description?: string | null
  stage: string
  state: Category
  assignee?: string | null
  priority: number
  labels?: string[] | null
  estimate?: string | null
  cycle?: string | null
  due?: string | null
  parent?: string | null
  rank: string
  closedAt?: string | null
  archived?: boolean | null
  subscribers?: string[] | null
}
export type Comment = { id: string; version: number; createdAt: string; task: string; author?: string | null; externalAuthor?: string | null; text: string; mentions?: string[] | null; edited?: boolean | null; viaAgent?: boolean | null }
export type Label = { id: string; version: number; name: string }
export type KeyedTask = { task: Task; key: string }
export type TaskList = { space: Space; tasks: KeyedTask[]; total: number }
export type BoardColumn = { stage: Stage; tasks: KeyedTask[]; total: number }
export type Board = { space: Space; columns: BoardColumn[] }
export type TaskDetail = { task: Task; key: string; space: Space; stage: Stage; parent: Task | null; subtasks: Task[]; comments: Comment[]; attachments: Array<{ id: string; file?: FileRef | null }> }
export type PrivateSpace = { space: string; members: Array<{ person: string; role: 'admin' | 'member' }> }
