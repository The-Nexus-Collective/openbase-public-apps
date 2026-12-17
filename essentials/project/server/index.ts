import { createWorker, defineAction, defineTrigger, OpenBaseError, type ActionContext, type AtomicRecordOperation } from '@openbase/app-sdk/server'
import { f, type AppDefinition, type Where, type WhereGroup } from '@openbase/app-sdk'
import app from '../openbase.app'
import { jiraActions } from './jira'
import {
  ACTIVITY_FIELDS,
  AUTOMATION_BATCH,
  MONTH_DAYS,
  CLOSED_WINDOWS,
  DEFAULT_WINDOW,
  closedSince,
  type ClosedWindow,
  CATEGORIES,
  CLOSED,
  cycleStatus,
  DEFAULT_STAGES,
  ANALYTICS_SPLIT,
  ANALYTICS_X,
  ESTIMATE_KINDS,
  FIELD_KINDS,
  MAX_FIELDS,
  MAX_OPTIONS,
  MAX_TYPES,
  MAX_TEMPLATES,
  type TaskTemplate,
  type FieldOption,
  type FieldValue,
  type TaskField,
  type TaskType,
  SPACE_COLORS,
  SPACE_ICONS,
  type SpaceColor,
  type SpaceIcon,
  type Analytics,
  type AnalyticsGroup,
  type AnalyticsOverview,
  type AnalyticsTrend,
  type AnalyticsX,
  GROUP_BYS,
  GROUP_STATES,
  INTAKE_STATUSES,
  KEY,
  MAX_ASSIGNEES,
  MAX_ESTIMATES,
  MAX_LINKS,
  MAX_RELATIONS,
  MAX_MODULES,
  MAX_STAGES,
  MODULE_STATUSES,
  MINE,
  NONE,
  OPEN,
  ORDER_KEYS,
  PRIORITIES,
  RELATION_VIEWS,
  TASK_GROUPS,
  TASK_KEY,
  mentionsIn,
  placeOrder,
  rankAfter,
  rankBetween,
  taskKey,
  today,
  TRANSFER_BATCH,
  type Activity,
  type ActivityField,
  type Board,
  type BoardColumn,
  type Burndown,
  type Cycle,
  type CycleDetail,
  type CycleList,
  type WorkspaceCycles,
  type Category,
  type Comment,
  type DescriptionVersion,
  type FavoritePlace,
  type ReactionSum,
  type Estimate,
  type FileRef,
  type GroupBy,
  type IntakeStatus,
  type KeyedTask,
  type TaskCounts,
  type Label,
  type Link,
  type Member,
  type Module,
  type ModuleLink,
  type ModuleDetail,
  type ModuleSummary,
  type OrderKey,
  type PrivateSpace,
  type Progress,
  type ProgressStates,
  type Related,
  type Relation,
  type SavedView,
  type RelationView,
  type RequestList,
  type Space,
  type Stage,
  type Task,
  type TaskDetail,
  type TaskGroup,
  type TaskList,
} from '../shared/project'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

const COLUMN = 100
const GROUPS = 50
const LANES = 20
const CYCLE_TASKS = 500
const MAX_CHART_DAYS = 400
const PAGE = 200
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const notFound = (what: string) => new OpenBaseError(404, 'not_found', `No such ${what}`)
const invalid = (message: string) => new OpenBaseError(400, 'invalid', message)
const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
const conflict = (message: string) => new OpenBaseError(409, 'conflict', message)

async function workspaceAdmin(ctx: Ctx): Promise<boolean> {
  if (ctx.user.agent) return false
  return (await ctx.access.me().catch(() => null))?.isAdmin === true
}

async function spaceOf(ctx: Ctx, id: string): Promise<Space> {
  const space = (await ctx.db.collection('spaces').get(id)) as unknown as Space | null
  if (!space) throw notFound('space')
  return space
}

async function memberOf(ctx: Ctx, space: string, person: string): Promise<Member | null> {
  return ((await ctx.db.collection('members').list({ where: { space, person }, limit: 1 }))[0] as unknown as Member | undefined) ?? null
}

async function spaceAdmin(ctx: Ctx, space: Space): Promise<boolean> {
  return space.owners.includes(ctx.user.id) || (await memberOf(ctx, space.id, ctx.user.id))?.role === 'admin'
}

async function requireSpaceAdmin(ctx: Ctx, space: Space): Promise<void> {
  if (!(await spaceAdmin(ctx, space))) throw forbidden('Only the admins of the space may do this')
}

function writable(space: Space): void {
  if (space.archived) throw conflict('The space is archived; an admin of the space unarchives it first')
}

async function stageOf(ctx: Ctx, id: string): Promise<Stage> {
  const stage = (await ctx.db.collection('stages').get(id)) as unknown as Stage | null
  if (!stage) throw notFound('stage')
  return stage
}

async function stagesOf(ctx: Ctx, space: string): Promise<Stage[]> {
  return (await ctx.db.collection('stages').list({ where: { space }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_STAGES })) as unknown as Stage[]
}

async function taskOf(ctx: Ctx, id: string): Promise<Task> {
  const task = (await ctx.db.collection('tasks').get(id)) as unknown as Task | null
  if (!task) throw notFound('task')
  return task
}

async function lastRank(ctx: Ctx, stage: string): Promise<string | null> {
  const last = (await ctx.db.collection('tasks').list({ where: { stage }, orderBy: { field: 'rank', direction: 'desc' }, limit: 1 }))[0] as unknown as Task | undefined
  return last?.rank ?? null
}

const RANK_TRIES = 8

async function ranked<T>(write: (retry: boolean) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write(attempt > 1)
    } catch (err) {
      const clash = err instanceof OpenBaseError && err.code === 'conflict' && (err.issues ?? []).includes('unique: stage, rank')
      if (!clash || attempt >= RANK_TRIES) throw err
    }
  }
}

function closing(from: Category | null, to: Category): { closedAt?: string | null } {
  const was = from !== null && CLOSED.includes(from)
  const is = CLOSED.includes(to)
  if (is && !was) return { closedAt: new Date().toISOString() }
  if (!is && was) return { closedAt: null }
  return {}
}

async function tell(ctx: Ctx, task: Task, key: string, to: Array<string | null | undefined>, title: string, what: string): Promise<void> {
  const people = [...new Set(to.filter((p): p is string => !!p && p !== ctx.user.id))]
  if (!people.length) return
  await ctx.notify({ to: people.slice(0, 500), record: { collection: 'tasks', id: task.id }, title, body: `${key} ${task.title}`.slice(0, 200), path: `/tasks/${task.id}`, key: `${what}:${task.id}:${Date.now()}`, group: `task:${task.id}` })
}

function idList(value: unknown, name: string, max: number): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > max || value.some((v) => typeof v !== 'string' || !UUID.test(v))) throw invalid(`${name} is a list of at most ${max} ids`)
  return [...new Set(value as string[])]
}

function zoned(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
    return true
  } catch {
    return false
  }
}

async function cycleMembers(ctx: Ctx, cycles: string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, Set<string>>(cycles.map((id) => [id, new Set<string>()]))
  for (let i = 0; i < cycles.length; i += 50) {
    const rows = (await ctx.db.collection('tasks').list({ where: { cycle: { in: cycles.slice(i, i + 50) }, archived: null, assignees: { empty: false } }, limit: 1000 })) as unknown as Task[]
    for (const task of rows) for (const person of task.assignees ?? []) found.get(task.cycle ?? '')?.add(person)
  }
  return new Map([...found].map(([id, people]) => [id, [...people]]))
}

async function peopleNamed(ctx: Ctx, text: string): Promise<string[]> {
  const named = mentionsIn(text).slice(0, 50)
  return named.length ? (await ctx.people.list({ ids: named, limit: 50 })).map((p) => p.id) : []
}

async function peopleIn(ctx: Ctx, value: unknown): Promise<string[]> {
  const people = idList(value, 'assignees', MAX_ASSIGNEES)
  if (!people.length) return people
  const known = new Set((await ctx.people.list({ ids: people, limit: MAX_ASSIGNEES })).map((p) => p.id))
  if (people.some((p) => !known.has(p))) throw invalid('assignees names members of the workspace')
  return people
}

function span(start: string | null | undefined, due: string | null | undefined): void {
  if (start && due && start > due) throw invalid('A task starts on or before its due date')
}

function trimmed(value: string | null | undefined, name: string): string {
  const out = (value ?? '').trim()
  if (!out) throw invalid(`${name} cannot be empty`)
  return out
}

function logo(input: { icon?: string | null; color?: string | null }): void {
  if (input.icon && !(SPACE_ICONS as readonly string[]).includes(input.icon)) throw invalid(`icon is one of ${SPACE_ICONS.join(', ')}`)
  if (input.color && !(SPACE_COLORS as readonly string[]).includes(input.color)) throw invalid(`color is one of ${SPACE_COLORS.join(', ')}`)
}

async function leadOf(ctx: Ctx, person: string | null | undefined): Promise<string | null> {
  if (!person) return null
  if (!(await ctx.people.list({ ids: [person], limit: 1 })).length) throw invalid('lead names a member of the workspace')
  return person
}

const createSpace = defineAction(
  app,
  {
    description: 'Creates a space for tasks with its key, icon, colour and lead and the usual stages (Backlog, To do, In progress, In review, Done, Cancelled), planning in cycles and modules; the person becomes its owner and admin, and the lead an admin',
    effect: 'write',
    input: {
      name: f.string({ required: true, maxLength: 80 }),
      key: f.string({ required: true, maxLength: 6, description: '2 to 6 capital letters, e.g. DESK; task keys start with it' }),
      description: f.text({ maxLength: 2000 }),
      private: f.boolean({ description: 'true: only its members see it; otherwise everyone in the workspace' }),
      lead: f.string({ description: 'Person id of who leads the space; they become an admin of it' }),
      icon: f.string({ description: `One of ${SPACE_ICONS.join(', ')}` }),
      color: f.string({ description: `One of ${SPACE_COLORS.join(', ')}` }),
    },
  },
  async (input, ctx) => {
    const key = input.key.trim().toUpperCase()
    if (!KEY.test(key)) throw invalid('A space key has 2 to 6 capital letters, e.g. DESK')
    logo(input)
    const lead = await leadOf(ctx, input.lead)
    const me = ctx.user.id
    const logoAndLead = {
      ...(input.icon ? { icon: input.icon as SpaceIcon } : {}),
      ...(input.color ? { color: input.color as SpaceColor } : {}),
      ...(lead ? { lead } : {}),
    }
    const out = await ctx.db.atomic({
      operations: [
        { op: 'insert', collection: 'spaces', as: 'space', data: { name: trimmed(input.name, 'name'), key, open: input.private !== true, owners: [me], cycles: true, modules: true, ...logoAndLead, ...(input.description ? { description: input.description } : {}) } },
        { op: 'insert', collection: 'members', data: { space: { result: 'space' }, person: me, role: 'admin' } },
        ...(lead && lead !== me ? [{ op: 'insert' as const, collection: 'members' as const, data: { space: { result: 'space' }, person: lead, role: 'admin' } }] : []),
        ...DEFAULT_STAGES.map((s, i) => ({ op: 'insert' as const, collection: 'stages' as const, data: { space: { result: 'space' }, name: s.name, category: s.category, position: i + 1 } })),
      ],
    })
    return { id: (out.results[0] as { id: string }).id, key }
  },
)

const updateSpace = defineAction(
  app,
  {
    description: 'Changes the name, the key, the description, who sees a space (everyone in the workspace or only its members), its time zone, its lead and default assignee, the stage new tasks start in, how long it shows closed tasks, whether it plans in cycles, groups work in modules, keeps saved views, takes requests in intake, and after how many months closed tasks are archived and untouched open ones moved to its close stage; for admins of the space',
    effect: 'write',
    input: {
      id: f.string({ required: true }),
      name: f.string({ maxLength: 80 }),
      key: f.string({ maxLength: 6, description: '2 to 6 capital letters; the keys of its tasks change with it' }),
      description: f.text({ maxLength: 2000 }),
      private: f.boolean(),
      cycles: f.boolean(),
      modules: f.boolean(),
      views: f.boolean(),
      closedWindow: f.enum(CLOSED_WINDOWS),
      intake: f.boolean(),
      autoArchive: f.number({ integer: true, min: 0, max: 12, description: 'Months; 0: never' }),
      autoClose: f.number({ integer: true, min: 0, max: 12, description: 'Months; 0: never' }),
      icon: f.string({ description: `One of ${SPACE_ICONS.join(', ')}; empty: none` }),
      color: f.string({ description: `One of ${SPACE_COLORS.join(', ')}; empty: none` }),
      lead: f.string({ description: 'Person id of a member of the space; empty: none' }),
      defaultAssignee: f.string({ description: 'Person id of a member of the space; empty: none' }),
      defaultStage: f.string({ description: 'Id of a stage of the space; empty: the first to-do stage' }),
      closeStage: f.string({ description: 'Id of a cancelled stage of the space; empty: the first cancelled stage' }),
      timezone: f.string({ maxLength: 64, description: 'An IANA time zone such as Europe/Berlin; empty: none' }),
    },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.id)
    await requireSpaceAdmin(ctx, space)
    if (input.timezone && !zoned(input.timezone)) throw invalid('timezone names a time zone such as Europe/Berlin')
    logo(input)
    writable(space)
    const key = input.key != null ? input.key.trim().toUpperCase() : null
    if (key !== null && !KEY.test(key)) throw invalid('A space key has 2 to 6 capital letters, e.g. DESK')
    for (const person of [input.lead, input.defaultAssignee]) if (person && !space.owners.includes(person) && !(await memberOf(ctx, space.id, person))) throw invalid('lead and defaultAssignee name members of the space')
    const stages = input.defaultStage || input.closeStage ? await stagesOf(ctx, space.id) : []
    if (input.defaultStage && !stages.some((s) => s.id === input.defaultStage)) throw invalid('defaultStage names a stage of the space')
    if (input.closeStage && !stages.some((s) => s.id === input.closeStage && s.category === 'cancelled')) throw invalid('closeStage names a cancelled stage of the space')
    const patch = {
      ...(input.name != null ? { name: trimmed(input.name, 'name') } : {}),
      ...(key !== null ? { key } : {}),
      ...(input.closedWindow != null ? { closedWindow: input.closedWindow } : {}),
      ...(input.views != null ? { views: input.views } : {}),
      ...(input.lead != null ? { lead: input.lead || null } : {}),
      ...(input.defaultAssignee != null ? { defaultAssignee: input.defaultAssignee || null } : {}),
      ...(input.defaultStage != null ? { defaultStage: input.defaultStage || null } : {}),
      ...(input.closeStage != null ? { closeStage: input.closeStage || null } : {}),
      ...(input.timezone != null ? { timezone: input.timezone || null } : {}),
      ...(input.description != null ? { description: input.description || null } : {}),
      ...(input.private != null ? { open: !input.private } : {}),
      ...(input.cycles != null ? { cycles: input.cycles || null } : {}),
      ...(input.modules != null ? { modules: input.modules || null } : {}),
      ...(input.intake != null ? { intake: input.intake || null } : {}),
      ...(input.autoArchive != null ? { autoArchive: input.autoArchive || null } : {}),
      ...(input.autoClose != null ? { autoClose: input.autoClose || null } : {}),
      ...(input.icon != null ? { icon: (input.icon || null) as SpaceIcon | null } : {}),
      ...(input.color != null ? { color: (input.color || null) as SpaceColor | null } : {}),
    }
    return ctx.db.collection('spaces').update(space.id, patch, { expectedVersion: space.version })
  },
)

const favoriteSpace = defineAction(
  app,
  { description: 'Keeps a space among the person\'s favourites at the top of the navigation, or takes it out', effect: 'write', input: { id: f.string({ required: true }), on: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.id)
    const rest = (space.favorites ?? []).filter((p) => p !== ctx.user.id)
    return ctx.db.collection('spaces').update(space.id, { favorites: input.on ? [...rest, ctx.user.id] : rest.length ? rest : null })
  },
)

const joinSpace = defineAction(
  app,
  { description: 'Joins an open space as a member, so it shows among the person\'s spaces in the navigation', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.id)
    if (!space.open) throw forbidden('Only the admins of a private space add people to it')
    writable(space)
    const row = await memberOf(ctx, space.id, ctx.user.id)
    if (row) return row
    return ctx.db.collection('members').insert({ space: space.id, person: ctx.user.id, role: 'member' })
  },
)

const moveSpace = defineAction(
  app,
  {
    description: 'Moves a space the person is a member of to another place among their spaces in the navigation: before another of their spaces, or to the end',
    effect: 'write',
    input: { space: f.string({ required: true }), before: f.string({ description: 'Id of the space it goes before; empty: the end' }) },
  },
  async (input, ctx) => {
    const rows = (await ctx.db.collection('members').list({ where: { person: ctx.user.id }, limit: 500 })) as unknown as Member[]
    const moved = rows.find((r) => r.space === input.space)
    if (!moved) throw conflict('Join the space first')
    const names = new Map(((await ctx.db.collection('spaces').list({ limit: 500 })) as unknown as Space[]).map((s) => [s.id, s.name]))
    const order = rows
      .filter((r) => r !== moved && names.has(r.space))
      .map((r) => ({ row: r, rank: r.rank, name: names.get(r.space) ?? '' }))
      .sort(placeOrder)
      .map((x) => x.row)
    const at = input.before ? order.findIndex((r) => r.space === input.before) : -1
    order.splice(at < 0 ? order.length : at, 0, moved)
    let rank: string | null = null
    for (const r of order) {
      rank = rankBetween(rank, null)
      if (r.rank !== rank) await ctx.db.collection('members').update(r.id, { rank })
    }
    return { moved: true }
  },
)

const attachSpace = defineAction(
  app,
  {
    description: 'Attaches a space to an OpenBase.one project, so its open tasks show on that project for everyone who may read the space, or detaches it; for admins of the space',
    effect: 'write',
    input: { space: f.string({ required: true }), project: f.string({ maxLength: 64, description: 'Id of the OpenBase.one project; empty: detach' }) },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    writable(space)
    return ctx.db.collection('spaces').update(space.id, { project: input.project || null }, { expectedVersion: space.version })
  },
)

const archiveSpace = defineAction(
  app,
  { description: 'Archives a space, so nothing in it changes any more, or brings it back; for admins of the space', effect: 'write', input: { id: f.string({ required: true }), archived: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.id)
    await requireSpaceAdmin(ctx, space)
    return ctx.db.collection('spaces').update(space.id, { archived: input.archived ? true : null }, { expectedVersion: space.version })
  },
)

const SPACE_PARTS = ['taskTemplates', 'taskFields', 'taskTypes', 'estimates', 'cycles', 'modules', 'stages', 'savedViews', 'drafts', 'members'] as const

const deleteSpace = defineAction(
  app,
  {
    description: 'Deletes a space for good with all its tasks and their comments, files, links and relations, and its stages, cycles, modules, work item types, templates, estimates, saved views, drafts and members; for admins of the space',
    effect: 'write',
    input: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.id)
    await requireSpaceAdmin(ctx, space)
    for (;;) {
      const tasks = (await ctx.db.collection('tasks').list({ where: { space: space.id }, limit: PAGE })) as unknown as Task[]
      for (const task of tasks) await purgeTask(ctx, task)
      if (tasks.length < PAGE) break
    }
    for (const name of SPACE_PARTS) {
      for (;;) {
        const rows = (await ctx.db.collection(name).list({ where: { space: space.id }, limit: PAGE })) as unknown as Array<{ id: string }>
        for (const r of rows) await ctx.db.collection(name).delete(r.id)
        if (rows.length < PAGE) break
      }
    }
    await ctx.db.collection('spaces').delete(space.id)
    return { deleted: true }
  },
)

const MAX_FAVORITES = 100
const FOLDER = '/favorites/'
const FAVORITE_OF = { spaces: 'spaces', cycles: 'cycles', modules: 'modules', views: 'savedViews' } as const

async function folderOf(ctx: Ctx, id: string): Promise<FavoritePlace> {
  const row = (await ctx.db.collection('favoritePlaces').get(id)) as unknown as FavoritePlace | null
  if (!row || row.person !== ctx.user.id || row.path) throw notFound('folder')
  return row
}

async function unfavorite(ctx: Ctx, path: string): Promise<void> {
  const parts = path.split('/').filter(Boolean)
  const kind = parts.length === 4 && parts[0] === 'spaces' && parts[2] === 'views' ? 'views' : parts.length === 2 ? parts[0] : ''
  const name = FAVORITE_OF[kind as keyof typeof FAVORITE_OF]
  if (!name) return
  const row = (await ctx.db.collection(name).get(parts[parts.length - 1]!)) as unknown as { id: string; favorites?: string[] | null } | null
  if (!row) return
  const rest = (row.favorites ?? []).filter((p) => p !== ctx.user.id)
  await ctx.db.collection(name).update(row.id, { favorites: rest.length ? rest : null })
}

