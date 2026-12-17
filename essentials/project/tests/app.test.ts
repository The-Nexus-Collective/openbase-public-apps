import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { assignmentQuery, assignmentTotals } from '../src/assignment-totals'
import { rankBetween, type TaskTemplate, type TaskField, type TaskType, type Activity, type KeyedTask, type Module, type ModuleDetail, type ModuleSummary, type SavedView, type Board, type Cycle, type CycleDetail, type CycleList, type WorkspaceCycles, type Estimate, type Member, type PrivateSpace, type Space, type Stage, type Task, type TaskDetail, type TaskList, type RequestList, type Analytics, type AnalyticsOverview, type AnalyticsTrend, NONE } from '../shared/project'

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const admin = () => createTestClient(app, { as: 'admin' })
const employee = () => createTestClient(app, { as: 'employee' })
const colleague = () => createTestClient(app, { as: 'colleague' })
const member = () => createTestClient(app, { as: 'member' })
const EMPLOYEE = TEST_PEOPLE.employee.id
const COLLEAGUE = TEST_PEOPLE.colleague.id
const MEMBER = TEST_PEOPLE.member.id
const ADMIN = TEST_PEOPLE.admin.id

let n = 0
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const newKey = () => {
  n += 1
  return `T${LETTERS[Math.floor(n / 26) % 26]}${LETTERS[n % 26]}${LETTERS[Math.floor(Math.random() * 26)]}${LETTERS[Math.floor(Math.random() * 26)]}`
}

type Client = ReturnType<typeof employee>
type Made = { id: string; key: string }
type Staged = Made & { stages: Stage[] }

async function bare(as: Client, opts: { private?: boolean } = {}): Promise<Made> {
  const key = newKey()
  return (await as.action('createSpace', { name: `Space ${key}`, key, ...opts })) as Made
}

const stagesOf = async (as: Client, space: string) => (await as.collection('stages').list({ where: { space }, orderBy: { field: 'position', direction: 'asc' } })) as unknown as Stage[]

async function space(as: Client, opts: { private?: boolean } = {}): Promise<Staged> {
  const made = await bare(as, opts)
  return { ...made, stages: await stagesOf(as, made.id) }
}

const stageNamed = (s: { stages: Stage[] }, name: string) => s.stages.find((x) => x.name === name)!
const task = async (as: Client, input: Record<string, unknown>) => (await as.action('createTask', input)) as Made & { task: Task }
const titles = (b: Board, name: string) => b.columns.find((c) => c.name === name)!.tasks.map((t) => t.task.title)
const notices = async (as: Client, title: string, taskId: string) => (await as.notifications.list({ limit: 100 })).items.filter((i) => i.title === title && i.path === `/tasks/${taskId}`).length
const pointsOf = async (space: string) => Object.fromEntries(((await employee().collection('estimates').list({ where: { space } })) as unknown as Estimate[]).map((e) => [e.name, e.id]))

describe('the order of tasks', () => {
  it('[S1] a rank between two others sorts between them, also after many moves to the same place', () => {
    const first = rankBetween(null, null)
    const last = rankBetween(first, null)
    expect(first < last).toBe(true)
    expect(rankBetween(null, first) < first).toBe(true)
    let low = first
    let high = last
    for (let i = 0; i < 200; i++) {
      const mid = rankBetween(low, high)
      expect(low < mid && mid < high).toBe(true)
      if (i % 2) low = mid
      else high = mid
    }
    expect(high.length).toBeLessThan(120)
    const tied = rankBetween(first, first)
    expect(first < tied).toBe(true)
  })
})

describe('spaces', () => {
  it('[S2] a new space has its key, the six usual stages and its creator as owner and admin', async () => {
    const s = await space(employee())
    expect(s.stages.map((x) => [x.name, x.category])).toEqual([
      ['Backlog', 'backlog'],
      ['To do', 'todo'],
      ['In progress', 'started'],
      ['In review', 'started'],
      ['Done', 'done'],
      ['Cancelled', 'cancelled'],
    ])
    const [record, rows] = await Promise.all([employee().collection('spaces').get(s.id), employee().collection('members').list({ where: { space: s.id } })])
    expect(record).toMatchObject({ key: s.key, open: true, owners: [EMPLOYEE] })
    expect((rows as unknown as Member[]).map((r) => [r.person, r.role])).toEqual([[EMPLOYEE, 'admin']])
  })

  it('[S3] a key that is not 2 to 6 letters is refused, and so is a key another space has', async () => {
    const [bad, long, s] = await Promise.all([failure(employee().action('createSpace', { name: 'Bad', key: 'A1' })), failure(employee().action('createSpace', { name: 'Long', key: 'TOOLONG' })), bare(employee())])
    expect(bad).toMatchObject({ code: 'invalid' })
    expect(long).toMatchObject({ status: 400 })
    const key = newKey()
    const [twice, both] = await Promise.all([
      failure(colleague().action('createSpace', { name: 'Twice', key: s.key.toLowerCase() })),
      Promise.allSettled([employee().action('createSpace', { name: 'A', key }), colleague().action('createSpace', { name: 'B', key })]),
    ])
    expect(twice).toMatchObject({ code: 'conflict' })
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  })

  it('[S4] everyone works in an open space; a private one is closed to people who are not members', async () => {
    const [open, closed] = await Promise.all([bare(employee()), bare(employee(), { private: true })])
    const [made, secret] = await Promise.all([task(colleague(), { space: open.id, title: 'From a colleague' }), task(employee(), { space: closed.id, title: 'Secret' })])
    expect(made.key).toBe(`${open.key}-1`)
    const [closedSpace, secretTask, create, board] = await Promise.all([
      colleague().collection('spaces').get(closed.id),
      colleague().collection('tasks').get(secret.id),
      failure(colleague().action('createTask', { space: closed.id, title: 'No' })),
      failure(colleague().action('board', { space: closed.id })),
    ])
    expect(closedSpace).toBeNull()
    expect(secretTask).toBeNull()
    expect(create).toMatchObject({ code: 'not_found' })
    expect(board).toMatchObject({ code: 'not_found' })
    await employee().action('setMember', { space: closed.id, person: COLLEAGUE, role: 'member' })
    const [seen] = await Promise.all([colleague().collection('tasks').get(secret.id), task(colleague(), { space: closed.id, title: 'Now a member' })])
    expect(seen?.title).toBe('Secret')
  })

  it('[S5] only admins of a space change its settings, and making it private closes it to the others', async () => {
    const s = await bare(employee())
    const [update, archive] = await Promise.all([failure(colleague().action('updateSpace', { id: s.id, name: 'Mine now' })), failure(colleague().action('archiveSpace', { id: s.id, archived: true }))])
    expect(update).toMatchObject({ code: 'forbidden' })
    expect(archive).toMatchObject({ code: 'forbidden' })
    await employee().action('updateSpace', { id: s.id, name: 'Renamed', description: 'What it is for', private: true })
    const [mine, theirs] = await Promise.all([employee().collection('spaces').get(s.id), colleague().collection('spaces').get(s.id)])
    expect(mine).toMatchObject({ name: 'Renamed', description: 'What it is for', open: false })
    expect(theirs).toBeNull()
  })

  it('[S6] admins add people and change roles; a member cannot, and anyone may leave', async () => {
    const s = await bare(employee(), { private: true })
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    const [set, remove, add] = await Promise.all([
      failure(colleague().action('setMember', { space: s.id, person: MEMBER, role: 'member' })),
      failure(colleague().action('removeMember', { space: s.id, person: EMPLOYEE })),
      failure(member().action('addMembers', { space: s.id, people: [MEMBER] })),
    ])
    expect(set).toMatchObject({ code: 'forbidden' })
    expect(remove).toMatchObject({ code: 'forbidden' })
    expect(add).toMatchObject({ code: 'not_found' })
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'admin' })
    expect(await colleague().action('addMembers', { space: s.id, people: [MEMBER, EMPLOYEE] })).toEqual({ added: [MEMBER] })
    expect(await member().action('removeMember', { space: s.id, person: MEMBER })).toEqual({ removed: true })
    expect(await member().collection('spaces').get(s.id)).toBeNull()
  })

  it('[S7] the owner stays an admin and cannot be removed until the space is handed to another admin', async () => {
    const s = await bare(employee())
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'admin' })
    const [remove, demote, transfer] = await Promise.all([
      failure(colleague().action('removeMember', { space: s.id, person: EMPLOYEE })),
      failure(colleague().action('setMember', { space: s.id, person: EMPLOYEE, role: 'member' })),
      failure(employee().action('transferSpace', { space: s.id, person: MEMBER })),
    ])
    expect(remove).toMatchObject({ code: 'conflict' })
    expect(demote).toMatchObject({ code: 'conflict' })
    expect(transfer).toMatchObject({ code: 'conflict' })
    await employee().action('transferSpace', { space: s.id, person: COLLEAGUE })
    const [record, removed] = await Promise.all([colleague().collection('spaces').get(s.id), employee().action('removeMember', { space: s.id, person: EMPLOYEE })])
    expect(record?.owners).toEqual([COLLEAGUE])
    expect(removed).toEqual({ removed: true })
  })

  it('[S29] only admins of a space attach it to an OpenBase.one project, which shows it to people who may read the space', async () => {
    const project = `project-${newKey()}`
    const s = await bare(employee(), { private: true })
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    expect(await failure(colleague().action('attachSpace', { space: s.id, project }))).toMatchObject({ code: 'forbidden' })
    await employee().action('attachSpace', { space: s.id, project })
    const of = async (as: Client) => (await as.collection('spaces').list({ where: { project } })).map((x) => x.id)
    const [mine, theirs, others] = await Promise.all([of(employee()), of(colleague()), of(member())])
    expect(mine).toEqual([s.id])
    expect(theirs).toEqual([s.id])
    expect(others).toEqual([])
    await employee().action('attachSpace', { space: s.id })
    expect(await of(employee())).toEqual([])
  })

  it('[S8] a workspace admin sees a private space only by its members, joins it and then reads it', async () => {
    const s = await bare(employee(), { private: true })
    const hidden = await task(employee(), { space: s.id, title: 'Hidden from admins' })
    const [record, row, refused, listing, remove, demote] = await Promise.all([
      admin().collection('spaces').get(s.id),
      admin().collection('tasks').get(hidden.id),
      failure(employee().action('privateSpaces', {})),
      admin().action('privateSpaces', {}),
      failure(admin().action('removeMember', { space: s.id, person: EMPLOYEE })),
      failure(admin().action('setMember', { space: s.id, person: EMPLOYEE, role: 'member' })),
    ])
    expect(record).toBeNull()
    expect(row).toBeNull()
    expect(refused).toMatchObject({ code: 'forbidden' })
    const listed = (listing as { spaces: PrivateSpace[] }).spaces.find((p) => p.space === s.id)
    expect(listed?.members).toEqual([{ person: EMPLOYEE, role: 'admin' }])
    expect(remove).toMatchObject({ code: 'conflict' })
    expect(demote).toMatchObject({ code: 'conflict' })
    await admin().action('setMember', { space: s.id, person: ADMIN, role: 'admin' })
    const [joined, after] = await Promise.all([admin().collection('tasks').get(hidden.id), admin().action('privateSpaces', {})])
    expect(joined?.title).toBe('Hidden from admins')
    expect((after as { spaces: PrivateSpace[] }).spaces.some((p) => p.space === s.id)).toBe(false)
  })

  it('[S9] nothing changes in an archived space until an admin brings it back', async () => {
    const s = await bare(employee())
    const t = await task(employee(), { space: s.id, title: 'Before' })
    await employee().action('archiveSpace', { id: s.id, archived: true })
    const [create, update, comment, stage] = await Promise.all([
      failure(employee().action('createTask', { space: s.id, title: 'After' })),
      failure(employee().action('updateTask', { id: t.id, title: 'Changed' })),
      failure(employee().action('addComment', { task: t.id, text: 'Hello' })),
      failure(employee().action('addStage', { space: s.id, name: 'QA', category: 'started' })),
    ])
    expect(create).toMatchObject({ code: 'conflict' })
    expect(update).toMatchObject({ code: 'conflict' })
    expect(comment).toMatchObject({ code: 'conflict' })
    expect(stage).toMatchObject({ code: 'conflict' })
    await employee().action('archiveSpace', { id: s.id, archived: false })
    await employee().action('updateTask', { id: t.id, title: 'Changed' })
  })
})

describe('stages', () => {
  const names = async (s: Made) => (await stagesOf(employee(), s.id)).map((x) => x.name)

  it('[S10] an admin adds a stage in its category; a member cannot', async () => {
    const s = await bare(employee())
    const [refused] = await Promise.all([failure(colleague().action('addStage', { space: s.id, name: 'QA', category: 'started' })), employee().action('addStage', { space: s.id, name: 'QA', category: 'started' })])
    expect(refused).toMatchObject({ code: 'forbidden' })
    expect(await names(s)).toEqual(['Backlog', 'To do', 'In progress', 'In review', 'QA', 'Done', 'Cancelled'])
  })

  it('[S10] an admin renames a stage, whose name is then taken; a member cannot', async () => {
    const s = await bare(employee())
    const qa = (await employee().action('addStage', { space: s.id, name: 'QA', category: 'started' })) as unknown as Stage
    await employee().action('renameStage', { id: qa.id, name: 'Testing' })
    const [rename, taken] = await Promise.all([failure(colleague().action('renameStage', { id: qa.id, name: 'No' })), failure(employee().action('addStage', { space: s.id, name: 'Testing', category: 'todo' }))])
    expect(rename).toMatchObject({ code: 'forbidden' })
    expect(taken).toMatchObject({ code: 'conflict' })
  })

  it('[S10] an admin moves a stage before another or to the end', async () => {
    const s = await space(employee())
    const qa = (await employee().action('addStage', { space: s.id, name: 'Testing', category: 'started' })) as unknown as Stage
    await employee().action('moveStage', { id: qa.id, before: stageNamed(s, 'In review').id })
    expect(await names(s)).toEqual(['Backlog', 'To do', 'In progress', 'Testing', 'In review', 'Done', 'Cancelled'])
    await employee().action('moveStage', { id: qa.id })
    expect((await names(s)).at(-1)).toBe('Testing')
  })

  it('[S11] a stage is emptied into another and then removed; the last stage of a category stays', async () => {
    const s = await space(employee())
    const review = stageNamed(s, 'In review')
    const progress = stageNamed(s, 'In progress')
    const [a] = await Promise.all([task(employee(), { space: s.id, title: 'A', stage: review.id }), task(employee(), { space: s.id, title: 'B', stage: review.id })])
    const [full, refused] = await Promise.all([failure(employee().action('removeStage', { id: review.id })), failure(colleague().action('emptyStage', { from: review.id, to: progress.id }))])
    expect(full).toMatchObject({ code: 'conflict' })
    expect(refused).toMatchObject({ code: 'forbidden' })
    expect(await employee().action('emptyStage', { from: review.id, to: progress.id })).toEqual({ moved: 2, left: 0 })
    const [moved, removed, last] = await Promise.all([
      employee().collection('tasks').get(a.id),
      employee().action('removeStage', { id: review.id }),
      failure(employee().action('removeStage', { id: stageNamed(s, 'Backlog').id })),
    ])
    expect(moved).toMatchObject({ stage: progress.id, state: 'started' })
    expect(removed).toEqual({ removed: true })
    expect(last).toMatchObject({ code: 'conflict' })
  })
})

