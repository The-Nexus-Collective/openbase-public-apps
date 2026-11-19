import { createWorker, defineAction, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition } from '@openbase/app-sdk'
import app from '../openbase.app'
import { jiraActions } from './jira'
import {
  BOARD_DAYS,
  CATEGORIES,
  CLOSED,
  cycleStatus,
  DEFAULT_STAGES,
  ESTIMATE_KINDS,
  GROUP_STATES,
  KEY,
  MAX_ESTIMATES,
  MAX_STAGES,
  OPEN,
  TASK_GROUPS,
  TASK_KEY,
  mentionsIn,
  rankAfter,
  rankBetween,
  taskKey,
  today,
  TRANSFER_BATCH,
  type Board,
  type Burndown,
  type Cycle,
  type CycleDetail,
  type CycleList,
  type Category,
  type Comment,
  type Estimate,
  type FileRef,
  type KeyedTask,
  type Member,
  type PrivateSpace,
  type Progress,
  type Space,
  type Stage,
  type Task,
  type TaskDetail,
  type TaskList,
} from '../shared/project'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

const COLUMN = 100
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

function trimmed(value: string | null | undefined, name: string): string {
  const out = (value ?? '').trim()
  if (!out) throw invalid(`${name} cannot be empty`)
  return out
}

const createSpace = defineAction(
  app,
  {
    description: 'Creates a space for tasks with its key and the usual stages (Backlog, To do, In progress, In review, Done, Cancelled); the person becomes its owner and admin',
    effect: 'write',
    input: {
      name: f.string({ required: true, maxLength: 80 }),
      key: f.string({ required: true, maxLength: 6, description: '2 to 6 capital letters, e.g. DESK; task keys start with it' }),
      description: f.text({ maxLength: 2000 }),
      private: f.boolean({ description: 'true: only its members see it; otherwise everyone in the workspace' }),
    },
  },
  async (input, ctx) => {
    const key = input.key.trim().toUpperCase()
    if (!KEY.test(key)) throw invalid('A space key has 2 to 6 capital letters, e.g. DESK')
    const me = ctx.user.id
    const out = await ctx.db.atomic({
      operations: [
        { op: 'insert', collection: 'spaces', as: 'space', data: { name: trimmed(input.name, 'name'), key, open: input.private !== true, owners: [me], ...(input.description ? { description: input.description } : {}) } },
        { op: 'insert', collection: 'members', data: { space: { result: 'space' }, person: me, role: 'admin' } },
        ...DEFAULT_STAGES.map((s, i) => ({ op: 'insert' as const, collection: 'stages' as const, data: { space: { result: 'space' }, name: s.name, category: s.category, position: i + 1 } })),
      ],
    })
    return { id: (out.results[0] as { id: string }).id, key }
  },
)

const updateSpace = defineAction(
  app,
  {
    description: 'Changes the name, the description, who sees a space (everyone in the workspace or only its members) or whether it plans in cycles; for admins of the space',
    effect: 'write',
    input: { id: f.string({ required: true }), name: f.string({ maxLength: 80 }), description: f.text({ maxLength: 2000 }), private: f.boolean(), cycles: f.boolean() },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.id)
    await requireSpaceAdmin(ctx, space)
    writable(space)
    const patch = {
      ...(input.name != null ? { name: trimmed(input.name, 'name') } : {}),
      ...(input.description != null ? { description: input.description || null } : {}),
      ...(input.private != null ? { open: !input.private } : {}),
      ...(input.cycles != null ? { cycles: input.cycles || null } : {}),
    }
    return ctx.db.collection('spaces').update(space.id, patch, { expectedVersion: space.version })
  },
)