const arrangeFavorites = defineAction(
  app,
  {
    description: `Puts the person's favourites in a new order, at the top level or inside one of their folders: each favourite named by its page, e.g. /spaces/<id>, each folder as /favorites/<id>; up to ${MAX_FAVORITES}`,
    effect: 'write',
    input: { folder: f.string({ description: 'Id of the folder they go in; empty: the top level' }), paths: f.json({ required: true, description: 'The pages in their new order, e.g. ["/favorites/…", "/spaces/…"]' }) },
  },
  async (input, ctx) => {
    const paths = input.paths
    if (!Array.isArray(paths) || paths.length > MAX_FAVORITES || paths.some((p) => typeof p !== 'string' || !p.startsWith('/') || p.length > 200)) throw invalid(`paths is a list of at most ${MAX_FAVORITES} pages`)
    const folder = input.folder ? (await folderOf(ctx, input.folder)).id : null
    const rows = (await ctx.db.collection('favoritePlaces').list({ where: { person: ctx.user.id }, limit: 500 })) as unknown as FavoritePlace[]
    const operations: Array<AtomicRecordOperation<typeof app.collections>> = []
    let rank: string | null = null
    for (const path of new Set(paths as string[])) {
      rank = rankBetween(rank, null)
      if (path.startsWith(FOLDER)) {
        const row = rows.find((r) => !r.path && `${FOLDER}${r.id}` === path)
        if (!row) throw notFound('folder')
        if (folder) throw invalid('A folder sits at the top level')
        if (row.rank !== rank) operations.push({ op: 'update', collection: 'favoritePlaces', id: row.id, expectedVersion: row.version, patch: { rank } })
        continue
      }
      const row = rows.find((r) => r.path === path)
      if (!row) operations.push({ op: 'insert', collection: 'favoritePlaces', data: { person: ctx.user.id, path, rank, ...(folder ? { folder } : {}) } })
      else if (row.rank !== rank || (row.folder ?? null) !== folder) operations.push({ op: 'update', collection: 'favoritePlaces', id: row.id, expectedVersion: row.version, patch: { rank, folder } })
    }
    if (operations.length) await ctx.db.atomic({ operations })
    return { arranged: operations.length }
  },
)

const removeFavoriteFolder = defineAction(
  app,
  { description: 'Takes a folder out of the person\'s favourites together with every favourite in it', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const folder = await folderOf(ctx, input.id)
    const inside = (await ctx.db.collection('favoritePlaces').list({ where: { person: ctx.user.id, folder: folder.id }, limit: MAX_FAVORITES })) as unknown as FavoritePlace[]
    for (const row of inside) if (row.path) await unfavorite(ctx, row.path)
    await ctx.db.atomic({ operations: [...inside, folder].map((r) => ({ op: 'delete' as const, collection: 'favoritePlaces' as const, id: r.id, expectedVersion: r.version })) })
    return { removed: inside.length }
  },
)

async function manages(ctx: Ctx, spaceId: string): Promise<Space | null> {
  const space = (await ctx.db.collection('spaces').get(spaceId)) as unknown as Space | null
  if (space && (await spaceAdmin(ctx, space))) return space
  if (!(await workspaceAdmin(ctx))) throw space ? forbidden('Only the admins of the space may do this') : notFound('space')
  return space
}

const setMember = defineAction(
  app,
  {
    description: 'Adds a person to a space or changes their role there (admin or member); for admins of the space and for workspace admins',
    effect: 'write',
    input: { space: f.string({ required: true }), person: f.person({ required: true }), role: f.enum(['admin', 'member'] as const, { required: true }) },
  },
  async (input, ctx) => {
    const space = await manages(ctx, input.space)
    const row = await memberOf(ctx, input.space, input.person)
    if (!row) return ctx.db.collection('members').insert({ space: input.space, person: input.person, role: input.role })
    if (!space && row.role === 'admin' && input.role !== 'admin') throw conflict('Join the space first to change its admins')
    if (space?.owners.includes(input.person) && input.role !== 'admin') throw conflict('The owner of the space stays an admin; hand the space to another admin first')
    return ctx.db.collection('members').update(row.id, { role: input.role }, { expectedVersion: row.version })
  },
)

const addMembers = defineAction(
  app,
  { description: 'Adds several people to a space as members or admins, up to 50 at once; for admins of the space and for workspace admins', effect: 'write', input: { space: f.string({ required: true }), people: f.json({ required: true, description: 'Person ids, e.g. ["…"]' }), role: f.enum(['admin', 'member'] as const, { description: 'Default: member' }) } },
  async (input, ctx) => {
    await manages(ctx, input.space)
    const people = idList(input.people, 'people', 50)
    if (!people.length) throw invalid('people names at least one person')
    const known = new Set((await ctx.people.list({ ids: people, limit: 50 })).map((p) => p.id))
    if (people.some((p) => !known.has(p))) throw invalid('people names members of the workspace')
    const added: string[] = []
    for (const person of people) {
      if (await memberOf(ctx, input.space, person)) continue
      await ctx.db.collection('members').insert({ space: input.space, person, role: input.role ?? 'member' })
      added.push(person)
    }
    return { added }
  },
)

const removeMember = defineAction(
  app,
  {
    description: 'Removes a person from a space; admins of the space and workspace admins remove anyone but the owner, and everyone may leave',
    effect: 'write',
    input: { space: f.string({ required: true }), person: f.person({ required: true }) },
  },
  async (input, ctx) => {
    const row = await memberOf(ctx, input.space, input.person)
    if (!row) return { removed: false }
    const space = input.person === ctx.user.id ? ((await ctx.db.collection('spaces').get(input.space)) as unknown as Space | null) : await manages(ctx, input.space)
    if (!space && row.role === 'admin') throw conflict('Join the space first to change its admins')
    if (space?.owners.includes(input.person)) throw conflict('The owner cannot leave the space; hand it to another admin first')
    await ctx.db.collection('members').delete(row.id)
    return { removed: true }
  },
)

const transferSpace = defineAction(
  app,
  { description: 'Hands a space to another of its admins, who becomes its owner; for admins of the space', effect: 'write', input: { space: f.string({ required: true }), person: f.person({ required: true }) } },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    if ((await memberOf(ctx, space.id, input.person))?.role !== 'admin') throw conflict('The new owner must be an admin of the space')
    return ctx.db.collection('spaces').update(space.id, { owners: [input.person] }, { expectedVersion: space.version })
  },
)

const privateSpaces = defineAction(
  app,
  { description: 'For workspace admins: the private spaces they are not a member of, by their members, so a space whose admins have left can be taken over', effect: 'read', input: {} },
  async (_input, ctx): Promise<{ spaces: PrivateSpace[] }> => {
    if (!(await workspaceAdmin(ctx))) throw forbidden('Only workspace admins see this')
    const rows = (await ctx.db.collection('members').list({ limit: 500 })) as unknown as Member[]
    const visible = new Set(((await ctx.db.collection('spaces').list({ limit: 500 })) as unknown as Space[]).map((s) => s.id))
    const by = new Map<string, PrivateSpace>()
    for (const r of rows) {
      if (visible.has(r.space)) continue
      const entry = by.get(r.space) ?? { space: r.space, members: [] }
      entry.members.push({ person: r.person, role: r.role })
      by.set(r.space, entry)
    }
    return { spaces: [...by.values()] }
  },
)

async function adminOfStage(ctx: Ctx, stageId: string): Promise<{ stage: Stage; space: Space }> {
  const stage = await stageOf(ctx, stageId)
  const space = await spaceOf(ctx, stage.space)
  await requireSpaceAdmin(ctx, space)
  writable(space)
  return { stage, space }
}