describe('tasks', () => {
  let home: Staged
  beforeAll(async () => {
    home = await space(employee())
  })

  it('[S12] tasks are numbered per space and start in the first to-do stage', async () => {
    const [one, two] = await Promise.all([space(employee()), space(employee())])
    const [first, elsewhere, wrong] = await Promise.all([
      task(employee(), { space: one.id, title: 'First' }),
      task(employee(), { space: two.id, title: 'Elsewhere' }),
      failure(employee().action('createTask', { space: one.id, title: 'Wrong stage', stage: stageNamed(two, 'To do').id })),
    ])
    expect(first.key).toBe(`${one.key}-1`)
    const second = await task(employee(), { space: one.id, title: 'Second', priority: 3, due: '2027-01-15' })
    expect(second.key).toBe(`${one.key}-2`)
    expect(second.task).toMatchObject({ stage: stageNamed(one, 'To do').id, state: 'todo', priority: 3, due: '2027-01-15', subscribers: [EMPLOYEE] })
    expect(elsewhere.key).toBe(`${two.key}-1`)
    expect(wrong).toMatchObject({ code: 'invalid' })
  })

  it('[S13] a task is edited, its fields are emptied on request and new assignees are told once', async () => {
    const [s, label] = await Promise.all([bare(employee()), employee().collection('labels').insert({ name: `bug-${newKey()}` })])
    const t = await task(employee(), { space: s.id, title: 'Draft', description: 'Text', due: '2027-02-01' })
    const next = (await employee().action('updateTask', { id: t.id, title: 'Final', assignees: [COLLEAGUE], priority: 4, labels: [label.id], clear: ['due', 'description'] })) as unknown as Task
    expect(next).toMatchObject({ title: 'Final', assignees: [COLLEAGUE], priority: 4, labels: [label.id], subscribers: [EMPLOYEE, COLLEAGUE] })
    expect(next.due ?? null).toBeNull()
    expect(next.description ?? null).toBeNull()
    const [told, notTold, cleared, title] = await Promise.all([
      notices(colleague(), 'A task was assigned to you', t.id),
      notices(employee(), 'A task was assigned to you', t.id),
      employee().action('updateTask', { id: t.id, clear: ['assignees'] }),
      failure(employee().action('updateTask', { id: t.id, clear: ['title'] })),
    ])
    expect(told).toBe(1)
    expect(notTold).toBe(0)
    expect((cleared as unknown as Task).assignees ?? null).toBeNull()
    expect(title).toMatchObject({ code: 'invalid' })
    await employee().collection('labels').delete(label.id)
    expect((await employee().collection('tasks').get(t.id))?.labels).toEqual([])
  })

  const board = async (s: Made) => (await employee().action('board', { space: s.id })) as Board
  const lineUp = async () => {
    const s = await bare(employee())
    const a = await task(employee(), { space: s.id, title: 'A' })
    const b = await task(employee(), { space: s.id, title: 'B' })
    const c = await task(employee(), { space: s.id, title: 'C' })
    return { s, a, b, c, todo: a.task.stage }
  }

  it('[S14] new tasks line up in a stage, and a task moves before another', async () => {
    const { s, a, c, todo } = await lineUp()
    expect(titles(await board(s), 'To do')).toEqual(['A', 'B', 'C'])
    await employee().action('moveTask', { id: c.id, stage: todo, before: a.id })
    expect(titles(await board(s), 'To do')).toEqual(['C', 'A', 'B'])
  })

  it('[S14] a task moves after another and keeps that place', async () => {
    const { s, a, c, todo } = await lineUp()
    await employee().action('moveTask', { id: c.id, stage: todo, after: a.id })
    expect(titles(await board(s), 'To do')).toEqual(['A', 'C', 'B'])
  })

  it('[S14] a task moves to another stage at the place it was given', async () => {
    const s = await space(employee())
    const progress = stageNamed(s, 'In progress')
    const [a, b, c] = await Promise.all([task(employee(), { space: s.id, title: 'A' }), task(employee(), { space: s.id, title: 'B' }), task(employee(), { space: s.id, title: 'C' })])
    await employee().action('moveTask', { id: a.id, stage: progress.id })
    await employee().action('moveTask', { id: b.id, stage: progress.id, before: a.id })
    const [now, moved, wrong] = await Promise.all([board(s), employee().collection('tasks').get(a.id), failure(employee().action('moveTask', { id: a.id, stage: progress.id, before: c.id }))])
    expect(titles(now, 'In progress')).toEqual(['B', 'A'])
    expect(titles(now, 'To do')).toEqual(['C'])
    expect(moved).toMatchObject({ stage: progress.id, state: 'started' })
    expect(wrong).toMatchObject({ code: 'invalid' })
  })

  it('[S27] tasks created and moved at the same moment each keep a place of their own in the stage', async () => {
    const s = await bare(employee())
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => task(employee(), { space: s.id, title: `T${i}` })))
    const anchor = made[0]!
    const todo = anchor.task.stage
    await Promise.all(made.slice(1, 5).map((t) => employee().action('moveTask', { id: t.id, stage: todo, after: anchor.id })))
    const rows = (await employee().collection('tasks').list({ where: { stage: todo }, limit: 50 })) as unknown as Task[]
    expect(rows).toHaveLength(12)
    expect(new Set(rows.map((t) => t.rank)).size).toBe(12)
  })

  it('[S15] moving a task to a done stage closes it and tells its subscribers, not the person who moved it', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Ship it', assignees: [COLLEAGUE] })
    const done = (await colleague().action('moveTask', { id: t.id, stage: stageNamed(s, 'Done').id })) as unknown as Task
    expect(done.state).toBe('done')
    expect(done.closedAt).toBeTruthy()
    const [told, mover] = await Promise.all([notices(employee(), 'A task is done', t.id), notices(colleague(), 'A task is done', t.id)])
    expect(told).toBe(1)
    expect(mover).toBe(0)
    const reopened = (await employee().action('moveTask', { id: t.id, stage: stageNamed(s, 'To do').id })) as unknown as Task
    expect(reopened.state).toBe('todo')
    expect(reopened.closedAt ?? null).toBeNull()
  })

  it('[S16] daily visibility follows the space default unless the viewer overrides it', async () => {
    const s = await space(employee())
    const done = await task(employee(), { space: s.id, stage: stageNamed(s, 'Done').id, title: 'Recent' })
    const cancelled = await task(employee(), { space: s.id, stage: stageNamed(s, 'Cancelled').id, title: 'Cancelled' })
    const read = async (as: Client, options: Record<string, unknown> = {}) => {
      const result = await as.action('board', { space: s.id, by: 'none', ...options }) as Board
      return result.columns.flatMap((c) => c.tasks.map((t) => t.key)).sort()
    }
    expect(await read(employee())).toEqual([done.key])
    expect(await read(colleague(), { showCancelled: true })).toEqual([done.key, cancelled.key].sort())
    expect(await failure(colleague().action('updateSpace', { id: s.id, closedWindow: 'never' }))).toMatchObject({ code: 'forbidden' })
    await employee().action('updateSpace', { id: s.id, closedWindow: 'never' })
    expect(await read(employee(), { showCancelled: true })).toEqual([])
    expect(await read(colleague(), { closedWindow: 'always' })).toEqual([done.key])
    expect(await read(colleague())).toEqual([])
    expect(await read(employee(), { title: cancelled.key })).toEqual([cancelled.key])
    expect(await read(employee(), { group: 'closed' })).toEqual([done.key, cancelled.key].sort())
    expect(await read(employee())).toEqual([])
  })

  it('[S16] lists and grouped rows honour the same window and reopening restores visibility', async () => {
    const s = await space(employee())
    const done = stageNamed(s, 'Done').id
    const a = await task(employee(), { space: s.id, stage: done, title: 'Release', priority: 1 })
    const list = async () => (await employee().action('listTasks', { space: s.id, priority: 1, closedWindow: 'never' }) as TaskList).tasks
    expect(await list()).toEqual([])
    const groups = await employee().action('board', { space: s.id, priority: 1, listLayout: true, by: 'priority', closedWindow: 'never' }) as Board
    expect(groups.columns.flatMap((c) => c.tasks)).toEqual([])
    const reopened = await employee().action('moveTask', { id: a.id, stage: stageNamed(s, 'To do').id }) as Task
    expect(reopened.closedAt ?? null).toBeNull()
    expect((await list()).map((t) => t.key)).toEqual([a.key])
    const closed = await employee().action('moveTask', { id: a.id, stage: done }) as Task
    expect(closed.closedAt! >= a.task.closedAt!).toBe(true)
    expect(await list()).toEqual([])
    expect((await employee().action('taskDetail', { id: a.id }) as TaskDetail).task.id).toBe(a.id)
  })

  it('[S16] the daily board leaves out the backlog, cancelled and archived tasks', async () => {
    const s = await space(employee())
    const [, gone, old] = await Promise.all([
      task(employee(), { space: s.id, title: 'Later', stage: stageNamed(s, 'Backlog').id }),
      task(employee(), { space: s.id, title: 'Archived', stage: stageNamed(s, 'Done').id }),
      task(employee(), { space: s.id, title: 'Old', stage: stageNamed(s, 'Done').id }),
      task(employee(), { space: s.id, title: 'Fresh', stage: stageNamed(s, 'Done').id }),
      task(employee(), { space: s.id, title: 'Open' }),
    ])
    await employee().action('archiveTask', { id: gone.id, archived: true })
    const [b, listed, archived] = await Promise.all([board(s), employee().action('listTasks', { space: s.id }), employee().action('listTasks', { space: s.id, archived: true })])
    expect(b.columns.map((c) => c.name)).toEqual(['To do', 'In progress', 'In review', 'Done'])
    expect(titles(b, 'To do')).toEqual(['Open'])
    expect(titles(b, 'Done').sort()).toEqual(['Fresh', 'Old'])
    expect(b.columns.map((c) => c.total)).toEqual([1, 0, 0, 2])
    expect(b.columns[0]!.tasks[0]!.key).toMatch(new RegExp(`^${s.key}-\\d+$`))
    expect((listed as TaskList).tasks.map((x) => x.task.title).sort()).toEqual(['Fresh', 'Later', 'Old', 'Open'])
    expect((archived as TaskList).tasks.map((x) => x.task.title)).toEqual(['Archived'])
    await employee().action('archiveTask', { id: gone.id, archived: false })
    expect(titles(await board(s), 'Done').sort()).toEqual(['Archived', 'Fresh', 'Old'])
    expect(old.task.closedAt).toBeTruthy()
  })

  it('counts priorities for the selected person across open states and skips archived tasks', async () => {
    const s = await space(employee())
    const make = (title: string, priority: number, stage: string, person = COLLEAGUE) =>
      task(employee(), { space: s.id, title, priority, stage: stageNamed(s, stage).id, assignees: [person] })
    const [old] = await Promise.all([
      make('Old', 3, 'Done'),
      make('Active', 4, 'In progress'),
      make('Waiting', 1, 'Backlog'),
      make('Finished', 4, 'Done'),
      make('Other', 2, 'To do', EMPLOYEE),
    ])
    await employee().action('archiveTask', { id: old.id, archived: true })
    const query = assignmentQuery(COLLEAGUE)
    const groups = await employee().collection('tasks').balance({ ...query, where: { ...query.where, space: s.id } })
    const totals = assignmentTotals(groups)
    expect(totals.priorities).toEqual([0, 1, 0, 0, 1])
    expect(totals.assigned).toBe(3)
    expect(totals.states.done).toBe(1)
  })

  it('[S17] board search matches a task number or key alongside title matches', async () => {
    const s = await bare(employee())
    const first = await task(employee(), { space: s.id, title: 'Review', priority: 3 })
    const number = first.key.split('-')[1]!
    const second = await task(employee(), { space: s.id, title: `Release ${number}` })
    const search = async (title: string, priority?: number) => {
      const result = await employee().action('board', { space: s.id, title, priority }) as Board
      return result.columns.flatMap((column) => column.tasks.map((item) => item.key)).sort()
    }
    expect(await search(number)).toEqual([first.key, second.key].sort())
    expect(await search(number, 3)).toEqual([first.key])
    expect(await search(first.key.toLowerCase())).toEqual([first.key])
    expect(await search(`ZZ-${number}`)).toEqual([])
  })

  it('[S17] a full key identifies one space and respects the dated filter', async () => {
    const s = await bare(employee())
    const first = await task(employee(), { space: s.id, title: 'Review' })
    const second = await task(employee(), { space: s.id, title: 'Prepare', due: '2030-01-01' })
    const found = await employee().action('findTasks', { title: first.key }) as TaskList
    expect(found.tasks.map((item) => item.key)).toEqual([first.key])
    const dated = async (title: string) => (await employee().action('listTasks', { space: s.id, title, dated: true }) as TaskList).total
    expect(await dated(first.key)).toBe(0)
    expect(await dated(second.key)).toBe(1)
  })

  it('[S17] the list filters by state, assignee, priority and label and orders by priority', async () => {
    const [s, label] = await Promise.all([space(employee()), employee().collection('labels').insert({ name: `ui-${newKey()}` })])
    await Promise.all([
      task(employee(), { space: s.id, title: 'Low', priority: 1, assignees: [COLLEAGUE] }),
      task(employee(), { space: s.id, title: 'Urgent', priority: 4, labels: [label.id] }),
      task(employee(), { space: s.id, title: 'Backlog', stage: stageNamed(s, 'Backlog').id, priority: 2 }),
    ])
    const list = async (filter: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, ...filter })) as TaskList).tasks.map((x) => x.task.title)
    const [byPriority, backlog, assigned, unassigned, urgent, labelled, active, backlogGroup, closed, byTitle] = await Promise.all([
      list({ orderBy: 'priority' }),
      list({ state: 'backlog' }),
      list({ assignee: COLLEAGUE }),
      list({ unassigned: true }),
      list({ priority: 4 }),
      list({ label: label.id }),
      list({ group: 'active' }),
      list({ group: 'backlog' }),
      list({ group: 'closed' }),
      list({ title: 'URG' }),
    ])
    expect(byPriority).toEqual(['Urgent', 'Backlog', 'Low'])
    expect(backlog).toEqual(['Backlog'])
    expect(assigned).toEqual(['Low'])
    expect(unassigned.sort()).toEqual(['Backlog', 'Urgent'])
    expect(urgent).toEqual(['Urgent'])
    expect(labelled).toEqual(['Urgent'])
    expect(active.sort()).toEqual(['Low', 'Urgent'])
    expect(backlogGroup).toEqual(['Backlog'])
    expect(closed).toEqual([])
    expect(byTitle).toEqual(['Urgent'])
    await Promise.all([task(employee(), { space: s.id, title: 'Due soon', priority: 4, due: '2027-01-05' }), task(employee(), { space: s.id, title: 'Due later', priority: 4, due: '2027-03-01' })])
    const [dueBy, ordered, direct] = await Promise.all([
      list({ dueBy: '2027-01-31' }),
      list({ orderBy: 'priority', group: 'active' }),
      employee().collection('tasks').list({ where: { space: s.id, priority: { gte: 2 } }, orderBy: [{ field: 'priority', direction: 'desc' }, { field: 'title', direction: 'asc' }] }),
    ])
    expect(dueBy).toEqual(['Due soon'])
    expect(ordered).toEqual(['Due soon', 'Due later', 'Urgent', 'Low'])
    expect((direct as unknown as Task[]).map((x) => x.title)).toEqual(['Due later', 'Due soon', 'Urgent', 'Backlog'])
  })

  it('[S18] my tasks are the open ones assigned to me in every space, in progress first', async () => {
    const [one, two] = await Promise.all([bare(employee()), space(employee())])
    const [a, b, c] = await Promise.all([
      task(employee(), { space: one.id, title: 'Mine, to do', assignees: [MEMBER] }),
      task(employee(), { space: two.id, title: 'Mine, started', assignees: [MEMBER], stage: stageNamed(two, 'In progress').id }),
      task(employee(), { space: two.id, title: 'Mine, done', assignees: [MEMBER], stage: stageNamed(two, 'Done').id }),
      task(employee(), { space: one.id, title: 'Not mine', assignees: [COLLEAGUE] }),
    ])
    const mine = ((await member().action('myTasks', {})) as TaskList).tasks.filter((x) => [a.id, b.id, c.id].includes(x.task.id))
    expect(mine.map((x) => [x.task.title, x.key])).toEqual([
      ['Mine, started', b.key],
      ['Mine, to do', a.key],
    ])
  })

  it('[S19] a subtask lives in the space of its parent, has no subtasks itself and shows under the parent', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(employee())])
    const parent = await task(employee(), { space: s.id, title: 'Parent' })
    const child = await task(employee(), { space: s.id, title: 'Child', parent: parent.id })
    expect(child.key).toBe(`${s.key}-2`)
    const [grandchild, elsewhere, detail, childDetail, moveParent, moveChild] = await Promise.all([
      failure(employee().action('createTask', { space: s.id, title: 'Grandchild', parent: child.id })),
      failure(employee().action('createTask', { space: other.id, title: 'Elsewhere', parent: parent.id })),
      employee().action('taskDetail', { id: parent.id }),
      employee().action('taskDetail', { id: child.id }),
      failure(employee().action('moveToSpace', { id: parent.id, space: other.id })),
      failure(employee().action('moveToSpace', { id: child.id, space: other.id })),
    ])
    expect(grandchild).toMatchObject({ code: 'conflict' })
    expect(elsewhere).toMatchObject({ code: 'invalid' })
    expect((detail as TaskDetail).subtasks.map((t) => t.title)).toEqual(['Child'])
    expect((detail as TaskDetail).key).toBe(parent.key)
    expect((childDetail as TaskDetail).parent?.id).toBe(parent.id)
    expect(moveParent).toMatchObject({ code: 'conflict' })
    expect(moveChild).toMatchObject({ code: 'conflict' })
  })

  it('[S20] a task moved to another space gets a new key there and its old key still finds it', async () => {
    const [from, to] = await Promise.all([space(employee()), space(employee())])
    const [, t] = await Promise.all([task(employee(), { space: to.id, title: 'Already there' }), task(employee(), { space: from.id, title: 'Moving', stage: stageNamed(from, 'In progress').id })])
    const moved = (await employee().action('moveToSpace', { id: t.id, space: to.id })) as Made
    expect(moved.key).toBe(`${to.key}-2`)
    const [record, byOld, byNew, next, gone, nonsense] = await Promise.all([
      employee().collection('tasks').get(t.id),
      employee().action('findTask', { key: t.key }),
      employee().action('findTask', { key: moved.key.toLowerCase() }),
      task(employee(), { space: from.id, title: 'Next' }),
      failure(employee().action('findTask', { key: `${from.key}-99` })),
      failure(employee().action('findTask', { key: 'nonsense' })),
    ])
    expect(record).toMatchObject({ space: to.id, stage: stageNamed(to, 'In progress').id, state: 'started' })
    expect((byOld as Made).id).toBe(t.id)
    expect((byNew as Made).key).toBe(moved.key)
    expect(next.key).toBe(`${from.key}-2`)
    expect(gone).toMatchObject({ code: 'not_found' })
    expect(nonsense).toMatchObject({ code: 'invalid' })
  })

  it('[S45] a task has several assignees who are each told, and a start date on or before its due date', async () => {
    const s = await bare(employee())
    const made = await task(employee(), { space: s.id, title: 'Pair on it', assignees: [COLLEAGUE, MEMBER], start: '2027-01-04', due: '2027-01-08' })
    expect(made.task).toMatchObject({ assignees: [COLLEAGUE, MEMBER], start: '2027-01-04', due: '2027-01-08', subscribers: [EMPLOYEE, COLLEAGUE, MEMBER] })
    const list = async (filter: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, ...filter })) as TaskList).tasks.map((x) => x.task.title)
    const [colleagueTold, memberTold, forMember, forColleague, mine] = await Promise.all([
      notices(colleague(), 'A task was assigned to you', made.id),
      notices(member(), 'A task was assigned to you', made.id),
      list({ assignee: MEMBER }),
      list({ assignee: COLLEAGUE }),
      member().action('myTasks', {}),
    ])
    expect(colleagueTold).toBe(1)
    expect(memberTold).toBe(1)
    expect(forMember).toEqual(['Pair on it'])
    expect(forColleague).toEqual(['Pair on it'])
    expect((mine as TaskList).tasks.some((x) => x.task.id === made.id)).toBe(true)
    const next = (await employee().action('updateTask', { id: made.id, assignees: [MEMBER, EMPLOYEE] })) as unknown as Task
    expect(next.assignees).toEqual([MEMBER, EMPLOYEE])
    const [memberOnce, employeeNever, colleagueGone, late, backwards, stranger] = await Promise.all([
      notices(member(), 'A task was assigned to you', made.id),
      notices(employee(), 'A task was assigned to you', made.id),
      list({ assignee: COLLEAGUE }),
      failure(employee().action('updateTask', { id: made.id, start: '2027-02-01' })),
      failure(employee().action('createTask', { space: s.id, title: 'Backwards', start: '2027-02-01', due: '2027-01-01' })),
      failure(employee().action('createTask', { space: s.id, title: 'Stranger', assignees: ['00000000-0000-4000-8000-000000000000'] })),
    ])
    expect(memberOnce).toBe(1)
    expect(employeeNever).toBe(0)
    expect(colleagueGone).toEqual([])
    expect(late).toMatchObject({ code: 'invalid' })
    expect(backwards).toMatchObject({ code: 'invalid' })
    expect(stranger).toMatchObject({ code: 'invalid' })
    const cleared = (await employee().action('updateTask', { id: made.id, clear: ['start', 'assignees'] })) as unknown as Task
    expect([cleared.start ?? null, cleared.assignees ?? null]).toEqual([null, null])
    expect(await list({ unassigned: true })).toEqual(['Pair on it'])
  })

  it('[S45] labels have a colour and a group', async () => {
    const group = await employee().collection('labels').insert({ name: `platform-${newKey()}`, color: '#1d4ed8' })
    const ios = await employee().collection('labels').insert({ name: `ios-${newKey()}`, color: '#16a34a', parent: group.id })
    expect(ios).toMatchObject({ color: '#16a34a', parent: group.id })
    await employee().collection('labels').delete(group.id)
    expect((await employee().collection('labels').get(ios.id))?.parent ?? null).toBeNull()
  })

  it('[S46] tasks block, relate to and duplicate each other, seen from both sides, one relation per pair', async () => {
    const [a, b, c] = await Promise.all([task(employee(), { space: home.id, title: 'API' }), task(employee(), { space: home.id, title: 'Screen' }), task(employee(), { space: home.id, title: 'Same screen' })])
    await Promise.all([employee().action('relate', { task: b.id, other: a.key, kind: 'blockedBy' }), employee().action('relate', { task: c.id, other: b.id, kind: 'duplicates' })])
    const kinds = async (id: string) => ((await employee().action('taskDetail', { id })) as TaskDetail).relations.map((r) => [r.kind, r.task.title])
    const [ofA, ofB] = await Promise.all([kinds(a.id), kinds(b.id)])
    expect(ofA).toEqual([['blocks', 'Screen']])
    expect(ofB).toEqual([['blockedBy', 'API'], ['duplicatedBy', 'Same screen']])
    await employee().action('relate', { task: a.id, other: b.id, kind: 'relates' })
    const [now, self, nope, detail] = await Promise.all([
      kinds(b.id),
      failure(employee().action('relate', { task: a.id, other: a.id, kind: 'relates' })),
      failure(employee().action('relate', { task: a.id, other: 'NOPE-1', kind: 'relates' })),
      employee().action('taskDetail', { id: c.id }),
    ])
    expect(now).toEqual([['relates', 'API'], ['duplicatedBy', 'Same screen']])
    expect(self).toMatchObject({ code: 'invalid' })
    expect(nope).toMatchObject({ status: 404 })
    await employee().action('unrelate', { id: (detail as TaskDetail).relations[0]!.id })
    expect(await kinds(c.id)).toEqual([])
  })

  it('[S46] tasks carry web links', async () => {
    const a = await task(employee(), { space: home.id, title: 'API' })
    const [added, script] = await Promise.all([
      employee().action('addLink', { task: a.id, url: 'https://github.com/org/repo/pull/12', title: 'Pull request' }),
      failure(employee().action('addLink', { task: a.id, url: 'javascript:alert(1)' })),
    ])
    const link = added as { id: string }
    expect(script).toMatchObject({ code: 'invalid' })
    await employee().action('editLink', { id: link.id, title: '' })
    expect(((await employee().action('taskDetail', { id: a.id })) as TaskDetail).links.map((l) => [l.url, l.title ?? null])).toEqual([['https://github.com/org/repo/pull/12', null]])
    await employee().action('removeLink', { id: link.id })
    expect(((await employee().action('taskDetail', { id: a.id })) as TaskDetail).links).toEqual([])
  })

  it('[S47] the activity of a task names who created it and each change of its fields, with values by name', async () => {
    const t = await task(employee(), { space: home.id, title: 'Draft', priority: 1 })
    await colleague().action('updateTask', { id: t.id, title: 'Final', priority: 4, assignees: [MEMBER] })
    await employee().action('moveTask', { id: t.id, stage: stageNamed(home, 'Done').id })
    await employee().action('updateTask', { id: t.id, description: 'Why', clear: ['assignees'] })
    await employee().action('archiveTask', { id: t.id, archived: true })
    const { entries } = (await employee().action('taskActivity', { id: t.id })) as { entries: Activity[] }
    expect(entries.map((e) => [e.actor, e.field, e.from, e.to])).toEqual([
      [EMPLOYEE, 'created', null, null],
      [COLLEAGUE, 'title', 'Draft', 'Final'],
      [COLLEAGUE, 'assignees', null, TEST_PEOPLE.member.name],
      [COLLEAGUE, 'priority', '1', '4'],
      [EMPLOYEE, 'stage', 'To do', 'Done'],
      [EMPLOYEE, 'description', null, null],
      [EMPLOYEE, 'assignees', TEST_PEOPLE.member.name, null],
      [EMPLOYEE, 'archived', null, 'true'],
    ])
  })

  it('[S48] stage columns and lanes keep the exact set for single and multiple stage filters', async () => {
    const s = await space(employee())
    const todo = stageNamed(s, 'To do').id
    const started = stageNamed(s, 'In progress').id
    const [a, b] = await Promise.all([
      task(employee(), { space: s.id, title: 'One', stage: todo }),
      task(employee(), { space: s.id, title: 'Two', stage: started }),
      task(employee(), { space: s.id, title: 'Outside', stage: stageNamed(s, 'In review').id }),
    ])
    const read = async (stage: string | string[], by: string, sub = 'none') =>
      await employee().action('board', { space: s.id, stage, by, sub, empty: true }) as Board
    const ids = (board: Board) => (board.lanes?.flatMap((l) => l.columns) ?? board.columns).flatMap((c) => c.tasks.map((t) => t.task.id)).sort()
    const one = await read(todo, 'stage')
    expect(ids(one)).toEqual(ids(await read(todo, 'none')))
    expect(ids(one)).toEqual([a.id])
    expect(one.columns.find((c) => c.id === started)).toMatchObject({ total: 0, tasks: [] })
    const both = [todo, started]
    expect(ids(await read(both, 'none', 'stage'))).toEqual([a.id, b.id].sort())
    expect(ids(await read(both, 'stage'))).toEqual(ids(await read(both, 'none')))
  })

  it('can include unassigned tasks alongside a full selection of 50 people', async () => {
    const s = await bare(employee())
    const [mine, free] = await Promise.all([
      task(employee(), { space: s.id, title: 'Selected', assignees: [MEMBER] }),
      task(employee(), { space: s.id, title: 'Available' }),
      task(employee(), { space: s.id, title: 'Excluded', assignees: [EMPLOYEE] }),
    ])
    const people = Array.from({ length: 49 }, (_, i) => `00000000-0000-4000-8000-0000000000${50 + i}`)
    const result = await employee().action('listTasks', { space: s.id, assignee: [...people, MEMBER], unassigned: true }) as TaskList
    expect(result.tasks.map((t) => t.key).sort()).toEqual([mine.key, free.key].sort())
  })

  it('[S48] a board can include selected people and unassigned tasks together', async () => {
    const s = await bare(employee())
    const [a, b, free] = await Promise.all([
      task(employee(), { space: s.id, title: 'A', assignees: [COLLEAGUE] }),
      task(employee(), { space: s.id, title: 'B', assignees: [MEMBER] }),
      task(employee(), { space: s.id, title: 'Free' }),
      task(employee(), { space: s.id, title: 'Other', assignees: [EMPLOYEE] }),
    ])
    const keys = async (assignee?: string[], unassigned = true, by = 'none') => {
      const result = await employee().action('board', { space: s.id, by, assignee, unassigned }) as Board
      return result.columns.flatMap((c) => c.tasks.map((t) => t.key)).sort()
    }
    expect(await keys([COLLEAGUE])).toEqual([a.key, free.key].sort())
    expect(await keys([COLLEAGUE, MEMBER], true, 'assignee')).toEqual([a.key, b.key, free.key].sort())
    expect(await keys([MEMBER], false)).toEqual([b.key])
    expect(await keys()).toEqual([free.key])
  })

  it.each([
    { filter: 'low', priority: 1 },
    { filter: 'high', priority: 3 },
    { filter: 'no priority', priority: 0 },
    { filter: 'low and high', priority: [1, 3] },
    { filter: 'cleared', priority: undefined },
  ])('[S48] grouping by priority preserves the task IDs for the $filter filter', async ({ priority }) => {
    const s = await bare(employee())
    const tasks = await Promise.all([
      task(employee(), { space: s.id, title: 'Low', priority: 1 }),
      task(employee(), { space: s.id, title: 'High', priority: 3 }),
      task(employee(), { space: s.id, title: 'Unset' }),
    ])
    const read = async (by: string, sub?: string) => (await employee().action('board', { space: s.id, priority, by, sub, empty: true })) as Board
    const [before, grouped, lanes] = await Promise.all([read('stage'), read('priority'), read('none', 'priority')])
    const ids = (b: Board) => (b.lanes?.flatMap((lane) => lane.columns) ?? b.columns).flatMap((c) => c.tasks.map((t) => t.task.id)).sort()
    const selected = priority == null ? tasks : tasks.filter(({ task }) => [priority].flat().includes(task.priority))
    expect(ids(before)).toEqual(selected.map((t) => t.id).sort())
    expect(ids(grouped)).toEqual(ids(before))
    expect(ids(lanes)).toEqual(ids(before))
    expect(grouped.columns.map((c) => c.id)).toEqual(['4', '3', '2', '1', '0'])
    for (const column of grouped.columns) {
      expect(column.total).toBe(column.tasks.length)
      expect(column.tasks.every(({ task }) => String(task.priority) === column.id)).toBe(true)
    }
  })

  it('[S48] the board groups tasks by priority, assignee or label with lanes, hides empty groups on request, and lists filter by due dates, dated and top-level tasks or the subtasks of one', async () => {
    const [s, label] = await Promise.all([space(employee()), employee().collection('labels').insert({ name: `ux-${newKey()}`, color: '#2563eb' })])
    const [a] = await Promise.all([
      task(employee(), { space: s.id, title: 'Urgent pair', priority: 4, assignees: [COLLEAGUE, MEMBER], labels: [label.id], due: '2027-03-10' }),
      task(employee(), { space: s.id, title: 'Low alone', priority: 1, assignees: [COLLEAGUE], start: '2027-03-01' }),
    ])
    await Promise.all([
      task(employee(), { space: s.id, title: 'Nobody', priority: 1 }),
      task(employee(), { space: s.id, title: 'Sub', parent: a.id }),
      task(employee(), { space: s.id, title: 'Later', stage: stageNamed(s, 'Backlog').id, priority: 4 }),
    ])
    const grouped = async (input: Record<string, unknown>) => (await employee().action('board', { space: s.id, ...input })) as Board
    const list = async (input: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, ...input })) as TaskList).tasks.map((x) => x.task.title)
    const [byPriority, withEmpty, byPerson, lanes, backlog, due, dated, topLevel, children, childrenTop, childrenOfMany, unassigned] = await Promise.all([
      grouped({ by: 'priority' }),
      grouped({ by: 'priority', empty: true }),
      grouped({ by: 'assignee', topLevel: true }),
      grouped({ by: 'priority', sub: 'label', topLevel: true }),
      grouped({ by: 'stage', group: 'backlog' }),
      list({ dueFrom: '2027-03-05', dueBy: '2027-03-31' }),
      list({ dated: true, orderBy: 'start' }),
      list({ topLevel: true, title: 'Sub' }),
      list({ parent: a.id, group: 'all' }),
      list({ parent: a.id, topLevel: true, group: 'all' }),
      list({ parent: [a.id, s.id], group: 'all' }),
      list({ unassigned: true, group: 'active' }),
    ])
    expect(byPriority.columns.map((c) => [c.id, c.tasks.map((x) => x.task.title)])).toEqual([['4', ['Urgent pair']], ['1', ['Low alone', 'Nobody']], ['0', ['Sub']]])
    expect(withEmpty.columns.map((c) => c.id)).toEqual(['4', '3', '2', '1', '0'])
    const names = (b: Board) => Object.fromEntries(b.columns.map((c) => [c.name || c.id, c.tasks.map((x) => x.task.title).sort()]))
    expect(names(byPerson)).toMatchObject({ [TEST_PEOPLE.colleague.name]: ['Low alone', 'Urgent pair'], [TEST_PEOPLE.member.name]: ['Urgent pair'], '-': ['Nobody'] })
    expect(lanes.lanes!.map((l) => [l.name || l.id, l.columns.map((c) => c.id)])).toEqual([[label.name, ['4']], ['-', ['1']]])
    expect(backlog.columns.map((c) => c.name)).toEqual(['Backlog'])
    expect(due).toEqual(['Urgent pair'])
    expect(dated.sort()).toEqual(['Low alone', 'Urgent pair'])
    expect(topLevel).toEqual([])
    expect(children).toEqual(['Sub'])
    expect(childrenTop).toEqual(['Sub'])
    expect(childrenOfMany).toEqual(['Sub'])
    expect(unassigned.sort()).toEqual(['Nobody', 'Sub'])
  })

  const team = async (s: Made) => (await employee().action('saveView', { space: s.id, name: 'Team', state: { display: { layout: 'list', by: 'priority' }, filters: { priority: '4' } }, shared: true })) as unknown as SavedView

  it('[S16] members sharing a view own separate visibility choices', async () => {
    const s = await bare(employee())
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    const shared = await team(s)
    const view = `closed:${shared.id}`
    const mine = employee().collection('views')
    const theirs = colleague().collection('views')
    const saved = await mine.insert({ view, person: EMPLOYEE, filters: { closedWindow: '30' } })
    const personal = { closedWindow: 'never', showCancelled: true }
    const other = await theirs.insert({ view, person: COLLEAGUE, filters: personal })
    await employee().action('updateSpace', { id: s.id, closedWindow: '7' })
    expect((await mine.get(saved.id))?.filters).toEqual({ closedWindow: '30' })
    expect(await theirs.get(saved.id)).toBeNull()
    await mine.update(saved.id, { filters: {} }, { expectedVersion: saved.version })
    expect((await mine.get(saved.id))?.filters).toEqual({})
    expect((await theirs.get(other.id))?.filters).toEqual(personal)
    const { views } = await colleague().action('listViews', { space: s.id }) as { views: SavedView[] }
    expect(views[0]?.state).toEqual(shared.state)
  })

  it('[S16] a stale visibility change cannot overwrite a newer choice', async () => {
    const mine = employee().collection('views')
    const row = await mine.insert({ view: `closed:space:${newKey()}`, person: EMPLOYEE, filters: {} })
    const options = { expectedVersion: row.version }
    const filters = { closedWindow: '30' }
    await mine.update(row.id, { filters }, options)
    expect(await failure(mine.update(row.id, { filters: {} }, options))).toMatchObject({ code: 'conflict' })
    expect((await mine.get(row.id))?.filters).toEqual(filters)
  })

  it('[S49] views are saved private or shared, changed only by who saved them or an admin', async () => {
    const s = await bare(employee())
    const state = { display: { layout: 'list', by: 'priority' }, filters: { priority: '4' } }
    const [, saved] = await Promise.all([employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' }), employee().action('saveView', { space: s.id, name: 'Mine only', state })])
    const mine = saved as unknown as SavedView
    const shared = await team(s)
    const seen = async (as: Client) => ((await as.action('listViews', { space: s.id })) as { views: SavedView[] }).views.map((v) => v.name)
    const [byMe, byThem, change, remove, broken] = await Promise.all([
      seen(employee()),
      seen(colleague()),
      failure(colleague().action('saveView', { id: shared.id, name: 'Mine now', state })),
      failure(colleague().action('deleteView', { id: mine.id })),
      failure(employee().action('saveView', { space: s.id, name: 'Broken', state: 'nope' })),
    ])
    expect(byMe).toEqual(['Mine only', 'Team'])
    expect(byThem).toEqual(['Team'])
    expect(change).toMatchObject({ code: 'forbidden' })
    expect(remove).toMatchObject({ status: 404 })
    expect(broken).toMatchObject({ code: 'invalid' })
    await employee().action('deleteView', { id: shared.id })
    expect(await seen(colleague())).toEqual([])
  })

  it('[S49] each person stars shared views into their own navigation', async () => {
    const s = await bare(employee())
    const shared = await team(s)
    await colleague().action('favoriteView', { id: shared.id, on: true })
    const starred = async (as: Client) => ((await as.action('listViews', { favorites: true })) as { views: SavedView[] }).views.filter((v) => v.space === s.id).map((v) => v.id)
    const [theirs, mine] = await Promise.all([starred(colleague()), starred(employee())])
    expect(theirs).toEqual([shared.id])
    expect(mine).toEqual([])
  })

  it('[S49] workspace views find my tasks across spaces', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(colleague())])
    const tag = newKey()
    const [a, b] = await Promise.all([
      task(employee(), { space: s.id, title: `Assigned ${tag}`, assignees: [COLLEAGUE] }),
      task(colleague(), { space: other.id, title: `Made ${tag}` }),
      task(employee(), { space: s.id, title: `Other ${tag}` }),
    ])
    const find = async (input: Record<string, unknown>) => ((await colleague().action('findTasks', { ...input, title: tag })) as { tasks: KeyedTask[] }).tasks.map((x) => x.key)
    const [assigned, created, subscribed] = await Promise.all([find({ mine: 'assigned' }), find({ mine: 'created' }), find({ mine: 'subscribed' })])
    expect(assigned).toEqual([a.key])
    expect(created).toEqual([b.key])
    expect(subscribed.sort()).toEqual([a.key, b.key].sort())
  })

  it('[S50] a space that groups no work in modules takes no new module', async () => {
    const s = await bare(employee())
    await employee().action('updateSpace', { id: s.id, modules: false })
    expect(await failure(employee().action('createModule', { space: s.id, name: 'Off' }))).toMatchObject({ status: 409 })
  })

  it('[S50] modules group tasks of their space across cycles with a status, lead and dates, and count progress', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(employee())])
    const [stages, made, searched] = await Promise.all([
      stagesOf(employee(), s.id),
      employee().action('createModule', { space: s.id, name: 'Checkout', lead: COLLEAGUE, members: [MEMBER], start: '2027-01-01', target: '2027-02-01' }),
      employee().action('createModule', { space: s.id, name: 'Search', status: 'planned' }),
    ])
    const checkout = made as unknown as Module
    const search = searched as unknown as Module
    expect(checkout).toMatchObject({ status: 'backlog', lead: COLLEAGUE, members: [MEMBER] })
    const [, , , wrong] = await Promise.all([
      task(employee(), { space: s.id, title: 'Pay', modules: [checkout.id, search.id] }),
      task(employee(), { space: s.id, title: 'Ship', modules: [checkout.id], stage: stageNamed({ stages }, 'Done').id }),
      task(employee(), { space: s.id, title: 'Drop', modules: [checkout.id], stage: stageNamed({ stages }, 'Cancelled').id }),
      failure(employee().action('createTask', { space: other.id, title: 'Wrong', modules: [checkout.id] })),
    ])
    expect(wrong).toMatchObject({ status: 400 })
    const [modules, detail, dates] = await Promise.all([
      employee().action('listModules', { space: s.id }),
      employee().action('moduleDetail', { id: checkout.id }),
      failure(employee().action('updateModule', { id: checkout.id, start: '2027-03-01' })),
    ])
    const listed = (modules as { modules: ModuleSummary[] }).modules
    expect(listed.map((m) => [m.module.name, m.progress.total, m.progress.done])).toEqual([['Checkout', 2, 1], ['Search', 1, 0]])
    expect(listed[0]!.progress.byState).toEqual({ done: 1, started: 0, todo: 1, backlog: 0 })
    expect((detail as ModuleDetail).tasks.map((x) => x.task.title).sort()).toEqual(['Drop', 'Pay', 'Ship'])
    expect(dates).toMatchObject({ code: 'invalid' })
    await employee().action('updateModule', { id: checkout.id, status: 'started', clear: ['lead'] })
    const [grouped, inSearch] = await Promise.all([employee().action('board', { space: s.id, by: 'module', showCancelled: true }), employee().action('listTasks', { space: s.id, module: search.id })])
    expect((grouped as Board).columns.map((c) => [c.name, c.tasks.map((x) => x.task.title).sort()])).toEqual([['Checkout', ['Drop', 'Pay', 'Ship']], ['Search', ['Pay']]])
    expect((inSearch as TaskList).tasks.map((x) => x.task.title)).toEqual(['Pay'])
  })

  it('[S50] an archived module is listed apart until it comes back', async () => {
    const s = await bare(employee())
    const search = (await employee().action('createModule', { space: s.id, name: 'Search', status: 'cancelled' })) as unknown as Module
    await employee().action('archiveModule', { id: search.id, archived: true })
    expect(((await employee().action('listModules', { space: s.id, archived: true })) as { modules: ModuleSummary[] }).modules.map((m) => m.module.name)).toEqual(['Search'])
    await employee().action('archiveModule', { id: search.id, archived: false })
  })

  it('[S50] a deleted module leaves its tasks, and only admins delete it', async () => {
    const s = await bare(employee())
    const [made, searched] = await Promise.all([employee().action('createModule', { space: s.id, name: 'Checkout' }), employee().action('createModule', { space: s.id, name: 'Search', status: 'planned' })])
    const checkout = made as unknown as Module
    const search = searched as unknown as Module
    const a = await task(employee(), { space: s.id, title: 'Pay', modules: [checkout.id, search.id] })
    expect(await failure(colleague().action('deleteModule', { id: search.id }))).toMatchObject({ code: 'forbidden' })
    await employee().action('deleteModule', { id: search.id })
    expect((await employee().collection('tasks').get(a.id))?.modules).toEqual([checkout.id])
  })

  it('[S71] only completed or cancelled modules are archived', async () => {
    const m = (await employee().action('createModule', { space: home.id, name: 'Billing', status: 'started' })) as unknown as Module
    expect(await failure(employee().action('archiveModule', { id: m.id, archived: true }))).toMatchObject({ status: 409 })
    await employee().action('updateModule', { id: m.id, status: 'completed' })
    await employee().action('archiveModule', { id: m.id, archived: true })
    await employee().action('archiveModule', { id: m.id, archived: false })
  })

  it('[S71] each person keeps their own favourite modules', async () => {
    const m = (await employee().action('createModule', { space: home.id, name: 'Billing', status: 'started' })) as unknown as Module
    await employee().action('favoriteModule', { id: m.id, on: true })
    await colleague().action('favoriteModule', { id: m.id, on: true })
    await employee().action('favoriteModule', { id: m.id, on: false })
    expect((await employee().collection('modules').get(m.id))?.favorites).toEqual([COLLEAGUE])
  })

  it('[S72] a module carries web links that its space edits', async () => {
    const m = (await employee().action('createModule', { space: home.id, name: 'Docs', status: 'completed' })) as unknown as Module
    const [script, added] = await Promise.all([
      failure(employee().action('addModuleLink', { module: m.id, url: 'javascript:alert(1)' })),
      employee().action('addModuleLink', { module: m.id, url: 'https://example.com/spec', title: ' Spec ' }),
    ])
    const link = added as { id: string }
    expect(script).toMatchObject({ status: 400 })
    expect(await employee().collection('moduleLinks').get(link.id)).toMatchObject({ module: m.id, url: 'https://example.com/spec', title: 'Spec' })
    await colleague().action('editModuleLink', { id: link.id, title: '' })
    expect((await employee().collection('moduleLinks').get(link.id))?.title ?? null).toBeNull()
    await employee().action('removeModuleLink', { id: link.id })
    expect(await employee().collection('moduleLinks').list({ where: { module: m.id } })).toEqual([])
  })

  it('[S72] an archived module takes no new web links', async () => {
    const m = (await employee().action('createModule', { space: home.id, name: 'Docs', status: 'completed' })) as unknown as Module
    await employee().action('archiveModule', { id: m.id, archived: true })
    expect(await failure(employee().action('addModuleLink', { module: m.id, url: 'https://example.com/other' }))).toMatchObject({ status: 409 })
  })

  const intake = async () => {
    const s = await bare(employee())
    await employee().action('updateSpace', { id: s.id, intake: true })
    return s
  }

  it('[S51] a space takes requests only once its intake is on', async () => {
    const s = await bare(employee())
    expect(await failure(colleague().action('submitRequest', { space: s.id, title: 'Too early' }))).toMatchObject({ status: 409 })
  })

  it('[S51] requests wait in the intake of a space until a member accepts them, and stay off the board and lists meanwhile', async () => {
    const s = await intake()
    const ask = async (title: string) => (await colleague().action('submitRequest', { space: s.id, title, description: 'Please' })) as { id: string; key: string }
    const [a] = await Promise.all([ask('Dark mode'), ask('Export to PDF'), ask('Night theme'), ask('Later maybe')])
    const pending = async () => ((await employee().action('listRequests', { space: s.id })) as { tasks: KeyedTask[] }).tasks.map((x) => x.task.title).sort()
    const [waiting, listed] = await Promise.all([pending(), employee().action('listTasks', { space: s.id, group: 'all' })])
    expect(waiting).toEqual(['Dark mode', 'Export to PDF', 'Later maybe', 'Night theme'])
    expect((listed as TaskList).tasks).toEqual([])
    const accepted = (await employee().action('triageRequest', { id: a.id, decision: 'accept' })) as unknown as Task
    expect(accepted).toMatchObject({ state: 'todo' })
    expect(accepted.intake ?? null).toBeNull()
    const [told, tasks, again] = await Promise.all([
      notices(colleague(), 'Your request was accepted', a.id),
      employee().action('listTasks', { space: s.id, group: 'all' }),
      failure(employee().action('triageRequest', { id: a.id, decision: 'decline' })),
    ])
    expect(told).toBe(1)
    expect((tasks as TaskList).tasks.map((x) => x.task.title)).toEqual(['Dark mode'])
    expect(again).toMatchObject({ status: 409 })
  })

  it('[S51] a member declines requests, snoozes them or marks them as duplicates of a task', async () => {
    const s = await intake()
    const ask = async (title: string) => (await colleague().action('submitRequest', { space: s.id, title, description: 'Please' })) as { id: string; key: string }
    const [a, b, c, d] = await Promise.all([task(employee(), { space: s.id, title: 'Dark mode' }), ask('Export to PDF'), ask('Night theme'), ask('Later maybe')])
    const [, , past] = await Promise.all([
      employee().action('triageRequest', { id: b.id, decision: 'decline' }),
      employee().action('triageRequest', { id: c.id, decision: 'duplicate', of: a.key }),
      failure(employee().action('triageRequest', { id: d.id, decision: 'snooze', until: '2020-01-01' })),
      employee().action('triageRequest', { id: d.id, decision: 'snooze', until: '2099-01-01' }),
    ])
    expect(past).toMatchObject({ code: 'invalid' })
    const by = async (status: string) => ((await employee().action('listRequests', { space: s.id, status })) as { tasks: KeyedTask[] }).tasks.map((x) => x.task.title)
    const [left, declined, duplicate, snoozed, detail] = await Promise.all([
      employee().action('listRequests', { space: s.id }),
      by('declined'),
      by('duplicate'),
      by('snoozed'),
      employee().action('taskDetail', { id: c.id }),
    ])
    expect((left as { tasks: KeyedTask[] }).tasks).toEqual([])
    expect([declined, duplicate, snoozed]).toEqual([['Export to PDF'], ['Night theme'], ['Later maybe']])
    expect((detail as TaskDetail).relations.map((r) => [r.kind, r.task.title])).toEqual([['duplicates', 'Dark mode']])
  })

  it('[S80] a saved view keeps a description and an icon of the space icons, and workspace views narrow to one space', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(employee())])
    const state = { display: { layout: 'list' }, filters: {} }
    const tag = newKey()
    const [saved, a] = await Promise.all([
      employee().action('saveView', { space: s.id, name: 'Bugs', description: 'Open bugs', icon: 'code', state }),
      task(employee(), { space: s.id, title: `Here ${tag}` }),
      task(employee(), { space: other.id, title: `There ${tag}` }),
    ])
    const view = saved as unknown as SavedView
    expect(view).toMatchObject({ name: 'Bugs', description: 'Open bugs', icon: 'code' })
    const [icon, cleared, found] = await Promise.all([
      failure(employee().action('saveView', { id: view.id, name: 'Bugs', icon: 'rocket-ship', state })),
      employee().action('saveView', { id: view.id, name: 'Bugs', state }),
      employee().action('findTasks', { space: s.id, title: tag }),
    ])
    expect(icon).toMatchObject({ code: 'invalid' })
    expect((cleared as unknown as SavedView).icon ?? null).toBeNull()
    expect((found as { tasks: KeyedTask[] }).tasks.map((x) => x.key)).toEqual([a.key])
  })

  it('[S81] a request carries priority, assignees, labels and a due date', async () => {
    const [s, label] = await Promise.all([intake(), employee().collection('labels').insert({ name: `ask-${newKey()}` })])
    const first = (await colleague().action('submitRequest', { space: s.id, title: 'First', priority: 4, assignees: [MEMBER], labels: [label.id], due: '2099-01-31' })) as Made
    const [record, nobody] = await Promise.all([employee().collection('tasks').get(first.id), failure(colleague().action('submitRequest', { space: s.id, title: 'Nobody', assignees: ['not-a-person'] }))])
    expect(record).toMatchObject({ priority: 4, assignees: [MEMBER], labels: [label.id], due: '2099-01-31', intake: 'pending' })
    expect(nobody).toMatchObject({ code: 'invalid' })
  })

  it('[S81] the intake filters, orders and pages its requests', async () => {
    const [s, label] = await Promise.all([intake(), employee().collection('labels').insert({ name: `ask-${newKey()}` })])
    const first = (await colleague().action('submitRequest', { space: s.id, title: 'First', priority: 4, assignees: [MEMBER], labels: [label.id], due: '2099-01-31' })) as Made
    await colleague().action('submitRequest', { space: s.id, title: 'Second' })
    await member().action('submitRequest', { space: s.id, title: 'Third' })
    const list = async (input: Record<string, unknown>) => (await employee().action('listRequests', { space: s.id, ...input })) as RequestList
    const names = async (input: Record<string, unknown>) => (await list(input)).tasks.map((x) => x.task.title)
    const [newest, oldest, urgent, assigned, labelled, byMember, record] = await Promise.all([
      names({}),
      names({ ascending: true }),
      names({ priority: 4 }),
      names({ assignee: MEMBER }),
      names({ label: label.id }),
      names({ author: MEMBER }),
      employee().collection('tasks').get(first.id),
    ])
    expect(newest).toEqual(['Third', 'Second', 'First'])
    expect(oldest).toEqual(['First', 'Second', 'Third'])
    expect(urgent).toEqual(['First'])
    expect(assigned).toEqual(['First'])
    expect(labelled).toEqual(['First'])
    expect(byMember).toEqual(['Third'])
    const day = (record as unknown as Task).createdAt.slice(0, 10)
    const yesterday = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)
    const [today, before, updated, paged] = await Promise.all([
      names({ createdFrom: day, createdTo: day }),
      names({ createdTo: yesterday }),
      names({ updatedFrom: day, author: COLLEAGUE, ascending: true }),
      list({ ascending: true, limit: 1, offset: 1 }),
    ])
    expect(today.length).toBe(3)
    expect(before).toEqual([])
    expect(updated).toEqual(['First', 'Second'])
    expect([paged.tasks.map((x) => x.task.title), paged.total]).toEqual([['Second'], 3])
  })

  it('[S81] the intake counts its requests per status', async () => {
    const s = await intake()
    const [first] = await Promise.all([
      colleague().action('submitRequest', { space: s.id, title: 'First' }) as Promise<Made>,
      colleague().action('submitRequest', { space: s.id, title: 'Second' }),
      member().action('submitRequest', { space: s.id, title: 'Third' }),
    ])
    await employee().action('triageRequest', { id: first.id, decision: 'decline' })
    const [all, byMember] = await Promise.all([employee().action('listRequests', { space: s.id }), employee().action('listRequests', { space: s.id, author: MEMBER })])
    expect((all as RequestList).counts).toEqual({ pending: 2, snoozed: 0, declined: 1, duplicate: 0 })
    expect((byMember as RequestList).counts).toEqual({ pending: 1, snoozed: 0, declined: 0, duplicate: 0 })
  })

  it('[S82] a snoozed request is brought back to pending at once, and only a snoozed one', async () => {
    const s = await intake()
    const ask = (await colleague().action('submitRequest', { space: s.id, title: 'Later' })) as Made
    expect(await failure(employee().action('triageRequest', { id: ask.id, decision: 'unsnooze' }))).toMatchObject({ status: 409 })
    await employee().action('triageRequest', { id: ask.id, decision: 'snooze', until: '2099-01-01' })
    const back = (await employee().action('triageRequest', { id: ask.id, decision: 'unsnooze' })) as unknown as Task
    expect([back.intake, back.snoozedUntil ?? null]).toEqual(['pending', null])
    expect(((await employee().action('listRequests', { space: s.id })) as RequestList).tasks.map((x) => x.task.id)).toEqual([ask.id])
  })

  it('[S83] who sent a request or an admin of the space deletes it while it is in intake, with its comments and relations', async () => {
    const s = await intake()
    const [ask, twin, kept] = await Promise.all([
      colleague().action('submitRequest', { space: s.id, title: 'Remove me' }) as Promise<Made>,
      colleague().action('submitRequest', { space: s.id, title: 'Remove me too' }) as Promise<Made>,
      task(employee(), { space: s.id, title: 'Kept' }),
    ])
    const [, , refused] = await Promise.all([
      employee().action('addComment', { task: ask.id, text: 'Why?' }),
      employee().action('triageRequest', { id: twin.id, decision: 'duplicate', of: ask.id }),
      failure(member().action('deleteRequest', { id: ask.id })),
    ])
    expect(refused).toMatchObject({ code: 'forbidden' })
    await colleague().action('deleteRequest', { id: ask.id })
    const [gone, comments, , notRequest] = await Promise.all([
      employee().collection('tasks').get(ask.id).catch(() => null),
      employee().collection('comments').list({ where: { task: ask.id } }),
      employee().action('deleteRequest', { id: twin.id }),
      failure(employee().action('deleteRequest', { id: kept.id })),
    ])
    expect(gone).toBeNull()
    expect(comments).toEqual([])
    expect(notRequest).toMatchObject({ status: 409 })
  })

  it('[S55] a task draft is seen and changed only by who wrote it, and is deleted by them', async () => {
    const draft = (await employee().collection('drafts').insert({ person: EMPLOYEE, space: home.id, title: 'Half an idea', priority: 2 })) as { id: string }
    const [mine, theirs, listed, , forYou] = await Promise.all([
      employee().collection('drafts').get(draft.id),
      colleague().collection('drafts').get(draft.id),
      colleague().collection('drafts').list({ where: { space: home.id } }),
      failure(colleague().collection('drafts').update(draft.id, { title: 'Mine now' })),
      failure(colleague().collection('drafts').insert({ person: EMPLOYEE, space: home.id, title: 'For you' })),
    ])
    expect(mine).toMatchObject({ title: 'Half an idea', priority: 2 })
    expect(theirs).toBeNull()
    expect(listed.length).toBe(0)
    expect(forYou).toBeTruthy()
    await employee().collection('drafts').delete(draft.id)
    expect(await employee().collection('drafts').get(draft.id)).toBeNull()
  })

  it('[S56] quick links and stickies on Home are seen and changed only by who keeps them', async () => {
    const [made, written] = await Promise.all([
      employee().collection('quickLinks').insert({ person: EMPLOYEE, title: 'Handbook', url: 'https://example.com/handbook' }),
      employee().collection('stickies').insert({ person: EMPLOYEE, text: 'Call the printer' }),
    ])
    const link = made as { id: string }
    const note = written as { id: string }
    const [mine, theirLink, theirNote] = await Promise.all([
      employee().collection('quickLinks').get(link.id),
      colleague().collection('quickLinks').get(link.id),
      colleague().collection('stickies').get(note.id),
      failure(colleague().collection('stickies').update(note.id, { text: 'Changed' })),
    ])
    expect(mine).toMatchObject({ title: 'Handbook' })
    expect(theirLink).toBeNull()
    expect(theirNote).toBeNull()
    expect(await employee().collection('stickies').get(note.id)).toMatchObject({ text: 'Call the printer' })
    await Promise.all([employee().collection('stickies').delete(note.id), employee().collection('quickLinks').delete(link.id)])
    expect(await employee().collection('stickies').get(note.id)).toBeNull()
  })

  it('[S57] each person keeps their own favourite spaces', async () => {
    const s = await bare(employee())
    await employee().action('favoriteSpace', { id: s.id, on: true })
    await colleague().action('favoriteSpace', { id: s.id, on: true })
    await colleague().action('favoriteSpace', { id: s.id, on: false })
    expect(((await employee().collection('spaces').get(s.id)) as unknown as Space).favorites).toEqual([EMPLOYEE])
  })

  it('[S57] admins give a space an icon and a colour', async () => {
    const s = await bare(employee())
    await employee().action('updateSpace', { id: s.id, icon: 'code', color: 'teal' })
    const [record, icon, color] = await Promise.all([
      employee().collection('spaces').get(s.id),
      failure(employee().action('updateSpace', { id: s.id, icon: 'not-an-icon' })),
      failure(colleague().action('updateSpace', { id: s.id, color: 'red' })),
    ])
    expect(record).toMatchObject({ icon: 'code', color: 'teal' })
    expect(icon).toMatchObject({ status: 400 })
    expect(color).toMatchObject({ code: 'forbidden' })
    await employee().action('updateSpace', { id: s.id, icon: '', color: '' })
    const cleared = (await employee().collection('spaces').get(s.id)) as unknown as Space
    expect([cleared.icon ?? null, cleared.color ?? null]).toEqual([null, null])
  })

  it('[S58] workspace analytics count tasks per space split by priority, and leave out spaces the person does not read', async () => {
    const [a, hidden] = await Promise.all([bare(employee()), bare(employee(), { private: true })])
    await Promise.all([
      task(employee(), { space: a.id, title: 'Urgent one', priority: 4 }),
      task(employee(), { space: a.id, title: 'Urgent two', priority: 4 }),
      task(employee(), { space: a.id, title: 'Low one', priority: 1 }),
      task(employee(), { space: hidden.id, title: 'Secret', priority: 4 }),
    ])
    const [ours, others] = await Promise.all([employee().action('workspaceAnalytics', { x: 'space', split: 'priority' }), colleague().action('workspaceAnalytics', { x: 'space' })])
    const mine = ours as Analytics
    const at = mine.x.findIndex((g) => g.id === a.id)
    const column = (p: string) => mine.values[mine.split.findIndex((s) => s.id === p)]![at]
    expect([column('4'), column('1'), column('0')]).toEqual([2, 1, 0])
    expect(mine.x.some((g) => g.id === hidden.id)).toBe(true)
    const theirs = others as Analytics
    expect(theirs.x.some((g) => g.id === hidden.id)).toBe(false)
    expect(theirs.values[0]![theirs.x.findIndex((g) => g.id === a.id)]).toBe(3)
  })

  it('[S59] a person\'s profile lists the tasks assigned to them that the viewer reads', async () => {
    const [s, hidden] = await Promise.all([bare(employee()), bare(employee(), { private: true })])
    const tag = newKey()
    const [theirs, secret] = await Promise.all([
      task(employee(), { space: s.id, title: `For the colleague ${tag}`, assignees: [COLLEAGUE] }),
      task(employee(), { space: hidden.id, title: `Private for the colleague ${tag}`, assignees: [COLLEAGUE] }),
    ])
    const seen = ((await member().action('findTasks', { mine: 'assigned', person: COLLEAGUE, title: tag })) as { tasks: KeyedTask[] }).tasks.map((x) => x.task.id)
    expect(seen).toContain(theirs.id)
    expect(seen).not.toContain(secret.id)
  })

  it('[S60] what a person opened last is theirs alone, one entry per task or space', async () => {
    const s = await bare(employee())
    const at = new Date().toISOString()
    await employee().collection('recents').insert({ person: EMPLOYEE, kind: 'space', target: s.id, at })
    const [twice, theirs, mine] = await Promise.all([
      failure(employee().collection('recents').insert({ person: EMPLOYEE, kind: 'space', target: s.id, at })),
      colleague().collection('recents').list({ where: { target: s.id } }),
      employee().collection('recents').list({ where: { target: s.id } }),
    ])
    expect(twice).toMatchObject({ code: 'conflict' })
    expect(theirs.length).toBe(0)
    expect(mine.length).toBe(1)
  })

  const typeIn = async (s: Made, name: string, icon?: string) => (await employee().action('addTaskType', { space: s.id, name, ...(icon ? { icon } : {}) })) as unknown as TaskType
  const fieldOf = async (type: TaskType, input: Record<string, unknown>) => (await employee().action('addTaskField', { taskType: type.id, ...input })) as unknown as TaskField
  const severityOf = (type: TaskType) => fieldOf(type, { name: 'Severity', kind: 'select', options: ['Low', 'High'] })

  it('[S61] admins add work item types with custom properties; a select keeps the ids of its options when changed', async () => {
    const s = await bare(employee())
    const [refused, bug, idea] = await Promise.all([failure(colleague().action('addTaskType', { space: s.id, name: 'Nope' })), typeIn(s, 'Bug', 'code'), typeIn(s, 'Idea')])
    expect(refused).toMatchObject({ code: 'forbidden' })
    const [severity, points, extra] = await Promise.all([severityOf(bug), fieldOf(bug, { name: 'Points', kind: 'number' }), fieldOf(idea, { name: 'Extra', kind: 'checkbox' })])
    const high = severity.options!.find((o) => o.label === 'High')!.id
    const [changed, options, retyped] = await Promise.all([
      employee().action('updateTaskField', { id: severity.id, name: 'Priority level', options: [...severity.options!, { label: 'Critical' }] }),
      failure(employee().action('updateTaskField', { id: points.id, options: ['x'] })),
      employee().action('updateTaskType', { id: idea.id, name: 'Feature', icon: 'sparkles' }),
    ])
    const renamed = changed as unknown as TaskField
    expect([renamed.name, renamed.options!.find((o) => o.label === 'High')!.id, renamed.options!.length]).toEqual(['Priority level', high, 3])
    expect(options).toMatchObject({ status: 400 })
    expect((retyped as unknown as TaskType).name).toBe('Feature')
    await employee().action('removeTaskField', { id: extra.id })
    expect(await employee().collection('taskFields').get(extra.id)).toBeNull()
  })

  it('[S61] the values of custom properties are checked and kept per type', async () => {
    const s = await bare(employee())
    const [bug, idea] = await Promise.all([typeIn(s, 'Bug'), typeIn(s, 'Idea')])
    const [severity, points, link, impact] = await Promise.all([severityOf(bug), fieldOf(bug, { name: 'Points', kind: 'number' }), fieldOf(bug, { name: 'Report', kind: 'url' }), fieldOf(idea, { name: 'Impact', kind: 'text' })])
    const high = severity.options!.find((o) => o.label === 'High')!.id
    const [made, wrongOption, wrongType, untyped] = await Promise.all([
      task(employee(), { space: s.id, title: 'Crash on save', type: bug.id, values: { [severity.id]: high, [points.id]: '3' } }),
      failure(employee().action('createTask', { space: s.id, title: 'Bad', type: bug.id, values: { [severity.id]: 'nope' } })),
      failure(employee().action('createTask', { space: s.id, title: 'Bad', type: bug.id, values: { [impact.id]: 'x' } })),
      failure(employee().action('createTask', { space: s.id, title: 'Bad', values: { [points.id]: '1' } })),
    ])
    expect(made.task).toMatchObject({ type: bug.id, values: { [severity.id]: high, [points.id]: '3' } })
    expect(wrongOption).toMatchObject({ status: 400 })
    expect(wrongType).toMatchObject({ status: 400 })
    expect(untyped).toMatchObject({ status: 400 })
    const [badUrl] = await Promise.all([
      failure(employee().action('updateTask', { id: made.id, values: { [link.id]: 'ftp://x' } })),
      employee().action('updateTask', { id: made.id, values: { [link.id]: 'https://example.com/r/1', [severity.id]: null } }),
    ])
    expect(badUrl).toMatchObject({ status: 400 })
    expect(((await employee().collection('tasks').get(made.id)) as unknown as Task).values).toEqual({ [points.id]: '3', [link.id]: 'https://example.com/r/1' })
  })

  it('[S61] a copy keeps the type and its values, and the list filters by type', async () => {
    const s = await bare(employee())
    const bug = await typeIn(s, 'Bug')
    const points = await fieldOf(bug, { name: 'Points', kind: 'number' })
    const made = await task(employee(), { space: s.id, title: 'Crash on save', type: bug.id, values: { [points.id]: '3' } })
    const copy = (await employee().action('copyTask', { id: made.id })) as { task: Task }
    expect(copy.task).toMatchObject({ type: bug.id, values: { [points.id]: '3' } })
    expect(((await employee().action('listTasks', { space: s.id, type: bug.id, group: 'all' })) as TaskList).tasks.map((x) => x.task.id).sort()).toEqual([made.id, copy.task.id].sort())
  })

  it('[S61] a task of another type loses its values, and a type in use is not removed', async () => {
    const s = await bare(employee())
    const [bug, idea] = await Promise.all([typeIn(s, 'Bug'), typeIn(s, 'Idea')])
    const severity = await severityOf(bug)
    const high = severity.options!.find((o) => o.label === 'High')!.id
    const made = await task(employee(), { space: s.id, title: 'Crash on save', type: bug.id, values: { [severity.id]: high } })
    expect(await failure(employee().action('removeTaskType', { id: bug.id }))).toMatchObject({ code: 'conflict' })
    await employee().action('updateTask', { id: made.id, type: idea.id })
    const [record] = await Promise.all([employee().collection('tasks').get(made.id), employee().action('removeTaskType', { id: bug.id })])
    const moved = record as unknown as Task
    expect([moved.type, moved.values ?? null]).toEqual([idea.id, null])
    const [type, field] = await Promise.all([employee().collection('taskTypes').get(bug.id), employee().collection('taskFields').get(severity.id)])
    expect(type).toBeNull()
    expect(field).toBeNull()
  })

  it('[S62] admins keep task templates with a type and its property values, checked like a task', async () => {
    const s = await bare(employee())
    const [bug, refused] = await Promise.all([typeIn(s, 'Bug'), failure(colleague().action('saveTemplate', { space: s.id, name: 'Mine' }))])
    expect(refused).toMatchObject({ code: 'forbidden' })
    const severity = await severityOf(bug)
    const high = severity.options!.find((o) => o.label === 'High')!.id
    const [loose, wrong, saved] = await Promise.all([
      failure(employee().action('saveTemplate', { space: s.id, name: 'Loose', values: { [severity.id]: high } })),
      failure(employee().action('saveTemplate', { space: s.id, name: 'Wrong', type: bug.id, values: { [severity.id]: 'nope' } })),
      employee().action('saveTemplate', { space: s.id, name: 'Bug report', title: 'Bug: ', type: bug.id, priority: 3, assignees: [COLLEAGUE], values: { [severity.id]: high } }),
    ])
    expect(loose).toMatchObject({ status: 400 })
    expect(wrong).toMatchObject({ status: 400 })
    const made = saved as unknown as TaskTemplate
    expect(made).toMatchObject({ name: 'Bug report', title: 'Bug: ', type: bug.id, priority: 3, assignees: [COLLEAGUE], values: { [severity.id]: high } })
    const [resaved, seen] = await Promise.all([employee().action('saveTemplate', { space: s.id, id: made.id, name: 'Crash report', type: bug.id }), colleague().collection('taskTemplates').list({ where: { space: s.id } })])
    const changed = resaved as unknown as TaskTemplate
    expect([changed.name, changed.title ?? null, changed.values ?? null]).toEqual(['Crash report', null, null])
    expect(seen.length).toBe(1)
    await employee().action('removeTemplate', { id: made.id })
    expect(await employee().collection('taskTemplates').get(made.id)).toBeNull()
  })

  it('[S63] only done or cancelled tasks are archived, and a task is deleted with its comments and relations by who made it or an admin', async () => {
    const [open, parent] = await Promise.all([task(employee(), { space: home.id, title: 'Still open' }), task(employee(), { space: home.id, title: 'Parent' })])
    const [archive, child, , , refused] = await Promise.all([
      failure(employee().action('archiveTask', { id: open.id, archived: true })),
      task(employee(), { space: home.id, title: 'Child', parent: parent.id }),
      employee().action('addComment', { task: parent.id, text: 'A note' }),
      employee().action('relate', { task: parent.id, other: open.id, kind: 'blocks' }),
      failure(colleague().action('deleteTask', { id: parent.id })),
    ])
    expect(archive).toMatchObject({ code: 'conflict' })
    expect(refused).toMatchObject({ code: 'forbidden' })
    await employee().action('deleteTask', { id: parent.id })
    const [gone, comments, relations, orphan] = await Promise.all([
      employee().collection('tasks').get(parent.id),
      employee().collection('comments').list({ where: { task: parent.id } }),
      employee().collection('relations').list({ where: { other: open.id } }),
      employee().collection('tasks').get(child.id),
    ])
    expect(gone).toBeNull()
    expect(comments.length).toBe(0)
    expect(relations.length).toBe(0)
    expect((orphan as unknown as Task).parent ?? null).toBeNull()
  })

  it('[S64] filters take several values, created by and date ranges; order flips on request; lists count subtasks, files and links; empty stages hide on request', async () => {
    const s = await bare(employee())
    const [stages, a, b] = await Promise.all([
      stagesOf(employee(), s.id),
      task(employee(), { space: s.id, title: 'Alpha', priority: 4, start: '2027-03-01' }),
      task(employee(), { space: s.id, title: 'Beta', priority: 1, start: '2027-03-10' }),
    ])
    const progress = stageNamed({ stages }, 'In progress')
    const [c] = await Promise.all([
      task(colleague(), { space: s.id, title: 'Gamma', priority: 2, stage: progress.id }),
      task(employee(), { space: s.id, title: 'Child', parent: a.id }),
      employee().action('addLink', { task: a.id, url: 'https://example.com/spec' }),
    ])
    const titles = async (input: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, group: 'all', ...input })) as TaskList).tasks.map((x) => x.task.title)
    const [several, byAuthor, byState, byStage, byStart, flipped, wrong, topLevel, board] = await Promise.all([
      titles({ priority: [4, 1] }),
      titles({ author: COLLEAGUE }),
      titles({ state: ['started'] }),
      titles({ stage: [progress.id, stageNamed({ stages }, 'Done').id] }),
      titles({ startFrom: '2027-03-05', startBy: '2027-03-31' }),
      titles({ orderBy: 'priority', direction: 'asc', topLevel: true }),
      failure(employee().action('listTasks', { space: s.id, priority: [9] })),
      employee().action('listTasks', { space: s.id, group: 'all', topLevel: true }),
      employee().action('board', { space: s.id, empty: false }),
    ])
    expect(several.sort()).toEqual(['Alpha', 'Beta'])
    expect(byAuthor).toEqual(['Gamma'])
    expect(byState).toEqual(['Gamma'])
    expect(byStage).toEqual(['Gamma'])
    expect(byStart).toEqual(['Beta'])
    expect(flipped).toEqual(['Beta', 'Gamma', 'Alpha'])
    expect(wrong).toMatchObject({ status: 400 })
    const counted = (topLevel as TaskList).tasks.find((x) => x.task.id === a.id)!
    expect(counted.counts).toEqual({ subtasks: 1, attachments: 0, links: 1 })
    expect((board as Board).columns.map((col) => col.name)).toEqual(['To do', 'In progress'])
    expect(c.id).toBeTruthy()
    expect(b.id).toBeTruthy()
  })

  it('[S100] an existing task gets, changes and loses its parent: a top-level task of its space, never itself, and not when it has subtasks', async () => {
    const [other, parent, next, loose, grand] = await Promise.all([
      bare(employee()),
      task(employee(), { space: home.id, title: 'Parent' }),
      task(employee(), { space: home.id, title: 'Next parent' }),
      task(employee(), { space: home.id, title: 'Loose' }),
      task(employee(), { space: home.id, title: 'Grandchild' }),
    ])
    const parentOf = async (id: string) => ((await employee().collection('tasks').get(id)) as unknown as Task).parent ?? null
    const [elsewhere] = await Promise.all([task(employee(), { space: other.id, title: 'Elsewhere' }), employee().action('updateTask', { id: loose.id, parent: parent.id })])
    const [first, detail] = await Promise.all([parentOf(loose.id), employee().action('taskDetail', { id: parent.id })])
    expect(first).toBe(parent.id)
    expect((detail as TaskDetail).subtasks.map((x) => x.id)).toEqual([loose.id])
    await employee().action('updateTask', { id: loose.id, parent: next.id })
    const [second, self, foreign, nested, busy] = await Promise.all([
      parentOf(loose.id),
      failure(employee().action('updateTask', { id: loose.id, parent: loose.id })),
      failure(employee().action('updateTask', { id: loose.id, parent: elsewhere.id })),
      failure(employee().action('updateTask', { id: grand.id, parent: loose.id })),
      failure(employee().action('updateTask', { id: next.id, parent: parent.id })),
    ])
    expect(second).toBe(next.id)
    expect(self).toMatchObject({ code: 'invalid' })
    expect(foreign).toMatchObject({ code: 'invalid' })
    expect(nested).toMatchObject({ code: 'conflict' })
    expect(busy).toMatchObject({ code: 'conflict' })
    await employee().action('updateTask', { id: loose.id, clear: ['parent'] })
    const [none, activity] = await Promise.all([parentOf(loose.id), employee().action('taskActivity', { id: loose.id })])
    expect(none).toBeNull()
    expect((activity as { entries: Activity[] }).entries.filter((e) => e.field === 'parent').map((e) => [e.from, e.to])).toEqual([[null, 'Parent'], ['Parent', 'Next parent'], ['Next parent', null]])
  })

  it('[S53] people react to tasks and comments', async () => {
    const t = await task(employee(), { space: home.id, title: 'Ship, "fast"' })
    const [comment] = await Promise.all([
      employee().action('addComment', { task: t.id, text: 'Looks good' }),
      employee().action('react', { task: t.id, emoji: '👍' }),
      colleague().action('react', { task: t.id, emoji: '👍' }),
    ])
    const said = comment as { id: string }
    await colleague().action('react', { task: t.id, comment: said.id, emoji: '🎉' })
    const sums = async () => ((await employee().action('taskDetail', { id: t.id })) as TaskDetail).reactions.map((r) => [r.comment, r.emoji, r.count, r.mine])
    expect(await sums()).toEqual([[null, '👍', 2, true], [said.id, '🎉', 1, false]])
    await employee().action('react', { task: t.id, emoji: '👍' })
    expect(await sums()).toEqual([[null, '👍', 1, false], [said.id, '🎉', 1, false]])
  })

  it('[S53] tasks are copied, and earlier descriptions come back', async () => {
    const t = await task(employee(), { space: home.id, title: 'Ship, "fast"', description: 'First', priority: 3, assignees: [COLLEAGUE] })
    const copy = (await employee().action('copyTask', { id: t.id })) as { id: string; key: string; task: Task }
    expect(copy.task).toMatchObject({ title: 'Ship, "fast"', priority: 3, assignees: [COLLEAGUE], description: 'First', stage: t.task.stage })
    expect(copy.key).not.toBe(t.key)
    await employee().action('updateTask', { id: t.id, description: 'Second' })
    const versions = ((await employee().action('descriptionHistory', { id: t.id })) as { versions: Array<{ text: string | null }> }).versions.map((v) => v.text)
    expect(versions).toEqual(['Second', 'First'])
  })

  it('[S53] tasks export as CSV or JSON', async () => {
    const s = await bare(employee())
    const [t, twin] = await Promise.all([
      task(employee(), { space: s.id, title: 'Ship, "fast"', description: 'First', priority: 3, assignees: [COLLEAGUE] }),
      task(employee(), { space: s.id, title: 'Ship, "fast"', description: 'First', priority: 3, assignees: [COLLEAGUE] }),
    ])
    const [asCsv, asJson] = await Promise.all([employee().action('exportTasks', { space: s.id, format: 'csv' }), employee().action('exportTasks', { space: s.id, format: 'json' })])
    const csv = asCsv as { name: string; content: string; count: number }
    expect(csv.count).toBe(2)
    expect(csv.name).toMatch(new RegExp(`^${s.key}-\\d{4}-\\d{2}-\\d{2}\\.csv$`))
    expect(csv.content.split('\r\n')[0]).toBe('key,title,stage,state,priority,assignees,labels,estimate,cycle,modules,start,due,created,closed,description')
    expect(csv.content).toContain(`${t.key},"Ship, ""fast""",To do,todo,high,${TEST_PEOPLE.colleague.name}`)
    const json = JSON.parse((asJson as { content: string }).content) as Array<{ key: string }>
    expect(json.map((r) => r.key).sort()).toEqual([t.key, twin.key].sort())
  })
})