const attachSpace = defineAction(
  app,
  {
    description: 'Attaches a space to an Openbase project, so its open tasks show on that project for everyone who may read the space, or detaches it; for admins of the space',
    effect: 'write',
    input: { space: f.string({ required: true }), project: f.string({ maxLength: 64, description: 'Id of the Openbase project; empty: detach' }) },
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
  { description: 'Adds several people to a space as members, up to 50 at once; for admins of the space and for workspace admins', effect: 'write', input: { space: f.string({ required: true }), people: f.json({ required: true, description: 'Person ids, e.g. ["…"]' }) } },
  async (input, ctx) => {
    await manages(ctx, input.space)
    const people = idList(input.people, 'people', 50)
    if (!people.length) throw invalid('people names at least one person')
    const known = new Set((await ctx.people.list({ ids: people, limit: 50 })).map((p) => p.id))
    if (people.some((p) => !known.has(p))) throw invalid('people names members of the workspace')
    const added: string[] = []
    for (const person of people) {
      if (await memberOf(ctx, input.space, person)) continue
      await ctx.db.collection('members').insert({ space: input.space, person, role: 'member' })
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

const addStage = defineAction(
  app,
  {
    description: 'Adds a stage (a column of the board) to a space, in one of the five categories; for admins of the space',
    effect: 'write',
    input: { space: f.string({ required: true }), name: f.string({ required: true, maxLength: 40 }), category: f.enum(CATEGORIES, { required: true }) },
  },
  async (input, ctx) => {
    const space = await spaceOf(ctx, input.space)
    await requireSpaceAdmin(ctx, space)
    writable(space)
    const all = await stagesOf(ctx, space.id)
    if (all.length >= MAX_STAGES) throw conflict(`A space has at most ${MAX_STAGES} stages`)
    const same = all.filter((s) => CATEGORIES.indexOf(s.category) <= CATEGORIES.indexOf(input.category))
    const before = same[same.length - 1]
    const after = all[same.length]
    const position = before && after ? (before.position + after.position) / 2 : before ? before.position + 1 : after ? after.position - 1 : 1
    return ctx.db.collection('stages').insert({ space: space.id, name: trimmed(input.name, 'name'), category: input.category, position })
  },
)

const renameStage = defineAction(
  app,
  { description: 'Renames a stage of a space; for admins of the space', effect: 'write', input: { id: f.string({ required: true }), name: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const { stage } = await adminOfStage(ctx, input.id)
    return ctx.db.collection('stages').update(stage.id, { name: trimmed(input.name, 'name') }, { expectedVersion: stage.version })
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
    const { stage } = await adminOfStage(ctx, input.id)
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

const createTask = defineAction(
  app,
  {
    description: 'Creates a task in a space and returns its key, e.g. DESK-12. Without a stage it goes to the first to-do stage. With a parent it becomes a subtask of that task',
    effect: 'write',
    input: {
      space: f.string({ required: true }),
      title: f.string({ required: true, maxLength: 300 }),
      description: f.text({ maxLength: 50000, description: 'Markdown' }),
      stage: f.string({ description: 'Id of a stage of the space' }),
      assignee: f.person(),
      priority: f.number({ integer: true, min: 0, max: 4, description: '0 none, 1 low, 2 medium, 3 high, 4 urgent' }),
      labels: f.json({ description: 'Ids of labels, e.g. ["…"]' }),
      estimate: f.string({ description: 'Id of an estimate value of the space' }),
      cycle: f.string({ description: 'Id of a cycle of the space that is not completed' }),
      due: f.date(),
      parent: f.string({ description: 'Id of the task this one is a subtask of' }),
    },
  },
  async (input, ctx) => {
    const space = await editable(ctx, input.space)
    const estimate = input.estimate ? await estimateIn(ctx, space, input.estimate) : null
    const cycle = input.cycle ? await cycleIn(ctx, space, input.cycle) : null
    const stages = await stagesOf(ctx, space.id)
    const stage = input.stage ? stages.find((s) => s.id === input.stage) : (stages.find((s) => s.category === 'todo') ?? stages[0])
    if (!stage) throw invalid('stage names a stage of the space')
    if (input.parent) {
      const parent = await taskOf(ctx, input.parent)
      if (parent.space !== space.id) throw invalid('A subtask is in the space of its parent')
      if (parent.parent) throw conflict('A subtask cannot have subtasks of its own')
    }
    const me = ctx.user.id
    const task = (await ranked(async () => ctx.db.collection('tasks').insert({
      space: space.id,
      title: trimmed(input.title, 'title'),
      stage: stage.id,
      state: stage.category,
      priority: input.priority ?? 0,
      rank: rankAfter(await lastRank(ctx, stage.id)),
      subscribers: [...new Set([me, ...(input.assignee ? [input.assignee] : [])])],
      ...(input.description ? { description: input.description } : {}),
      ...(input.assignee ? { assignee: input.assignee } : {}),
      ...(input.due ? { due: input.due } : {}),
      ...(input.parent ? { parent: input.parent } : {}),
      ...(input.labels != null ? { labels: idList(input.labels, 'labels', 100) } : {}),
      ...(estimate ? { estimate } : {}),
      ...(cycle ? { cycle } : {}),
      ...closing(null, stage.category),
      ...(ctx.user.agent ? { viaAgent: true } : {}),
    }))) as unknown as Task
    const key = taskKey(space.key, task.number)
    await tell(ctx, task, key, [task.assignee], 'A task was assigned to you', 'assigned')
    return { id: task.id, key, task }
  },
)

const updateTask = defineAction(
  app,
  {
    description: 'Changes the title, description, assignee, priority, labels, estimate, cycle or due date of a task. Name a field in clear to empty it (assignee, due, description, estimate, cycle). The new assignee is told',
    effect: 'write',
    input: {
      id: f.string({ required: true }),
      title: f.string({ maxLength: 300 }),
      description: f.text({ maxLength: 50000 }),
      assignee: f.person(),
      priority: f.number({ integer: true, min: 0, max: 4 }),
      labels: f.json({ description: 'Ids of all labels the task has afterwards' }),
      estimate: f.string({ description: 'Id of an estimate value of the space' }),
      cycle: f.string({ description: 'Id of a cycle of the space that is not completed' }),
      due: f.date(),
      clear: f.json({ description: 'Fields to empty, e.g. ["assignee", "due"]' }),
    },
  },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    const space = await editable(ctx, task.space)
    const clear = Array.isArray(input.clear) ? (input.clear as unknown[]) : []
    if (clear.some((c) => c !== 'assignee' && c !== 'due' && c !== 'description' && c !== 'estimate' && c !== 'cycle')) throw invalid('clear names assignee, due, description, estimate or cycle')
    const estimate = clear.includes('estimate') ? null : input.estimate ? await estimateIn(ctx, space, input.estimate) : undefined
    const cycle = clear.includes('cycle') ? null : input.cycle && input.cycle !== task.cycle ? await cycleIn(ctx, space, input.cycle) : undefined
    const assignee = clear.includes('assignee') ? null : input.assignee
    const patch = {
      ...(input.title != null ? { title: trimmed(input.title, 'title') } : {}),
      ...(clear.includes('description') ? { description: null } : input.description != null ? { description: input.description } : {}),
      ...(assignee !== undefined ? { assignee } : {}),
      ...(assignee && !(task.subscribers ?? []).includes(assignee) ? { subscribers: [...(task.subscribers ?? []), assignee] } : {}),
      ...(input.priority != null ? { priority: input.priority } : {}),
      ...(input.labels != null ? { labels: idList(input.labels, 'labels', 100) } : {}),
      ...(estimate !== undefined ? { estimate } : {}),
      ...(cycle !== undefined ? { cycle } : {}),
      ...(clear.includes('due') ? { due: null } : input.due != null ? { due: input.due } : {}),
    }
    const next = (await ctx.db.collection('tasks').update(task.id, patch, { expectedVersion: task.version })) as unknown as Task
    if (assignee && assignee !== task.assignee) await tell(ctx, next, taskKey(space.key, next.number), [assignee], 'A task was assigned to you', 'assigned')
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
        { op: 'update', collection: 'tasks', id: task.id, expectedVersion: task.version, patch: { space: to.id, stage: stage.id, state: stage.category, rank: rankAfter(await lastRank(ctx, stage.id)), estimate: null, cycle: null, ...closing(task.state, stage.category) } },
      ],
    }))
    return { id: task.id, key: taskKey(to.key, (out.results[1] as unknown as Task).number) }
  },
)

const archiveTask = defineAction(
  app,
  { description: 'Archives a task, taking it off the board and the lists while search still finds it, or brings it back', effect: 'write', input: { id: f.string({ required: true }), archived: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const task = await taskOf(ctx, input.id)
    await editable(ctx, task.space)
    return ctx.db.collection('tasks').update(task.id, { archived: input.archived ? true : null }, { expectedVersion: task.version })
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
    const named = mentionsIn(text).slice(0, 50)
    const mentioned = named.length ? (await ctx.people.list({ ids: named, limit: 50 })).map((p) => p.id) : []
    const comment = await ctx.db.collection('comments').insert({ task: task.id, author: ctx.user.id, text, ...(mentioned.length ? { mentions: mentioned } : {}), ...(ctx.user.agent ? { viaAgent: true } : {}) })
    const subscribers = [...new Set([...(task.subscribers ?? []), ctx.user.id, ...mentioned])].slice(0, 200)
    if (subscribers.length !== (task.subscribers ?? []).length) await ctx.db.collection('tasks').update(task.id, { subscribers })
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

async function progressOf(ctx: Ctx, space: Space, cycles: string[]): Promise<Map<string, Progress>> {
  const sums = new Map<string, [number, number, number, number]>(cycles.map((id) => [id, [0, 0, 0, 0]]))
  if (cycles.length) {
    const points = new Map(((await ctx.db.collection('estimates').list({ where: { space: space.id }, limit: MAX_ESTIMATES * 2 })) as unknown as Estimate[]).map((e) => [e.id, e.points ?? 0]))
    const rows = await ctx.db.collection('tasks').balance({ sum: ['priority'], groupBy: ['cycle', 'state', 'estimate'], where: { space: space.id, archived: null, cycle: { in: cycles } } })
    for (const row of rows) {
      const s = sums.get(String(row.group.cycle))
      if (!s || row.group.state === 'cancelled') continue
      const weight = (space.estimates === 'points' && row.group.estimate ? (points.get(String(row.group.estimate)) ?? 0) : 0) * row.count
      const done = row.group.state === 'done' ? 1 : 0
      sums.set(String(row.group.cycle), [s[0] + row.count, s[1] + done * row.count, s[2] + weight, s[3] + done * weight])
    }
  }
  return new Map([...sums].map(([id, [total, done, points, donePoints]]) => [id, { total, done, points, donePoints }]))
}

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

const listCycles = defineAction(
  app,
  {
    description: 'The cycles of a space with their status (draft, upcoming, active, completed) and progress: tasks and points done out of all but cancelled ones. Archived cycles only when asked for',
    effect: 'read',
    input: { space: f.string({ required: true }), archived: f.boolean() },
  },
  async (input, ctx): Promise<CycleList> => {
    const space = await spaceOf(ctx, input.space)
    const rows = (await ctx.db.collection('cycles').list({ where: { space: space.id, archived: input.archived ? true : null }, orderBy: { field: 'start', direction: 'desc' }, limit: 200 })) as unknown as Cycle[]
    const progress = new Map<string, Progress>()
    for (let i = 0; i < rows.length; i += 50) for (const [k, v] of await progressOf(ctx, space, rows.slice(i, i + 50).map((c) => c.id))) progress.set(k, v)
    return { space, cycles: rows.map((cycle) => ({ cycle, status: cycleStatus(cycle), progress: progress.get(cycle.id)! })) }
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

const board = defineAction(
  app,
  {
    description: `The board of a space: its stages in order, each with its first ${COLUMN} tasks in order, their keys and how many it has. Backlog stages and archived tasks are left out, and done or cancelled tasks leave it ${BOARD_DAYS} days after they closed`,
    effect: 'read',
    input: { space: f.string({ required: true }) },
  },
  async (input, ctx): Promise<Board> => {
    const space = await spaceOf(ctx, input.space)
    const since = new Date(Date.now() - BOARD_DAYS * 86_400_000).toISOString()
    const columns = await Promise.all(
      (await stagesOf(ctx, space.id))
        .filter((s) => s.category !== 'backlog')
        .map(async (stage) => {
          const closed = CLOSED.includes(stage.category)
          const where = { stage: stage.id, archived: null, ...(closed ? { closedAt: { gte: since } } : {}) }
          const [rows, total] = await Promise.all([
            ctx.db.collection('tasks').list({ where, orderBy: closed ? { field: 'closedAt', direction: 'desc' } : { field: 'rank', direction: 'asc' }, limit: COLUMN }),
            ctx.db.collection('tasks').count(where),
          ])
          return { stage, tasks: (rows as unknown as Task[]).map((task) => ({ task, key: taskKey(space.key, task.number) })), total }
        }),
    )
    return { space, columns }
  },
)

const myTasks = defineAction(
  app,
  { description: 'The open tasks assigned to the person across all spaces, with their keys: in progress first, then to do, then backlog; within each the highest priority first, then the earliest due date', effect: 'read', input: {} },
  async (_input, ctx): Promise<{ tasks: KeyedTask[] }> => {
    const spaces = new Map(((await ctx.db.collection('spaces').list({ limit: 500 })) as unknown as Space[]).map((s) => [s.id, s]))
    const rows = (await ctx.db.collection('tasks').list({
      where: { assignee: ctx.user.id, state: { in: [...OPEN] }, archived: null },
      orderBy: [{ field: 'priority', direction: 'desc' }, { field: 'due', direction: 'asc' }],
      limit: 500,
    })) as unknown as Task[]
    return { tasks: OPEN.flatMap((state) => rows.filter((t) => t.state === state)).map((task) => ({ task, key: taskKey(spaces.get(task.space)?.key ?? '', task.number) })) }
  },
)

const listTasks = defineAction(
  app,
  {
    description:
      'Tasks of a space for its list, 200 per page. group narrows to active (to do and in progress), backlog, closed (done and cancelled) or all; further filters are stage, state, assignee, priority, label, cycle, text in the title and a due date up to a day. Ordered by rank, priority (then due date), due date or last change. Archived tasks are left out unless asked for',
    effect: 'read',
    input: {
      space: f.string({ required: true }),
      group: f.enum(TASK_GROUPS),
      stage: f.string(),
      state: f.enum(CATEGORIES),
      title: f.string({ maxLength: 100, description: 'Text the title contains' }),
      dueBy: f.date({ description: 'Only tasks due on or before this day' }),
      assignee: f.person(),
      unassigned: f.boolean(),
      priority: f.number({ integer: true, min: 0, max: 4 }),
      label: f.string(),
      cycle: f.string(),
      archived: f.boolean(),
      orderBy: f.enum(['rank', 'priority', 'due', 'updatedAt'] as const),
      offset: f.number({ integer: true, min: 0 }),
      limit: f.number({ integer: true, min: 1, max: 200 }),
    },
  },
  async (input, ctx): Promise<TaskList> => {
    const space = await spaceOf(ctx, input.space)
    const where = {
      space: space.id,
      archived: input.archived ? true : null,
      ...(input.stage ? { stage: input.stage } : {}),
      ...(input.state ? { state: input.state } : input.group && input.group !== 'all' ? { state: { in: [...GROUP_STATES[input.group]] } } : {}),
      ...(input.title ? { title: { contains: input.title } } : {}),
      ...(input.dueBy ? { due: { lte: input.dueBy } } : {}),
      ...(input.unassigned ? { assignee: null } : input.assignee ? { assignee: input.assignee } : {}),
      ...(input.priority != null ? { priority: input.priority } : {}),
      ...(input.label ? { labels: input.label } : {}),
      ...(input.cycle ? { cycle: input.cycle } : {}),
    }
    const order = input.orderBy ?? 'rank'
    const rows = (await ctx.db.collection('tasks').list({
      where,
      orderBy: order === 'priority' ? [{ field: 'priority', direction: 'desc' }, { field: 'due', direction: 'asc' }, { field: 'rank', direction: 'asc' }] : { field: order, direction: order === 'updatedAt' ? 'desc' : 'asc' },
      limit: input.limit ?? PAGE,
      offset: input.offset ?? 0,
    })) as unknown as Task[]
    return { space, tasks: rows.map((task) => ({ task, key: taskKey(space.key, task.number) })), total: await ctx.db.collection('tasks').count(where) }
  },
)

const findTask = defineAction(
  app,
  { description: 'Finds a task by its key, e.g. DESK-12, also by a key it had before it moved to another space', effect: 'read', input: { key: f.string({ required: true, maxLength: 20 }) } },
  async (input, ctx) => {
    const key = input.key.trim().toUpperCase()
    const m = TASK_KEY.exec(key)
    if (!m) throw invalid('A task key looks like DESK-12')
    const space = (await ctx.db.collection('spaces').list({ where: { key: m[1]! }, limit: 1 }))[0] as unknown as Space | undefined
    const direct = space ? ((await ctx.db.collection('tasks').list({ where: { space: space.id, number: m[2]! }, limit: 1 }))[0] as unknown as Task | undefined) : undefined
    if (direct && space) return { id: direct.id, key: taskKey(space.key, direct.number), task: direct }
    const alias = (await ctx.db.collection('aliases').list({ where: { key }, limit: 1 }))[0] as unknown as { task: string } | undefined
    if (!alias) throw notFound('task')
    const task = await taskOf(ctx, alias.task)
    return { id: task.id, key: taskKey((await spaceOf(ctx, task.space)).key, task.number), task }
  },
)

const taskDetail = defineAction(
  app,
  { description: 'A task with its key, space, stage, parent, subtasks, comments in order and attachments', effect: 'read', input: { id: f.string({ required: true }) } },
  async (input, ctx): Promise<TaskDetail> => {
    const task = await taskOf(ctx, input.id)
    const [space, stage, parent, subtasks, comments, attachments] = await Promise.all([
      spaceOf(ctx, task.space),
      stageOf(ctx, task.stage),
      task.parent ? taskOf(ctx, task.parent) : null,
      ctx.db.collection('tasks').list({ where: { parent: task.id }, orderBy: { field: 'rank', direction: 'asc' }, limit: PAGE }),
      ctx.db.collection('comments').list({ where: { task: task.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 500 }),
      ctx.db.collection('attachments').list({ where: { task: task.id }, limit: 100 }),
    ])
    return { task, key: taskKey(space.key, task.number), space, stage, parent, subtasks: subtasks as unknown as Task[], comments: comments as unknown as Comment[], attachments: attachments as unknown as TaskDetail['attachments'] }
  },
)

export default createWorker(app, {
  actions: {
    ...jiraActions,
    createSpace,
    updateSpace,
    attachSpace,
    archiveSpace,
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
    listCycles,
    cycleDetail,
    createTask,
    updateTask,
    moveTask,
    moveToSpace,
    archiveTask,
    subscribe,
    addComment,
    editComment,
    deleteComment,
    attachFile,
    removeAttachment,
    board,
    myTasks,
    listTasks,
    findTask,
    taskDetail,
  },
})
