export const CATEGORIES = ['backlog', 'todo', 'started', 'done', 'cancelled'] as const
export type Category = (typeof CATEGORIES)[number]
export const CLOSED: readonly Category[] = ['done', 'cancelled']
export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const
export const KEY = /^[A-Z]{2,6}$/
export const TASK_KEY = /^([A-Z]{2,6})-(\d{1,9})$/
export const CLOSED_WINDOWS = ['never', 'today', '3', '7', '14', '30', 'always'] as const
export type ClosedWindow = (typeof CLOSED_WINDOWS)[number]
export const DEFAULT_WINDOW: ClosedWindow = '3'

export function closedSince(window: ClosedWindow, timezone?: string | null, now = Date.now()): string | undefined {
  if (window === 'always' || window === 'never') return undefined
  if (window !== 'today') return new Date(now - Number(window) * 86_400_000).toISOString()
  const clock = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone || 'UTC', calendar: 'iso8601', numberingSystem: 'latn',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  })
  const local = (ms: number) => {
    const parts = Object.fromEntries(clock.formatToParts(ms).map((part) => [part.type, Number(part.value)]))
    return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!)
  }
  const midnight = Math.floor(local(now) / 86_400_000) * 86_400_000
  // The offset at midnight can differ from the current offset on a daylight-saving transition.
  const candidate = midnight + midnight - local(midnight)
  return new Date(candidate + midnight - local(candidate)).toISOString()
}
export const MAX_STAGES = 20
export const MAX_ASSIGNEES = 20
export const OPEN: readonly Category[] = ['started', 'todo', 'backlog']
export const TASK_GROUPS = ['active', 'backlog', 'closed', 'all'] as const
export const GROUP_BYS = ['stage', 'priority', 'assignee', 'label', 'cycle', 'module', 'estimate', 'author', 'none'] as const
export type GroupBy = (typeof GROUP_BYS)[number]
export const ORDER_KEYS = ['rank', 'priority', 'createdAt', 'updatedAt', 'start', 'due'] as const
export type OrderKey = (typeof ORDER_KEYS)[number]
export const NONE = '-'
export type TaskGroup = (typeof TASK_GROUPS)[number]
export const GROUP_STATES: Record<TaskGroup, readonly Category[]> = { active: ['todo', 'started'], backlog: ['backlog'], closed: ['done', 'cancelled'], all: CATEGORIES }

export const ESTIMATE_KINDS = ['points', 'categories'] as const
export type EstimateKind = (typeof ESTIMATE_KINDS)[number]
export const MAX_ESTIMATES = 20
export const ESTIMATE_PRESETS: Record<EstimateKind, Record<string, string[]>> = {
  points: { linear: ['1', '2', '3', '4', '5', '6'], fibonacci: ['1', '2', '3', '5', '8', '13'], squares: ['1', '4', '9', '16', '25', '36'] },
  categories: { tshirt: ['XS', 'S', 'M', 'L', 'XL', 'XXL'], difficulty: ['Easy', 'Medium', 'Hard', 'Very hard'] },
}

export const RELATION_KINDS = ['blocks', 'relates', 'duplicates'] as const
export type RelationKind = (typeof RELATION_KINDS)[number]
export const RELATION_VIEWS = ['blocks', 'blockedBy', 'relates', 'duplicates', 'duplicatedBy'] as const
export type RelationView = (typeof RELATION_VIEWS)[number]
export const MAX_RELATIONS = 100
export const MAX_LINKS = 100

export const INTAKE_STATUSES = ['pending', 'snoozed', 'declined', 'duplicate'] as const
export type IntakeStatus = (typeof INTAKE_STATUSES)[number]
export const AUTOMATION_BATCH = 200
export const MONTH_DAYS = 30

export const MODULE_STATUSES = ['backlog', 'planned', 'started', 'paused', 'completed', 'cancelled'] as const
export type ModuleStatus = (typeof MODULE_STATUSES)[number]
export const MAX_MODULES = 50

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

export function placeOrder(a: { rank?: string | null; name: string }, b: { rank?: string | null; name: string }): number {
  if (a.rank && b.rank) return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0
  if (a.rank || b.rank) return a.rank ? -1 : 1
  return a.name.localeCompare(b.name)
}

export function taskKey(spaceKey: string, number: string | null | undefined): string {
  return number ? `${spaceKey}-${number}` : spaceKey
}

export function mentionsIn(text: string): string[] {
  return [...new Set([...text.matchAll(/@\[[^\]]*\]\(person:([0-9a-f-]{36})\)/g)].map((m) => m[1]!))]
}