describe('comments and subscribers', () => {
  let home: Made
  beforeAll(async () => {
    home = await bare(employee())
  })

  it('[S21] a comment tells the subscribers and the people mentioned, who become subscribers', async () => {
    const t = await task(employee(), { space: home.id, title: 'Discuss' })
    await colleague().action('addComment', { task: t.id, text: `What do you think, @[Member](person:${MEMBER})?` })
    const [told, mentioned, author, record, detail] = await Promise.all([
      notices(employee(), 'New comment on a task', t.id),
      notices(member(), 'You were mentioned in a comment', t.id),
      notices(colleague(), 'New comment on a task', t.id),
      employee().collection('tasks').get(t.id),
      employee().action('taskDetail', { id: t.id }),
    ])
    expect(told).toBe(1)
    expect(mentioned).toBe(1)
    expect(author).toBe(0)
    expect(record?.subscribers).toEqual([EMPLOYEE, COLLEAGUE, MEMBER])
    expect((detail as TaskDetail).comments.map((c) => [c.author, c.mentions])).toEqual([[COLLEAGUE, [MEMBER]]])
  })

  it('[S22] someone who unsubscribes is no longer told, and can subscribe again', async () => {
    const t = await task(employee(), { space: home.id, title: 'Quiet' })
    await employee().action('subscribe', { id: t.id, on: false })
    await colleague().action('addComment', { task: t.id, text: 'Anyone?' })
    const [told, mentioned, record] = await Promise.all([
      notices(employee(), 'New comment on a task', t.id),
      notices(member(), 'You were mentioned in a comment', t.id),
      colleague().collection('tasks').get(t.id),
    ])
    expect(told).toBe(0)
    expect(mentioned).toBe(0)
    expect(record?.subscribers).toEqual([COLLEAGUE])
    await employee().action('subscribe', { id: t.id, on: true })
    await colleague().action('addComment', { task: t.id, text: 'Again' })
    expect(await notices(employee(), 'New comment on a task', t.id)).toBe(1)
  })

  it('[S23] only the author changes a comment; the author and admins of the space delete it', async () => {
    const t = await task(employee(), { space: home.id, title: 'Talk' })
    const [first, second] = await Promise.all([colleague().action('addComment', { task: t.id, text: 'First' }), colleague().action('addComment', { task: t.id, text: 'Second' })])
    const mine = first as { id: string }
    const own = second as { id: string }
    const [byMember, byAdmin, deleteByMember] = await Promise.all([
      failure(member().action('editComment', { id: mine.id, text: 'Hijacked' })),
      failure(employee().action('editComment', { id: mine.id, text: 'Hijacked' })),
      failure(member().action('deleteComment', { id: mine.id })),
    ])
    expect(byMember).toMatchObject({ code: 'forbidden' })
    expect(byAdmin).toMatchObject({ code: 'forbidden' })
    expect(deleteByMember).toMatchObject({ code: 'forbidden' })
    expect(await colleague().action('editComment', { id: mine.id, text: 'First, edited' })).toMatchObject({ text: 'First, edited', edited: true })
    const [byAdminDeleted, byAuthorDeleted] = await Promise.all([employee().action('deleteComment', { id: mine.id }), colleague().action('deleteComment', { id: own.id })])
    expect(byAdminDeleted).toEqual({ deleted: true })
    expect(byAuthorDeleted).toEqual({ deleted: true })
  })

  it('[S24] a file is attached to a task and removed again', async () => {
    const [t, file] = await Promise.all([task(employee(), { space: home.id, title: 'With a file' }), employee().files.upload(new Blob(['hello']), { collection: 'attachments', field: 'file', name: 'notes.txt' })])
    expect(await employee().action('attachFile', { task: t.id, files: [file] })).toEqual({ attached: 1 })
    const attached = ((await employee().action('taskDetail', { id: t.id })) as TaskDetail).attachments
    expect(attached.map((a) => a.file?.name)).toEqual(['notes.txt'])
    const [empty, removed] = await Promise.all([failure(employee().action('attachFile', { task: t.id, files: [] })), employee().action('removeAttachment', { id: attached[0]!.id })])
    expect(empty).toMatchObject({ code: 'invalid' })
    expect(removed).toEqual({ removed: true })
    expect(((await employee().action('taskDetail', { id: t.id })) as TaskDetail).attachments).toEqual([])
  })

  it('[S26] label names are unique, and a deleted label is off its tasks', async () => {
    const name = `dup-${newKey()}`
    const other = `race-${newKey()}`
    const [first, both] = await Promise.all([
      employee().collection('labels').insert({ name }),
      Promise.allSettled([employee().collection('labels').insert({ name: other }), colleague().collection('labels').insert({ name: other })]),
    ])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const [twice, t] = await Promise.all([failure(colleague().collection('labels').insert({ name })), task(employee(), { space: home.id, title: 'Labelled', labels: [first.id] })])
    expect(twice).toMatchObject({ code: 'conflict' })
    await colleague().collection('labels').delete(first.id)
    expect((await employee().collection('tasks').get(t.id))?.labels).toEqual([])
  })

  it('[S28][S154] each person keeps their own last filters per view, which nobody else sees', async () => {
    const view = `space:${newKey()}`
    const filters = { group: 'active', stage: '', assignee: EMPLOYEE, priority: '3', label: '', sort: null }
    const saved = await employee().collection('views').insert({ person: EMPLOYEE, view, filters })
    const [twice] = await Promise.all([failure(employee().collection('views').insert({ person: EMPLOYEE, view, filters })), colleague().collection('views').insert({ person: COLLEAGUE, view, filters: { ...filters, group: 'board' } })])
    expect(twice).toMatchObject({ code: 'conflict' })
    const [mine, theirs, change] = await Promise.all([
      employee().collection('views').list({ where: { view } }),
      colleague().collection('views').get(saved.id),
      failure(colleague().collection('views').update(saved.id, { filters: {} })),
    ])
    expect(mine.map((v) => v.filters)).toEqual([filters])
    expect(theirs).toBeNull()
    expect(change).toMatchObject({ code: expect.stringMatching(/not_found|forbidden/) })
  })

  it('[S25] what an agent creates for a person is marked as made through an agent', async () => {
    const viaAgent = createTestClient(app, { as: 'employee', agent: 'agent' })
    const t = (await viaAgent.action('createTask', { space: home.id, title: 'From the assistant' })) as Made & { task: Task }
    const [record, comment] = await Promise.all([employee().collection('tasks').get(t.id), viaAgent.action('addComment', { task: t.id, text: 'Done by the assistant' })])
    expect(record).toMatchObject({ viaAgent: true, createdBy: EMPLOYEE })
    expect(await employee().collection('comments').get((comment as { id: string }).id)).toMatchObject({ viaAgent: true, author: EMPLOYEE })
  })
})