function hexColor(color: string | null | undefined): void {
  if (color && !/^#[0-9a-f]{6}$/i.test(color)) throw invalid('color is a hex colour such as #16a34a')
}

const addStage = defineAction(
  app,
  {
    description: 'Adds a stage (a column of the board) to a space, in one of the five categories, with an optional colour and description; for admins of the space',
    effect: 'write',
    input: { space: f.string({ required: true }), name: f.string({ required: true, maxLength: 40 }), category: f.enum(CATEGORIES, { required: true }), color: f.string({ maxLength: 7, description: 'Hex colour, e.g. #16a34a' }), description: f.text({ maxLength: 500 }) },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    writable(space)
    hexColor(input.color)
    const all = await stagesOf(ctx, space.id)
    if (all.length >= MAX_STAGES) throw conflict(`A space has at most ${MAX_STAGES} stages`)
    const same = all.filter((s) => CATEGORIES.indexOf(s.category) <= CATEGORIES.indexOf(input.category))
    const before = same[same.length - 1]
    const after = all[same.length]
    const position = before && after ? (before.position + after.position) / 2 : before ? before.position + 1 : after ? after.position - 1 : 1
    return ctx.db.collection('stages').insert({ space: space.id, name: trimmed(input.name, 'name'), category: input.category, position, ...(input.color ? { color: input.color } : {}), ...(input.description?.trim() ? { description: input.description.trim() } : {}) })
  },
)

const renameStage = defineAction(
  app,
  {
    description: 'Renames a stage of a space and sets its colour and description; for admins of the space',
    effect: 'write',
    input: { id: f.string({ required: true }), name: f.string({ required: true, maxLength: 40 }), color: f.string({ maxLength: 7, description: 'Hex colour, e.g. #16a34a; empty: none' }), description: f.text({ maxLength: 500 }) },
  },
  async (input, ctx) => {
    const { stage } = await adminOfStage(ctx, input.id)
    hexColor(input.color)
    const patch = { name: trimmed(input.name, 'name'), ...(input.color != null ? { color: input.color || null } : {}), ...(input.description != null ? { description: input.description.trim() || null } : {}) }
    return ctx.db.collection('stages').update(stage.id, patch, { expectedVersion: stage.version })
  },
)

const moveStage = defineAction(
  app,
  {
    description: 'Moves a stage to another place in the order of its space: before the stage named, or to the end; for admins of the space',
    effect: 'write',
    input: { id: f.string({ required: true }), before: f.string({ description: 'Id of the stage it goes in front of; empty: to the end' }) },
  },
  async (input, ctx) => {
    const { stage } = await adminOfStage(ctx, input.id)
    const others = (await stagesOf(ctx, stage.space)).filter((s) => s.id !== stage.id)
    const at = input.before ? others.findIndex((s) => s.id === input.before) : others.length
    if (at < 0) throw invalid('before names a stage of the same space')
    const prev = others[at - 1]
    const next = others[at]
    const position = prev && next ? (prev.position + next.position) / 2 : prev ? prev.position + 1 : next ? next.position - 1 : 1
    return ctx.db.collection('stages').update(stage.id, { position }, { expectedVersion: stage.version })
  },
)

const emptyStage = defineAction(
  app,
  {
    description: 'Moves the tasks of one stage to the end of another stage of the same space, up to 100 per call; says how many are left. For admins of the space, before a stage is removed',
    effect: 'write',
    input: { from: f.string({ required: true }), to: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const { stage } = await adminOfStage(ctx, input.from)
    const to = await stageOf(ctx, input.to)
    if (to.space !== stage.space || to.id === stage.id) throw invalid('to names another stage of the same space')
    const batch = (await ctx.db.collection('tasks').list({ where: { stage: stage.id }, orderBy: { field: 'rank', direction: 'asc' }, limit: 100 })) as unknown as Task[]
    let rank = await lastRank(ctx, to.id)
    for (const t of batch) {
      await ranked(async (retry) => {
        rank = rankAfter(retry ? await lastRank(ctx, to.id) : rank)
        await ctx.db.collection('tasks').update(t.id, { stage: to.id, state: to.category, rank, ...closing(t.state, to.category) })
      })
    }
    return { moved: batch.length, left: await ctx.db.collection('tasks').count({ stage: stage.id }) }
  },
)

const removeStage = defineAction(
  app,
  { description: 'Removes an empty stage from a space; every category keeps at least one stage. For admins of the space', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const { stage, space } = await adminOfStage(ctx, input.id)
    if (space.defaultStage === stage.id) throw conflict('New tasks start in this stage; make another stage the default first')
    if (!(await stagesOf(ctx, stage.space)).some((s) => s.id !== stage.id && s.category === stage.category)) throw conflict('Every category keeps at least one stage')
    if (await ctx.db.collection('tasks').count({ stage: stage.id })) throw conflict('The stage still has tasks; move them to another stage first')
    await ctx.db.collection('stages').delete(stage.id)
    return { removed: true }
  },
)

const setEstimates = defineAction(
  app,
  {
    description: `Sets how the tasks of a space are sized: points (numbers such as 1, 2, 3, 5, 8) or categories (names such as S, M, L), with up to ${MAX_ESTIMATES} values, or turns estimates off. Values left out are removed from the tasks that had them; turning off keeps them for later. For admins of the space`,
    effect: 'write',
    input: {
      space: f.string({ required: true }),
      kind: f.enum(ESTIMATE_KINDS, { description: 'Empty: estimates off' }),
      values: f.json({ description: 'The values in order, e.g. ["1", "2", "3", "5", "8"] or ["S", "M", "L"]' }),
    },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    writable(space)
    if (!input.kind) return ctx.db.collection('spaces').update(space.id, { estimates: null }, { expectedVersion: space.version })
    const raw = Array.isArray(input.values) ? (input.values as unknown[]) : []
    const names = [...new Set(raw.map((v) => (typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '')))]
    if (!names.length || names.length > MAX_ESTIMATES || names.length !== raw.length || names.some((n) => !n || n.length > 20)) {
      throw invalid(`values is a list of 1 to ${MAX_ESTIMATES} different values of up to 20 characters`)
    }
    const points = input.kind === 'points'
    if (points && names.some((n) => !/^\d+(\.\d+)?$/.test(n) || Number(n) > 1000)) throw invalid('Points are numbers from 0 to 1000')
    const ordered = points ? [...names].sort((a, b) => Number(a) - Number(b)) : names
    const existing = (await ctx.db.collection('estimates').list({ where: { space: space.id }, limit: MAX_ESTIMATES * 2 })) as unknown as Estimate[]
    for (const e of existing) if (!ordered.includes(e.name)) await ctx.db.collection('estimates').delete(e.id)
    for (const [i, name] of ordered.entries()) {
      const was = existing.find((e) => e.name === name)
      const data = { position: i + 1, points: points ? Number(name) : null }
      if (!was) await ctx.db.collection('estimates').insert({ space: space.id, name, ...data })
      else if (was.position !== data.position || (was.points ?? null) !== data.points) await ctx.db.collection('estimates').update(was.id, data)
    }
    return space.estimates === input.kind ? space : ctx.db.collection('spaces').update(space.id, { estimates: input.kind }, { expectedVersion: space.version })
  },
)

async function estimateIn(ctx: Ctx, space: Space, id: string): Promise<string> {
  const estimate = (await ctx.db.collection('estimates').get(id)) as unknown as Estimate | null
  if (!space.estimates || !estimate || estimate.space !== space.id) throw invalid('estimate names an estimate value of the task\'s space')
  return estimate.id
}

async function editable(ctx: Ctx, spaceId: string): Promise<Space> {
  const space = await spaceOf(ctx, spaceId)
  writable(space)
  return space
}

async function typeIn(ctx: Ctx, space: Space, id: string): Promise<TaskType> {
  const type = (await ctx.db.collection('taskTypes').get(id)) as unknown as TaskType | null
  if (!type || type.space !== space.id) throw invalid('type names a work item type of the space')
  return type
}

async function fieldsOf(ctx: Ctx, type: string): Promise<TaskField[]> {
  return (await ctx.db.collection('taskFields').list({ where: { taskType: type }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_FIELDS * 2 })) as unknown as TaskField[]
}

async function adminOfType(ctx: Ctx, id: string): Promise<{ type: TaskType; space: Space }> {
  const type = (await ctx.db.collection('taskTypes').get(id)) as unknown as TaskType | null
  if (!type) throw notFound('work item type')
  const space = await spaceOf(ctx, type.space)
  await requireSpaceAdmin(ctx, space)
  writable(space)
  return { type, space }
}

function optionsFrom(value: unknown, before: FieldOption[] = []): FieldOption[] {
  if (!Array.isArray(value) || value.length > MAX_OPTIONS) throw invalid(`options is a list of up to ${MAX_OPTIONS} choices`)
  const out: FieldOption[] = []
  for (const raw of value as unknown[]) {
    const item = typeof raw === 'string' ? { label: raw } : raw && typeof raw === 'object' ? (raw as { id?: unknown; label?: unknown }) : null
    const label = typeof item?.label === 'string' ? item.label.trim() : ''
    if (!label || label.length > 60) throw invalid('every option has a label of up to 60 characters')
    const id = typeof item?.id === 'string' && before.some((o) => o.id === item.id) ? item.id : crypto.randomUUID().slice(0, 8)
    if (out.some((o) => o.label === label)) throw invalid(`the option ${label} is there twice`)
    out.push({ id, label })
  }
  return out
}

async function fieldValue(ctx: Ctx, field: TaskField, raw: unknown): Promise<FieldValue | null> {
  if (raw == null || raw === '' || (Array.isArray(raw) && !raw.length)) return null
  const bad = (what: string) => invalid(`${field.name}: ${what}`)
  const ids = (field.options ?? []).map((o) => o.id)
  switch (field.kind) {
    case 'multi-select': {
      if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string' || !ids.includes(v))) throw bad('choose from its options')
      return [...new Set(raw as string[])]
    }
    case 'select':
      if (typeof raw !== 'string' || !ids.includes(raw)) throw bad('choose one of its options')
      return raw
    case 'number':
      if (typeof raw !== 'string' && typeof raw !== 'number') throw bad('a number')
      if (!Number.isFinite(Number(raw)) || String(raw).trim() === '') throw bad('a number')
      return String(Number(raw))
    case 'date':
      if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw bad('a day as YYYY-MM-DD')
      return raw
    case 'checkbox':
      if (raw !== 'true' && raw !== 'false' && raw !== true && raw !== false) throw bad('true or false')
      return String(raw)
    case 'person':
      if (typeof raw !== 'string') throw bad('a member of the workspace')
      return (await peopleIn(ctx, [raw]))[0]!
    case 'url':
      if (typeof raw !== 'string') throw bad('a web address')
      return webAddress(raw)
    default:
      if (typeof raw !== 'string' || raw.length > 2000) throw bad('text of up to 2000 characters')
      return raw
  }
}

async function valuesFor(ctx: Ctx, type: string | null, current: Record<string, FieldValue>, patch: unknown): Promise<Record<string, FieldValue> | null> {
  const fields = type ? await fieldsOf(ctx, type) : []
  const next: Record<string, FieldValue> = Object.fromEntries(Object.entries(current).filter(([id]) => fields.some((f) => f.id === id)))
  if (patch != null) {
    if (typeof patch !== 'object' || Array.isArray(patch)) throw invalid('values maps property ids to values')
    for (const [id, raw] of Object.entries(patch as Record<string, unknown>)) {
      const field = fields.find((f) => f.id === id)
      if (!field) throw invalid('values names properties of the task\'s type')
      const value = await fieldValue(ctx, field, raw)
      if (value === null) delete next[id]
      else next[id] = value
    }
  }
  return Object.keys(next).length ? next : null
}

const addTaskType = defineAction(
  app,
  { description: `Adds a work item type such as Bug or Feature to a space, up to ${MAX_TYPES}; its tasks get the custom properties of the type. For admins of the space`, effect: 'write', input: { space: f.string({ required: true }), name: f.string({ required: true, maxLength: 40 }), icon: f.enum(SPACE_ICONS), description: f.text({ maxLength: 500 }) } },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    writable(space)
    const all = (await ctx.db.collection('taskTypes').list({ where: { space: space.id }, orderBy: { field: 'position', direction: 'desc' }, limit: MAX_TYPES + 1 })) as unknown as TaskType[]
    if (all.length >= MAX_TYPES) throw conflict(`A space has at most ${MAX_TYPES} work item types`)
    const next = (all[0]?.position ?? 0) + 1
    return ctx.db.collection('taskTypes').insert({ space: space.id, name: trimmed(input.name, 'name'), position: next, ...(input.icon ? { icon: input.icon } : {}), ...(input.description ? { description: input.description } : {}) })
  },
)

const updateTaskType = defineAction(
  app,
  { description: 'Renames a work item type or changes its icon or description; for admins of the space', effect: 'write', input: { id: f.string({ required: true }), name: f.string({ maxLength: 40 }), icon: f.enum(SPACE_ICONS), description: f.text({ maxLength: 500 }) } },
  async (input, ctx) => {
    const { type } = await adminOfType(ctx, input.id)
    return ctx.db.collection('taskTypes').update(type.id, { ...(input.name != null ? { name: trimmed(input.name, 'name') } : {}), ...(input.icon ? { icon: input.icon } : {}), ...(input.description != null ? { description: input.description || null } : {}) }, { expectedVersion: type.version })
  },
)

const removeTaskType = defineAction(
  app,
  { description: 'Removes a work item type and its custom properties once no task has the type any more; for admins of the space', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const { type } = await adminOfType(ctx, input.id)
    const used = await ctx.db.collection('tasks').count({ type: type.id })
    if (used) throw conflict(`${used} tasks have this type; give them another type first`)
    for (const field of await fieldsOf(ctx, type.id)) await ctx.db.collection('taskFields').delete(field.id)
    await ctx.db.collection('taskTypes').delete(type.id)
    return { deleted: true }
  },
)

const addTaskField = defineAction(
  app,
  { description: `Adds a custom property to a work item type, up to ${MAX_FIELDS}: text, number, select or multi-select (with options, a list of labels), date, person, checkbox or url. For admins of the space`, effect: 'write', input: { taskType: f.string({ required: true }), name: f.string({ required: true, maxLength: 40 }), kind: f.enum(FIELD_KINDS, { required: true }), options: f.json({ description: 'For select and multi-select: the choices, e.g. ["Low", "High"]' }) } },
  async (input, ctx) => {
    const { type, space } = await adminOfType(ctx, input.taskType)
    const all = await fieldsOf(ctx, type.id)
    if (all.length >= MAX_FIELDS) throw conflict(`A work item type has at most ${MAX_FIELDS} properties`)
    const choice = input.kind === 'select' || input.kind === 'multi-select'
    const options = choice ? optionsFrom(input.options ?? []) : null
    const next = (all[all.length - 1]?.position ?? 0) + 1
    return ctx.db.collection('taskFields').insert({ space: space.id, taskType: type.id, name: trimmed(input.name, 'name'), kind: input.kind, position: next, ...(options ? { options } : {}) })
  },
)

const updateTaskField = defineAction(
  app,
  { description: 'Renames a custom property or changes the options of a select or multi-select (keep an option\'s id to keep the values that chose it); for admins of the space', effect: 'write', input: { id: f.string({ required: true }), name: f.string({ maxLength: 40 }), options: f.json({ description: 'All choices afterwards: [{ id?, label }] or labels' }) } },
  async (input, ctx) => {
    const field = (await ctx.db.collection('taskFields').get(input.id)) as unknown as TaskField | null
    if (!field) throw notFound('property')
    await adminOfType(ctx, field.taskType)
    const choice = field.kind === 'select' || field.kind === 'multi-select'
    if (input.options != null && !choice) throw invalid('only a select or multi-select has options')
    return ctx.db.collection('taskFields').update(field.id, { ...(input.name != null ? { name: trimmed(input.name, 'name') } : {}), ...(input.options != null ? { options: optionsFrom(input.options, field.options ?? []) } : {}) }, { expectedVersion: field.version })
  },
)

const removeTaskField = defineAction(
  app,
  { description: 'Removes a custom property from its work item type; the values tasks had for it are no longer shown. For admins of the space', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const field = (await ctx.db.collection('taskFields').get(input.id)) as unknown as TaskField | null
    if (!field) throw notFound('property')
    await adminOfType(ctx, field.taskType)
    await ctx.db.collection('taskFields').delete(field.id)
    return { deleted: true }
  },
)

const saveTemplate = defineAction(
  app,
  {
    description: `Adds a task template to a space or changes one (with id): a name and what a new task starts with (title, description, type, priority, labels, assignees, custom property values). Up to ${MAX_TEMPLATES} per space; for admins of the space`,
    effect: 'write',
    input: {
      space: f.string({ required: true }),
      id: f.string({ description: 'The template to change; empty: a new one' }),
      name: f.string({ required: true, maxLength: 60 }),
      title: f.string({ maxLength: 300 }),
      description: f.text({ maxLength: 50000 }),
      type: f.string({ description: 'Id of a work item type of the space' }),
      priority: f.number({ integer: true, min: 0, max: 4 }),
      labels: f.json({ description: 'Ids of labels' }),
      assignees: f.json({ description: 'Person ids' }),
      values: f.json({ description: 'Custom property values by property id' }),
    },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    writable(space)
    const type = input.type ? (await typeIn(ctx, space, input.type)).id : null
    if (input.values != null && !type) throw invalid('values need a type')
    const fields = {
      name: trimmed(input.name, 'name'),
      title: input.title?.trim() ? input.title : null,
      description: input.description || null,
      type,
      priority: input.priority || null,
      labels: input.labels != null && idList(input.labels, 'labels', 100).length ? idList(input.labels, 'labels', 100) : null,
      assignees: input.assignees != null && (await peopleIn(ctx, input.assignees)).length ? await peopleIn(ctx, input.assignees) : null,
      values: type ? await valuesFor(ctx, type, {}, input.values) : null,
    }
    if (input.id) {
      const before = (await ctx.db.collection('taskTemplates').get(input.id)) as unknown as TaskTemplate | null
      if (!before || before.space !== space.id) throw notFound('template')
      return ctx.db.collection('taskTemplates').update(before.id, fields, { expectedVersion: before.version })
    }
    if ((await ctx.db.collection('taskTemplates').count({ space: space.id })) >= MAX_TEMPLATES) throw conflict(`A space has at most ${MAX_TEMPLATES} templates`)
    return ctx.db.collection('taskTemplates').insert({ space: space.id, ...fields })
  },
)

const removeTemplate = defineAction(
  app,
  { description: 'Removes a task template; tasks made from it stay as they are. For admins of the space', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const template = (await ctx.db.collection('taskTemplates').get(input.id)) as unknown as TaskTemplate | null
    if (!template) throw notFound('template')
    const space = await spaceOf(ctx, template.space)
    await requireSpaceAdmin(ctx, space)
    await ctx.db.collection('taskTemplates').delete(template.id)
    return { deleted: true }
  },
)

const createTask = defineAction(
  app,
  {
    description: 'Creates a task in a space and returns its key, e.g. DESK-12. Without a stage it goes to the default stage of the space, else the first to-do stage; without assignees it goes to the default assignee of the space. With a parent it becomes a subtask of that task. The assignees are told',
    effect: 'write',
    input: {
      space: f.string({ required: true }),
      title: f.string({ required: true, maxLength: 300 }),
      description: f.text({ maxLength: 50000, description: 'Markdown' }),
      stage: f.string({ description: 'Id of a stage of the space' }),
      assignees: f.json({ description: `Person ids of up to ${MAX_ASSIGNEES} people who do it, e.g. ["…"]` }),
      priority: f.number({ integer: true, min: 0, max: 4, description: '0 none, 1 low, 2 medium, 3 high, 4 urgent' }),
      labels: f.json({ description: 'Ids of labels, e.g. ["…"]' }),
      estimate: f.string({ description: 'Id of an estimate value of the space' }),
      cycle: f.string({ description: 'Id of a cycle of the space that is not completed' }),
      modules: f.json({ description: 'Ids of modules of the space, e.g. ["…"]' }),
      start: f.date(),
      due: f.date(),
      parent: f.string({ description: 'Id of the task this one is a subtask of' }),
      type: f.string({ description: 'Id of a work item type of the space' }),
      values: f.json({ description: 'Values of the type\'s custom properties by property id, e.g. {"…": "High"}' }),
    },
  },
  async (input, ctx) => {
    const space = await editable(ctx, input.space)
    const type = input.type ? (await typeIn(ctx, space, input.type)).id : null
    if (input.values != null && !type) throw invalid('values need a type')
    const values = type ? await valuesFor(ctx, type, {}, input.values) : null
    const estimate = input.estimate ? await estimateIn(ctx, space, input.estimate) : null
    const cycle = input.cycle ? await cycleIn(ctx, space, input.cycle) : null
    const assignees = input.assignees == null && space.defaultAssignee ? [space.defaultAssignee] : await peopleIn(ctx, input.assignees)
    const modules = input.modules != null ? await modulesIn(ctx, space, input.modules) : []
    span(input.start, input.due)
    const stages = await stagesOf(ctx, space.id)
    const stage = input.stage ? stages.find((s) => s.id === input.stage) : (stages.find((s) => s.id === space.defaultStage) ?? stages.find((s) => s.category === 'todo') ?? stages[0])
    if (!stage) throw invalid('stage names a stage of the space')
    if (input.parent) {
      const parent = await taskOf(ctx, input.parent)
      if (parent.space !== space.id) throw invalid('A subtask is in the space of its parent')
      if (parent.parent) throw conflict('A subtask cannot have subtasks of its own')
    }
    const me = ctx.user.id
    const named = input.description ? await peopleNamed(ctx, input.description) : []
    const task = (await ranked(async () => ctx.db.collection('tasks').insert({
      space: space.id,
      title: trimmed(input.title, 'title'),
      stage: stage.id,
      state: stage.category,
      priority: input.priority ?? 0,
      rank: rankAfter(await lastRank(ctx, stage.id)),
      subscribers: [...new Set([me, ...assignees])],
      author: me,
      ...(input.description ? { description: input.description } : {}),
      ...(named.length ? { mentioned: named } : {}),
      ...(assignees.length ? { assignees } : {}),
      ...(input.start ? { start: input.start } : {}),
      ...(input.due ? { due: input.due } : {}),
      ...(input.parent ? { parent: input.parent } : {}),
      ...(input.labels != null ? { labels: idList(input.labels, 'labels', 100) } : {}),
      ...(estimate ? { estimate } : {}),
      ...(cycle ? { cycle } : {}),
      ...(modules.length ? { modules } : {}),
      ...(type ? { type } : {}),
      ...(values ? { values } : {}),
      ...closing(null, stage.category),
      ...(ctx.user.agent ? { viaAgent: true } : {}),
    }))) as unknown as Task
    const key = taskKey(space.key, task.number)
    await tell(ctx, task, key, assignees, 'A task was assigned to you', 'assigned')
    return { id: task.id, key, task }
  },
)

const updateTask = defineAction(
  app,
  {
    description: 'Changes the title, description, assignees, priority, labels, estimate, cycle, modules, start or due date, parent, work item type or custom property values of a task. Name a field in clear to empty it (assignees, start, due, description, estimate, cycle, type, parent). The parent is a top-level task of the same space, and a task with subtasks gets none. New assignees are told',
    effect: 'write',
    input: {
      id: f.string({ required: true }),
      title: f.string({ maxLength: 300 }),
      description: f.text({ maxLength: 50000 }),
      assignees: f.json({ description: 'Person ids of all who do it afterwards' }),
      priority: f.number({ integer: true, min: 0, max: 4 }),
      labels: f.json({ description: 'Ids of all labels the task has afterwards' }),
      estimate: f.string({ description: 'Id of an estimate value of the space' }),
      cycle: f.string({ description: 'Id of a cycle of the space that is not completed' }),
      modules: f.json({ description: 'Ids of all modules the task is in afterwards' }),
      start: f.date(),
      due: f.date(),
      parent: f.string({ description: 'Id of the task this one becomes a subtask of' }),
      type: f.string({ description: 'Id of a work item type of the space; values of properties the new type lacks are dropped' }),
      values: f.json({ description: 'Values to set by property id; empty or null removes one' }),
      clear: f.json({ description: 'Fields to empty, e.g. ["assignees", "due"]' }),
    },
  },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    const space = await editable(ctx, task.space)
    const clear = Array.isArray(input.clear) ? (input.clear as unknown[]) : []
    const clearable = ['assignees', 'start', 'due', 'description', 'estimate', 'cycle', 'type', 'parent']
    if (clear.some((c) => typeof c !== 'string' || !clearable.includes(c))) throw invalid(`clear names ${clearable.join(', ')}`)
    const parent = clear.includes('parent') ? null : input.parent && input.parent !== task.parent ? input.parent : undefined
    if (parent) {
      if (parent === task.id) throw invalid('A task is not its own parent')
      const above = await taskOf(ctx, parent)
      if (above.space !== task.space) throw invalid('A subtask is in the space of its parent')
      if (above.parent) throw conflict('A subtask cannot have subtasks of its own')
      if (await ctx.db.collection('tasks').count({ parent: task.id })) throw conflict('A task with subtasks cannot become a subtask')
    }
    const estimate = clear.includes('estimate') ? null : input.estimate ? await estimateIn(ctx, space, input.estimate) : undefined
    const cycle = clear.includes('cycle') ? null : input.cycle && input.cycle !== task.cycle ? await cycleIn(ctx, space, input.cycle) : undefined
    const assignees = clear.includes('assignees') ? null : input.assignees != null ? await peopleIn(ctx, input.assignees) : undefined
    const added = (assignees ?? []).filter((p) => !(task.assignees ?? []).includes(p))
    const start = clear.includes('start') ? null : (input.start ?? undefined)
    const due = clear.includes('due') ? null : (input.due ?? undefined)
    span(start === undefined ? task.start : start, due === undefined ? task.due : due)
    const type = clear.includes('type') ? null : input.type ? (await typeIn(ctx, space, input.type)).id : (task.type ?? null)
    if (input.values != null && !type) throw invalid('values need a type')
    const typed = type !== (task.type ?? null) || input.values != null ? { type, values: await valuesFor(ctx, type, task.values ?? {}, input.values) } : {}
    const named = input.description != null ? await peopleNamed(ctx, input.description) : []
    const patch = {
      ...typed,
      ...(input.title != null ? { title: trimmed(input.title, 'title') } : {}),
      ...(clear.includes('description') ? { description: null } : input.description != null ? { description: input.description } : {}),
      ...(named.some((p) => !(task.mentioned ?? []).includes(p)) ? { mentioned: [...new Set([...(task.mentioned ?? []), ...named])].slice(0, 200) } : {}),
      ...(assignees !== undefined ? { assignees: assignees?.length ? assignees : null } : {}),
      ...(added.some((p) => !(task.subscribers ?? []).includes(p)) ? { subscribers: [...new Set([...(task.subscribers ?? []), ...added])] } : {}),
      ...(input.priority != null ? { priority: input.priority } : {}),
      ...(input.labels != null ? { labels: idList(input.labels, 'labels', 100) } : {}),
      ...(estimate !== undefined ? { estimate } : {}),
      ...(cycle !== undefined ? { cycle } : {}),
      ...(input.modules != null ? { modules: await modulesIn(ctx, space, input.modules) } : {}),
      ...(start !== undefined ? { start } : {}),
      ...(due !== undefined ? { due } : {}),
      ...(parent !== undefined ? { parent } : {}),
    }
    const next = (await ctx.db.collection('tasks').update(task.id, patch, { expectedVersion: task.version })) as unknown as Task
    if (added.length) await tell(ctx, next, taskKey(space.key, next.number), added, 'A task was assigned to you', 'assigned')
    return next
  },
)

const moveTask = defineAction(
  app,
  {
    description: 'Moves a task to a stage of its space and to a place in it: before or after the task named, or to the end. Moving it to a done or cancelled stage closes it and tells its subscribers',
    effect: 'write',
    input: {
      id: f.string({ required: true }),
      stage: f.string({ required: true }),
      before: f.string({ description: 'Id of the task it goes in front of' }),
      after: f.string({ description: 'Id of the task it goes behind' }),
    },
  },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    const space = await editable(ctx, task.space)
    const stage = await stageOf(ctx, input.stage)
    if (stage.space !== task.space) throw invalid('stage names a stage of the task\'s space')
    const neighbour = async (id: string | null | undefined) => {
      if (!id) return null
      const t = await taskOf(ctx, id)
      if (t.stage !== stage.id || t.id === task.id) throw invalid('before and after name other tasks of the target stage')
      return t
    }
    const moved = await ranked(async (): Promise<Task | null> => {
      const before = await neighbour(input.before)
      const after = await neighbour(input.after)
      let rank: string
      if (before) {
        const prev = (await ctx.db.collection('tasks').list({ where: { stage: stage.id, rank: { lt: before.rank } }, orderBy: { field: 'rank', direction: 'desc' }, limit: 2 })) as unknown as Task[]
        rank = rankBetween(prev.find((t) => t.id !== task.id)?.rank ?? null, before.rank)
      } else if (after) {
        const next = (await ctx.db.collection('tasks').list({ where: { stage: stage.id, rank: { gt: after.rank } }, orderBy: { field: 'rank', direction: 'asc' }, limit: 2 })) as unknown as Task[]
        rank = rankBetween(after.rank, next.find((t) => t.id !== task.id)?.rank ?? null)
      } else {
        const last = await lastRank(ctx, stage.id)
        if (last !== null && last === task.rank && task.stage === stage.id) return null
        rank = rankAfter(last)
      }
      return (await ctx.db.collection('tasks').update(task.id, { stage: stage.id, state: stage.category, rank, ...closing(task.state, stage.category) }, { expectedVersion: task.version })) as unknown as Task
    })
    if (!moved) return task
    if (CLOSED.includes(stage.category) && !CLOSED.includes(task.state)) {
      await tell(ctx, moved, taskKey(space.key, moved.number), moved.subscribers ?? [], stage.category === 'done' ? 'A task is done' : 'A task was cancelled', 'closed')
    }
    return moved
  },
)