export type FileRef = { id: string; name: string; size: number; contentType: string }
export const SPACE_ICONS = ['folder', 'briefcase', 'code', 'globe', 'chart', 'users', 'star', 'sparkles', 'building', 'document', 'image', 'mail', 'map', 'gift', 'ticket', 'message', 'monitor', 'layers', 'home', 'plane'] as const
export const SPACE_COLORS = ['gray', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink'] as const
export type SpaceIcon = (typeof SPACE_ICONS)[number]
export type SpaceColor = (typeof SPACE_COLORS)[number]
export type Space = { id: string; version: number; createdAt?: string; name: string; key: string; icon?: SpaceIcon | null; color?: SpaceColor | null; favorites?: string[] | null; description?: string | null; open?: boolean | null; archived?: boolean | null; owners: string[]; project?: string | null; estimates?: EstimateKind | null; cycles?: boolean | null; modules?: boolean | null; intake?: boolean | null; autoArchive?: number | null; autoClose?: number | null; lead?: string | null; defaultAssignee?: string | null; defaultStage?: string | null; closeStage?: string | null; views?: boolean | null; closedWindow?: ClosedWindow | null; timezone?: string | null }
export type Cycle = { id: string; version: number; createdBy?: string | null; space: string; name: string; description?: string | null; start?: string | null; end?: string | null; completedAt?: string | null; archived?: boolean | null; transferred?: boolean | null; favorites?: string[] | null }
export type Module = { id: string; version: number; createdAt?: string; createdBy?: string | null; space: string; name: string; description?: string | null; status: ModuleStatus; lead?: string | null; members?: string[] | null; start?: string | null; target?: string | null; archived?: boolean | null; favorites?: string[] | null }
export type ModuleLink = { id: string; version: number; createdAt: string; createdBy?: string | null; module: string; url: string; title?: string | null }
export type ModuleSummary = { module: Module; progress: Progress }
export type ModuleDetail = ModuleSummary & { space: Space; tasks: KeyedTask[] }
export type ProgressStates = { done: number; started: number; todo: number; backlog: number }
export type Progress = { total: number; done: number; points: number; donePoints: number; byState: ProgressStates }
export type CycleSummary = { cycle: Cycle; status: CycleStatus; progress: Progress; members?: string[] }
export const ANALYTICS_X = ['space', 'stage', 'state', 'priority', 'label', 'assignee', 'estimate', 'cycle', 'module', 'closed', 'due', 'start', 'created'] as const
export const ANALYTICS_SPLIT = ['none', ...ANALYTICS_X] as const
export type AnalyticsX = (typeof ANALYTICS_X)[number]
export type AnalyticsSplit = (typeof ANALYTICS_SPLIT)[number]
export type AnalyticsGroup = { id: string; name: string; color?: string | null }
export type Analytics = { x: AnalyticsGroup[]; split: AnalyticsGroup[]; values: number[][]; total: number }
export type AnalyticsOverview = { spaces: number; people: number; admins: number; members: number; tasks: number; cycles: number; modules: number; intake: number; views: number; active: Array<{ space: Space; total: number; closed: number }> }
export type AnalyticsTrend = { by: 'day' | 'month'; x: string[]; created: number[]; resolved: number[] }
export type CycleList = { space: Space; cycles: CycleSummary[] }
export type WorkspaceCycles = { cycles: Array<CycleSummary & { space: Space }> }
export type Burndown = { days: string[]; tasks: Array<number | null>; points: Array<number | null> }
export type CycleDetail = CycleSummary & { space: Space; tasks: KeyedTask[]; burndown: Burndown | null; open: number }
export type Estimate = { id: string; version: number; space: string; name: string; points?: number | null; position: number }
export type Member = { id: string; version: number; createdAt?: string; space: string; person: string; role: 'admin' | 'member'; rank?: string | null }
export type Stage = { id: string; version: number; space: string; name: string; category: Category; position: number; color?: string | null; description?: string | null }
export const FIELD_KINDS = ['text', 'number', 'select', 'multi-select', 'date', 'person', 'checkbox', 'url'] as const
export type FieldKind = (typeof FIELD_KINDS)[number]
export const MAX_TYPES = 20
export const MAX_FIELDS = 30
export const MAX_OPTIONS = 50
export type FieldOption = { id: string; label: string }
export type TaskType = { id: string; version: number; space: string; name: string; icon?: SpaceIcon | null; description?: string | null; position: number }
export type TaskField = { id: string; version: number; space: string; taskType: string; name: string; kind: FieldKind; options?: FieldOption[] | null; position: number }
export type FieldValue = string | string[]
export const MAX_TEMPLATES = 50
export type TaskTemplate = { id: string; version: number; space: string; name: string; title?: string | null; description?: string | null; type?: string | null; priority?: number | null; labels?: string[] | null; assignees?: string[] | null; values?: Record<string, FieldValue> | null }
export type Task = {
  id: string
  version: number
  createdAt: string
  updatedAt?: string
  createdBy?: string | null
  space: string
  number?: string | null
  title: string
  description?: string | null
  stage: string
  state: Category
  assignees?: string[] | null
  priority: number
  labels?: string[] | null
  estimate?: string | null
  cycle?: string | null
  modules?: string[] | null
  start?: string | null
  due?: string | null
  parent?: string | null
  rank: string
  closedAt?: string | null
  archived?: boolean | null
  subscribers?: string[] | null
  author?: string | null
  mentioned?: string[] | null
  intake?: IntakeStatus | null
  snoozedUntil?: string | null
  duplicateOf?: string | null
  type?: string | null
  values?: Record<string, FieldValue> | null
}
export type Relation = { id: string; version: number; task: string; other: string; kind: RelationKind }
export type Related = { id: string; kind: RelationView; task: Task; key: string }
export type Link = { id: string; version: number; createdAt: string; createdBy?: string | null; task: string; url: string; title?: string | null }
export const ACTIVITY_FIELDS = ['created', 'title', 'description', 'stage', 'assignees', 'priority', 'labels', 'estimate', 'cycle', 'modules', 'start', 'due', 'parent', 'archived', 'space', 'intake', 'relation', 'link', 'attachment'] as const
export type ActivityField = (typeof ACTIVITY_FIELDS)[number]
export type Activity = { at: string; actor: string | null; viaAgent: boolean; field: ActivityField; from: string | null; to: string | null }
export const MINE = ['assigned', 'created', 'subscribed'] as const
export type Mine = (typeof MINE)[number]
export type SavedView = { id: string; version: number; owner: string; space?: string | null; name: string; description?: string | null; state: Record<string, unknown>; shared?: boolean | null; favorites?: string[] | null; icon?: SpaceIcon | null; createdAt?: string; updatedAt?: string }
export type Comment = { id: string; version: number; createdAt: string; task: string; author?: string | null; externalAuthor?: string | null; text: string; mentions?: string[] | null; edited?: boolean | null; viaAgent?: boolean | null }
export type Draft = { id: string; version: number; createdAt?: string; updatedAt?: string; person: string; space: string; title?: string | null; description?: string | null; stage?: string | null; priority?: number | null; due?: string | null; start?: string | null; assignees?: string[] | null; labels?: string[] | null; cycle?: string | null; modules?: string[] | null; estimate?: string | null; parent?: string | null; type?: string | null; values?: Record<string, FieldValue> | null }
export type Recent = { id: string; version: number; person: string; kind: 'task' | 'space'; target: string; at: string }
export type QuickLink = { id: string; version: number; person: string; title: string; url: string }
export type FavoritePlace = { id: string; version: number; person: string; path?: string | null; name?: string | null; folder?: string | null; rank: string }
export type Sticky = { id: string; version: number; updatedAt?: string; person: string; text?: string | null }
export type Label = { id: string; version: number; name: string; color?: string | null; parent?: string | null }
export type TaskCounts = { subtasks: number; attachments: number; links: number }
export type KeyedTask = { task: Task; key: string; counts?: TaskCounts }
export type TaskList = { space: Space; tasks: KeyedTask[]; total: number }
export type RequestList = TaskList & { counts: Record<IntakeStatus, number> }
export type BoardColumn = { id: string; name: string; stage?: Stage; color?: string | null; tasks: KeyedTask[]; total: number }
export type BoardLane = { id: string; name: string; columns: BoardColumn[] }
export type Board = { space: Space; by: GroupBy; columns: BoardColumn[]; lanes?: BoardLane[] }
export type ReactionSum = { comment: string | null; emoji: string; count: number; mine: boolean; people: string[] }
export type TaskDetail = { task: Task; key: string; space: Space; stage: Stage; parent: Task | null; subtasks: Task[]; comments: Comment[]; attachments: Array<{ id: string; createdAt?: string; createdBy?: string | null; file?: FileRef | null }>; relations: Related[]; links: Link[]; reactions: ReactionSum[] }
export type DescriptionVersion = { at: string; actor: string | null; text: string | null }
export type PrivateSpace = { space: string; members: Array<{ person: string; role: 'admin' | 'member' }> }