describe('estimates', () => {
  it('[S48] estimate rows and list pages include the same IDs, including unestimated tasks', async () => {
    const s = await bare(employee())
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2'] })
    const points = await pointsOf(s.id)
    const [a, b, free] = await Promise.all([
      task(employee(), { space: s.id, title: 'A', estimate: points['1'] }),
      task(employee(), { space: s.id, title: 'B', estimate: points['1'] }),
      task(employee(), { space: s.id, title: 'Free' }),
      task(employee(), { space: s.id, title: 'Other', estimate: points['2'] }),
    ])
    const query = { space: s.id, stage: a.task.stage, priority: 0 }
    const board = await employee().action('board', { ...query, sub: 'estimate' }) as Board
    const lane = board.lanes?.find((l) => l.id === points['1'])
    const page = async (estimate: string, offset: number) => (await employee().action('listTasks', { ...query, estimate, offset, limit: 1 }) as TaskList).tasks.map((t) => t.task.id)
    const ids = [...await page(points['1']!, 0), ...await page(points['1']!, 1)].sort()
    expect(ids).toEqual([a.id, b.id].sort())
    expect(ids).toEqual(lane?.columns.flatMap((c) => c.tasks.map((t) => t.task.id)).sort())
    expect(await page(NONE, 0)).toEqual([free.id])
  })

  const values = async (s: Made) => ((await employee().collection('estimates').list({ where: { space: s.id }, orderBy: { field: 'position', direction: 'asc' } })) as unknown as Estimate[]).map((e) => [e.name, e.points ?? null])
  const estimateOf = async (id: string) => ((await employee().collection('tasks').get(id)) as unknown as Task).estimate ?? null

  it('[S35] an admin of a space sizes its tasks in points; a value taken out leaves the tasks that had it', async () => {
    const s = await bare(employee())
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['8', '1', '3', '2', '5', '13'] })
    const [ordered, points] = await Promise.all([values(s), pointsOf(s.id)])
    expect(ordered).toEqual([['1', 1], ['2', 2], ['3', 3], ['5', 5], ['8', 8], ['13', 13]])
    const [big, small] = await Promise.all([task(employee(), { space: s.id, title: 'Big', estimate: points['13'] }), task(employee(), { space: s.id, title: 'Small' })])
    await employee().action('updateTask', { id: small.id, estimate: points['2'] })
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2', '3', '5', '8'] })
    const [bigNow, smallNow, after] = await Promise.all([estimateOf(big.id), estimateOf(small.id), pointsOf(s.id)])
    expect(bigNow).toBeNull()
    expect(smallNow).toBe(after['2'])
  })

  it('[S35] the size of a task is emptied on request', async () => {
    const s = await bare(employee())
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2'] })
    const small = await task(employee(), { space: s.id, title: 'Small', estimate: (await pointsOf(s.id))['2'] })
    await employee().action('updateTask', { id: small.id, clear: ['estimate'] })
    expect(await estimateOf(small.id)).toBeNull()
  })

  it('[S35] an admin switches the estimates of a space to categories and turns them off, and the values stay', async () => {
    const s = await bare(employee())
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2', '3'] })
    await employee().action('setEstimates', { space: s.id, kind: 'categories', values: ['S', 'M', 'L'] })
    expect(await values(s)).toEqual([['S', null], ['M', null], ['L', null]])
    await employee().action('setEstimates', { space: s.id })
    const [record, kept] = await Promise.all([employee().collection('spaces').get(s.id), values(s)])
    expect((record as unknown as { estimates?: string | null }).estimates ?? null).toBeNull()
    expect(kept).toHaveLength(3)
  })

  it('[S36] only admins of a space set its estimates, and a task takes only a value of its own space while estimates are on', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(employee())])
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    const [refused, wrong] = await Promise.all([
      failure(colleague().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2'] })),
      failure(employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', 'two'] })),
      employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2'] }),
      employee().action('setEstimates', { space: other.id, kind: 'points', values: ['1', '2'] }),
    ])
    expect(refused).toMatchObject({ status: 403 })
    expect(wrong).toMatchObject({ status: 400 })
    const [foreignList, t, t2] = await Promise.all([
      employee().collection('estimates').list({ where: { space: other.id } }),
      task(employee(), { space: s.id, title: 'Sized elsewhere' }),
      task(employee(), { space: other.id, title: 'Estimates off' }),
    ])
    const foreign = (foreignList as unknown as Estimate[])[0]!.id
    expect(await failure(employee().action('updateTask', { id: t.id, estimate: foreign }))).toMatchObject({ status: 400 })
    await employee().action('setEstimates', { space: other.id })
    expect(await failure(employee().action('updateTask', { id: t2.id, estimate: foreign }))).toMatchObject({ status: 400 })
  })
})