const moveToSpace = defineAction(
  app,
  {
    description: 'Moves a task to another space. It gets a new key there and its old key keeps finding it. A subtask or a task with subtasks stays where it is',
    effect: 'write',
    input: { id: f.string({ required: true }), space: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    const from = await editable(ctx, task.space)
    const to = await editable(ctx, input.space)
    if (to.id === from.id) return { id: task.id, key: taskKey(from.key, task.number) }
    if (task.parent || await ctx.db.collection('tasks').count({ parent: task.id })) throw conflict('A subtask or a task with subtasks cannot move to another space')
    const stages = await stagesOf(ctx, to.id)
    const stage = stages.find((s) => s.category === task.state) ?? stages.find((s) => s.category === 'todo') ?? stages[0]
    if (!stage) throw conflict('The space has no stages')
    const oldKey = taskKey(from.key, task.number)
    const out = await ranked(async () => ctx.db.atomic({
      operations: [
        { op: 'insert', collection: 'aliases', data: { task: task.id, key: oldKey } },
        { op: 'update', collection: 'tasks', id: task.id, expectedVersion: task.version, patch: { space: to.id, stage: stage.id, state: stage.category, rank: rankAfter(await lastRank(ctx, stage.id)), estimate: null, cycle: null, modules: null, ...closing(task.state, stage.category) } },
      ],
    }))
    return { id: task.id, key: taskKey(to.key, (out.results[1] as unknown as Task).number) }
  },
)

const archiveTask = defineAction(
  app,
  { description: 'Archives a done or cancelled task, taking it off the board and the lists while search still finds it, or brings it back', effect: 'write', input: { id: f.string({ required: true }), archived: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    await editable(ctx, task.space)
    if (input.archived && task.state !== 'done' && task.state !== 'cancelled') throw conflict('Only done or cancelled tasks are archived')
    return ctx.db.collection('tasks').update(task.id, { archived: input.archived ? true : null }, { expectedVersion: task.version })
  },
)

const DEPENDENTS = ['comments', 'attachments', 'links', 'reactions', 'aliases'] as const

async function purgeTask(ctx: Ctx, task: Task): Promise<void> {
  for (const name of DEPENDENTS) {
    for (;;) {
      const rows = (await ctx.db.collection(name).list({ where: { task: task.id }, limit: 200 })) as unknown as Array<{ id: string }>
      for (const r of rows) await ctx.db.collection(name).delete(r.id)
      if (rows.length < 200) break
    }
  }
  for (const where of [{ task: task.id }, { other: task.id }] as Where[]) {
    for (const r of (await ctx.db.collection('relations').list({ where, limit: 500 })) as unknown as Array<{ id: string }>) await ctx.db.collection('relations').delete(r.id)
  }
  for (const sub of (await ctx.db.collection('tasks').list({ where: { parent: task.id }, limit: 500 })) as unknown as Task[]) await ctx.db.collection('tasks').update(sub.id, { parent: null })
  await ctx.db.collection('tasks').delete(task.id)
}

const deleteTask = defineAction(
  app,
  { description: 'Deletes a task for good with its comments, files, links, reactions and relations; its subtasks stay without a parent. For who created it and admins of the space', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    const space = await editable(ctx, task.space)
    if (task.author !== ctx.user.id) await requireSpaceAdmin(ctx, space)
    await purgeTask(ctx, task)
    return { deleted: true }
  },
)

const subscribe = defineAction(
  app,
  { description: 'Subscribes the person to a task, so they are told about comments and when it closes, or unsubscribes them', effect: 'write', input: { id: f.string({ required: true }), on: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    const rest = (task.subscribers ?? []).filter((p) => p !== ctx.user.id)
    return ctx.db.collection('tasks').update(task.id, { subscribers: input.on ? [...rest, ctx.user.id] : rest })
  },
)

const addComment = defineAction(
  app,
  { description: 'Comments on a task. Subscribers and people mentioned as @[Name](person:id) are told, and the author and those mentioned become subscribers', effect: 'write', input: { task: f.string({ required: true }), text: f.text({ required: true, maxLength: 20000 }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.task)
    const space = await editable(ctx, task.space)
    const text = trimmed(input.text, 'text')
    const mentioned = await peopleNamed(ctx, text)
    const comment = await ctx.db.collection('comments').insert({ task: task.id, author: ctx.user.id, text, ...(mentioned.length ? { mentions: mentioned } : {}), ...(ctx.user.agent ? { viaAgent: true } : {}) })
    const subscribers = [...new Set([...(task.subscribers ?? []), ctx.user.id, ...mentioned])].slice(0, 200)
    const mentions = [...new Set([...(task.mentioned ?? []), ...mentioned])].slice(0, 200)
    const grown = { ...(subscribers.length !== (task.subscribers ?? []).length ? { subscribers } : {}), ...(mentions.length !== (task.mentioned ?? []).length ? { mentioned: mentions } : {}) }
    if (Object.keys(grown).length) await ctx.db.collection('tasks').update(task.id, grown)
    const key = taskKey(space.key, task.number)
    await tell(ctx, task, key, mentioned, 'You were mentioned in a comment', 'mentioned')
    await tell(ctx, task, key, subscribers.filter((p) => !mentioned.includes(p)), 'New comment on a task', 'commented')
    return comment
  },
)

async function ownComment(ctx: Ctx, id: string): Promise<{ comment: Comment; task: Task; space: Space }> {
  const comment = (await ctx.db.collection('comments').get(id)) as unknown as Comment | null
  if (!comment) throw notFound('comment')
  const task = await taskOf(ctx, comment.task)
  return { comment, task, space: await editable(ctx, task.space) }
}

const editComment = defineAction(
  app,
  { description: 'Changes the text of the person\'s own comment', effect: 'write', input: { id: f.string({ required: true }), text: f.text({ required: true, maxLength: 20000 }) } },
  async (input, ctx) => {
    const { comment } = await ownComment(ctx, input.id)
    if (comment.author !== ctx.user.id) throw forbidden('Only the author changes a comment')
    return ctx.db.collection('comments').update(comment.id, { text: trimmed(input.text, 'text'), edited: true }, { expectedVersion: comment.version })
  },
)

const deleteComment = defineAction(
  app,
  { description: 'Deletes a comment; its author and the admins of the space may', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const { comment, space } = await ownComment(ctx, input.id)
    if (comment.author !== ctx.user.id && !(await spaceAdmin(ctx, space))) throw forbidden('Only the author and the admins of the space delete a comment')
    await ctx.db.collection('comments').delete(comment.id)
    return { deleted: true }
  },
)

const attachFile = defineAction(
  app,
  { description: 'Attaches uploaded files to a task, up to 20 at once', effect: 'write', input: { task: f.string({ required: true }), files: f.json({ required: true, description: 'The uploaded files, as files.upload returned them' }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.task)
    await editable(ctx, task.space)
    const files = Array.isArray(input.files) ? (input.files as FileRef[]) : []
    if (!files.length || files.length > 20) throw invalid('files is a list of 1 to 20 uploaded files')
    for (const file of files) await ctx.db.collection('attachments').insert({ task: task.id, file })
    return { attached: files.length }
  },
)

const removeAttachment = defineAction(
  app,
  { description: 'Removes an attachment from a task', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const row = (await ctx.db.collection('attachments').get(input.id)) as unknown as { id: string; task: string } | null
    if (!row) throw notFound('attachment')
    await editable(ctx, (await taskOf(ctx, row.task)).space)
    await ctx.db.collection('attachments').delete(row.id)
    return { removed: true }
  },
)

async function cycleOf(ctx: Ctx, id: string): Promise<Cycle> {
  const cycle = (await ctx.db.collection('cycles').get(id)) as unknown as Cycle | null
  if (!cycle) throw notFound('cycle')
  return cycle
}

async function planning(ctx: Ctx, spaceId: string): Promise<Space> {
  const space = await editable(ctx, spaceId)
  if (!space.cycles) throw conflict('The space does not plan in cycles; an admin of the space turns them on in its settings')
  return space
}

async function cycleIn(ctx: Ctx, space: Space, id: string): Promise<string> {
  const cycle = (await ctx.db.collection('cycles').get(id)) as unknown as Cycle | null
  if (!space.cycles || !cycle || cycle.space !== space.id) throw invalid('cycle names a cycle of the task\'s space')
  if (cycleStatus(cycle) === 'completed') throw conflict('A completed cycle takes no more tasks')
  return cycle.id
}

async function dated(ctx: Ctx, space: string, self: string | null, start: string | null, end: string | null): Promise<void> {
  if (!start !== !end) throw invalid('A cycle has both a start and an end date, or neither')
  if (!start || !end) return
  if (start > end) throw invalid('A cycle ends on or after the day it starts')
  if (end < today()) throw invalid('A cycle ends today or later')
  const others = (await ctx.db.collection('cycles').list({ where: { space, start: { lte: end }, end: { gte: start } }, limit: 50 })) as unknown as Cycle[]
  const clash = others.find((c) => c.id !== self && cycleStatus(c) !== 'completed')
  if (clash) throw conflict(`The dates overlap with ${clash.name}`)
}

function noStates(): ProgressStates {
  return { done: 0, started: 0, todo: 0, backlog: 0 }
}

function countState(states: ProgressStates, state: unknown, count: number) {
  if (state === 'done' || state === 'started' || state === 'todo' || state === 'backlog') states[state] += count
}

async function progressOf(ctx: Ctx, space: Space, cycles: string[]): Promise<Map<string, Progress>> {
  const sums = new Map<string, [number, number, number, number]>(cycles.map((id) => [id, [0, 0, 0, 0]]))
  const states = new Map<string, ProgressStates>(cycles.map((id) => [id, noStates()]))
  if (cycles.length) {
    const points = new Map(((await ctx.db.collection('estimates').list({ where: { space: space.id }, limit: MAX_ESTIMATES * 2 })) as unknown as Estimate[]).map((e) => [e.id, e.points ?? 0]))
    const rows = await ctx.db.collection('tasks').balance({ sum: ['priority'], groupBy: ['cycle', 'state', 'estimate'], where: { space: space.id, archived: null, cycle: { in: cycles } } })
    for (const row of rows) {
      const s = sums.get(String(row.group.cycle))
      if (!s || row.group.state === 'cancelled') continue
      const weight = (space.estimates === 'points' && row.group.estimate ? (points.get(String(row.group.estimate)) ?? 0) : 0) * row.count
      const done = row.group.state === 'done' ? 1 : 0
      sums.set(String(row.group.cycle), [s[0] + row.count, s[1] + done * row.count, s[2] + weight, s[3] + done * weight])
      countState(states.get(String(row.group.cycle))!, row.group.state, row.count)
    }
  }
  return new Map([...sums].map(([id, [total, done, points, donePoints]]) => [id, { total, done, points, donePoints, byState: states.get(id)! }]))
}

async function modulesIn(ctx: Ctx, space: Space, value: unknown): Promise<string[]> {
  const ids = idList(value, 'modules', MAX_MODULES)
  if (!ids.length) return ids
  if (!space.modules) throw conflict('The space does not group work in modules; an admin of the space turns them on in its settings')
  const found = (await Promise.all(ids.map((id) => ctx.db.collection('modules').get(id).catch(() => null)))) as unknown as Array<Module | null>
  if (found.some((m) => !m || m.space !== space.id)) throw invalid('modules names modules of the task\'s space')
  return ids
}

async function moduleOf(ctx: Ctx, id: string): Promise<{ module: Module; space: Space }> {
  const module = (await ctx.db.collection('modules').get(id)) as unknown as Module | null
  if (!module) throw notFound('module')
  const space = await editable(ctx, module.space)
  return { module, space }
}

const MODULE_INPUT = {
  description: f.text({ maxLength: 2000 }),
  status: f.enum(MODULE_STATUSES),
  lead: f.person(),
  members: f.json({ description: 'Person ids of who works on it' }),
  start: f.date(),
  target: f.date(),
}

const createModule = defineAction(
  app,
  { description: `Adds a module to a space: a named piece of work with a status, a lead, members and start and target dates; tasks of the space join it. Up to ${MAX_MODULES} open modules per space; the space groups work in modules`, effect: 'write', input: { space: f.string({ required: true }), name: f.string({ required: true, maxLength: 80 }), ...MODULE_INPUT } },
  async (input, ctx) => {
    const space = await editable(ctx, input.space)
    if (!space.modules) throw conflict('The space does not group work in modules; an admin of the space turns them on in its settings')
    if ((await ctx.db.collection('modules').count({ space: space.id, archived: null })) >= MAX_MODULES) throw conflict(`A space has at most ${MAX_MODULES} modules that are not archived`)
    if (input.start && input.target && input.start > input.target) throw invalid('A module starts on or before its target date')
    const members = await peopleIn(ctx, input.members)
    return ctx.db.collection('modules').insert({
      space: space.id,
      name: trimmed(input.name, 'name'),
      status: input.status ?? 'backlog',
      ...(input.description ? { description: input.description } : {}),
      ...(input.lead ? { lead: input.lead } : {}),
      ...(members.length ? { members } : {}),
      ...(input.start ? { start: input.start } : {}),
      ...(input.target ? { target: input.target } : {}),
    })
  },
)

const updateModule = defineAction(
  app,
  { description: 'Changes the name, description, status, lead, members or dates of a module; clear names lead, members, start, target or description to empty them', effect: 'write', input: { id: f.string({ required: true }), name: f.string({ maxLength: 80 }), ...MODULE_INPUT, clear: f.json({ description: 'Fields to empty, e.g. ["lead"]' }) } },
  async (input, ctx) => {
    const { module } = await moduleOf(ctx, input.id)
    const clear = Array.isArray(input.clear) ? (input.clear as unknown[]) : []
    const clearable = ['lead', 'members', 'start', 'target', 'description']
    if (clear.some((c) => typeof c !== 'string' || !clearable.includes(c))) throw invalid(`clear names ${clearable.join(', ')}`)
    const start = clear.includes('start') ? null : (input.start ?? module.start ?? null)
    const target = clear.includes('target') ? null : (input.target ?? module.target ?? null)
    if (start && target && start > target) throw invalid('A module starts on or before its target date')
    const members = clear.includes('members') ? null : input.members != null ? await peopleIn(ctx, input.members) : undefined
    return ctx.db.collection('modules').update(
      module.id,
      {
        ...(input.name != null ? { name: trimmed(input.name, 'name') } : {}),
        ...(clear.includes('description') ? { description: null } : input.description != null ? { description: input.description } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(clear.includes('lead') ? { lead: null } : input.lead ? { lead: input.lead } : {}),
        ...(members !== undefined ? { members: members?.length ? members : null } : {}),
        start,
        target,
      },
      { expectedVersion: module.version },
    )
  },
)

const archiveModule = defineAction(
  app,
  { description: 'Archives a completed or cancelled module, taking it off the list of modules while its tasks keep it, or brings it back', effect: 'write', input: { id: f.string({ required: true }), archived: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const { module } = await moduleOf(ctx, input.id)
    if (input.archived && module.status !== 'completed' && module.status !== 'cancelled') throw conflict('Only completed or cancelled modules are archived')
    return ctx.db.collection('modules').update(module.id, { archived: input.archived ? true : null }, { expectedVersion: module.version })
  },
)

const deleteModule = defineAction(
  app,
  { description: 'Deletes a module; its tasks stay in the space without it. For admins of the space and the person who added it', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const { module, space } = await moduleOf(ctx, input.id)
    if (module.createdBy !== ctx.user.id) await requireSpaceAdmin(ctx, space)
    await ctx.db.collection('modules').delete(module.id)
    return { deleted: true }
  },
)

const favoriteModule = defineAction(
  app,
  { description: 'Keeps a module among the person\'s favourites, or takes it out', effect: 'write', input: { id: f.string({ required: true }), on: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const module = (await ctx.db.collection('modules').get(input.id)) as unknown as Module | null
    if (!module) throw notFound('module')
    const rest = (module.favorites ?? []).filter((p) => p !== ctx.user.id)
    return ctx.db.collection('modules').update(module.id, { favorites: input.on ? [...rest, ctx.user.id] : rest.length ? rest : null })
  },
)

const addModuleLink = defineAction(
  app,
  { description: `Adds a web link to a module, e.g. a specification or a design, with an optional title; up to ${MAX_LINKS} per module`, effect: 'write', input: { module: f.string({ required: true }), url: f.string({ required: true, maxLength: 2000 }), title: f.string({ maxLength: 200 }) } },
  async (input, ctx) => {
    const { module } = await moduleOf(ctx, input.module)
    if (module.archived) throw conflict('An archived module takes no links')
    if ((await ctx.db.collection('moduleLinks').count({ module: module.id })) >= MAX_LINKS) throw conflict(`A module has at most ${MAX_LINKS} links`)
    return ctx.db.collection('moduleLinks').insert({ module: module.id, url: webAddress(input.url), ...(input.title?.trim() ? { title: input.title.trim() } : {}) })
  },
)

async function moduleLinkOf(ctx: Ctx, id: string): Promise<ModuleLink> {
  const row = (await ctx.db.collection('moduleLinks').get(id)) as unknown as ModuleLink | null
  if (!row) throw notFound('link')
  await moduleOf(ctx, row.module)
  return row
}

const editModuleLink = defineAction(
  app,
  { description: 'Changes the address or the title of a link of a module', effect: 'write', input: { id: f.string({ required: true }), url: f.string({ maxLength: 2000 }), title: f.string({ maxLength: 200 }) } },
  async (input, ctx) => {
    const row = await moduleLinkOf(ctx, input.id)
    return ctx.db.collection('moduleLinks').update(row.id, { ...(input.url != null ? { url: webAddress(input.url) } : {}), ...(input.title != null ? { title: input.title.trim() || null } : {}) }, { expectedVersion: row.version })
  },
)

const removeModuleLink = defineAction(
  app,
  { description: 'Removes a link from a module', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const row = await moduleLinkOf(ctx, input.id)
    await ctx.db.collection('moduleLinks').delete(row.id)
    return { removed: true }
  },
)

async function moduleProgress(ctx: Ctx, space: Space, module: string, points: Map<string, number>): Promise<Progress> {
  const rows = await ctx.db.collection('tasks').balance({ sum: ['priority'], groupBy: ['state', 'estimate'], where: { modules: module, archived: null } })
  const sums: [number, number, number, number] = [0, 0, 0, 0]
  const byState = noStates()
  for (const row of rows) {
    if (row.group.state === 'cancelled') continue
    countState(byState, row.group.state, row.count)
    const weight = (space.estimates === 'points' && row.group.estimate ? (points.get(String(row.group.estimate)) ?? 0) : 0) * row.count
    const done = row.group.state === 'done' ? 1 : 0
    sums[0] += row.count
    sums[1] += done * row.count
    sums[2] += weight
    sums[3] += done * weight
  }
  return { total: sums[0], done: sums[1], points: sums[2], donePoints: sums[3], byState }
}

async function pointsOf(ctx: Ctx, space: Space): Promise<Map<string, number>> {
  return new Map(((await ctx.db.collection('estimates').list({ where: { space: space.id }, limit: MAX_ESTIMATES * 2 })) as unknown as Estimate[]).map((e) => [e.id, e.points ?? 0]))
}

const listModules = defineAction(
  app,
  { description: 'The modules of a space with their progress: tasks and points done out of all but cancelled ones. Archived modules only when asked for', effect: 'read', input: { space: f.string({ required: true }), archived: f.boolean() } },
  async (input, ctx): Promise<{ space: Space; modules: ModuleSummary[] }> => {
    const space = await spaceOf(ctx, input.space)
    const rows = (await ctx.db.collection('modules').list({ where: { space: space.id, archived: input.archived ? true : null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 })) as unknown as Module[]
    const points = await pointsOf(ctx, space)
    return { space, modules: await Promise.all(rows.map(async (module) => ({ module, progress: await moduleProgress(ctx, space, module.id, points) }))) }
  },
)

const moduleDetail = defineAction(
  app,
  { description: `A module with its progress and its tasks with their keys, up to ${CYCLE_TASKS}`, effect: 'read', input: { id: f.string({ required: true }) } },
  async (input, ctx): Promise<ModuleDetail> => {
    const module = (await ctx.db.collection('modules').get(input.id)) as unknown as Module | null
    if (!module) throw notFound('module')
    const space = await spaceOf(ctx, module.space)
    const [rows, progress] = await Promise.all([
      ctx.db.collection('tasks').list({ where: { modules: module.id, archived: null }, orderBy: { field: 'rank', direction: 'asc' }, limit: CYCLE_TASKS }),
      pointsOf(ctx, space).then((points) => moduleProgress(ctx, space, module.id, points)),
    ])
    return { module, progress, space, tasks: (rows as unknown as Task[]).map((task) => ({ task, key: taskKey(space.key, task.number) })) }
  },
)

const createCycle = defineAction(
  app,
  {
    description: 'Plans a cycle in a space: a name and a start and end date that overlap no other cycle of the space that is not completed. Without dates it is a draft. The space plans in cycles',
    effect: 'write',
    input: { space: f.string({ required: true }), name: f.string({ required: true, maxLength: 80 }), description: f.text({ maxLength: 2000 }), start: f.date(), end: f.date() },
  },
  async (input, ctx) => {
    const space = await planning(ctx, input.space)
    await dated(ctx, space.id, null, input.start ?? null, input.end ?? null)
    return ctx.db.collection('cycles').insert({
      space: space.id,
      name: trimmed(input.name, 'name'),
      ...(input.description ? { description: input.description } : {}),
      ...(input.start && input.end ? { start: input.start, end: input.end } : {}),
    })
  },
)

const updateCycle = defineAction(
  app,
  {
    description: 'Changes the name, description or dates of a cycle that is not completed; clear names dates or description to empty them. The dates overlap no other cycle of the space that is not completed',
    effect: 'write',
    input: { id: f.string({ required: true }), name: f.string({ maxLength: 80 }), description: f.text({ maxLength: 2000 }), start: f.date(), end: f.date(), clear: f.json({ description: 'Fields to empty, e.g. ["dates"]' }) },
  },
  async (input, ctx) => {
    const cycle = await cycleOf(ctx, input.id)
    await planning(ctx, cycle.space)
    if (cycleStatus(cycle) === 'completed') throw conflict('Completed cycles are not editable')
    const clear = Array.isArray(input.clear) ? (input.clear as unknown[]) : []
    if (clear.some((c) => c !== 'dates' && c !== 'description')) throw invalid('clear names dates or description')
    const start = clear.includes('dates') ? null : (input.start ?? cycle.start ?? null)
    const end = clear.includes('dates') ? null : (input.end ?? cycle.end ?? null)
    if (start !== (cycle.start ?? null) || end !== (cycle.end ?? null)) await dated(ctx, cycle.space, cycle.id, start, end)
    return ctx.db.collection('cycles').update(
      cycle.id,
      {
        ...(input.name != null ? { name: trimmed(input.name, 'name') } : {}),
        ...(clear.includes('description') ? { description: null } : input.description != null ? { description: input.description } : {}),
        start,
        end,
      },
      { expectedVersion: cycle.version },
    )
  },
)

const startCycle = defineAction(
  app,
  { description: 'Starts the next upcoming cycle of a space today, before its start date; only while no other cycle is active', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const cycle = await cycleOf(ctx, input.id)
    await planning(ctx, cycle.space)
    if (cycleStatus(cycle) !== 'upcoming') throw conflict('Only an upcoming cycle starts early')
    const all = (await ctx.db.collection('cycles').list({ where: { space: cycle.space, archived: null, start: { lte: cycle.start! } }, limit: 500 })) as unknown as Cycle[]
    if (all.some((c) => cycleStatus(c) === 'active')) throw conflict('Another cycle is active; complete it first')
    if (all.some((c) => c.id !== cycle.id && cycleStatus(c) === 'upcoming')) throw conflict('Only the next upcoming cycle starts early')
    return ctx.db.collection('cycles').update(cycle.id, { start: today() }, { expectedVersion: cycle.version })
  },
)

const completeCycle = defineAction(
  app,
  {
    description: 'Completes the active cycle of a space today, before its end date. Its unfinished tasks stay in it and keep their stages; transferCycle moves them to another cycle',
    effect: 'write',
    input: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const cycle = await cycleOf(ctx, input.id)
    await planning(ctx, cycle.space)
    if (cycleStatus(cycle) !== 'active') throw conflict('Only the active cycle is completed early')
    const day = today()
    return ctx.db.collection('cycles').update(cycle.id, { completedAt: new Date().toISOString(), ...(cycle.end && cycle.end > day ? { end: day } : {}) }, { expectedVersion: cycle.version })
  },
)

const transferCycle = defineAction(
  app,
  {
    description: `Moves the unfinished tasks (backlog, to do, in progress) of a completed cycle to an active, upcoming or draft cycle of the same space, ${TRANSFER_BATCH} per call; says how many are left. Done once per cycle`,
    effect: 'write',
    input: { from: f.string({ required: true }), to: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const from = await cycleOf(ctx, input.from)
    const space = await planning(ctx, from.space)
    if (cycleStatus(from) !== 'completed') throw conflict('Only a completed cycle hands on its unfinished tasks')
    if (from.transferred) throw conflict('The unfinished tasks of this cycle were transferred already')
    const to = await cycleIn(ctx, space, input.to)
    if (to === from.id) throw invalid('to names another cycle')
    const where = { cycle: from.id, state: { in: [...OPEN] } }
    const batch = (await ctx.db.collection('tasks').list({ where, limit: TRANSFER_BATCH })) as unknown as Task[]
    for (const t of batch) await ctx.db.collection('tasks').update(t.id, { cycle: to })
    const left = await ctx.db.collection('tasks').count(where)
    if (!left) await ctx.db.collection('cycles').update(from.id, { transferred: true })
    return { moved: batch.length, left }
  },
)

const deleteCycle = defineAction(
  app,
  { description: 'Deletes a cycle that is not completed; its tasks stay in the space without a cycle. For admins of the space and the person who planned it', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const cycle = await cycleOf(ctx, input.id)
    const space = await editable(ctx, cycle.space)
    if (cycleStatus(cycle) === 'completed') throw conflict('A completed cycle is archived, not deleted')
    if (cycle.createdBy !== ctx.user.id) await requireSpaceAdmin(ctx, space)
    await ctx.db.collection('cycles').delete(cycle.id)
    return { deleted: true }
  },
)

const archiveCycle = defineAction(
  app,
  { description: 'Archives a completed cycle, taking it off the list of cycles, or brings it back', effect: 'write', input: { id: f.string({ required: true }), archived: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const cycle = await cycleOf(ctx, input.id)
    await editable(ctx, cycle.space)
    if (cycleStatus(cycle) !== 'completed') throw conflict('Only completed cycles are archived')
    return ctx.db.collection('cycles').update(cycle.id, { archived: input.archived ? true : null }, { expectedVersion: cycle.version })
  },
)

const favoriteCycle = defineAction(
  app,
  { description: 'Keeps a cycle among the person\'s favourites, or takes it out', effect: 'write', input: { id: f.string({ required: true }), on: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const cycle = await cycleOf(ctx, input.id)
    const rest = (cycle.favorites ?? []).filter((p) => p !== ctx.user.id)
    return ctx.db.collection('cycles').update(cycle.id, { favorites: input.on ? [...rest, ctx.user.id] : rest.length ? rest : null })
  },
)

const listCycles = defineAction(
  app,
  {
    description: 'The cycles of a space with their status (draft, upcoming, active, completed), progress (tasks and points done out of all but cancelled ones) and members (who is assigned to their tasks). Archived cycles only when asked for',
    effect: 'read',
    input: { space: f.string({ required: true }), archived: f.boolean() },
  },
  async (input, ctx): Promise<CycleList> => {
    const space = await spaceOf(ctx, input.space)
    const rows = (await ctx.db.collection('cycles').list({ where: { space: space.id, archived: input.archived ? true : null }, orderBy: { field: 'start', direction: 'desc' }, limit: 200 })) as unknown as Cycle[]
    const progress = new Map<string, Progress>()
    for (let i = 0; i < rows.length; i += 50) for (const [k, v] of await progressOf(ctx, space, rows.slice(i, i + 50).map((c) => c.id))) progress.set(k, v)
    const members = await cycleMembers(ctx, rows.map((c) => c.id))
    return { space, cycles: rows.map((cycle) => ({ cycle, status: cycleStatus(cycle), progress: progress.get(cycle.id)!, members: members.get(cycle.id) ?? [] })) }
  },
)

const workspaceCycles = defineAction(
  app,
  {
    description: 'The cycles of every space the person reads that plans in cycles, with their space, status and progress, newest start first, up to 200. Archived cycles and archived spaces are left out',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<WorkspaceCycles> => {
    const spaces = ((await ctx.db.collection('spaces').list({ where: { archived: null }, limit: 500 })) as unknown as Space[]).filter((s) => s.cycles)
    if (!spaces.length) return { cycles: [] }
    const bySpace = new Map(spaces.map((s) => [s.id, s]))
    const rows: Cycle[] = []
    for (const ids of chunks([...bySpace.keys()], IN_MAX)) rows.push(...((await ctx.db.collection('cycles').list({ where: { space: { in: ids }, archived: null }, orderBy: { field: 'start', direction: 'desc' }, limit: 200 })) as unknown as Cycle[]))
    rows.sort((a, b) => (b.start ?? '').localeCompare(a.start ?? '')).splice(200)
    const progress = new Map<string, Progress>()
    for (const space of spaces) {
      const ids = rows.filter((c) => c.space === space.id).map((c) => c.id)
      for (let i = 0; i < ids.length; i += 50) for (const [k, v] of await progressOf(ctx, space, ids.slice(i, i + 50))) progress.set(k, v)
    }
    return { cycles: rows.map((cycle) => ({ cycle, status: cycleStatus(cycle), progress: progress.get(cycle.id)!, space: bySpace.get(cycle.space)! })) }
  },
)

function burndown(cycle: Cycle, tasks: Task[], points: Map<string, number>, withPoints: boolean): Burndown | null {
  if (!cycle.start || !cycle.end) return null
  const days: string[] = []
  for (let d = new Date(`${cycle.start}T00:00:00Z`); days.length < MAX_CHART_DAYS; d = new Date(d.getTime() + 86_400_000)) {
    const day = d.toISOString().slice(0, 10)
    if (day > cycle.end) break
    days.push(day)
  }
  const now = today()
  const scope = tasks.filter((t) => t.state !== 'cancelled')
  const left = (day: string, weight: (t: Task) => number) =>
    day > now ? null : scope.reduce((sum, t) => (t.state === 'done' && (t.closedAt ?? cycle.start!).slice(0, 10) <= day ? sum : sum + weight(t)), 0)
  return {
    days,
    tasks: days.map((d) => left(d, () => 1)),
    points: withPoints ? days.map((d) => left(d, (t) => (t.estimate ? (points.get(t.estimate) ?? 0) : 0))) : [],
  }
}

const cycleDetail = defineAction(
  app,
  {
    description: `A cycle with its status, progress, its tasks with their keys (up to ${CYCLE_TASKS}), how many are unfinished, and per day from start to end the tasks and points not yet done`,
    effect: 'read',
    input: { id: f.string({ required: true }) },
  },
  async (input, ctx): Promise<CycleDetail> => {
    const cycle = await cycleOf(ctx, input.id)
    const space = await spaceOf(ctx, cycle.space)
    const [rows, open, estimates, progress] = await Promise.all([
      ctx.db.collection('tasks').list({ where: { cycle: cycle.id, archived: null }, orderBy: { field: 'rank', direction: 'asc' }, limit: CYCLE_TASKS }),
      ctx.db.collection('tasks').count({ cycle: cycle.id, state: { in: [...OPEN] } }),
      ctx.db.collection('estimates').list({ where: { space: space.id }, limit: MAX_ESTIMATES * 2 }),
      progressOf(ctx, space, [cycle.id]),
    ])
    const tasks = rows as unknown as Task[]
    const points = new Map((estimates as unknown as Estimate[]).map((e) => [e.id, e.points ?? 0]))
    return {
      cycle,
      status: cycleStatus(cycle),
      progress: progress.get(cycle.id)!,
      space,
      open,
      tasks: tasks.map((task) => ({ task, key: taskKey(space.key, task.number) })),
      burndown: burndown(cycle, tasks, points, space.estimates === 'points'),
    }
  },
)

const VISIBILITY = {
  closedWindow: f.enum(CLOSED_WINDOWS, { description: 'Override the space default for this read only' }),
  showCancelled: f.boolean({ description: 'Include cancelled tasks in daily views' }),
}

const FILTERS = {
  group: f.enum(TASK_GROUPS),
  stage: f.json({ description: 'Id of a stage, or a list of them (any of)' }),
  state: f.json({ description: `A state (${CATEGORIES.join(', ')}) or a list of them (any of)` }),
  title: f.string({ maxLength: 100, description: 'Text in the title, an exact task number or a full task key' }),
  dueFrom: f.date({ description: 'Only tasks due on or after this day' }),
  dueBy: f.date({ description: 'Only tasks due on or before this day' }),
  startFrom: f.date({ description: 'Only tasks starting on or after this day' }),
  startBy: f.date({ description: 'Only tasks starting on or before this day' }),
  createdFrom: f.date({ description: 'Only tasks created on or after this day' }),
  createdUntil: f.date({ description: 'Only tasks created on or before this day' }),
  updatedFrom: f.date({ description: 'Only tasks changed on or after this day' }),
  updatedUntil: f.date({ description: 'Only tasks changed on or before this day' }),
  dated: f.boolean({ description: 'Only tasks with a start or due date' }),
  assignee: f.json({ description: 'A person id, or a list of them (assigned to any of)' }),
  unassigned: f.boolean({ description: 'Include unassigned tasks alongside any selected people' }),
  author: f.json({ description: 'Who created the task: a person id or a list of them' }),
  mention: f.json({ description: 'A person id, or a list of them: tasks that mention any of them in the description or a comment' }),
  priority: f.json({ description: '0–4, or a list of them (any of)' }),
  label: f.json({ description: 'Id of a label, or a list of them (any of)' }),
  cycle: f.json({ description: 'Id of a cycle, or a list of them (any of)' }),
  module: f.json({ description: 'Id of a module, or a list of them (any of)' }),
  type: f.string({ description: 'Id of a work item type' }),
  estimate: f.string({ maxLength: 64, description: 'Estimate id or - for no estimate' }),
  topLevel: f.boolean({ description: 'Leave subtasks out' }),
  parent: f.json({ description: 'Only the subtasks of this task, or of any of a list of up to 50 tasks' }),
  archived: f.boolean(),
  orderBy: f.enum(ORDER_KEYS),
  direction: f.enum(['asc', 'desc'] as const, { description: 'Reverses the usual direction of orderBy when it differs' }),
}

type FilterInput = { estimate?: string | null; closedWindow?: ClosedWindow | null; showCancelled?: boolean | null; group?: TaskGroup | null; stage?: unknown; state?: unknown; title?: string | null; dueFrom?: string | null; dueBy?: string | null; startFrom?: string | null; startBy?: string | null; createdFrom?: string | null; createdUntil?: string | null; updatedFrom?: string | null; updatedUntil?: string | null; dated?: boolean | null; assignee?: unknown; unassigned?: boolean | null; author?: unknown; mention?: unknown; priority?: unknown; label?: unknown; cycle?: unknown; module?: unknown; type?: string | null; topLevel?: boolean | null; parent?: unknown; archived?: boolean | null }

function anyOf(value: unknown, name: string, check: (v: unknown) => boolean): unknown[] {
  if (value == null || value === '') return []
  const list = Array.isArray(value) ? value : [value]
  if (list.length > 50 || list.some((v) => !check(v))) throw invalid(`${name} takes a value or a list of up to 50`)
  return list
}

const isId = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 64

function pick(field: string, list: unknown[]): Where {
  return !list.length ? {} : list.length === 1 ? { [field]: list[0] as string } : { [field]: { in: list as string[] } }
}

function between(from: string | null | undefined, to: string | null | undefined, end = ''): Record<string, string> | null {
  const range = { ...(from ? { gte: from } : {}), ...(to ? { lte: `${to}${end}` } : {}) }
  return Object.keys(range).length ? range : null
}

function taskSearch(input: FilterInput, spaces: Space[], since?: string): Where {
  const query = input.title?.trim()
  const key = query && TASK_KEY.exec(query.toUpperCase())
  const space = key && spaces.find((s) => s.key === key[1])
  const match: WhereGroup | null = key && space
    ? { space: space.id, number: key[2]! }
    : query && /^\d+$/.test(query) ? { number: query } : null
  const title: WhereGroup = query ? { title: { contains: query } } : {}
  const dated: WhereGroup[] = input.dated ? [{ start: { empty: false } }, { due: { empty: false } }] : []
  const recent: WhereGroup[] = since ? [{ closedAt: null }, { closedAt: { gte: since } }] : []
  const dates = dated.length && recent.length ? dated.flatMap((d) => recent.map((r) => ({ ...d, ...r }))) : dated.concat(recent)
  if (!match) return dates.length ? { ...title, or: dates } : title
  // The SDK allows a single flat OR, so each search alternative must also satisfy the date filter.
  return { or: dates.length ? dates.flatMap((date) => [{ ...title, ...date }, { ...match, ...date }]) : [title, match] }
}

function withAssignees(search: Where, assignees: string[], unassigned: boolean): Where {
  if (!unassigned) return { ...search, ...pick('assignees', assignees) }
  if (!assignees.length) return { ...search, assignees: { empty: true } }
  if (assignees.length < IN_MAX) return { ...search, assignees: { in: [...assignees, null] } }
  // With 50 people there is no room for null in the same SDK condition.
  const groups = Array.isArray(search.or) ? search.or : [{}]
  return { ...search, or: groups.flatMap((group) => [
    { ...group, assignees: { in: assignees } },
    { ...group, assignees: { empty: true } },
  ]) }
}

function taskWhere(space: Space | null, input: FilterInput, options: { since?: string; spaces?: Space[] } = {}): Where {
  const due = between(input.dueFrom, input.dueBy)
  const start = between(input.startFrom, input.startBy)
  const created = between(input.createdFrom, input.createdUntil, 'T23:59:59.999Z')
  const updated = between(input.updatedFrom, input.updatedUntil, 'T23:59:59.999Z')
  const states = anyOf(input.state, 'state', (v) => (CATEGORIES as readonly unknown[]).includes(v))
  const assignees = anyOf(input.assignee, 'assignee', isId) as string[]
  const priorities = anyOf(input.priority, 'priority', (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 4)
  return {
    ...(space ? { space: space.id } : {}),
    archived: input.archived ? true : null,
    intake: null,
    ...(input.estimate ? { estimate: input.estimate === NONE ? null : input.estimate } : {}),
    ...pick('stage', anyOf(input.stage, 'stage', isId)),
    ...(states.length ? pick('state', states) : input.group && input.group !== 'all' ? { state: { in: [...GROUP_STATES[input.group]] } } : {}),
    ...withAssignees(taskSearch(input, space ? [space] : options.spaces ?? [], options.since), assignees, !!input.unassigned),
    ...(due ? { due } : {}),
    ...(start ? { start } : {}),
    ...(created ? { createdAt: created } : {}),
    ...(updated ? { updatedAt: updated } : {}),
    ...pick('author', anyOf(input.author, 'author', isId)),
    ...pick('mentioned', anyOf(input.mention, 'mention', isId)),
    ...(priorities.length === 1 ? { priority: priorities[0] as number } : priorities.length ? { priority: { in: priorities as number[] } } : {}),
    ...pick('labels', anyOf(input.label, 'label', isId)),
    ...pick('cycle', anyOf(input.cycle, 'cycle', isId)),
    ...pick('modules', anyOf(input.module, 'module', isId)),
    ...(input.type ? { type: input.type } : {}),
    ...(input.parent ? pick('parent', anyOf(input.parent, 'parent', isId)) : input.topLevel ? { parent: null } : {}),
  }
}

async function counted(ctx: Ctx, keyed: KeyedTask[]): Promise<KeyedTask[]> {
  const tally = new Map<string, TaskCounts>(keyed.map((k) => [k.task.id, { subtasks: 0, attachments: 0, links: 0 }]))
  const ids = [...tally.keys()]
  const parts = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50))
  const read = await Promise.all(
    parts.map((part) =>
      Promise.all([
        ctx.db.collection('tasks').list({ where: { parent: { in: part }, archived: null }, limit: 1000 }),
        ctx.db.collection('attachments').list({ where: { task: { in: part } }, limit: 1000 }),
        ctx.db.collection('links').list({ where: { task: { in: part } }, limit: 1000 }),
      ]),
    ),
  )
  for (const [subs, files, links] of read) {
    for (const r of subs as unknown as Array<{ parent?: string | null }>) if (r.parent) tally.get(r.parent)!.subtasks++
    for (const r of files as unknown as Array<{ task: string }>) tally.get(r.task)!.attachments++
    for (const r of links as unknown as Array<{ task: string }>) tally.get(r.task)!.links++
  }
  return keyed.map((k) => ({ ...k, counts: tally.get(k.task.id)! }))
}

function taskOrder(order: OrderKey, direction?: 'asc' | 'desc' | null): Array<{ field: string; direction: 'asc' | 'desc' }> {
  const usual = usualOrder(order)
  if (!direction || order === 'rank' || usual[0]!.direction === direction) return usual
  return [{ ...usual[0]!, direction }, ...usual.slice(1)]
}

function usualOrder(order: OrderKey): Array<{ field: string; direction: 'asc' | 'desc' }> {
  if (order === 'priority') return [{ field: 'priority', direction: 'desc' }, { field: 'due', direction: 'asc' }, { field: 'rank', direction: 'asc' }]
  if (order === 'createdAt' || order === 'updatedAt') return [{ field: order, direction: 'desc' }]
  if (order === 'start' || order === 'due') return [{ field: order, direction: 'asc' }, { field: 'rank', direction: 'asc' }]
  return [{ field: 'rank', direction: 'asc' }]
}

type Group = { id: string; name: string; where: Where; stage?: Stage; color?: string | null }

async function groupsOf(ctx: Ctx, space: Space, by: GroupBy, where: Where, states: readonly Category[]): Promise<Group[]> {
  const none = (name: string, w: Where): Group => ({ id: NONE, name, where: w })
  if (by === 'none') return [{ id: NONE, name: '', where: {} }]
  if (by === 'stage') return (await stagesOf(ctx, space.id)).filter((st) => states.includes(st.category)).map((stage) => ({ id: stage.id, name: stage.name, stage, where: { stage: stage.id } }))
  if (by === 'priority') return [4, 3, 2, 1, 0].map((n) => ({ id: String(n), name: PRIORITIES[n]!, where: { priority: n } }))
  if (by === 'estimate') {
    const values = space.estimates ? ((await ctx.db.collection('estimates').list({ where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_ESTIMATES * 2 })) as unknown as Estimate[]) : []
    return [...values.map((e) => ({ id: e.id, name: e.name, where: { estimate: e.id } })), none('', { estimate: null })]
  }
  if (by === 'cycle') {
    const cycles = space.cycles ? ((await ctx.db.collection('cycles').list({ where: { space: space.id, archived: null }, orderBy: { field: 'start', direction: 'asc' }, limit: 200 })) as unknown as Cycle[]).filter((c) => cycleStatus(c) !== 'completed') : []
    return [...cycles.map((c) => ({ id: c.id, name: c.name, where: { cycle: c.id } })), none('', { cycle: null })]
  }
  if (by === 'module') {
    const modules = space.modules ? ((await ctx.db.collection('modules').list({ where: { space: space.id, archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: MAX_MODULES })) as unknown as Module[]) : []
    return [...modules.map((m) => ({ id: m.id, name: m.name, where: { modules: m.id } })), none('', { modules: { empty: true } })]
  }
  const sample = (await ctx.db.collection('tasks').list({ where, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 500 })) as unknown as Task[]
  if (by === 'assignee' || by === 'author') {
    const members = ((await ctx.db.collection('members').list({ where: { space: space.id }, limit: 200 })) as unknown as Member[]).map((m) => m.person)
    const ids = [...new Set([...members, ...sample.flatMap((t) => (by === 'author' ? (t.author ? [t.author] : []) : (t.assignees ?? [])))])].slice(0, GROUPS)
    const people = new Map<string, string>()
    for (let i = 0; i < ids.length; i += 50) for (const p of await ctx.people.list({ ids: ids.slice(i, i + 50), limit: 50 })) people.set(p.id, p.name)
    const field = by === 'author' ? 'author' : 'assignees'
    return [...ids.filter((id) => people.has(id)).sort((a, b) => people.get(a)!.localeCompare(people.get(b)!)).map((id) => ({ id, name: people.get(id)!, where: { [field]: id } })), none('', by === 'author' ? { author: null } : { assignees: { empty: true } })]
  }
  const used = new Set(sample.flatMap((t) => t.labels ?? []))
  const labels = ((await ctx.db.collection('labels').list({ orderBy: { field: 'name', direction: 'asc' }, limit: 500 })) as unknown as Label[]).filter((l) => used.has(l.id)).slice(0, GROUPS)
  return [...labels.map((l) => ({ id: l.id, name: l.name, color: l.color ?? null, where: { labels: l.id } })), none('', { labels: { empty: true } })]
}

const IN_MAX = 50

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
}

async function analyticsSpaces(ctx: Ctx, raw: unknown): Promise<Space[]> {
  const only = idList(raw, 'spaces', IN_MAX)
  const all = (await ctx.db.collection('spaces').list({ where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 500 })) as unknown as Space[]
  return only.length ? all.filter((s) => only.includes(s.id)) : all
}

const TREND_POINTS = 400

async function analyticsScope(ctx: Ctx, input: { spaces?: unknown; cycle?: string | null; module?: string | null }): Promise<{ spaces: Space[]; where: Where; cycle: Cycle | null; module: Module | null }> {
  const cycle = input.cycle ? await cycleOf(ctx, input.cycle) : null
  const module = !cycle && input.module ? ((await ctx.db.collection('modules').get(input.module)) as unknown as Module | null) : null
  if (input.module && !cycle && !module) throw notFound('module')
  const only = cycle ? [cycle.space] : module ? [module.space] : idList(input.spaces, 'spaces', IN_MAX)
  const all = (await ctx.db.collection('spaces').list({ where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 500 })) as unknown as Space[]
  const spaces = only.length ? all.filter((s) => only.includes(s.id)) : all
  return { spaces, where: cycle ? { cycle: cycle.id } : module ? { modules: module.id } : {}, cycle, module }
}

const SCOPE_INPUT = {
  spaces: f.json({ description: 'Ids of spaces, e.g. ["…"]; empty: every space' }),
  cycle: f.string({ description: 'Only the tasks of this cycle (and its space)' }),
  module: f.string({ description: 'Only the tasks of this module (and its space)' }),
}

const analyticsOverview = defineAction(
  app,
  {
    description: 'Totals across every space the person reads that is not archived, or only the spaces named: spaces, people in them (admins and members), tasks, cycles, modules, requests that went through intake and saved views; and every space the person reads with its tasks and how many of them are closed',
    effect: 'read',
    input: { spaces: f.json({ description: 'Ids of spaces, e.g. ["…"]; empty: every space' }) },
  },
  async (input, ctx): Promise<AnalyticsOverview> => {
    const spaces = await analyticsSpaces(ctx, input.spaces)
    const every = await analyticsSpaces(ctx, undefined)
    const parts = chunks(spaces.map((s) => s.id), IN_MAX)
    const sum = async (collection: 'tasks' | 'cycles' | 'modules' | 'savedViews', where: Where) => (await Promise.all(parts.map((ids) => ctx.db.collection(collection).count({ ...where, space: { in: ids } })))).reduce((a, b) => a + b, 0)
    const admins = new Set<string>(spaces.flatMap((s) => s.owners))
    const people = new Set<string>(admins)
    for (const ids of parts) {
      for (const m of (await ctx.db.collection('members').list({ where: { space: { in: ids } }, limit: 500 })) as unknown as Member[]) {
        people.add(m.person)
        if (m.role === 'admin') admins.add(m.person)
      }
    }
    const rows = (await Promise.all(chunks(every.map((s) => s.id), IN_MAX).map((ids) => ctx.db.collection('tasks').balance({ sum: ['priority'], groupBy: ['space', 'state'], where: { space: { in: ids }, archived: null, intake: null } })))).flat()
    const tally = new Map(every.map((s) => [s.id, { total: 0, closed: 0 }]))
    for (const row of rows) {
      const t = tally.get(String(row.group.space))
      if (!t) continue
      t.total += row.count
      if (row.group.state === 'done' || row.group.state === 'cancelled') t.closed += row.count
    }
    const [tasks, cycles, modules, intake, views] = await Promise.all([
      sum('tasks', { archived: null, intake: null }),
      sum('cycles', { archived: null }),
      sum('modules', { archived: null }),
      sum('tasks', { intake: { empty: false } }),
      sum('savedViews', {}),
    ])
    return { spaces: spaces.length, people: people.size, admins: admins.size, members: people.size - admins.size, tasks, cycles, modules, intake, views, active: every.map((space) => ({ space, ...tally.get(space.id)! })) }
  },
)

function addDays(day: string, n: number): string {
  return new Date(new Date(`${day}T00:00:00.000Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10)
}

function addMonths(month: string, n: number): string {
  const d = new Date(`${month}T00:00:00.000Z`)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10)
}

const analyticsTrend = defineAction(
  app,
  {
    description: `Tasks created and resolved over time, for the spaces named (empty: every space the person reads) or one cycle or module. For spaces: per month from the month the first of them was created to this month; resolved counts the tasks created that month that are done now. For a cycle or module: per day from its start to its end (or today), nothing without a start. At most ${TREND_POINTS} points, the latest`,
    effect: 'read',
    input: SCOPE_INPUT,
  },
  async (input, ctx): Promise<AnalyticsTrend> => {
    const { spaces, where, cycle, module } = await analyticsScope(ctx, input)
    const by: 'day' | 'month' = cycle || module ? 'day' : 'month'
    const now = today()
    let x: string[] = []
    if (cycle || module) {
      const start = cycle ? cycle.start : module!.start
      const end = (cycle ? cycle.end : module!.target) ?? now
      if (start) for (let d = start; d <= end && x.length < 10_000; d = addDays(d, 1)) x.push(d)
    } else if (spaces.length) {
      const first = spaces.map((s) => s.createdAt ?? `${now}T00:00:00.000Z`).sort()[0]!.slice(0, 7)
      for (let m = `${first}-01`; m <= `${now.slice(0, 7)}-01`; m = addMonths(m, 1)) x.push(m)
    }
    x = x.slice(-TREND_POINTS)
    const created = x.map(() => 0)
    const resolved = x.map(() => 0)
    const parts = chunks(spaces.map((s) => s.id), IN_MAX)
    for (const batch of chunks(x.map((key, i) => ({ key, i })), 20)) {
      await Promise.all(
        batch.map(async ({ key, i }) => {
          const until = by === 'day' ? addDays(key, 1) : addMonths(key, 1)
          for (const ids of parts) {
            for (const row of await ctx.db.collection('tasks').balance({ sum: ['priority'], groupBy: ['state'], where: { ...where, space: { in: ids }, archived: null, intake: null, createdAt: { gte: `${key}T00:00:00.000Z`, lt: `${until}T00:00:00.000Z` } } })) {
              created[i]! += row.count
              if (row.group.state === 'done') resolved[i]! += row.count
            }
          }
        }),
      )
    }
    return { by, x, created, resolved }
  },
)

type Bucket = { id: string; name: string; color?: string | null; where: Where }
type Dimension = { field: string | null; list: 'assignees' | 'labels' | 'modules' | null; day: boolean; buckets: Bucket[] | null; fixed: boolean }

const DAY_FIELD: Partial<Record<AnalyticsX, string>> = { due: 'due', start: 'start', created: 'createdAt', closed: 'closedAt' }
const TASKS_READ = 5000
const ANALYTICS_POINTS = 400

async function dimension(ctx: Ctx, kind: AnalyticsX, spaces: Space[], scope: Where, cap: number): Promise<Dimension> {
  const ids = spaces.map((s) => s.id)
  const inSpaces = async <T,>(collection: 'stages' | 'estimates' | 'cycles' | 'modules', extra: Where = {}) => (await Promise.all(chunks(ids, IN_MAX).map((part) => ctx.db.collection(collection).list({ where: { ...extra, space: { in: part } }, limit: 500 })))).flat() as unknown as T[]
  const none = (field: string): Bucket => ({ id: NONE, name: '', where: { [field]: { empty: true } } })
  const scalar = (field: string, buckets: Bucket[] | null, fixed = false): Dimension => ({ field, list: null, day: false, buckets, fixed })
  if (kind === 'space') return scalar('space', spaces.map((s) => ({ id: s.id, name: s.name, where: { space: s.id } })), true)
  if (kind === 'state') return scalar('state', CATEGORIES.map((c) => ({ id: c, name: c, where: { state: c } })), true)
  if (kind === 'priority') return scalar('priority', [4, 3, 2, 1, 0].map((n) => ({ id: String(n), name: PRIORITIES[n]!, where: { priority: n } })), true)
  if (kind === 'stage') {
    const order = new Map<string, number>(CATEGORIES.map((c, i) => [c, i]))
    const stages = (await inSpaces<Stage>('stages')).sort((a, b) => order.get(a.category)! - order.get(b.category)! || a.position - b.position || a.name.localeCompare(b.name))
    return scalar('stage', stages.map((s) => ({ id: s.id, name: s.name, color: s.color ?? null, where: { stage: s.id } })))
  }
  if (kind === 'estimate') {
    const values = (await inSpaces<Estimate>('estimates')).sort((a, b) => a.position - b.position)
    return scalar('estimate', [...values.map((e) => ({ id: e.id, name: e.name, where: { estimate: e.id } })), none('estimate')])
  }
  if (kind === 'cycle') {
    const cycles = (await inSpaces<Cycle>('cycles', { archived: null })).sort((a, b) => (a.start ?? '9').localeCompare(b.start ?? '9') || a.name.localeCompare(b.name))
    return scalar('cycle', [...cycles.map((c) => ({ id: c.id, name: c.name, where: { cycle: c.id } })), none('cycle')])
  }
  const day = DAY_FIELD[kind]
  if (day) return { field: day, list: null, day: true, buckets: null, fixed: false }
  if (kind === 'module') {
    const modules = (await inSpaces<Module>('modules', { archived: null })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, cap)
    return { field: null, list: 'modules', day: false, fixed: false, buckets: [...modules.map((m) => ({ id: m.id, name: m.name, where: { modules: m.id } })), none('modules')] }
  }
  const sample = (await Promise.all(chunks(ids, IN_MAX).map((part) => ctx.db.collection('tasks').list({ where: { ...scope, space: { in: part } }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 500 })))).flat() as unknown as Task[]
  const list = kind === 'assignee' ? 'assignees' : 'labels'
  const used = new Map<string, number>()
  for (const t of sample) for (const id of t[list] ?? []) used.set(id, (used.get(id) ?? 0) + 1)
  const top = [...used.keys()].sort((a, b) => used.get(b)! - used.get(a)!).slice(0, cap)
  const names = new Map<string, { name: string; color: string | null }>()
  if (kind === 'assignee') for (const part of chunks(top, 50)) for (const p of await ctx.people.list({ ids: part, limit: 50 })) names.set(p.id, { name: p.name, color: null })
  else for (const l of (await ctx.db.collection('labels').list({ limit: 500 })) as unknown as Label[]) names.set(l.id, { name: l.name, color: l.color ?? null })
  return { field: null, list, day: false, fixed: false, buckets: [...top.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)!.name, color: names.get(id)!.color, where: { [list]: id } })), none(list)] }
}

function bucketKey(d: Dimension, value: unknown): string {
  if (value === null || value === undefined || value === '') return NONE
  return d.day ? String(value).slice(0, 10) : String(value)
}

function taskKeys(d: Dimension, task: Task): string[] {
  if (d.field) return [bucketKey(d, (task as unknown as Record<string, unknown>)[d.field])]
  const ids = (d.list ? task[d.list] : null) ?? []
  if (!ids.length) return [NONE]
  const known = new Set(d.buckets?.map((b) => b.id))
  return ids.filter((id) => known.has(id))
}

const workspaceAnalytics = defineAction(
  app,
  {
    description: `Counts of tasks across every space the person reads (archived tasks and spaces and intake requests left out), or the spaces named, or one cycle or module: along x by space, stage (state name), state group, priority, label, assignee, estimate, cycle, module, or the day it was closed, is due, starts or was created, optionally split by another of these. Stages, estimates, cycles and modules are those of the spaces; assignees and labels are the ${GROUPS} most used; days are those that have tasks, at most ${ANALYTICS_POINTS}. By the day created it reads the newest ${TASKS_READ} tasks. Only open tasks (backlog, to do, in progress) when open is set. With metric points it sums the estimate points of the tasks instead of counting them`,
    effect: 'read',
    input: { x: f.enum(ANALYTICS_X, { required: true }), split: f.enum(ANALYTICS_SPLIT), open: f.boolean(), metric: f.enum(['count', 'points'] as const, { description: 'count (the default) or points: the sum of the estimate points' }), ...SCOPE_INPUT },
  },
  async (input, ctx): Promise<Analytics> => {
    const { spaces, where } = await analyticsScope(ctx, input)
    const scope: Where = { archived: null, intake: null, ...where, ...(input.open ? { state: { in: [...OPEN] } } : {}) }
    const parts = chunks(spaces.map((s) => s.id), IN_MAX).map((ids): Where => ({ ...scope, space: { in: ids } }))
    const pointed = input.metric === 'points'
    const points = new Map<string, number>()
    if (pointed) for (const part of chunks(spaces.filter((s) => s.estimates === 'points').map((s) => s.id), IN_MAX)) for (const e of (await ctx.db.collection('estimates').list({ where: { space: { in: part } }, limit: 1000 })) as unknown as Estimate[]) points.set(e.id, e.points ?? 0)
    const worth = (estimate: unknown, count: number) => (pointed ? count * (points.get(String(estimate)) ?? 0) : count)
    const balance = async (fields: string[], extra: Where) => (await Promise.all(parts.map((w) => ctx.db.collection('tasks').balance({ sum: ['priority'], groupBy: [...new Set([...fields, ...(pointed ? ['estimate'] : [])])], where: { ...w, ...extra } })))).flat()
    const splitKind = input.split && input.split !== 'none' && input.split !== input.x ? input.split : null
    const xd = await dimension(ctx, input.x, spaces, scope, GROUPS)
    const sd = splitKind ? await dimension(ctx, splitKind, spaces, scope, xd.field === null ? 10 : GROUPS) : null
    const cells = new Map<string, Map<string, number>>()
    const seen = new Map<string, number>()
    const add = (xk: string, sk: string, count: number, estimate: unknown) => {
      const col = cells.get(xk) ?? new Map<string, number>()
      col.set(sk, (col.get(sk) ?? 0) + worth(estimate, count))
      cells.set(xk, col)
      seen.set(xk, (seen.get(xk) ?? 0) + count)
    }
    let total = 0
    if (spaces.length && (input.x === 'created' || splitKind === 'created')) {
      const tasks: Task[] = []
      for (const w of parts) {
        for (let offset = 0; tasks.length < TASKS_READ; offset += 500) {
          const page = (await ctx.db.collection('tasks').list({ where: w, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500, offset })) as unknown as Task[]
          tasks.push(...page)
          if (page.length < 500) break
        }
      }
      for (const task of tasks.slice(0, TASKS_READ)) {
        total += worth(task.estimate, 1)
        for (const xk of taskKeys(xd, task)) for (const sk of sd ? taskKeys(sd, task) : [NONE]) add(xk, sk, 1, task.estimate)
      }
    } else if (spaces.length) {
      const key = (d: Dimension | null, group: Record<string, unknown>) => (d?.field ? bucketKey(d, group[d.field]) : NONE)
      const fields = (d: Dimension | null) => (d?.field ? [d.field] : [])
      const tally = async (groupBy: string[], extra: Where, xk: string | null, sk: string | null) => {
        for (const row of await balance(groupBy, extra)) add(xk ?? key(xd, row.group), sk ?? key(sd, row.group), row.count, row.group.estimate)
      }
      if (xd.field !== null && (!sd || sd.field !== null)) await tally([xd.field, ...fields(sd)], {}, null, null)
      else if (xd.field !== null) for (const sb of sd!.buckets!) await tally([xd.field], sb.where, null, sb.id)
      else {
        for (const xb of xd.buckets!) {
          if (!sd || sd.field !== null) await tally(fields(sd), xb.where, xb.id, null)
          else for (const sb of sd.buckets!) await tally([], { ...xb.where, ...sb.where }, xb.id, sb.id)
        }
      }
      total = xd.field !== null && (!sd || sd.field !== null) ? [...cells.values()].reduce((n, c) => n + [...c.values()].reduce((a, b) => a + b, 0), 0) : (await balance([], {})).reduce((n, row) => n + worth(row.group.estimate, row.count), 0)
    }
    const shown = (d: Dimension, keys: Iterable<string>): AnalyticsGroup[] => {
      const present = new Set(keys)
      if (d.buckets) {
        const known = new Set(d.buckets.map((b) => b.id))
        const listed = d.buckets.filter((b) => d.fixed || present.has(b.id)).map(({ id, name, color }): AnalyticsGroup => ({ id, name, ...(color ? { color } : {}) }))
        return present.has(NONE) && !known.has(NONE) ? [...listed, { id: NONE, name: '' }] : listed
      }
      const days = [...present].filter((k) => k !== NONE).sort()
      return [...days.map((id) => ({ id, name: id })), ...(present.has(NONE) ? [{ id: NONE, name: '' }] : [])]
    }
    const xs = shown(xd, seen.keys()).slice(-ANALYTICS_POINTS)
    const splits = sd ? shown(sd, [...cells.values()].flatMap((c) => [...c.keys()])) : [{ id: NONE, name: '' }]
    return { x: xs, split: splits, values: splits.map((sp) => xs.map((x) => cells.get(x.id)?.get(sp.id) ?? 0)), total }
  },
)

function visibleTasks(space: Space, input: FilterInput, kanban: boolean) {
  const picked = anyOf(input.state, 'state', (v) => (CATEGORIES as readonly unknown[]).includes(v)) as Category[]
  const history = input.archived || input.title?.trim() || input.group === 'all' || input.group === 'closed'
  const window = history ? 'always' : input.closedWindow ?? space.closedWindow ?? DEFAULT_WINDOW
  const allowed = picked.length ? picked : input.group ? GROUP_STATES[input.group] : CATEGORIES
  const states = allowed.filter((state) => {
    if (window === 'never' && CLOSED.includes(state)) return false
    if (history || picked.length) return true
    if (kanban && state === 'backlog') return input.group === 'backlog'
    return state !== 'cancelled' || !!input.showCancelled
  })
  const since = states.some((s) => CLOSED.includes(s)) ? closedSince(window, space.timezone) : undefined
  const where: Where = { ...taskWhere(space, input, { since }), state: { in: states } }
  return { where, states }
}

const board = defineAction(
  app,
  {
    description: `Tasks of a space in groups: by stage (the default), priority, assignee, label, cycle, module, estimate, author or none, each with its first tasks (${COLUMN} unless limit says fewer) and how many it has, optionally split into lanes by a second field. Takes the filters of listTasks. Kanban hides the backlog and cancelled tasks by default. Closed tasks follow the space window (three days by default) unless searching or asking for history`,
    effect: 'read',
    input: {
      space: f.string({ required: true }),
      by: f.enum(GROUP_BYS),
      sub: f.enum(GROUP_BYS, { description: 'Second grouping into lanes; none or empty: no lanes' }),
      empty: f.boolean({ description: 'Keep groups without tasks; stages are kept unless this is false' }),
      limit: f.number({ integer: true, min: 1, max: COLUMN }),
      ...FILTERS,
      ...VISIBILITY,
      listLayout: f.boolean({ description: 'Use list visibility for grouped rows' }),
    },
  },
  async (input, ctx): Promise<Board> => {
    const space = await spaceOf(ctx, input.space)
    const by = input.by ?? 'stage'
    const sub = input.sub && input.sub !== 'none' && input.sub !== by ? input.sub : null
    const { where: base, states } = visibleTasks(space, input, !input.listLayout)
    if (!states.length) return { space, by, columns: [], ...(sub ? { lanes: [] } : {}) }
    const order = taskOrder(input.orderBy ?? 'rank', input.direction)
    const limit = input.limit ?? COLUMN
    const keep = (c: BoardColumn) => c.total > 0 || (input.empty ?? by === 'stage')
    // A group can narrow a filter but must never replace it with an excluded value.
    const allowedGroup = (group: Where) => Object.entries(group).every(([field, value]) => {
      const filter = base[field]
      if (filter === undefined) return true
      const selected = typeof value === 'object' ? null : value
      if (typeof filter !== 'object' || filter === null) return filter === selected
      if ('in' in filter && filter.in) return filter.in.includes(selected)
      return 'empty' in filter && filter.empty && selected === null
    })
    const columnsFor = async (groups: Group[], extra: Where): Promise<BoardColumn[]> => {
      const read = await Promise.all(
        groups.map(async (g) => {
          if (!allowedGroup(g.where) || !allowedGroup(extra)) return { g, total: 0, rows: [] }
          const where: Where = { ...base, ...extra, ...g.where }
          const closedOrder = by === 'stage' && g.stage && CLOSED.includes(g.stage.category) && (input.orderBy ?? 'rank') === 'rank'
          const [rows, total] = await Promise.all([
            ctx.db.collection('tasks').list({ where, orderBy: closedOrder ? { field: 'closedAt', direction: 'desc' } : order, limit }),
            ctx.db.collection('tasks').count(where),
          ])
          return { g, total, rows: rows as unknown as Task[] }
        }),
      )
      const tallied = new Map((await counted(ctx, read.flatMap((c) => c.rows.map((task) => ({ task, key: taskKey(space.key, task.number) }))))).map((k) => [k.task.id, k]))
      return read
        .map(({ g, total, rows }) => ({ id: g.id, name: g.name, ...(g.stage ? { stage: g.stage } : {}), ...(g.color ? { color: g.color } : {}), total, tasks: rows.map((task) => tallied.get(task.id)!) }))
        .filter(keep)
    }
    const groups = await groupsOf(ctx, space, by, base, states)
    if (!sub) return { space, by, columns: await columnsFor(groups, {}) }
    const lanes = await groupsOf(ctx, space, sub, base, states)
    const filled = await Promise.all(lanes.slice(0, LANES).map(async (lane) => ({ id: lane.id, name: lane.name, columns: await columnsFor(groups, lane.where) })))
    return { space, by, columns: [], lanes: filled.filter((l) => input.empty || l.columns.some((c) => c.total > 0)) }
  },
)

const myTasks = defineAction(
  app,
  { description: 'The open tasks assigned to the person across all spaces, with their keys: in progress first, then to do, then backlog; within each the highest priority first, then the earliest due date', effect: 'read', input: {} },
  async (_input, ctx): Promise<{ tasks: KeyedTask[] }> => {
    const spaces = new Map(((await ctx.db.collection('spaces').list({ limit: 500 })) as unknown as Space[]).map((s) => [s.id, s]))
    const rows = (await ctx.db.collection('tasks').list({
      where: { assignees: ctx.user.id, state: { in: [...OPEN] }, archived: null, intake: null },
      orderBy: [{ field: 'priority', direction: 'desc' }, { field: 'due', direction: 'asc' }],
      limit: 500,
    })) as unknown as Task[]
    return { tasks: OPEN.flatMap((state) => rows.filter((t) => t.state === state)).map((task) => ({ task, key: taskKey(spaces.get(task.space)?.key ?? '', task.number) })) }
  },
)

const findPeople = defineAction(
  app,
  {
    description: 'Members of the workspace whose name holds the text, with the ids that lead, assignees, members and person take; without text the first by name. Up to 50',
    effect: 'read',
    input: { query: f.string({ maxLength: 80 }), limit: f.number({ integer: true, min: 1, max: 50 }) },
  },
  async (input, ctx): Promise<{ people: { id: string; name: string; role: string }[] }> => ({
    people: (await ctx.people.list({ query: input.query ?? undefined, limit: input.limit ?? 20 })).map((p) => ({ id: p.id, name: p.name, role: p.role })),
  }),
)

const listTasks = defineAction(
  app,
  {
    description:
      'List up to 200 tasks per page. Daily lists use the board window for Done and Cancelled. Search by title, number or key, or ask for closed or all to include older closures. Filter by stage, state, people, priority, label, estimate, cycle, dates or parent. Order by rank, priority, creation, last change, start or due date. Archived tasks are separate.',
    effect: 'read',
    input: {
      space: f.string({ required: true }),
      ...FILTERS,
      ...VISIBILITY,
      offset: f.number({ integer: true, min: 0 }),
      limit: f.number({ integer: true, min: 1, max: 200 }),
    },
  },
  async (input, ctx): Promise<TaskList> => {
    const space = await spaceOf(ctx, input.space)
    const { where, states } = visibleTasks(space, input, false)
    if (!states.length) return { space, tasks: [], total: 0 }
    const [rows, total] = await Promise.all([
      ctx.db.collection('tasks').list({ where, orderBy: taskOrder(input.orderBy ?? 'rank', input.direction), limit: input.limit ?? PAGE, offset: input.offset ?? 0 }) as unknown as Promise<Task[]>,
      ctx.db.collection('tasks').count(where),
    ])
    return { space, tasks: await counted(ctx, rows.map((task) => ({ task, key: taskKey(space.key, task.number) }))), total }
  },
)

const MAX_VIEWS = 200
const MAX_REQUESTS = 1000

const findTasks = defineAction(
  app,
  {
    description: 'Tasks across every space the person reads, or of one space, 200 per page, with the filters and order of listTasks; mine narrows to tasks assigned to the person, created by them or that they subscribe to, or to another person\'s when person is set',
    effect: 'read',
    input: { ...FILTERS, space: f.string({ description: 'Only tasks of this space' }), mine: f.enum(MINE), person: f.person({ description: 'Whose tasks mine means; default: the person asking' }), offset: f.number({ integer: true, min: 0 }), limit: f.number({ integer: true, min: 1, max: 200 }) },
  },
  async (input, ctx): Promise<{ tasks: KeyedTask[]; total: number }> => {
    const me = input.person ?? ctx.user.id
    const readSpaces = async (key?: string) => {
      const spaces = (await ctx.db.collection('spaces').list({ limit: 500 })) as unknown as Space[]
      if (!key || spaces.length < 500 || spaces.some((s) => s.key === key)) return spaces
      const match = await ctx.db.collection('spaces').list({ where: { key }, limit: 1 })
      return spaces.concat(match as unknown as Space[])
    }
    const prefix = TASK_KEY.exec(input.title?.trim().toUpperCase() ?? '')?.[1]
    const knownSpaces = prefix ? await readSpaces(prefix) : undefined
    const where: Where = {
      ...taskWhere(null, input, { spaces: knownSpaces }),
      ...(input.space ? { space: input.space } : {}),
      ...(input.mine === 'assigned' ? { assignees: me } : input.mine === 'created' ? { author: me } : input.mine === 'subscribed' ? { subscribers: me } : {}),
    }
    const [rows, total, spaces] = await Promise.all([
      ctx.db.collection('tasks').list({ where, orderBy: taskOrder(input.orderBy ?? 'updatedAt', input.direction), limit: input.limit ?? PAGE, offset: input.offset ?? 0 }),
      ctx.db.collection('tasks').count(where),
      knownSpaces ?? readSpaces(),
    ])
    const keys = new Map(spaces.map((sp) => [sp.id, sp.key]))
    return { tasks: (rows as unknown as Task[]).map((task) => ({ task, key: taskKey(keys.get(task.space) ?? '', task.number) })), total }
  },
)

async function viewOf(ctx: Ctx, id: string): Promise<SavedView> {
  const view = (await ctx.db.collection('savedViews').get(id)) as unknown as SavedView | null
  if (!view || (!view.shared && view.owner !== ctx.user.id)) throw notFound('view')
  if (view.space) await spaceOf(ctx, view.space)
  return view
}

const saveView = defineAction(
  app,
  {
    description: 'Saves a view of tasks: its name, description, icon, layout, grouping, order, properties and filters, for one space or for tasks of every space. A shared view of a space is seen by everyone who reads the space, a shared workspace view by everyone; only who saved it or an admin of its space changes it. Without id it saves a new view',
    effect: 'write',
    input: {
      id: f.string({ description: 'Id of the view to change' }),
      space: f.string({ description: 'Id of the space; empty: tasks of every space' }),
      name: f.string({ required: true, maxLength: 80 }),
      description: f.text({ maxLength: 500 }),
      state: f.json({ required: true, description: 'What the view shows, as the app stores it' }),
      shared: f.boolean(),
      icon: f.string({ description: `One of ${SPACE_ICONS.join(', ')}; empty: none` }),
    },
  },
  async (input, ctx) => {
    if (!input.state || typeof input.state !== 'object' || Array.isArray(input.state) || JSON.stringify(input.state).length > 10_000) throw invalid('state is an object of up to 10000 characters')
    if (input.icon && !(SPACE_ICONS as readonly string[]).includes(input.icon)) throw invalid(`icon is one of ${SPACE_ICONS.join(', ')}`)
    const data = { name: trimmed(input.name, 'name'), description: input.description || null, state: input.state, shared: input.shared ? true : null, icon: input.icon || null }
    if (input.id) {
      const view = await viewOf(ctx, input.id)
      await mayChangeView(ctx, view)
      return ctx.db.collection('savedViews').update(view.id, data, { expectedVersion: view.version })
    }
    if (input.space && (await spaceOf(ctx, input.space)).views === false) throw conflict('The space keeps no saved views; an admin of the space turns them on in its settings')
    if ((await ctx.db.collection('savedViews').count({ space: input.space || null })) >= MAX_VIEWS) throw conflict(`A space has at most ${MAX_VIEWS} saved views`)
    return ctx.db.collection('savedViews').insert({ ...data, owner: ctx.user.id, ...(input.space ? { space: input.space } : {}) })
  },
)

async function mayChangeView(ctx: Ctx, view: SavedView): Promise<void> {
  if (view.owner === ctx.user.id) return
  if (view.space && (await spaceAdmin(ctx, await spaceOf(ctx, view.space)))) return
  if (!view.space && (await workspaceAdmin(ctx))) return
  throw forbidden('Only who saved the view or an admin changes it')
}

const deleteView = defineAction(
  app,
  { description: 'Deletes a saved view; who saved it and the admins of its space may', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const view = await viewOf(ctx, input.id)
    await mayChangeView(ctx, view)
    await ctx.db.collection('savedViews').delete(view.id)
    return { deleted: true }
  },
)

const favoriteView = defineAction(
  app,
  { description: 'Keeps a saved view in the person\'s navigation, or takes it out', effect: 'write', input: { id: f.string({ required: true }), on: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const view = await viewOf(ctx, input.id)
    const rest = (view.favorites ?? []).filter((p) => p !== ctx.user.id)
    return ctx.db.collection('savedViews').update(view.id, { favorites: input.on ? [...rest, ctx.user.id] : rest.length ? rest : null })
  },
)

const listViews = defineAction(
  app,
  { description: 'The saved views the person sees: of one space, of every space (workspace views), or only their favourites', effect: 'read', input: { space: f.string(), workspace: f.boolean({ description: 'Views of tasks of every space' }), favorites: f.boolean() } },
  async (input, ctx): Promise<{ views: SavedView[] }> => {
    const where: Where = { ...(input.space ? { space: input.space } : input.workspace ? { space: null } : {}), ...(input.favorites ? { favorites: ctx.user.id } : {}) }
    const [rows, spaces] = await Promise.all([
      ctx.db.collection('savedViews').list({ where, orderBy: { field: 'name', direction: 'asc' }, limit: MAX_VIEWS }) as unknown as Promise<SavedView[]>,
      input.space ? spaceOf(ctx, input.space).then((sp) => new Set([sp.id])) : input.workspace ? Promise.resolve(new Set<string>()) : ctx.db.collection('spaces').list({ limit: 500 }).then((list) => new Set((list as unknown as Space[]).map((sp) => sp.id))),
    ])
    const mine = rows.filter((v) => v.shared || v.owner === ctx.user.id)
    return { views: mine.filter((v) => !v.space || spaces.has(v.space)) }
  },
)

async function reactionsOf(ctx: Ctx, task: string): Promise<ReactionSum[]> {
  const rows = (await ctx.db.collection('reactions').list({ where: { task }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1000 })) as unknown as Array<{ comment?: string | null; person: string; emoji: string }>
  const sums = new Map<string, ReactionSum>()
  for (const r of rows) {
    const key = `${r.comment ?? ''}:${r.emoji}`
    const sum = sums.get(key) ?? { comment: r.comment ?? null, emoji: r.emoji, count: 0, mine: false, people: [] }
    sum.people.push(r.person)
    sums.set(key, { ...sum, count: sum.people.length, mine: sum.mine || r.person === ctx.user.id })
  }
  return [...sums.values()]
}

const react = defineAction(
  app,
  { description: 'Adds the person\'s emoji reaction to a task or to one of its comments, or takes it back when they had it already', effect: 'write', input: { task: f.string({ required: true }), comment: f.string({ description: 'Id of a comment of the task; empty: the task itself' }), emoji: f.string({ required: true, maxLength: 24 }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.task)
    await editable(ctx, task.space)
    const emoji = trimmed(input.emoji, 'emoji')
    if (input.comment && ((await ctx.db.collection('comments').get(input.comment)) as unknown as Comment | null)?.task !== task.id) throw invalid('comment names a comment of the task')
    const mine = (await ctx.db.collection('reactions').list({ where: { task: task.id, comment: input.comment || null, person: ctx.user.id, emoji }, limit: 1 }))[0]
    if (mine) {
      await ctx.db.collection('reactions').delete(mine.id as string)
      return { on: false }
    }
    await ctx.db.collection('reactions').insert({ task: task.id, person: ctx.user.id, emoji, ...(input.comment ? { comment: input.comment } : {}) })
    return { on: true }
  },
)

const COPIED = ['description', 'labels', 'assignees', 'estimate', 'cycle', 'modules', 'start', 'due', 'parent', 'type', 'values'] as const

const copyTask = defineAction(
  app,
  { description: 'Makes a copy of a task in its space and stage with its title, description, priority, labels, assignees, estimate, cycle, modules, dates, parent, type and custom property values; comments and history stay with the original', effect: 'write', input: { id: f.string({ required: true }), title: f.string({ maxLength: 300, description: 'Title of the copy; default: the same' }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    const space = await editable(ctx, task.space)
    const fields = Object.fromEntries(COPIED.flatMap((k) => (task[k] == null || (Array.isArray(task[k]) && !(task[k] as unknown[]).length) ? [] : [[k, task[k]]])))
    const copy = (await ranked(async () => ctx.db.collection('tasks').insert({
      ...fields,
      space: space.id,
      title: input.title?.trim() || task.title,
      priority: task.priority,
      stage: task.stage,
      state: task.state,
      rank: rankAfter(await lastRank(ctx, task.stage)),
      subscribers: [...new Set([ctx.user.id, ...(task.assignees ?? [])])],
      author: ctx.user.id,
      ...closing(null, task.state),
      ...(ctx.user.agent ? { viaAgent: true } : {}),
    }))) as unknown as Task
    return { id: copy.id, key: taskKey(space.key, copy.number), task: copy }
  },
)

const descriptionHistory = defineAction(
  app,
  { description: 'Earlier versions of the description of a task, newest first, with who wrote each and when; up to the last 50', effect: 'read', input: { id: f.string({ required: true }) } },
  async (input, ctx): Promise<{ versions: DescriptionVersion[] }> => {
    const task = await taskOf(ctx, input.id)
    const history = await ctx.db.collection('tasks').history(task.id)
    const versions = history.flatMap((h) => {
      const after = h.changes.after ?? {}
      if (!('description' in after)) return []
      return [{ at: h.at, actor: h.actor, text: typeof after.description === 'string' ? after.description : null }]
    })
    return { versions: versions.reverse().slice(0, 50) }
  },
)

const EXPORT_MAX = 5000

function csvCell(v: unknown): string {
  const text = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const exportTasks = defineAction(
  app,
  { description: `The tasks of a space as CSV or JSON, with the filters of listTasks, up to ${EXPORT_MAX}: key, title, stage, state, priority, assignees, labels, estimate, cycle, modules, dates and description, with names instead of ids`, effect: 'read', input: { space: f.string({ required: true }), format: f.enum(['csv', 'json'] as const), ...FILTERS } },
  async (input, ctx): Promise<{ name: string; type: string; content: string; count: number }> => {
    const space = await spaceOf(ctx, input.space)
    const where = taskWhere(space, input)
    const tasks: Task[] = []
    while (tasks.length < EXPORT_MAX) {
      const rows = (await ctx.db.collection('tasks').list({ where, orderBy: taskOrder(input.orderBy ?? 'rank', input.direction), limit: PAGE, offset: tasks.length })) as unknown as Task[]
      tasks.push(...rows)
      if (rows.length < PAGE) break
    }
    const [stages, labels, estimates, cycles, modules] = await Promise.all([
      stagesOf(ctx, space.id),
      ctx.db.collection('labels').list({ limit: 500 }),
      ctx.db.collection('estimates').list({ where: { space: space.id }, limit: MAX_ESTIMATES * 2 }),
      ctx.db.collection('cycles').list({ where: { space: space.id }, limit: 500 }),
      ctx.db.collection('modules').list({ where: { space: space.id }, limit: 500 }),
    ])
    const names = new Map<string, string>([...stages, ...(labels as unknown as Label[]), ...(estimates as unknown as Estimate[]), ...(cycles as unknown as Cycle[]), ...(modules as unknown as Module[])].map((r) => [r.id, r.name]))
    const ids = [...new Set(tasks.flatMap((t) => t.assignees ?? []))]
    for (let i = 0; i < ids.length; i += 50) for (const p of await ctx.people.list({ ids: ids.slice(i, i + 50), limit: 50 })) names.set(p.id, p.name)
    const name = (id: string | null | undefined) => (id ? (names.get(id) ?? '') : '')
    const rows = tasks.map((t) => ({
      key: taskKey(space.key, t.number),
      title: t.title,
      stage: name(t.stage),
      state: t.state,
      priority: PRIORITIES[t.priority] ?? '',
      assignees: (t.assignees ?? []).map(name),
      labels: (t.labels ?? []).map(name),
      estimate: name(t.estimate),
      cycle: name(t.cycle),
      modules: (t.modules ?? []).map(name),
      start: t.start ?? '',
      due: t.due ?? '',
      created: t.createdAt,
      closed: t.closedAt ?? '',
      description: t.description ?? '',
    }))
    const stamp = today()
    if (input.format === 'json') return { name: `${space.key}-${stamp}.json`, type: 'application/json', content: JSON.stringify(rows, null, 2), count: rows.length }
    const head = Object.keys(rows[0] ?? { key: '' })
    return { name: `${space.key}-${stamp}.csv`, type: 'text/csv', content: [head.join(','), ...rows.map((r) => head.map((h) => csvCell(r[h as keyof typeof r])).join(','))].join('\r\n'), count: rows.length }
  },
)

async function intakeOf(ctx: Ctx, id: string): Promise<{ task: Task; space: Space }> {
  const task = await taskOf(ctx, id)
  if (!task.intake) throw conflict('The task is not a request in intake')
  return { task, space: await editable(ctx, task.space) }
}

const submitRequest = defineAction(
  app,
  {
    description: 'Sends a request to the intake of a space: a title, a description and optionally its priority, assignees, labels and due date, that its members accept as a task, decline, snooze or mark as a duplicate. The space takes requests in intake',
    effect: 'write',
    input: {
      space: f.string({ required: true }),
      title: f.string({ required: true, maxLength: 300 }),
      description: f.text({ maxLength: 50000, description: 'Markdown' }),
      priority: f.number({ integer: true, min: 0, max: 4, description: '0 none, 1 low, 2 medium, 3 high, 4 urgent' }),
      assignees: f.json({ description: `Person ids of up to ${MAX_ASSIGNEES} people who would do it, e.g. ["…"]` }),
      labels: f.json({ description: 'Ids of labels, e.g. ["…"]' }),
      due: f.date(),
    },
  },
  async (input, ctx) => {
    const space = await editable(ctx, input.space)
    if (!space.intake) throw conflict('The space takes no requests; an admin of the space turns intake on in its settings')
    const assignees = await peopleIn(ctx, input.assignees)
    const stages = await stagesOf(ctx, space.id)
    const stage = stages.find((s) => s.category === 'backlog') ?? stages[0]
    if (!stage) throw conflict('The space has no stages')
    const task = (await ranked(async () => ctx.db.collection('tasks').insert({
      space: space.id,
      title: trimmed(input.title, 'title'),
      stage: stage.id,
      state: stage.category,
      priority: input.priority ?? 0,
      rank: rankAfter(await lastRank(ctx, stage.id)),
      intake: 'pending',
      author: ctx.user.id,
      subscribers: [ctx.user.id],
      ...(input.description ? { description: input.description } : {}),
      ...(assignees.length ? { assignees } : {}),
      ...(input.labels != null ? { labels: idList(input.labels, 'labels', 100) } : {}),
      ...(input.due ? { due: input.due } : {}),
      ...(ctx.user.agent ? { viaAgent: true } : {}),
    }))) as unknown as Task
    return { id: task.id, key: taskKey(space.key, task.number) }
  },
)

function dayRange(from: string | null | undefined, to: string | null | undefined): Where | null {
  const after = to ? new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString() : null
  const range = { ...(from ? { gte: `${from}T00:00:00.000Z` } : {}), ...(after ? { lt: after } : {}) }
  return Object.keys(range).length ? range : null
}

function requestsWhere(space: Space, status: IntakeStatus, filters: Where): Where {
  const day = today()
  const by: Where = status === 'pending' ? { or: [{ intake: 'pending' }, { intake: 'snoozed', snoozedUntil: { lte: day } }] } : status === 'snoozed' ? { intake: 'snoozed', snoozedUntil: { gt: day } } : { intake: status }
  return { space: space.id, ...filters, ...by }
}

const listRequests = defineAction(
  app,
  {
    description: `The requests in the intake of a space, ${PAGE} per page: pending ones (snoozed ones come back on their day), or snoozed, declined or duplicate ones, with how many each status holds. Filters are priority, assignee, who sent it, label and the days it was created or last changed; ordered by creation (newest first) or last change, or the other way round`,
    effect: 'read',
    input: {
      space: f.string({ required: true }),
      status: f.enum(INTAKE_STATUSES),
      priority: f.number({ integer: true, min: 0, max: 4 }),
      assignee: f.person(),
      author: f.person({ description: 'Who sent the request' }),
      label: f.string(),
      createdFrom: f.date(),
      createdTo: f.date(),
      updatedFrom: f.date(),
      updatedTo: f.date(),
      orderBy: f.enum(['createdAt', 'updatedAt'] as const),
      ascending: f.boolean(),
      offset: f.number({ integer: true, min: 0 }),
      limit: f.number({ integer: true, min: 1, max: MAX_REQUESTS }),
    },
  },
  async (input, ctx): Promise<RequestList> => {
    const space = await spaceOf(ctx, input.space)
    const status = input.status ?? 'pending'
    const created = dayRange(input.createdFrom, input.createdTo)
    const updated = dayRange(input.updatedFrom, input.updatedTo)
    const filters: Where = {
      ...(input.priority != null ? { priority: input.priority } : {}),
      ...(input.assignee ? { assignees: input.assignee } : {}),
      ...(input.author ? { author: input.author } : {}),
      ...(input.label ? { labels: input.label } : {}),
      ...(created ? { createdAt: created } : {}),
      ...(updated ? { updatedAt: updated } : {}),
    }
    const [rows, counts] = await Promise.all([
      ctx.db.collection('tasks').list({ where: requestsWhere(space, status, filters), orderBy: { field: input.orderBy ?? 'createdAt', direction: input.ascending ? 'asc' : 'desc' }, limit: input.limit ?? PAGE, offset: input.offset ?? 0 }),
      Promise.all(INTAKE_STATUSES.map((s) => ctx.db.collection('tasks').count(requestsWhere(space, s, filters)))),
    ])
    const all = Object.fromEntries(INTAKE_STATUSES.map((s, i) => [s, counts[i] ?? 0])) as Record<IntakeStatus, number>
    return { space, tasks: (rows as unknown as Task[]).map((task) => ({ task, key: taskKey(space.key, task.number) })), total: all[status], counts: all }
  },
)

const triageRequest = defineAction(
  app,
  {
    description: 'Decides on a request in intake: accept makes it a task in the stage named (the first to-do stage without one), decline keeps it declined, snooze hides it until a day, unsnooze brings a snoozed one back now, duplicate marks it as repeating another task. Who sent it is told',
    effect: 'write',
    input: { id: f.string({ required: true }), decision: f.enum(['accept', 'decline', 'snooze', 'unsnooze', 'duplicate'] as const, { required: true }), stage: f.string(), until: f.date({ description: 'With snooze: the day it comes back' }), of: f.string({ maxLength: 40, description: 'With duplicate: id or key of the task it repeats' }) },
  },
  async (input, ctx) => {
    const { task, space } = await intakeOf(ctx, input.id)
    const key = taskKey(space.key, task.number)
    const told = (title: string, what: string, next: Task) => tell(ctx, next, key, [task.author], title, what)
    if (input.decision === 'accept') {
      const stages = await stagesOf(ctx, space.id)
      const stage = input.stage ? stages.find((s) => s.id === input.stage) : (stages.find((s) => s.category === 'todo') ?? stages[0])
      if (!stage) throw invalid('stage names a stage of the space')
      const next = (await ranked(async () => ctx.db.collection('tasks').update(task.id, { intake: null, snoozedUntil: null, stage: stage.id, state: stage.category, rank: rankAfter(await lastRank(ctx, stage.id)), ...closing(task.state, stage.category) }, { expectedVersion: task.version }))) as unknown as Task
      await told('Your request was accepted', 'accepted', next)
      return next
    }
    if (input.decision === 'snooze') {
      if (!input.until || input.until <= today()) throw invalid('until is a day after today')
      return ctx.db.collection('tasks').update(task.id, { intake: 'snoozed', snoozedUntil: input.until }, { expectedVersion: task.version })
    }
    if (input.decision === 'unsnooze') {
      if (task.intake !== 'snoozed') throw conflict('Only a snoozed request is brought back')
      return ctx.db.collection('tasks').update(task.id, { intake: 'pending', snoozedUntil: null }, { expectedVersion: task.version })
    }
    if (input.decision === 'duplicate') {
      if (!input.of) throw invalid('of names the task the request repeats')
      const other = UUID.test(input.of) ? await taskOf(ctx, input.of) : (await byKey(ctx, input.of)).task
      if (other.id === task.id) throw invalid('A request does not repeat itself')
      const next = (await ctx.db.collection('tasks').update(task.id, { intake: 'duplicate', duplicateOf: other.id, snoozedUntil: null }, { expectedVersion: task.version })) as unknown as Task
      await ctx.db.collection('relations').insert({ task: task.id, other: other.id, kind: 'duplicates' }).catch(() => undefined)
      await told('Your request repeats another task', 'duplicate', next)
      return next
    }
    const next = (await ctx.db.collection('tasks').update(task.id, { intake: 'declined', snoozedUntil: null }, { expectedVersion: task.version })) as unknown as Task
    await told('Your request was declined', 'declined', next)
    return next
  },
)

const deleteRequest = defineAction(
  app,
  { description: 'Deletes a request that is still in intake, with its comments, reactions, links, files and relations; who sent it and the admins of its space may', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const { task, space } = await intakeOf(ctx, input.id)
    if (task.author !== ctx.user.id && !(await spaceAdmin(ctx, space))) throw forbidden('Only who sent the request or an admin of the space deletes it')
    for (const name of ['aliases', 'reactions', 'links', 'comments', 'attachments'] as const) {
      for (const row of (await ctx.db.collection(name).list({ where: { task: task.id }, limit: 1000 })) as unknown as Array<{ id: string }>) await ctx.db.collection(name).delete(row.id)
    }
    for (const row of (await ctx.db.collection('relations').list({ where: { or: [{ task: task.id }, { other: task.id }] }, limit: 1000 })) as unknown as Relation[]) await ctx.db.collection('relations').delete(row.id)
    await ctx.db.collection('tasks').delete(task.id)
    return { deleted: true }
  },
)

async function automate(ctx: Ctx, space: Space): Promise<{ archived: number; closed: number }> {
  const out = { archived: 0, closed: 0 }
  if (space.archived) return out
  const before = (months: number) => new Date(Date.now() - months * MONTH_DAYS * 86_400_000).toISOString()
  if (space.autoArchive) {
    const old = (await ctx.db.collection('tasks').list({ where: { space: space.id, archived: null, intake: null, state: { in: [...CLOSED] }, closedAt: { lt: before(space.autoArchive) } }, limit: AUTOMATION_BATCH })) as unknown as Task[]
    for (const t of old) await ctx.db.collection('tasks').update(t.id, { archived: true })
    out.archived = old.length
  }
  if (space.autoClose) {
    const stages = await stagesOf(ctx, space.id)
    const cancelled = stages.find((s) => s.id === space.closeStage && s.category === 'cancelled') ?? stages.find((s) => s.category === 'cancelled')
    const active = new Set((space.cycles ? ((await ctx.db.collection('cycles').list({ where: { space: space.id, archived: null }, limit: 200 })) as unknown as Cycle[]) : []).filter((c) => cycleStatus(c) === 'active').map((c) => c.id))
    const stale = cancelled ? ((await ctx.db.collection('tasks').list({ where: { space: space.id, archived: null, intake: null, state: { in: [...OPEN] }, updatedAt: { lt: before(space.autoClose) } }, limit: AUTOMATION_BATCH })) as unknown as Task[]) : []
    let rank = await lastRank(ctx, cancelled?.id ?? '')
    for (const t of stale.filter((x) => !x.cycle || !active.has(x.cycle))) {
      await ranked(async (retry) => {
        rank = rankAfter(retry ? await lastRank(ctx, cancelled!.id) : rank)
        await ctx.db.collection('tasks').update(t.id, { stage: cancelled!.id, state: 'cancelled', rank, ...closing(t.state, 'cancelled') })
      })
      out.closed++
    }
  }
  return out
}

const runAutomation = defineAction(
  app,
  { description: `Runs the automation of a space now, as every night: archives closed tasks and cancels untouched open ones as its settings say, up to ${AUTOMATION_BATCH} of each; tasks of an active cycle stay open. For admins of the space`, effect: 'write', input: { space: f.string({ required: true }) } },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    return automate(ctx, space)
  },
)

const nightly = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '03:00' }, as: 'app', description: 'Archives closed tasks and cancels untouched open ones in spaces that ask for it' },
  async (_event, ctx) => {
    const spaces = (await ctx.db.collection('spaces').list({ where: { archived: null }, limit: 500 })) as unknown as Space[]
    for (const space of spaces) if (space.autoArchive || space.autoClose) await automate(ctx as unknown as Ctx, space)
  },
)

async function byKey(ctx: Ctx, raw: string): Promise<{ id: string; key: string; task: Task }> {
  const key = raw.trim().toUpperCase()
  const m = TASK_KEY.exec(key)
  if (!m) throw invalid('A task key looks like DESK-12')
  const space = (await ctx.db.collection('spaces').list({ where: { key: m[1]! }, limit: 1 }))[0] as unknown as Space | undefined
  const direct = space ? ((await ctx.db.collection('tasks').list({ where: { space: space.id, number: m[2]! }, limit: 1 }))[0] as unknown as Task | undefined) : undefined
  if (direct && space) return { id: direct.id, key: taskKey(space.key, direct.number), task: direct }
  const alias = (await ctx.db.collection('aliases').list({ where: { key }, limit: 1 }))[0] as unknown as { task: string } | undefined
  if (!alias) throw notFound('task')
  const task = await taskOf(ctx, alias.task)
  return { id: task.id, key: taskKey((await spaceOf(ctx, task.space)).key, task.number), task }
}

const findTask = defineAction(
  app,
  { description: 'Finds a task by its key, e.g. DESK-12, also by a key it had before it moved to another space', effect: 'read', input: { key: f.string({ required: true, maxLength: 20 }) } },
  async (input, ctx) => byKey(ctx, input.key),
)

const relate = defineAction(
  app,
  {
    description: `Relates a task to another task, named by its id or key, e.g. DESK-12: it blocks the other, is blocked by it, relates to it or duplicates it. Two tasks have one relation; a new one replaces it. Up to ${MAX_RELATIONS} per task`,
    effect: 'write',
    input: { task: f.string({ required: true }), other: f.string({ required: true, maxLength: 40, description: 'Id or key of the other task' }), kind: f.enum(['blocks', 'blockedBy', 'relates', 'duplicates'] as const, { required: true }) },
  },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.task)
    await editable(ctx, task.space)
    const other = UUID.test(input.other) ? await taskOf(ctx, input.other) : (await byKey(ctx, input.other)).task
    if (other.id === task.id) throw invalid('A task is not related to itself')
    const [from, to] = input.kind === 'blockedBy' ? [other, task] : [task, other]
    const kind = input.kind === 'blockedBy' ? 'blocks' : input.kind
    const existing = (await ctx.db.collection('relations').list({ where: { or: [{ task: task.id, other: other.id }, { task: other.id, other: task.id }] }, limit: 2 })) as unknown as Relation[]
    for (const r of existing) await ctx.db.collection('relations').delete(r.id)
    if ((await ctx.db.collection('relations').count({ task: from.id })) >= MAX_RELATIONS) throw conflict(`A task has at most ${MAX_RELATIONS} relations`)
    return ctx.db.collection('relations').insert({ task: from.id, other: to.id, kind })
  },
)

const unrelate = defineAction(
  app,
  { description: 'Removes the relation between two tasks', effect: 'write', input: { id: f.string({ required: true, description: 'Id of the relation' }) } },
  async (input, ctx) => {
    const row = (await ctx.db.collection('relations').get(input.id)) as unknown as Relation | null
    if (!row) throw notFound('relation')
    await editable(ctx, (await taskOf(ctx, row.task)).space)
    await ctx.db.collection('relations').delete(row.id)
    return { removed: true }
  },
)

function webAddress(raw: string): string {
  const url = raw.trim()
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw invalid('url is a web address, e.g. https://example.com/page')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw invalid('url starts with https:// or http://')
  return url
}

const addLink = defineAction(
  app,
  { description: `Adds a web link to a task, e.g. a pull request or a design, with an optional title; up to ${MAX_LINKS} per task`, effect: 'write', input: { task: f.string({ required: true }), url: f.string({ required: true, maxLength: 2000 }), title: f.string({ maxLength: 200 }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.task)
    await editable(ctx, task.space)
    if ((await ctx.db.collection('links').count({ task: task.id })) >= MAX_LINKS) throw conflict(`A task has at most ${MAX_LINKS} links`)
    return ctx.db.collection('links').insert({ task: task.id, url: webAddress(input.url), ...(input.title?.trim() ? { title: input.title.trim() } : {}) })
  },
)

async function linkOf(ctx: Ctx, id: string): Promise<Link> {
  const row = (await ctx.db.collection('links').get(id)) as unknown as Link | null
  if (!row) throw notFound('link')
  await editable(ctx, (await taskOf(ctx, row.task)).space)
  return row
}

const editLink = defineAction(
  app,
  { description: 'Changes the address or the title of a link of a task', effect: 'write', input: { id: f.string({ required: true }), url: f.string({ maxLength: 2000 }), title: f.string({ maxLength: 200 }) } },
  async (input, ctx) => {
    const row = await linkOf(ctx, input.id)
    return ctx.db.collection('links').update(row.id, { ...(input.url != null ? { url: webAddress(input.url) } : {}), ...(input.title != null ? { title: input.title.trim() || null } : {}) }, { expectedVersion: row.version })
  },
)

const removeLink = defineAction(
  app,
  { description: 'Removes a link from a task', effect: 'write', input: { id: f.string({ required: true }) } },
  async (input, ctx) => {
    const row = await linkOf(ctx, input.id)
    await ctx.db.collection('links').delete(row.id)
    return { removed: true }
  },
)

const ACTIVITY = 300

const taskActivity = defineAction(
  app,
  {
    description: `What happened to a task, oldest first, up to the last ${ACTIVITY} changes: who created it and who changed its title, description, stage, assignees, priority, labels, estimate, cycle, dates, parent, space, archive or intake state, with the value before and after by name, and who related it to another task, added a link or attached a file`,
    effect: 'read',
    input: { id: f.string({ required: true }) },
  },
  async (input, ctx): Promise<{ entries: Activity[] }> => {
    const task = await taskOf(ctx, input.id)
    const history = (await ctx.db.collection('tasks').history(task.id)).slice(-ACTIVITY)
    const ids = { modules: new Set<string>(), stages: new Set<string>(), labels: new Set<string>(), estimates: new Set<string>(), cycles: new Set<string>(), tasks: new Set<string>(), spaces: new Set<string>(), people: new Set<string>() }
    const each = (v: unknown, add: (id: string) => void) => (Array.isArray(v) ? v : [v]).forEach((x) => typeof x === 'string' && x && add(x))
    const sets: Partial<Record<ActivityField, Set<string>>> = { stage: ids.stages, modules: ids.modules, labels: ids.labels, estimate: ids.estimates, cycle: ids.cycles, parent: ids.tasks, space: ids.spaces, assignees: ids.people }
    for (const h of history) for (const side of [h.changes.before, h.changes.after]) for (const [field, set] of Object.entries(sets)) if (side && field in side) each(side[field], (id) => set!.add(id))
    const names = new Map<string, string>()
    const load = async (collection: 'stages' | 'labels' | 'estimates' | 'cycles' | 'spaces' | 'modules', set: Set<string>) => {
      for (const row of await Promise.all([...set].map((id) => ctx.db.collection(collection).get(id).catch(() => null)))) if (row) names.set(row.id as string, String(row.name))
    }
    await Promise.all([load('stages', ids.stages), load('labels', ids.labels), load('estimates', ids.estimates), load('cycles', ids.cycles), load('spaces', ids.spaces), load('modules', ids.modules)])
    for (const t of await Promise.all([...ids.tasks].map((id) => ctx.db.collection('tasks').get(id).catch(() => null)))) if (t) names.set(t.id as string, String(t.title))
    const people = [...ids.people]
    for (let i = 0; i < people.length; i += 50) for (const p of await ctx.people.list({ ids: people.slice(i, i + 50), limit: 50 })) names.set(p.id, p.name)
    const show = (field: ActivityField, v: unknown): string | null => {
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return null
      if (field === 'description') return null
      if (sets[field]) return (Array.isArray(v) ? v : [v]).map((x) => names.get(String(x)) ?? '?').join(', ')
      return String(v)
    }
    const entries: Activity[] = []
    for (const h of history) {
      const base = { at: h.at, actor: h.actor, viaAgent: !!h.via }
      if (h.op === 'insert' || h.op === 'move-in') {
        entries.push({ ...base, field: 'created', from: null, to: null })
        continue
      }
      if (h.op !== 'update') continue
      const before = h.changes.before ?? {}
      const after = h.changes.after ?? {}
      for (const field of ACTIVITY_FIELDS) {
        if (field === 'created' || !(field in before || field in after)) continue
        entries.push({ ...base, field, from: show(field, before[field]), to: show(field, after[field]) })
      }
    }
    const [related, links, files] = await Promise.all([
      relatedTo(ctx, task),
      ctx.db.collection('links').list({ where: { task: task.id }, limit: MAX_LINKS }),
      ctx.db.collection('attachments').list({ where: { task: task.id }, limit: 100 }),
    ])
    const relations = (await ctx.db.collection('relations').list({ where: { or: [{ task: task.id }, { other: task.id }] }, limit: MAX_RELATIONS * 2 })) as unknown as Array<{ id: string; createdAt?: string; createdBy?: string | null }>
    for (const r of related) {
      const row = relations.find((x) => x.id === r.id)
      if (row?.createdAt) entries.push({ at: row.createdAt, actor: row.createdBy ?? null, viaAgent: false, field: 'relation', from: r.kind, to: `${r.key} ${r.task.title}` })
    }
    for (const l of links as unknown as Link[]) entries.push({ at: l.createdAt, actor: l.createdBy ?? null, viaAgent: false, field: 'link', from: null, to: l.title || l.url })
    for (const a of files as unknown as Array<{ createdAt?: string; createdBy?: string | null; file?: FileRef | null }>) if (a.createdAt) entries.push({ at: a.createdAt, actor: a.createdBy ?? null, viaAgent: false, field: 'attachment', from: null, to: a.file?.name ?? null })
    return { entries: entries.sort((a, b) => a.at.localeCompare(b.at)).slice(-ACTIVITY) }
  },
)

async function relatedTo(ctx: Ctx, task: Task): Promise<Related[]> {
  const rows = (await ctx.db.collection('relations').list({ where: { or: [{ task: task.id }, { other: task.id }] }, limit: MAX_RELATIONS * 2 })) as unknown as Relation[]
  const ids = [...new Set(rows.map((r) => (r.task === task.id ? r.other : r.task)))]
  const tasks = new Map<string, Task>()
  for (const t of await Promise.all(ids.map((id) => ctx.db.collection('tasks').get(id).catch(() => null)))) if (t) tasks.set(t.id as string, t as unknown as Task)
  const spaceIds = [...new Set([...tasks.values()].map((t) => t.space))]
  const keys = new Map(await Promise.all(spaceIds.map(async (id) => [id, ((await ctx.db.collection('spaces').get(id))?.key as string) ?? ''] as const)))
  return rows.flatMap((r) => {
    const outgoing = r.task === task.id
    const other = tasks.get(outgoing ? r.other : r.task)
    if (!other) return []
    const kind: RelationView = r.kind === 'relates' ? 'relates' : r.kind === 'blocks' ? (outgoing ? 'blocks' : 'blockedBy') : outgoing ? 'duplicates' : 'duplicatedBy'
    return [{ id: r.id, kind, task: other, key: taskKey(keys.get(other.space) ?? '', other.number) }]
  }).sort((a, b) => RELATION_VIEWS.indexOf(a.kind) - RELATION_VIEWS.indexOf(b.kind))
}

const taskDetail = defineAction(
  app,
  { description: 'A task with its key, space, stage, parent, subtasks, comments in order, attachments, relations to other tasks and links', effect: 'read', input: { id: f.string({ required: true }) } },
  async (input, ctx): Promise<TaskDetail> => {
    const task = await taskOf(ctx, input.id)
    const [space, stage, parent, subtasks, comments, attachments, relations, links, reactions] = await Promise.all([
      spaceOf(ctx, task.space),
      stageOf(ctx, task.stage),
      task.parent ? taskOf(ctx, task.parent) : null,
      ctx.db.collection('tasks').list({ where: { parent: task.id }, orderBy: { field: 'rank', direction: 'asc' }, limit: PAGE }),
      ctx.db.collection('comments').list({ where: { task: task.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 500 }),
      ctx.db.collection('attachments').list({ where: { task: task.id }, limit: 100 }),
      relatedTo(ctx, task),
      ctx.db.collection('links').list({ where: { task: task.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: MAX_LINKS }),
      reactionsOf(ctx, task.id),
    ])
    return { task, key: taskKey(space.key, task.number), space, stage, parent, subtasks: subtasks as unknown as Task[], comments: comments as unknown as Comment[], attachments: attachments as unknown as TaskDetail['attachments'], relations, links: links as unknown as Link[], reactions }
  },
)

export default createWorker(app, {
  actions: {
    ...jiraActions,
    createSpace,
    updateSpace,
    saveTemplate,
    removeTemplate,
    addTaskType,
    updateTaskType,
    removeTaskType,
    addTaskField,
    updateTaskField,
    removeTaskField,
    favoriteSpace,
    attachSpace,
    archiveSpace,
    deleteSpace,
    joinSpace,
    moveSpace,
    arrangeFavorites,
    removeFavoriteFolder,
    setMember,
    addMembers,
    removeMember,
    transferSpace,
    privateSpaces,
    addStage,
    renameStage,
    moveStage,
    emptyStage,
    removeStage,
    setEstimates,
    createCycle,
    updateCycle,
    startCycle,
    completeCycle,
    transferCycle,
    deleteCycle,
    archiveCycle,
    favoriteCycle,
    listCycles,
    workspaceAnalytics,
    analyticsOverview,
    analyticsTrend,
    workspaceCycles,
    cycleDetail,
    createModule,
    updateModule,
    archiveModule,
    deleteModule,
    favoriteModule,
    addModuleLink,
    editModuleLink,
    removeModuleLink,
    listModules,
    moduleDetail,
    createTask,
    updateTask,
    moveTask,
    moveToSpace,
    archiveTask,
    deleteTask,
    subscribe,
    addComment,
    editComment,
    deleteComment,
    attachFile,
    removeAttachment,
    board,
    myTasks,
    findPeople,
    listTasks,
    findTask,
    react,
    copyTask,
    descriptionHistory,
    exportTasks,
    submitRequest,
    listRequests,
    triageRequest,
    deleteRequest,
    runAutomation,
    findTasks,
    saveView,
    deleteView,
    favoriteView,
    listViews,
    taskActivity,
    relate,
    unrelate,
    addLink,
    editLink,
    removeLink,
    taskDetail,
  },
  triggers: { nightly },
})