describe('cycles', () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
  const planned = () => bare(employee())
  const cycle = async (s: Made, name: string, start?: number, end?: number) =>
    (await employee().action('createCycle', { space: s.id, name, ...(start !== undefined && end !== undefined ? { start: day(start), end: day(end) } : {}) })) as unknown as Cycle
  const statuses = async (s: Made) => Object.fromEntries(((await employee().action('listCycles', { space: s.id })) as CycleList).cycles.map((c) => [c.cycle.name, c.status]))
  const cycleOfTask = async (id: string) => ((await employee().collection('tasks').get(id)) as unknown as Task).cycle ?? null

  it('[S37] a space that plans in cycles has drafts, upcoming and active cycles, by their dates', async () => {
    const s = await planned()
    await Promise.all([cycle(s, 'Someday'), cycle(s, 'Now', -3, 10), cycle(s, 'Next', 11, 24)])
    expect(await statuses(s)).toEqual({ Someday: 'draft', Now: 'active', Next: 'upcoming' })
  })

  it('[S37] a draft cycle given dates is upcoming, and a draft again without them', async () => {
    const s = await planned()
    const later = await cycle(s, 'Later')
    await employee().action('updateCycle', { id: later.id, start: day(25), end: day(38) })
    expect((await statuses(s)).Later).toBe('upcoming')
    await employee().action('updateCycle', { id: later.id, clear: ['dates'] })
    expect((await statuses(s)).Later).toBe('draft')
  })

  it('[S38] a new space plans in cycles until an admin turns them off', async () => {
    const s = await bare(employee())
    expect(await employee().collection('spaces').get(s.id)).toMatchObject({ cycles: true, modules: true })
    await employee().action('updateSpace', { id: s.id, cycles: false })
    expect(await failure(employee().action('createCycle', { space: s.id, name: 'Off' }))).toMatchObject({ status: 409 })
  })

  it('[S38] cycles need both dates or none, end today or later and never overlap', async () => {
    const s = await planned()
    const [half, past, backwards] = await Promise.all([
      failure(employee().action('createCycle', { space: s.id, name: 'Half', start: day(1) })),
      failure(employee().action('createCycle', { space: s.id, name: 'Past', start: day(-20), end: day(-10) })),
      failure(employee().action('createCycle', { space: s.id, name: 'Backwards', start: day(5), end: day(1) })),
      cycle(s, 'First', 0, 13),
    ])
    expect(half).toMatchObject({ status: 400 })
    expect(past).toMatchObject({ status: 400 })
    expect(backwards).toMatchObject({ status: 400 })
    const [overlap, second] = await Promise.all([failure(employee().action('createCycle', { space: s.id, name: 'Overlap', start: day(13), end: day(20) })), cycle(s, 'Second', 14, 27)])
    expect(overlap).toMatchObject({ status: 409 })
    expect(await failure(employee().action('updateCycle', { id: second.id, start: day(10) }))).toMatchObject({ status: 409 })
  })

  it('[S39] a task is in one cycle of its space at a time, and leaves it when the cycle is deleted', async () => {
    const s = await planned()
    const [now, next] = await Promise.all([cycle(s, 'Now', 0, 13), cycle(s, 'Next', 14, 27)])
    const t = await task(employee(), { space: s.id, title: 'Planned', cycle: now.id })
    expect(t.task.cycle).toBe(now.id)
    const moved = (await employee().action('updateTask', { id: t.id, cycle: next.id })) as unknown as Task
    expect(moved.cycle).toBe(next.id)
    expect(((await employee().action('listTasks', { space: s.id, cycle: next.id })) as TaskList).tasks.map((x) => x.task.id)).toEqual([t.id])
    await employee().action('deleteCycle', { id: next.id })
    expect(await cycleOfTask(t.id)).toBeNull()
  })

  it('[S39] a task leaves its cycle when it moves to another space, and is taken out of one on request', async () => {
    const [s, elsewhere] = await Promise.all([planned(), bare(employee())])
    const now = await cycle(s, 'Now', 0, 13)
    const [t, unplanned] = await Promise.all([task(employee(), { space: s.id, title: 'Planned', cycle: now.id }), task(employee(), { space: s.id, title: 'Unplanned', cycle: now.id })])
    const [, cleared] = await Promise.all([employee().action('moveToSpace', { id: t.id, space: elsewhere.id }), employee().action('updateTask', { id: unplanned.id, clear: ['cycle'] })])
    expect(await cycleOfTask(t.id)).toBeNull()
    expect((cleared as unknown as Task).cycle ?? null).toBeNull()
  })

  it('[S40] a task takes no cycle of another space and no completed cycle', async () => {
    const [s, other] = await Promise.all([planned(), planned()])
    const [foreign, done] = await Promise.all([cycle(other, 'Theirs', 0, 13), cycle(s, 'Done', 0, 13)])
    const [, t] = await Promise.all([employee().action('completeCycle', { id: done.id }), task(employee(), { space: s.id, title: 'Homeless' })])
    const [elsewhere, completed, late] = await Promise.all([
      failure(employee().action('updateTask', { id: t.id, cycle: foreign.id })),
      failure(employee().action('updateTask', { id: t.id, cycle: done.id })),
      failure(employee().action('createTask', { space: s.id, title: 'Late', cycle: done.id })),
    ])
    expect(elsewhere).toMatchObject({ status: 400 })
    expect(completed).toMatchObject({ status: 409 })
    expect(late).toMatchObject({ status: 409 })
  })

  it('[S41] the active cycle completes early and hands its unfinished tasks once to the next', async () => {
    const s = await planned()
    const [stages, now, next] = await Promise.all([stagesOf(employee(), s.id), cycle(s, 'Now', -5, 8), cycle(s, 'Next', 9, 22)])
    const [open, done] = await Promise.all([
      task(employee(), { space: s.id, title: 'Open', cycle: now.id }),
      task(employee(), { space: s.id, title: 'Done', cycle: now.id, stage: stageNamed({ stages }, 'Done').id }),
    ])
    await employee().action('completeCycle', { id: now.id })
    const [record, listed, left] = await Promise.all([employee().collection('cycles').get(now.id), statuses(s), employee().collection('tasks').get(open.id)])
    const completed = record as unknown as Cycle
    expect(completed.end).toBe(completed.completedAt!.slice(0, 10))
    expect(listed).toMatchObject({ Now: 'completed', Next: 'upcoming' })
    expect(left).toMatchObject({ cycle: now.id, state: 'todo' })
    expect(await employee().action('transferCycle', { from: now.id, to: next.id })).toEqual({ moved: 1, left: 0 })
    const [handed, kept] = await Promise.all([cycleOfTask(open.id), cycleOfTask(done.id)])
    expect(handed).toBe(next.id)
    expect(kept).toBe(now.id)
  })

  it('[S41] the next cycle starts early once the active one completed, and completed cycles are archived', async () => {
    const s = await planned()
    const [now, next] = await Promise.all([cycle(s, 'Now', -5, 8), cycle(s, 'Next', 9, 22)])
    await employee().action('completeCycle', { id: now.id })
    const [record] = await Promise.all([employee().collection('cycles').get(now.id), employee().action('startCycle', { id: next.id })])
    const completed = record as unknown as Cycle
    const [started, listed] = await Promise.all([employee().collection('cycles').get(next.id), statuses(s)])
    expect(started).toMatchObject({ start: completed.end })
    expect(listed.Next).toBe('active')
    await employee().action('archiveCycle', { id: now.id, archived: true })
    expect(await statuses(s)).toEqual({ Next: 'active' })
  })

  it('[S42] only the next upcoming cycle starts early and only while none is active; completed cycles are not edited, deleted or transferred twice', async () => {
    const s = await planned()
    const [, now, next, after, target] = await Promise.all([
      employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' }),
      cycle(s, 'Now', 0, 6),
      cycle(s, 'Next', 7, 13),
      cycle(s, 'After', 14, 20),
      cycle(s, 'Target'),
    ])
    const [start, archive, remove] = await Promise.all([
      failure(employee().action('startCycle', { id: next.id })),
      failure(employee().action('archiveCycle', { id: now.id, archived: true })),
      failure(colleague().action('deleteCycle', { id: target.id })),
      task(employee(), { space: s.id, title: 'Open', cycle: now.id }),
    ])
    expect(start).toMatchObject({ status: 409 })
    expect(archive).toMatchObject({ status: 409 })
    expect(remove).toMatchObject({ status: 403 })
    await employee().action('completeCycle', { id: now.id })
    const [skip, rename, removeDone, again] = await Promise.all([
      failure(employee().action('startCycle', { id: after.id })),
      failure(employee().action('updateCycle', { id: now.id, name: 'Renamed' })),
      failure(employee().action('deleteCycle', { id: now.id })),
      failure(employee().action('completeCycle', { id: now.id })),
    ])
    expect(skip).toMatchObject({ status: 409 })
    expect(rename).toMatchObject({ status: 409 })
    expect(removeDone).toMatchObject({ status: 409 })
    expect(again).toMatchObject({ status: 409 })
    await employee().action('transferCycle', { from: now.id, to: target.id })
    expect(await failure(employee().action('transferCycle', { from: now.id, to: next.id }))).toMatchObject({ status: 409 })
  })

  it('[S54] the workspace cycles list holds the cycles of every space the person reads, with their space, and none of private spaces they are not in', async () => {
    const [a, b, hidden] = await Promise.all([planned(), planned(), bare(employee(), { private: true })])
    const [one, two, secret] = await Promise.all([cycle(a, 'Sprint A', 0, 13), cycle(b, 'Sprint B', 0, 13), cycle(hidden, 'Secret sprint', 0, 13)])
    const [ours, others] = await Promise.all([employee().action('workspaceCycles', {}), colleague().action('workspaceCycles', {})])
    const mine = (ours as WorkspaceCycles).cycles
    expect(mine.find((c) => c.cycle.id === one.id)).toMatchObject({ status: 'active', space: { id: a.id } })
    expect(mine.find((c) => c.cycle.id === two.id)?.space.id).toBe(b.id)
    expect(mine.some((c) => c.cycle.id === secret.id)).toBe(true)
    const theirs = (others as WorkspaceCycles).cycles
    expect(theirs.some((c) => c.cycle.id === one.id)).toBe(true)
    expect(theirs.some((c) => c.cycle.id === secret.id)).toBe(false)
  })

  it('[S43] progress counts tasks and points done out of all but cancelled ones, and the burn-down shows what was left each day', async () => {
    const s = await planned()
    const [stages, , now] = await Promise.all([stagesOf(employee(), s.id), employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '3', '5'] }), cycle(s, 'Now', -2, 4)])
    const points = await pointsOf(s.id)
    await Promise.all([
      task(employee(), { space: s.id, title: 'Done', cycle: now.id, estimate: points['3'], stage: stageNamed({ stages }, 'Done').id }),
      task(employee(), { space: s.id, title: 'Open', cycle: now.id, estimate: points['5'] }),
      task(employee(), { space: s.id, title: 'Small', cycle: now.id, estimate: points['1'] }),
      task(employee(), { space: s.id, title: 'Dropped', cycle: now.id, estimate: points['5'], stage: stageNamed({ stages }, 'Cancelled').id }),
    ])
    const [list, shown] = await Promise.all([employee().action('listCycles', { space: s.id }), employee().action('cycleDetail', { id: now.id })])
    const listed = (list as CycleList).cycles[0]!
    expect(listed.progress).toEqual({ total: 3, done: 1, points: 9, donePoints: 3, byState: { done: 1, started: 0, todo: 2, backlog: 0 } })
    const detail = shown as CycleDetail
    expect(detail.progress).toEqual(listed.progress)
    expect(detail.open).toBe(2)
    expect(detail.tasks).toHaveLength(4)
    expect(detail.burndown!.days).toEqual([-2, -1, 0, 1, 2, 3, 4].map(day))
    expect(detail.burndown!.tasks).toEqual([3, 3, 2, null, null, null, null])
    expect(detail.burndown!.points).toEqual([9, 9, 6, null, null, null, null])
  })
  it('[S70] each person keeps their own favourite cycles', async () => {
    const s = await planned()
    const c = await cycle(s, 'Sprint', 0, 13)
    await employee().action('favoriteCycle', { id: c.id, on: true })
    await colleague().action('favoriteCycle', { id: c.id, on: true })
    await employee().action('favoriteCycle', { id: c.id, on: false })
    expect((await employee().collection('cycles').get(c.id))?.favorites).toEqual([COLLEAGUE])
  })
})

describe('space settings and personal pages', () => {
  it('[S90] an admin changes the key of a space, and its tasks are found by the new key only; a key is checked and unique', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(employee())])
    const key = newKey().slice(0, 6)
    const [t, refused, bad, taken] = await Promise.all([
      task(employee(), { space: s.id, title: 'Keyed' }),
      failure(colleague().action('updateSpace', { id: s.id, key })),
      failure(employee().action('updateSpace', { id: s.id, key: 'X1' })),
      failure(employee().action('updateSpace', { id: s.id, key: other.key })),
    ])
    expect(refused).toMatchObject({ code: 'forbidden' })
    expect(bad).toMatchObject({ code: 'invalid' })
    expect(taken).toMatchObject({ code: 'conflict' })
    await employee().action('updateSpace', { id: s.id, key: key.toLowerCase() })
    const [found, old] = await Promise.all([employee().action('findTask', { key: `${key}-1` }), failure(employee().action('findTask', { key: t.key }))])
    expect((found as Made).id).toBe(t.id)
    expect(old).toMatchObject({ code: 'not_found' })
  })

  it('[S91] a space has a lead and a default assignee among its members, who gets new tasks that name nobody', async () => {
    const s = await bare(employee())
    expect(await failure(employee().action('updateSpace', { id: s.id, defaultAssignee: COLLEAGUE }))).toMatchObject({ code: 'invalid' })
    await employee().action('addMembers', { space: s.id, people: [COLLEAGUE], role: 'admin' })
    const [rows] = await Promise.all([employee().collection('members').list({ where: { space: s.id, person: COLLEAGUE } }), employee().action('updateSpace', { id: s.id, lead: EMPLOYEE, defaultAssignee: COLLEAGUE })])
    expect((rows as unknown as Member[])[0]?.role).toBe('admin')
    const [record, nobodyNamed, me, nobody] = await Promise.all([
      employee().collection('spaces').get(s.id),
      task(employee(), { space: s.id, title: 'Nobody named' }),
      task(employee(), { space: s.id, title: 'Me', assignees: [EMPLOYEE] }),
      task(employee(), { space: s.id, title: 'Nobody', assignees: [] }),
    ])
    expect(record).toMatchObject({ lead: EMPLOYEE, defaultAssignee: COLLEAGUE })
    expect(nobodyNamed.task.assignees).toEqual([COLLEAGUE])
    expect(me.task.assignees).toEqual([EMPLOYEE])
    expect(nobody.task.assignees ?? []).toEqual([])
    await employee().action('updateSpace', { id: s.id, defaultAssignee: '' })
    expect((await task(employee(), { space: s.id, title: 'Plain' })).task.assignees ?? []).toEqual([])
  })

  it('[S92] new tasks start in the default stage, which cannot be removed; untouched tasks are cancelled into a cancelled stage only', async () => {
    const s = await bare(employee())
    const [stages, added] = await Promise.all([stagesOf(employee(), s.id), employee().action('addStage', { space: s.id, name: 'Won\'t fix', category: 'cancelled' })])
    const review = stageNamed({ stages }, 'In review')
    const done = stageNamed({ stages }, 'Done')
    const wontfix = added as unknown as Stage
    const [nope, closeDone] = await Promise.all([
      failure(employee().action('updateSpace', { id: s.id, defaultStage: 'nope' })),
      failure(employee().action('updateSpace', { id: s.id, closeStage: done.id })),
      employee().action('updateSpace', { id: s.id, defaultStage: review.id }),
    ])
    expect(nope).toMatchObject({ code: 'invalid' })
    expect(closeDone).toMatchObject({ code: 'invalid' })
    const [starts, chosen, remove] = await Promise.all([
      task(employee(), { space: s.id, title: 'Starts in review' }),
      task(employee(), { space: s.id, title: 'Chosen', stage: done.id }),
      failure(employee().action('removeStage', { id: review.id })),
    ])
    expect(starts.task.stage).toBe(review.id)
    expect(chosen.task.stage).toBe(done.id)
    expect(remove).toMatchObject({ code: 'conflict' })
    await employee().action('updateSpace', { id: s.id, closeStage: wontfix.id, autoClose: 4 })
    const [record, run] = await Promise.all([employee().collection('spaces').get(s.id), employee().action('runAutomation', { space: s.id })])
    expect(record).toMatchObject({ closeStage: wontfix.id, autoClose: 4 })
    expect(run).toEqual({ archived: 0, closed: 0 })
  })

  it('[S93] an admin gives a stage a colour and a description, when adding it or later', async () => {
    const s = await bare(employee())
    const [stages, color, added] = await Promise.all([
      stagesOf(employee(), s.id),
      failure(employee().action('addStage', { space: s.id, name: 'QA', category: 'started', color: 'blue' })),
      employee().action('addStage', { space: s.id, name: 'QA', category: 'started', color: '#2563eb', description: 'Checked by a tester' }),
    ])
    expect(color).toMatchObject({ code: 'invalid' })
    const qa = added as unknown as Stage
    expect([qa.color, qa.description]).toEqual(['#2563eb', 'Checked by a tester'])
    const todo = stageNamed({ stages }, 'To do')
    const [green] = await Promise.all([
      failure(employee().action('renameStage', { id: todo.id, name: 'To do', color: 'green' })),
      employee().action('renameStage', { id: todo.id, name: 'Ready', color: '#16a34a', description: '  Picked for the next days ' }),
    ])
    expect(green).toMatchObject({ code: 'invalid' })
    expect(await employee().collection('stages').get(todo.id)).toMatchObject({ name: 'Ready', color: '#16a34a', description: 'Picked for the next days' })
    await employee().action('renameStage', { id: todo.id, name: 'Ready', color: '', description: '' })
    const cleared = (await employee().collection('stages').get(todo.id)) as unknown as Stage
    expect([cleared.color ?? null, cleared.description ?? null]).toEqual([null, null])
  })

  it('[S94] a space with views turned off takes no new saved views until they are on again', async () => {
    const s = await bare(employee())
    const state = { display: { layout: 'list' } }
    await employee().action('updateSpace', { id: s.id, views: false })
    const [blocked] = await Promise.all([failure(employee().action('saveView', { space: s.id, name: 'Blocked', state })), employee().action('saveView', { name: 'Workspace view', state })])
    expect(blocked).toMatchObject({ code: 'conflict' })
    await employee().action('updateSpace', { id: s.id, views: true })
    expect(((await employee().action('saveView', { space: s.id, name: 'Allowed', state })) as unknown as SavedView).name).toBe('Allowed')
  })

  const twoSpaces = async () => {
    const [a, b] = await Promise.all([bare(employee()), bare(employee())])
    const [first] = await Promise.all([
      task(employee(), { space: a.id, title: 'A one', assignees: [EMPLOYEE] }),
      task(employee(), { space: a.id, title: 'A two', assignees: [EMPLOYEE] }),
      task(employee(), { space: b.id, title: 'B one', assignees: [EMPLOYEE] }),
    ])
    return { a, b, first }
  }

  it('[S95] your work narrows to one space', async () => {
    const { a } = await twoSpaces()
    const found = (await employee().action('findTasks', { mine: 'assigned', space: a.id, group: 'all' })) as { tasks: KeyedTask[]; total: number }
    expect(found.total).toBe(2)
    expect(found.tasks.every((x) => x.task.space === a.id)).toBe(true)
  })

  it('[S95] analytics count only the spaces named, with totals, active spaces and what was created today', async () => {
    const { a, b, first } = await twoSpaces()
    const [narrowed, summary, monthly, wrong] = await Promise.all([
      employee().action('workspaceAnalytics', { x: 'space', spaces: [a.id] }),
      employee().action('analyticsOverview', { spaces: [a.id, b.id] }),
      employee().action('analyticsTrend', { spaces: [a.id, b.id] }),
      failure(employee().action('analyticsOverview', { spaces: ['nope'] })),
    ])
    const only = narrowed as Analytics
    expect([only.x.map((g) => g.id), only.total]).toEqual([[a.id], 2])
    const overview = summary as AnalyticsOverview
    expect(overview).toMatchObject({ spaces: 2, people: 1, tasks: 3, cycles: 0, intake: 0 })
    expect(overview.active.filter((x) => [a.id, b.id].includes(x.space.id)).map((x) => [x.space.id, x.total, x.closed]).sort()).toEqual([[a.id, 2, 0], [b.id, 1, 0]].sort())
    const trend = monthly as AnalyticsTrend
    expect([trend.by, trend.x.at(-1), trend.created.at(-1), trend.resolved.at(-1)]).toEqual(['month', `${first.task.createdAt.slice(0, 7)}-01`, 3, 0])
    expect(wrong).toMatchObject({ code: 'invalid' })
  })

  it('[S150] the analytics overview counts admins and members, every request that went through intake and saved views, and lists every space read with its closed share whatever spaces are named', async () => {
    const [a, other] = await Promise.all([bare(employee()), bare(employee())])
    const [stages] = await Promise.all([
      stagesOf(employee(), a.id),
      employee().action('addMembers', { space: a.id, people: [COLLEAGUE] }),
      employee().action('updateSpace', { id: a.id, intake: true, views: true }),
    ])
    const [asked] = await Promise.all([
      colleague().action('submitRequest', { space: a.id, title: 'Please' }) as Promise<{ id: string }>,
      colleague().action('submitRequest', { space: a.id, title: 'Again' }),
      task(employee(), { space: a.id, title: 'Open' }),
      task(employee(), { space: a.id, title: 'Shipped', stage: stageNamed({ stages }, 'Done').id }),
      task(employee(), { space: a.id, title: 'Dropped', stage: stageNamed({ stages }, 'Cancelled').id }),
      employee().action('saveView', { space: a.id, name: 'Mine', state: { display: { layout: 'list' }, filters: {} } }),
    ])
    await employee().action('triageRequest', { id: asked.id, decision: 'decline' })
    const o = (await employee().action('analyticsOverview', { spaces: [a.id] })) as AnalyticsOverview
    expect(o).toMatchObject({ spaces: 1, people: 2, admins: 1, members: 1, tasks: 3, intake: 2, views: 1 })
    expect(o.active.find((x) => x.space.id === a.id)).toMatchObject({ total: 3, closed: 2 })
    expect(o.active.some((x) => x.space.id === other.id)).toBe(true)
  })

  it('[S151] created and resolved run per month for spaces and per day over a cycle; resolved are the tasks created then that are done now', async () => {
    const s = await bare(employee())
    const [record, stages] = await Promise.all([employee().collection('spaces').get(s.id), stagesOf(employee(), s.id)])
    const today = (record as unknown as Space).createdAt!.slice(0, 10)
    const day = (offset: number) => new Date(Date.parse(today) + offset * 86_400_000).toISOString().slice(0, 10)
    const [sprint, draft] = await Promise.all([
      employee().action('createCycle', { space: s.id, name: 'Sprint', start: day(-2), end: day(3) }) as Promise<Cycle>,
      employee().action('createCycle', { space: s.id, name: 'Draft' }) as Promise<Cycle>,
    ])
    await Promise.all([
      task(employee(), { space: s.id, title: 'In sprint', cycle: sprint.id }),
      task(employee(), { space: s.id, title: 'Done in sprint', cycle: sprint.id, stage: stageNamed({ stages }, 'Done').id }),
      task(employee(), { space: s.id, title: 'Outside' }),
    ])
    const [byMonth, byDay, empty] = await Promise.all([
      employee().action('analyticsTrend', { spaces: [s.id] }),
      employee().action('analyticsTrend', { cycle: sprint.id }),
      employee().action('analyticsTrend', { cycle: draft.id }),
    ])
    const month = byMonth as AnalyticsTrend
    expect([month.by, month.x, month.created, month.resolved]).toEqual(['month', [`${today.slice(0, 7)}-01`], [3], [1]])
    const daily = byDay as AnalyticsTrend
    expect(daily.by).toBe('day')
    expect(daily.x).toEqual([day(-2), day(-1), today, day(1), day(2), day(3)])
    expect([daily.created[2], daily.resolved[2], daily.created.reduce((a, b) => a + b, 0)]).toEqual([2, 1, 2])
    expect((empty as AnalyticsTrend).x).toEqual([])
  })

  it('[S152] customized analytics go along stages with their colours, due days, modules and the day created, split by any other property, over a module or a cycle', async () => {
    const s = await bare(employee())
    const [stages, made] = await Promise.all([stagesOf(employee(), s.id), employee().action('createModule', { space: s.id, name: 'Checkout' })])
    const mod = made as unknown as Module
    const [one] = await Promise.all([
      task(employee(), { space: s.id, title: 'One', priority: 4, due: '2027-01-15', modules: [mod.id] }),
      task(employee(), { space: s.id, title: 'Two', priority: 1, due: '2027-01-15', stage: stageNamed({ stages }, 'Done').id }),
      task(employee(), { space: s.id, title: 'Three', priority: 4 }),
    ])
    const read = async (input: Record<string, unknown>) => (await employee().action('workspaceAnalytics', { spaces: [s.id], ...input })) as Analytics
    const [byStage, byDue, byModule, byCreated, inModule, unknown] = await Promise.all([
      read({ x: 'stage', split: 'priority' }),
      read({ x: 'due' }),
      read({ x: 'module', split: 'state' }),
      read({ x: 'created', split: 'priority' }),
      employee().action('workspaceAnalytics', { module: mod.id, x: 'priority' }),
      failure(employee().action('workspaceAnalytics', { module: '00000000-0000-4000-8000-000000000000', x: 'priority' })),
    ])
    const todo = stageNamed({ stages }, 'To do')
    expect(byStage.x.map((g) => g.id).sort()).toEqual([todo.id, stageNamed({ stages }, 'Done').id].sort())
    expect(byStage.x.find((g) => g.id === todo.id)?.color ?? null).toBe(todo.color ?? null)
    expect(byStage.values[byStage.split.findIndex((x) => x.id === '4')]![byStage.x.findIndex((g) => g.id === todo.id)]).toBe(2)
    expect([byDue.x.map((g) => g.id), byDue.values[0]]).toEqual([['2027-01-15', NONE], [2, 1]])
    expect(byModule.x.map((g) => g.id)).toEqual([mod.id, NONE])
    expect(byModule.values[byModule.split.findIndex((x) => x.id === 'done')]![1]).toBe(1)
    expect([byCreated.x.map((g) => g.id), byCreated.total]).toEqual([[one.task.createdAt.slice(0, 10)], 3])
    expect(byCreated.values[byCreated.split.findIndex((x) => x.id === '4')]![0]).toBe(2)
    expect((inModule as Analytics).total).toBe(1)
    expect(unknown).toMatchObject({ code: 'not_found' })
  })
})

describe('spaces in the navigation and the spaces list', () => {
  it('[S110] a new space takes its icon, colour and lead at once, and the lead becomes an admin of it', async () => {
    const key = newKey()
    const made = (await employee().action('createSpace', { name: `Lead ${key}`, key, lead: COLLEAGUE, icon: 'code', color: 'teal' })) as Made
    const [record, rows, icon, lead] = await Promise.all([
      employee().collection('spaces').get(made.id),
      employee().collection('members').list({ where: { space: made.id, person: COLLEAGUE } }),
      failure(employee().action('createSpace', { name: 'Bad', key: newKey(), icon: 'not-an-icon' })),
      failure(employee().action('createSpace', { name: 'Bad', key: newKey(), lead: 'nobody' })),
    ])
    expect(record).toMatchObject({ lead: COLLEAGUE, icon: 'code', color: 'teal', cycles: true, modules: true })
    expect((rows as unknown as Member[])[0]?.role).toBe('admin')
    expect(icon).toMatchObject({ status: 400 })
    expect(lead).toMatchObject({ status: 400 })
  })

  it('[S111] an admin deletes a space with its tasks, their comments and relations, its cycles, modules, views, drafts and members; others may not', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(employee())])
    const [, a, stays] = await Promise.all([
      employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' }),
      task(employee(), { space: s.id, title: 'Goes' }),
      task(employee(), { space: other.id, title: 'Stays' }),
    ])
    const [b, , , , , , , refused] = await Promise.all([
      task(employee(), { space: s.id, title: 'Goes too', parent: a.id }),
      employee().action('addComment', { task: a.id, text: 'A note' }),
      employee().action('relate', { task: stays.id, other: a.id, kind: 'relates' }),
      employee().action('createModule', { space: s.id, name: 'Gone' }),
      employee().action('saveView', { space: s.id, name: 'Gone', state: { display: {}, filters: {} } }),
      colleague().action('saveView', { space: s.id, name: 'Only mine', state: { display: {}, filters: {} } }),
      colleague().collection('drafts').insert({ person: COLLEAGUE, space: s.id, title: 'Half' }),
      failure(colleague().action('deleteSpace', { id: s.id })),
    ])
    expect(refused).toMatchObject({ code: 'forbidden' })
    await employee().action('deleteSpace', { id: s.id })
    const [spaceRow, aRow, bRow, comments, relations, modules, members, drafts, kept] = await Promise.all([
      employee().collection('spaces').get(s.id),
      employee().collection('tasks').get(a.id),
      employee().collection('tasks').get(b.id),
      employee().collection('comments').list({ where: { task: a.id } }),
      employee().collection('relations').list({ where: { task: stays.id } }),
      employee().collection('modules').list({ where: { space: s.id } }),
      employee().collection('members').list({ where: { space: s.id } }),
      colleague().collection('drafts').list({ where: { space: s.id } }),
      employee().collection('tasks').get(stays.id),
    ])
    expect(spaceRow).toBeNull()
    expect(aRow).toBeNull()
    expect(bRow).toBeNull()
    expect(comments.length).toBe(0)
    expect(relations.length).toBe(0)
    expect(modules.length).toBe(0)
    expect(members.length).toBe(0)
    expect(drafts.length).toBe(0)
    expect(kept).toMatchObject({ title: 'Stays' })
  })

  it('[S112] anyone joins an open space as a member and leaves it again; a private or archived space is not joined', async () => {
    const [open, closed] = await Promise.all([bare(employee()), bare(employee(), { private: true })])
    const joined = (await colleague().action('joinSpace', { id: open.id })) as unknown as Member
    expect(joined).toMatchObject({ space: open.id, person: COLLEAGUE, role: 'member' })
    const [again, refused] = await Promise.all([colleague().action('joinSpace', { id: open.id }), failure(colleague().action('joinSpace', { id: closed.id }))])
    expect((again as unknown as Member).id).toBe(joined.id)
    expect(refused).toBeTruthy()
    await colleague().action('removeMember', { space: open.id, person: COLLEAGUE })
    await employee().action('archiveSpace', { id: open.id, archived: true })
    expect(await failure(colleague().action('joinSpace', { id: open.id }))).toMatchObject({ code: 'conflict' })
  })

  it('[S113] each person orders the spaces they are a member of for themselves, before another or to the end', async () => {
    const [a, b, c] = await Promise.all([bare(member()), bare(member()), bare(member())])
    const order = async (as: Client, person: string) => {
      const rows = ((await as.collection('members').list({ where: { person }, limit: 500 })) as unknown as Member[]).filter((r) => [a.id, b.id, c.id].includes(r.space))
      return rows.sort((x, y) => ((x.rank ?? '') < (y.rank ?? '') ? -1 : 1)).map((r) => r.space)
    }
    await Promise.all([member().action('setMember', { space: a.id, person: COLLEAGUE, role: 'member' }), member().action('moveSpace', { space: c.id, before: a.id })])
    await member().action('moveSpace', { space: a.id })
    const [mine, rows, refused] = await Promise.all([
      order(member(), MEMBER),
      colleague().collection('members').list({ where: { person: COLLEAGUE, space: a.id } }),
      failure(colleague().action('moveSpace', { space: b.id })),
    ])
    expect(mine.indexOf(c.id)).toBeLessThan(mine.indexOf(b.id))
    expect(mine.indexOf(b.id)).toBeLessThan(mine.indexOf(a.id))
    expect((rows as unknown as Member[])[0]?.rank ?? null).toBeNull()
    expect(refused).toMatchObject({ code: 'conflict' })
  })

  it('[S115] each person orders their favourites and keeps them in folders only they see; a folder goes with the favourites in it', async () => {
    const [s, other] = await Promise.all([bare(employee()), bare(employee())])
    await employee().action('favoriteSpace', { id: s.id, on: true })
    const [, made] = await Promise.all([
      employee().action('favoriteSpace', { id: other.id, on: true }),
      employee().collection('favoritePlaces').insert({ person: EMPLOYEE, name: 'Launch', rank: rankBetween(null, null) }),
    ])
    const folder = made as { id: string }
    const [theirs, , arrange] = await Promise.all([
      colleague().collection('favoritePlaces').get(folder.id),
      failure(colleague().collection('favoritePlaces').update(folder.id, { name: 'Mine' })),
      failure(colleague().action('arrangeFavorites', { folder: folder.id, paths: [`/spaces/${s.id}`] })),
      employee().action('arrangeFavorites', { paths: [`/spaces/${other.id}`, `/favorites/${folder.id}`] }),
    ])
    expect(theirs).toBeNull()
    expect(arrange).toMatchObject({ code: 'not_found' })
    await employee().action('arrangeFavorites', { folder: folder.id, paths: [`/spaces/${s.id}`] })
    const [self, listed] = await Promise.all([
      failure(employee().action('arrangeFavorites', { folder: folder.id, paths: [`/favorites/${folder.id}`] })),
      employee().collection('favoritePlaces').list({ where: { person: EMPLOYEE } }),
    ])
    expect(self).toMatchObject({ status: 400 })
    const rows = listed as unknown as Array<{ id: string; path?: string | null; folder?: string | null; rank: string }>
    const at = (path: string) => rows.find((r) => r.path === path)
    expect(at(`/spaces/${s.id}`)?.folder).toBe(folder.id)
    expect(at(`/spaces/${other.id}`)!.rank < rows.find((r) => r.id === folder.id)!.rank).toBe(true)
    await employee().action('removeFavoriteFolder', { id: folder.id })
    const [gone, inside, outside] = await Promise.all([
      employee().collection('favoritePlaces').get(folder.id),
      employee().collection('spaces').get(s.id),
      employee().collection('spaces').get(other.id),
    ])
    expect(gone).toBeNull()
    expect((inside as unknown as Space).favorites ?? null).toBeNull()
    expect((outside as unknown as Space).favorites).toEqual([EMPLOYEE])
  })
})

describe('Plane parity', () => {
  it('[S120] the board groups tasks by who created them, in lanes too, and the archive groups archived tasks the same way', async () => {
    const s = await bare(employee())
    const [stages] = await Promise.all([
      stagesOf(employee(), s.id),
      employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' }),
      task(employee(), { space: s.id, title: 'Mine', priority: 2 }),
    ])
    const theirs = await task(colleague(), { space: s.id, title: 'Theirs', priority: 4, stage: stageNamed({ stages }, 'Done').id })
    const grouped = async (input: Record<string, unknown>) => (await employee().action('board', { space: s.id, ...input })) as Board
    const names = (b: Board) => Object.fromEntries(b.columns.map((c) => [c.name || c.id, c.tasks.map((x) => x.task.title)]))
    const [byAuthor, lanes] = await Promise.all([grouped({ by: 'author' }), grouped({ by: 'priority', sub: 'author' })])
    expect(names(byAuthor)).toEqual({ [TEST_PEOPLE.employee.name]: ['Mine'], [TEST_PEOPLE.colleague.name]: ['Theirs'] })
    expect(Object.fromEntries(lanes.lanes!.map((l) => [l.name, l.columns.map((c) => c.id)]))).toEqual({ [TEST_PEOPLE.colleague.name]: ['4'], [TEST_PEOPLE.employee.name]: ['2'] })
    await employee().action('archiveTask', { id: theirs.id, archived: true })
    expect(names(await grouped({ by: 'author', archived: true, group: 'all' }))).toEqual({ [TEST_PEOPLE.colleague.name]: ['Theirs'] })
  })

  it('[S121] tasks are found by whom they mention, in the description from creation or a change and in comments', async () => {
    const s = await bare(employee())
    const at = (id: string, name: string) => `@[${name}](person:${id})`
    const [, later, talked] = await Promise.all([
      task(employee(), { space: s.id, title: 'Asked at once', description: `Please ${at(COLLEAGUE, TEST_PEOPLE.colleague.name)}` }),
      task(employee(), { space: s.id, title: 'Asked later' }),
      task(employee(), { space: s.id, title: 'Talked about' }),
      task(employee(), { space: s.id, title: 'Quiet' }),
    ])
    await Promise.all([
      employee().action('updateTask', { id: later.id, description: `Now ${at(MEMBER, TEST_PEOPLE.member.name)}` }),
      employee().action('addComment', { task: talked.id, text: `Look ${at(COLLEAGUE, TEST_PEOPLE.colleague.name)}` }),
    ])
    const found = async (mention: unknown) => ((await employee().action('listTasks', { space: s.id, mention })) as TaskList).tasks.map((x) => x.task.title).sort()
    const [one, many] = await Promise.all([found(COLLEAGUE), found([MEMBER, COLLEAGUE])])
    expect(one).toEqual(['Asked at once', 'Talked about'])
    expect(many).toEqual(['Asked at once', 'Asked later', 'Talked about'])
  })

  it('[S122] the activity of a task tells who accepted it from intake, related it to another task and added a link', async () => {
    const s = await bare(employee())
    await employee().action('updateSpace', { id: s.id, intake: true })
    const [asked, other] = await Promise.all([colleague().action('submitRequest', { space: s.id, title: 'Please fix' }) as Promise<{ id: string }>, task(employee(), { space: s.id, title: 'Other' })])
    await employee().action('triageRequest', { id: asked.id, decision: 'accept' })
    await employee().action('relate', { task: asked.id, other: other.id, kind: 'blocks' })
    await employee().action('addLink', { task: asked.id, url: 'https://example.com/spec', title: 'Spec' })
    const { entries } = (await employee().action('taskActivity', { id: asked.id })) as { entries: Activity[] }
    const extra = entries.filter((e) => ['intake', 'relation', 'link'].includes(e.field)).map((e) => [e.actor, e.field, e.from, e.to])
    expect(extra).toEqual([
      [EMPLOYEE, 'intake', 'pending', null],
      [EMPLOYEE, 'relation', 'blocks', `${other.key} Other`],
      [EMPLOYEE, 'link', null, 'Spec'],
    ])
  })

  it('[S123] a space keeps a valid time zone, and its cycles list who works on their tasks', async () => {
    const s = await bare(employee())
    await employee().action('updateSpace', { id: s.id, timezone: 'Europe/Berlin', cycles: true })
    const [record, zone, made] = await Promise.all([
      employee().collection('spaces').get(s.id),
      failure(employee().action('updateSpace', { id: s.id, timezone: 'Mars/Olympus' })),
      employee().action('createCycle', { space: s.id, name: 'Sprint' }),
    ])
    expect((record as unknown as Space).timezone).toBe('Europe/Berlin')
    expect(zone).toMatchObject({ code: 'invalid' })
    const cycle = made as { id: string }
    await employee().action('updateSpace', { id: s.id, timezone: '' })
    const [cleared] = await Promise.all([
      employee().collection('spaces').get(s.id),
      task(employee(), { space: s.id, title: 'Pair', cycle: cycle.id, assignees: [COLLEAGUE, MEMBER] }),
      task(employee(), { space: s.id, title: 'Solo', cycle: cycle.id, assignees: [COLLEAGUE] }),
    ])
    expect((cleared as unknown as Space).timezone ?? null).toBeNull()
    const listed = ((await employee().action('listCycles', { space: s.id })) as CycleList).cycles.find((c) => c.cycle.id === cycle.id)!
    expect([...(listed.members ?? [])].sort()).toEqual([COLLEAGUE, MEMBER].sort())
  })

  it('[S124] workspace analytics sum estimate points instead of counting tasks when asked', async () => {
    const s = await bare(employee())
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2', '3', '5', '8'] })
    const points = await pointsOf(s.id)
    await Promise.all([
      task(employee(), { space: s.id, title: 'Big', priority: 4, estimate: points['8'] }),
      task(employee(), { space: s.id, title: 'Small', priority: 4, estimate: points['2'] }),
      task(employee(), { space: s.id, title: 'Unsized', priority: 1 }),
    ])
    const read = async (input: Record<string, unknown>) => (await employee().action('workspaceAnalytics', { spaces: [s.id], ...input })) as Analytics
    const [counted, summed, bySpace] = await Promise.all([read({ x: 'priority' }), read({ x: 'priority', metric: 'points' }), read({ x: 'space', split: 'priority', metric: 'points' })])
    const at = (a: Analytics, p: string) => a.values[0]![a.x.findIndex((g) => g.id === p)]
    expect([at(counted, '4'), at(counted, '1'), counted.total]).toEqual([2, 1, 3])
    expect([at(summed, '4'), at(summed, '1'), summed.total]).toEqual([10, 0, 10])
    expect(bySpace.values[bySpace.split.findIndex((x) => x.id === '4')]![0]).toBe(10)
  })

  it('[S153] anyone finds members by a part of their name, with the ids a lead or an assignee takes', async () => {
    const [byName, any] = await Promise.all([
      member().action('findPeople', { query: TEST_PEOPLE.colleague.name.slice(1, 5).toUpperCase() }),
      member().action('findPeople', { limit: 2 }),
    ])
    const found = byName as { people: { id: string; name: string }[] }
    expect(found.people.map((p) => p.id)).toContain(COLLEAGUE)
    expect(found.people.every((p) => p.name.toLowerCase().includes(TEST_PEOPLE.colleague.name.slice(1, 5).toLowerCase()))).toBe(true)
    expect((any as { people: unknown[] }).people).toHaveLength(2)
  })
})
