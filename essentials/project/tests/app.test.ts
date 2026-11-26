import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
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

async function space(as: Client, opts: { private?: boolean } = {}): Promise<Made & { stages: Stage[] }> {
  const key = newKey()
  const made = (await as.action('createSpace', { name: `Space ${key}`, key, ...opts })) as Made
  const stages = (await as.collection('stages').list({ where: { space: made.id }, orderBy: { field: 'position', direction: 'asc' } })) as unknown as Stage[]
  return { ...made, stages }
}

const stageNamed = (s: { stages: Stage[] }, name: string) => s.stages.find((x) => x.name === name)!
const task = async (as: Client, input: Record<string, unknown>) => (await as.action('createTask', input)) as Made & { task: Task }
const titles = (b: Board, name: string) => b.columns.find((c) => c.name === name)!.tasks.map((t) => t.task.title)
const notices = async (as: Client, title: string, taskId: string) => (await as.notifications.list({ limit: 100 })).items.filter((i) => i.title === title && i.path === `/tasks/${taskId}`).length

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
    const record = await employee().collection('spaces').get(s.id)
    expect(record).toMatchObject({ key: s.key, open: true, owners: [EMPLOYEE] })
    const rows = (await employee().collection('members').list({ where: { space: s.id } })) as unknown as Member[]
    expect(rows.map((r) => [r.person, r.role])).toEqual([[EMPLOYEE, 'admin']])
  })

  it('[S3] a key that is not 2 to 6 letters is refused, and so is a key another space has', async () => {
    expect(await failure(employee().action('createSpace', { name: 'Bad', key: 'A1' }))).toMatchObject({ code: 'invalid' })
    expect(await failure(employee().action('createSpace', { name: 'Long', key: 'TOOLONG' }))).toMatchObject({ status: 400 })
    const s = await space(employee())
    expect(await failure(colleague().action('createSpace', { name: 'Twice', key: s.key.toLowerCase() }))).toMatchObject({ code: 'conflict' })
    const key = newKey()
    const both = await Promise.allSettled([employee().action('createSpace', { name: 'A', key }), colleague().action('createSpace', { name: 'B', key })])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  })

  it('[S4] everyone works in an open space; a private one is closed to people who are not members', async () => {
    const open = await space(employee())
    const made = await task(colleague(), { space: open.id, title: 'From a colleague' })
    expect(made.key).toBe(`${open.key}-1`)
    const closed = await space(employee(), { private: true })
    const secret = await task(employee(), { space: closed.id, title: 'Secret' })
    expect(await colleague().collection('spaces').get(closed.id)).toBeNull()
    expect(await colleague().collection('tasks').get(secret.id)).toBeNull()
    expect(await failure(colleague().action('createTask', { space: closed.id, title: 'No' }))).toMatchObject({ code: 'not_found' })
    expect(await failure(colleague().action('board', { space: closed.id }))).toMatchObject({ code: 'not_found' })
    await employee().action('setMember', { space: closed.id, person: COLLEAGUE, role: 'member' })
    expect((await colleague().collection('tasks').get(secret.id))?.title).toBe('Secret')
    await task(colleague(), { space: closed.id, title: 'Now a member' })
  })

  it('[S5] only admins of a space change its settings, and making it private closes it to the others', async () => {
    const s = await space(employee())
    expect(await failure(colleague().action('updateSpace', { id: s.id, name: 'Mine now' }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(colleague().action('archiveSpace', { id: s.id, archived: true }))).toMatchObject({ code: 'forbidden' })
    await employee().action('updateSpace', { id: s.id, name: 'Renamed', description: 'What it is for', private: true })
    expect(await employee().collection('spaces').get(s.id)).toMatchObject({ name: 'Renamed', description: 'What it is for', open: false })
    expect(await colleague().collection('spaces').get(s.id)).toBeNull()
  })

  it('[S6] admins add people and change roles; a member cannot, and anyone may leave', async () => {
    const s = await space(employee(), { private: true })
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    expect(await failure(colleague().action('setMember', { space: s.id, person: MEMBER, role: 'member' }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(colleague().action('removeMember', { space: s.id, person: EMPLOYEE }))).toMatchObject({ code: 'forbidden' })
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'admin' })
    expect(await failure(member().action('addMembers', { space: s.id, people: [MEMBER] }))).toMatchObject({ code: 'not_found' })
    expect(await colleague().action('addMembers', { space: s.id, people: [MEMBER, EMPLOYEE] })).toEqual({ added: [MEMBER] })
    expect(await member().action('removeMember', { space: s.id, person: MEMBER })).toEqual({ removed: true })
    expect(await member().collection('spaces').get(s.id)).toBeNull()
  })

  it('[S7] the owner stays an admin and cannot be removed until the space is handed to another admin', async () => {
    const s = await space(employee())
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'admin' })
    expect(await failure(colleague().action('removeMember', { space: s.id, person: EMPLOYEE }))).toMatchObject({ code: 'conflict' })
    expect(await failure(colleague().action('setMember', { space: s.id, person: EMPLOYEE, role: 'member' }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('transferSpace', { space: s.id, person: MEMBER }))).toMatchObject({ code: 'conflict' })
    await employee().action('transferSpace', { space: s.id, person: COLLEAGUE })
    expect((await colleague().collection('spaces').get(s.id))?.owners).toEqual([COLLEAGUE])
    expect(await employee().action('removeMember', { space: s.id, person: EMPLOYEE })).toEqual({ removed: true })
  })

  it('[S29] only admins of a space attach it to an OpenBase.one project, which shows it to people who may read the space', async () => {
    const project = `project-${newKey()}`
    const s = await space(employee(), { private: true })
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    expect(await failure(colleague().action('attachSpace', { space: s.id, project }))).toMatchObject({ code: 'forbidden' })
    await employee().action('attachSpace', { space: s.id, project })
    const of = async (as: Client) => (await as.collection('spaces').list({ where: { project } })).map((x) => x.id)
    expect(await of(employee())).toEqual([s.id])
    expect(await of(colleague())).toEqual([s.id])
    expect(await of(member())).toEqual([])
    await employee().action('attachSpace', { space: s.id })
    expect(await of(employee())).toEqual([])
  })

  it('[S8] a workspace admin sees a private space only by its members, joins it and then reads it', async () => {
    const s = await space(employee(), { private: true })
    const hidden = await task(employee(), { space: s.id, title: 'Hidden from admins' })
    expect(await admin().collection('spaces').get(s.id)).toBeNull()
    expect(await admin().collection('tasks').get(hidden.id)).toBeNull()
    expect(await failure(employee().action('privateSpaces', {}))).toMatchObject({ code: 'forbidden' })
    const listed = ((await admin().action('privateSpaces', {})) as { spaces: PrivateSpace[] }).spaces.find((p) => p.space === s.id)
    expect(listed?.members).toEqual([{ person: EMPLOYEE, role: 'admin' }])
    expect(await failure(admin().action('removeMember', { space: s.id, person: EMPLOYEE }))).toMatchObject({ code: 'conflict' })
    expect(await failure(admin().action('setMember', { space: s.id, person: EMPLOYEE, role: 'member' }))).toMatchObject({ code: 'conflict' })
    await admin().action('setMember', { space: s.id, person: ADMIN, role: 'admin' })
    expect((await admin().collection('tasks').get(hidden.id))?.title).toBe('Hidden from admins')
    expect(((await admin().action('privateSpaces', {})) as { spaces: PrivateSpace[] }).spaces.some((p) => p.space === s.id)).toBe(false)
  })

  it('[S9] nothing changes in an archived space until an admin brings it back', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Before' })
    await employee().action('archiveSpace', { id: s.id, archived: true })
    expect(await failure(employee().action('createTask', { space: s.id, title: 'After' }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('updateTask', { id: t.id, title: 'Changed' }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('addComment', { task: t.id, text: 'Hello' }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('addStage', { space: s.id, name: 'QA', category: 'started' }))).toMatchObject({ code: 'conflict' })
    await employee().action('archiveSpace', { id: s.id, archived: false })
    await employee().action('updateTask', { id: t.id, title: 'Changed' })
  })
})

describe('stages', () => {
  it('[S10] an admin adds a stage in its category, renames it and moves it; a member cannot', async () => {
    const s = await space(employee())
    expect(await failure(colleague().action('addStage', { space: s.id, name: 'QA', category: 'started' }))).toMatchObject({ code: 'forbidden' })
    const qa = (await employee().action('addStage', { space: s.id, name: 'QA', category: 'started' })) as unknown as Stage
    const names = async () => ((await employee().collection('stages').list({ where: { space: s.id }, orderBy: { field: 'position', direction: 'asc' } })) as unknown as Stage[]).map((x) => x.name)
    expect(await names()).toEqual(['Backlog', 'To do', 'In progress', 'In review', 'QA', 'Done', 'Cancelled'])
    await employee().action('renameStage', { id: qa.id, name: 'Testing' })
    await employee().action('moveStage', { id: qa.id, before: stageNamed(s, 'In review').id })
    expect(await names()).toEqual(['Backlog', 'To do', 'In progress', 'Testing', 'In review', 'Done', 'Cancelled'])
    await employee().action('moveStage', { id: qa.id })
    expect((await names()).at(-1)).toBe('Testing')
    expect(await failure(colleague().action('renameStage', { id: qa.id, name: 'No' }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(employee().action('addStage', { space: s.id, name: 'Testing', category: 'todo' }))).toMatchObject({ code: 'conflict' })
  })

  it('[S11] a stage is emptied into another and then removed; the last stage of a category stays', async () => {
    const s = await space(employee())
    const review = stageNamed(s, 'In review')
    const progress = stageNamed(s, 'In progress')
    const a = await task(employee(), { space: s.id, title: 'A', stage: review.id })
    await task(employee(), { space: s.id, title: 'B', stage: review.id })
    expect(await failure(employee().action('removeStage', { id: review.id }))).toMatchObject({ code: 'conflict' })
    expect(await failure(colleague().action('emptyStage', { from: review.id, to: progress.id }))).toMatchObject({ code: 'forbidden' })
    expect(await employee().action('emptyStage', { from: review.id, to: progress.id })).toEqual({ moved: 2, left: 0 })
    expect(await employee().collection('tasks').get(a.id)).toMatchObject({ stage: progress.id, state: 'started' })
    expect(await employee().action('removeStage', { id: review.id })).toEqual({ removed: true })
    expect(await failure(employee().action('removeStage', { id: stageNamed(s, 'Backlog').id }))).toMatchObject({ code: 'conflict' })
  })
})

describe('tasks', () => {
  it('[S12] tasks are numbered per space and start in the first to-do stage', async () => {
    const one = await space(employee())
    const two = await space(employee())
    expect((await task(employee(), { space: one.id, title: 'First' })).key).toBe(`${one.key}-1`)
    const second = await task(employee(), { space: one.id, title: 'Second', priority: 3, due: '2027-01-15' })
    expect(second.key).toBe(`${one.key}-2`)
    expect(second.task).toMatchObject({ stage: stageNamed(one, 'To do').id, state: 'todo', priority: 3, due: '2027-01-15', subscribers: [EMPLOYEE] })
    expect((await task(employee(), { space: two.id, title: 'Elsewhere' })).key).toBe(`${two.key}-1`)
    expect(await failure(employee().action('createTask', { space: one.id, title: 'Wrong stage', stage: stageNamed(two, 'To do').id }))).toMatchObject({ code: 'invalid' })
  })

  it('[S13] a task is edited, its fields are emptied on request and new assignees are told once', async () => {
    const s = await space(employee())
    const label = await employee().collection('labels').insert({ name: `bug-${newKey()}` })
    const t = await task(employee(), { space: s.id, title: 'Draft', description: 'Text', due: '2027-02-01' })
    const next = (await employee().action('updateTask', { id: t.id, title: 'Final', assignees: [COLLEAGUE], priority: 4, labels: [label.id], clear: ['due', 'description'] })) as unknown as Task
    expect(next).toMatchObject({ title: 'Final', assignees: [COLLEAGUE], priority: 4, labels: [label.id], subscribers: [EMPLOYEE, COLLEAGUE] })
    expect(next.due ?? null).toBeNull()
    expect(next.description ?? null).toBeNull()
    expect(await notices(colleague(), 'A task was assigned to you', t.id)).toBe(1)
    expect(await notices(employee(), 'A task was assigned to you', t.id)).toBe(0)
    const cleared = (await employee().action('updateTask', { id: t.id, clear: ['assignees'] })) as unknown as Task
    expect(cleared.assignees ?? null).toBeNull()
    expect(await failure(employee().action('updateTask', { id: t.id, clear: ['title'] }))).toMatchObject({ code: 'invalid' })
    await employee().collection('labels').delete(label.id)
    expect((await employee().collection('tasks').get(t.id))?.labels).toEqual([])
  })

  it('[S14] a task moves between stages and keeps the place it was given', async () => {
    const s = await space(employee())
    const todo = stageNamed(s, 'To do')
    const progress = stageNamed(s, 'In progress')
    const a = await task(employee(), { space: s.id, title: 'A' })
    const b = await task(employee(), { space: s.id, title: 'B' })
    const c = await task(employee(), { space: s.id, title: 'C' })
    const board = async () => (await employee().action('board', { space: s.id })) as Board
    expect(titles(await board(), 'To do')).toEqual(['A', 'B', 'C'])
    await employee().action('moveTask', { id: c.id, stage: todo.id, before: a.id })
    expect(titles(await board(), 'To do')).toEqual(['C', 'A', 'B'])
    await employee().action('moveTask', { id: c.id, stage: todo.id, after: a.id })
    expect(titles(await board(), 'To do')).toEqual(['A', 'C', 'B'])
    await employee().action('moveTask', { id: a.id, stage: progress.id })
    await employee().action('moveTask', { id: b.id, stage: progress.id, before: a.id })
    const now = await board()
    expect(titles(now, 'In progress')).toEqual(['B', 'A'])
    expect(titles(now, 'To do')).toEqual(['C'])
    expect(await employee().collection('tasks').get(a.id)).toMatchObject({ stage: progress.id, state: 'started' })
    expect(await failure(employee().action('moveTask', { id: a.id, stage: progress.id, before: c.id }))).toMatchObject({ code: 'invalid' })
  })

  it('[S27] tasks created and moved at the same moment each keep a place of their own in the stage', async () => {
    const s = await space(employee())
    const todo = stageNamed(s, 'To do')
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => task(employee(), { space: s.id, title: `T${i}` })))
    const anchor = made[0]!
    await Promise.all(made.slice(1, 5).map((t) => employee().action('moveTask', { id: t.id, stage: todo.id, after: anchor.id })))
    const rows = (await employee().collection('tasks').list({ where: { stage: todo.id }, limit: 50 })) as unknown as Task[]
    expect(rows).toHaveLength(12)
    expect(new Set(rows.map((t) => t.rank)).size).toBe(12)
  })

  it('[S15] moving a task to a done stage closes it and tells its subscribers, not the person who moved it', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Ship it', assignees: [COLLEAGUE] })
    const done = (await colleague().action('moveTask', { id: t.id, stage: stageNamed(s, 'Done').id })) as unknown as Task
    expect(done.state).toBe('done')
    expect(done.closedAt).toBeTruthy()
    expect(await notices(employee(), 'A task is done', t.id)).toBe(1)
    expect(await notices(colleague(), 'A task is done', t.id)).toBe(0)
    const reopened = (await employee().action('moveTask', { id: t.id, stage: stageNamed(s, 'To do').id })) as unknown as Task
    expect(reopened.state).toBe('todo')
    expect(reopened.closedAt ?? null).toBeNull()
  })

  it('[S16] the board leaves out the backlog, archived tasks and tasks closed more than 14 days ago', async () => {
    const s = await space(employee())
    await task(employee(), { space: s.id, title: 'Later', stage: stageNamed(s, 'Backlog').id })
    const gone = await task(employee(), { space: s.id, title: 'Archived', stage: stageNamed(s, 'Done').id })
    const old = await task(employee(), { space: s.id, title: 'Old', stage: stageNamed(s, 'Done').id })
    await task(employee(), { space: s.id, title: 'Fresh', stage: stageNamed(s, 'Done').id })
    await task(employee(), { space: s.id, title: 'Open' })
    await employee().action('archiveTask', { id: gone.id, archived: true })
    const b = (await employee().action('board', { space: s.id })) as Board
    expect(b.columns.map((c) => c.name)).toEqual(['To do', 'In progress', 'In review', 'Done', 'Cancelled'])
    expect(titles(b, 'To do')).toEqual(['Open'])
    expect(titles(b, 'Done').sort()).toEqual(['Fresh', 'Old'])
    expect(b.columns.map((c) => c.total)).toEqual([1, 0, 0, 2, 0])
    expect(b.columns[0]!.tasks[0]!.key).toMatch(new RegExp(`^${s.key}-\\d+$`))
    const listed = (await employee().action('listTasks', { space: s.id })) as TaskList
    expect(listed.tasks.map((x) => x.task.title).sort()).toEqual(['Fresh', 'Later', 'Old', 'Open'])
    expect(((await employee().action('listTasks', { space: s.id, archived: true })) as TaskList).tasks.map((x) => x.task.title)).toEqual(['Archived'])
    await employee().action('archiveTask', { id: gone.id, archived: false })
    expect(titles((await employee().action('board', { space: s.id })) as Board, 'Done').sort()).toEqual(['Archived', 'Fresh', 'Old'])
    expect(old.task.closedAt).toBeTruthy()
  })

  it('[S17] the list filters by state, assignee, priority and label and orders by priority', async () => {
    const s = await space(employee())
    const label = await employee().collection('labels').insert({ name: `ui-${newKey()}` })
    await task(employee(), { space: s.id, title: 'Low', priority: 1, assignees: [COLLEAGUE] })
    await task(employee(), { space: s.id, title: 'Urgent', priority: 4, labels: [label.id] })
    await task(employee(), { space: s.id, title: 'Backlog', stage: stageNamed(s, 'Backlog').id, priority: 2 })
    const list = async (filter: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, ...filter })) as TaskList).tasks.map((x) => x.task.title)
    expect(await list({ orderBy: 'priority' })).toEqual(['Urgent', 'Backlog', 'Low'])
    expect(await list({ state: 'backlog' })).toEqual(['Backlog'])
    expect(await list({ assignee: COLLEAGUE })).toEqual(['Low'])
    expect((await list({ unassigned: true })).sort()).toEqual(['Backlog', 'Urgent'])
    expect(await list({ priority: 4 })).toEqual(['Urgent'])
    expect(await list({ label: label.id })).toEqual(['Urgent'])
    expect((await list({ group: 'active' })).sort()).toEqual(['Low', 'Urgent'])
    expect(await list({ group: 'backlog' })).toEqual(['Backlog'])
    expect(await list({ group: 'closed' })).toEqual([])
    expect(await list({ title: 'URG' })).toEqual(['Urgent'])
    await task(employee(), { space: s.id, title: 'Due soon', priority: 4, due: '2027-01-05' })
    await task(employee(), { space: s.id, title: 'Due later', priority: 4, due: '2027-03-01' })
    expect(await list({ dueBy: '2027-01-31' })).toEqual(['Due soon'])
    expect(await list({ orderBy: 'priority', group: 'active' })).toEqual(['Due soon', 'Due later', 'Urgent', 'Low'])
    const direct = (await employee().collection('tasks').list({ where: { space: s.id, priority: { gte: 2 } }, orderBy: [{ field: 'priority', direction: 'desc' }, { field: 'title', direction: 'asc' }] })) as unknown as Task[]
    expect(direct.map((x) => x.title)).toEqual(['Due later', 'Due soon', 'Urgent', 'Backlog'])
  })

  it('[S18] my tasks are the open ones assigned to me in every space, in progress first', async () => {
    const one = await space(employee())
    const two = await space(employee())
    const a = await task(employee(), { space: one.id, title: 'Mine, to do', assignees: [MEMBER] })
    const b = await task(employee(), { space: two.id, title: 'Mine, started', assignees: [MEMBER], stage: stageNamed(two, 'In progress').id })
    const c = await task(employee(), { space: two.id, title: 'Mine, done', assignees: [MEMBER], stage: stageNamed(two, 'Done').id })
    await task(employee(), { space: one.id, title: 'Not mine', assignees: [COLLEAGUE] })
    const mine = ((await member().action('myTasks', {})) as TaskList).tasks.filter((x) => [a.id, b.id, c.id].includes(x.task.id))
    expect(mine.map((x) => [x.task.title, x.key])).toEqual([
      ['Mine, started', b.key],
      ['Mine, to do', a.key],
    ])
  })

  it('[S19] a subtask lives in the space of its parent, has no subtasks itself and shows under the parent', async () => {
    const s = await space(employee())
    const other = await space(employee())
    const parent = await task(employee(), { space: s.id, title: 'Parent' })
    const child = await task(employee(), { space: s.id, title: 'Child', parent: parent.id })
    expect(child.key).toBe(`${s.key}-2`)
    expect(await failure(employee().action('createTask', { space: s.id, title: 'Grandchild', parent: child.id }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('createTask', { space: other.id, title: 'Elsewhere', parent: parent.id }))).toMatchObject({ code: 'invalid' })
    const detail = (await employee().action('taskDetail', { id: parent.id })) as TaskDetail
    expect(detail.subtasks.map((t) => t.title)).toEqual(['Child'])
    expect(detail.key).toBe(parent.key)
    expect(((await employee().action('taskDetail', { id: child.id })) as TaskDetail).parent?.id).toBe(parent.id)
    expect(await failure(employee().action('moveToSpace', { id: parent.id, space: other.id }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('moveToSpace', { id: child.id, space: other.id }))).toMatchObject({ code: 'conflict' })
  })

  it('[S20] a task moved to another space gets a new key there and its old key still finds it', async () => {
    const from = await space(employee())
    const to = await space(employee())
    await task(employee(), { space: to.id, title: 'Already there' })
    const t = await task(employee(), { space: from.id, title: 'Moving', stage: stageNamed(from, 'In progress').id })
    const moved = (await employee().action('moveToSpace', { id: t.id, space: to.id })) as Made
    expect(moved.key).toBe(`${to.key}-2`)
    expect(await employee().collection('tasks').get(t.id)).toMatchObject({ space: to.id, stage: stageNamed(to, 'In progress').id, state: 'started' })
    expect(((await employee().action('findTask', { key: t.key })) as Made).id).toBe(t.id)
    expect(((await employee().action('findTask', { key: moved.key.toLowerCase() })) as Made).key).toBe(moved.key)
    expect((await task(employee(), { space: from.id, title: 'Next' })).key).toBe(`${from.key}-2`)
    expect(await failure(employee().action('findTask', { key: `${from.key}-99` }))).toMatchObject({ code: 'not_found' })
    expect(await failure(employee().action('findTask', { key: 'nonsense' }))).toMatchObject({ code: 'invalid' })
  })
})

describe('comments and subscribers', () => {
  it('[S21] a comment tells the subscribers and the people mentioned, who become subscribers', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Discuss' })
    await colleague().action('addComment', { task: t.id, text: `What do you think, @[Member](person:${MEMBER})?` })
    expect(await notices(employee(), 'New comment on a task', t.id)).toBe(1)
    expect(await notices(member(), 'You were mentioned in a comment', t.id)).toBe(1)
    expect(await notices(colleague(), 'New comment on a task', t.id)).toBe(0)
    expect((await employee().collection('tasks').get(t.id))?.subscribers).toEqual([EMPLOYEE, COLLEAGUE, MEMBER])
    const detail = (await employee().action('taskDetail', { id: t.id })) as TaskDetail
    expect(detail.comments.map((c) => [c.author, c.mentions])).toEqual([[COLLEAGUE, [MEMBER]]])
  })

  it('[S22] someone who unsubscribes is no longer told, and can subscribe again', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Quiet' })
    await employee().action('subscribe', { id: t.id, on: false })
    await colleague().action('addComment', { task: t.id, text: 'Anyone?' })
    expect(await notices(employee(), 'New comment on a task', t.id)).toBe(0)
    expect(await notices(member(), 'You were mentioned in a comment', t.id)).toBe(0)
    expect((await colleague().collection('tasks').get(t.id))?.subscribers).toEqual([COLLEAGUE])
    await employee().action('subscribe', { id: t.id, on: true })
    await colleague().action('addComment', { task: t.id, text: 'Again' })
    expect(await notices(employee(), 'New comment on a task', t.id)).toBe(1)
  })

  it('[S23] only the author changes a comment; the author and admins of the space delete it', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Talk' })
    const mine = (await colleague().action('addComment', { task: t.id, text: 'First' })) as { id: string }
    expect(await failure(member().action('editComment', { id: mine.id, text: 'Hijacked' }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(employee().action('editComment', { id: mine.id, text: 'Hijacked' }))).toMatchObject({ code: 'forbidden' })
    expect(await colleague().action('editComment', { id: mine.id, text: 'First, edited' })).toMatchObject({ text: 'First, edited', edited: true })
    expect(await failure(member().action('deleteComment', { id: mine.id }))).toMatchObject({ code: 'forbidden' })
    expect(await employee().action('deleteComment', { id: mine.id })).toEqual({ deleted: true })
    const own = (await colleague().action('addComment', { task: t.id, text: 'Second' })) as { id: string }
    expect(await colleague().action('deleteComment', { id: own.id })).toEqual({ deleted: true })
  })

  it('[S24] a file is attached to a task and removed again', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'With a file' })
    const file = await employee().files.upload(new Blob(['hello']), { collection: 'attachments', field: 'file', name: 'notes.txt' })
    expect(await employee().action('attachFile', { task: t.id, files: [file] })).toEqual({ attached: 1 })
    const attached = ((await employee().action('taskDetail', { id: t.id })) as TaskDetail).attachments
    expect(attached.map((a) => a.file?.name)).toEqual(['notes.txt'])
    expect(await failure(employee().action('attachFile', { task: t.id, files: [] }))).toMatchObject({ code: 'invalid' })
    expect(await employee().action('removeAttachment', { id: attached[0]!.id })).toEqual({ removed: true })
    expect(((await employee().action('taskDetail', { id: t.id })) as TaskDetail).attachments).toEqual([])
  })

  it('[S26] label names are unique, and a deleted label is off its tasks', async () => {
    const s = await space(employee())
    const name = `dup-${newKey()}`
    const first = await employee().collection('labels').insert({ name })
    expect(await failure(colleague().collection('labels').insert({ name }))).toMatchObject({ code: 'conflict' })
    const other = `race-${newKey()}`
    const both = await Promise.allSettled([employee().collection('labels').insert({ name: other }), colleague().collection('labels').insert({ name: other })])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const t = await task(employee(), { space: s.id, title: 'Labelled', labels: [first.id] })
    await colleague().collection('labels').delete(first.id)
    expect((await employee().collection('tasks').get(t.id))?.labels).toEqual([])
  })

  it('[S28] each person keeps their own last filters per view, which nobody else sees', async () => {
    const view = `space:${newKey()}`
    const filters = { group: 'active', stage: '', assignee: EMPLOYEE, priority: '3', label: '', sort: null }
    const saved = await employee().collection('views').insert({ person: EMPLOYEE, view, filters })
    expect(await failure(employee().collection('views').insert({ person: EMPLOYEE, view, filters }))).toMatchObject({ code: 'conflict' })
    await colleague().collection('views').insert({ person: COLLEAGUE, view, filters: { ...filters, group: 'board' } })
    expect((await employee().collection('views').list({ where: { view } })).map((v) => v.filters)).toEqual([filters])
    expect(await colleague().collection('views').get(saved.id)).toBeNull()
    expect(await failure(colleague().collection('views').update(saved.id, { filters: {} }))).toMatchObject({ code: expect.stringMatching(/not_found|forbidden/) })
  })

  it('[S25] what an agent creates for a person is marked as made through an agent', async () => {
    const s = await space(employee())
    const viaAgent = createTestClient(app, { as: 'employee', agent: 'agent' })
    const t = (await viaAgent.action('createTask', { space: s.id, title: 'From the assistant' })) as Made & { task: Task }
    expect(await employee().collection('tasks').get(t.id)).toMatchObject({ viaAgent: true, createdBy: EMPLOYEE })
    const c = (await viaAgent.action('addComment', { task: t.id, text: 'Done by the assistant' })) as { id: string }
    expect(await employee().collection('comments').get(c.id)).toMatchObject({ viaAgent: true, author: EMPLOYEE })
  })
})

describe('estimates', () => {
  const values = async (s: Made) => ((await employee().collection('estimates').list({ where: { space: s.id }, orderBy: { field: 'position', direction: 'asc' } })) as unknown as Estimate[]).map((e) => [e.name, e.points ?? null])

  it('[S35] an admin of a space sizes its tasks in points or categories; a value taken out leaves the tasks that had it', async () => {
    const s = await space(employee())
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['8', '1', '3', '2', '5', '13'] })
    expect(await values(s)).toEqual([['1', 1], ['2', 2], ['3', 3], ['5', 5], ['8', 8], ['13', 13]])
    const byName = async (name: string) => ((await employee().collection('estimates').list({ where: { space: s.id, name } })) as unknown as Estimate[])[0]!.id
    const big = await task(employee(), { space: s.id, title: 'Big', estimate: await byName('13') })
    const small = await task(employee(), { space: s.id, title: 'Small' })
    await employee().action('updateTask', { id: small.id, estimate: await byName('2') })
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2', '3', '5', '8'] })
    expect(((await employee().collection('tasks').get(big.id)) as unknown as Task).estimate ?? null).toBeNull()
    expect(((await employee().collection('tasks').get(small.id)) as unknown as Task).estimate).toBe(await byName('2'))
    await employee().action('updateTask', { id: small.id, clear: ['estimate'] })
    expect(((await employee().collection('tasks').get(small.id)) as unknown as Task).estimate ?? null).toBeNull()
    await employee().action('setEstimates', { space: s.id, kind: 'categories', values: ['S', 'M', 'L'] })
    expect(await values(s)).toEqual([['S', null], ['M', null], ['L', null]])
    await employee().action('setEstimates', { space: s.id })
    expect(((await employee().collection('spaces').get(s.id)) as unknown as { estimates?: string | null }).estimates ?? null).toBeNull()
    expect(await values(s)).toHaveLength(3)
  })

  it('[S36] only admins of a space set its estimates, and a task takes only a value of its own space while estimates are on', async () => {
    const s = await space(employee())
    const other = await space(employee())
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    expect(await failure(colleague().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2'] }))).toMatchObject({ status: 403 })
    expect(await failure(employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', 'two'] }))).toMatchObject({ status: 400 })
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2'] })
    await employee().action('setEstimates', { space: other.id, kind: 'points', values: ['1', '2'] })
    const foreign = ((await employee().collection('estimates').list({ where: { space: other.id } })) as unknown as Estimate[])[0]!.id
    const t = await task(employee(), { space: s.id, title: 'Sized elsewhere' })
    expect(await failure(employee().action('updateTask', { id: t.id, estimate: foreign }))).toMatchObject({ status: 400 })
    await employee().action('setEstimates', { space: other.id })
    const t2 = await task(employee(), { space: other.id, title: 'Estimates off' })
    expect(await failure(employee().action('updateTask', { id: t2.id, estimate: foreign }))).toMatchObject({ status: 400 })
  })
})

describe('cycles', () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
  const planned = async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, cycles: true })
    return s
  }
  const cycle = async (s: Made, name: string, start?: number, end?: number) =>
    (await employee().action('createCycle', { space: s.id, name, ...(start !== undefined && end !== undefined ? { start: day(start), end: day(end) } : {}) })) as unknown as Cycle
  const statuses = async (s: Made) => Object.fromEntries(((await employee().action('listCycles', { space: s.id })) as CycleList).cycles.map((c) => [c.cycle.name, c.status]))
  const cycleOfTask = async (id: string) => ((await employee().collection('tasks').get(id)) as unknown as Task).cycle ?? null

  it('[S37] a space that plans in cycles has drafts, upcoming and active cycles, by their dates', async () => {
    const s = await planned()
    await cycle(s, 'Someday')
    await cycle(s, 'Now', -3, 10)
    await cycle(s, 'Next', 11, 24)
    expect(await statuses(s)).toEqual({ Someday: 'draft', Now: 'active', Next: 'upcoming' })
    const later = await cycle(s, 'Later')
    await employee().action('updateCycle', { id: later.id, start: day(25), end: day(38) })
    expect((await statuses(s)).Later).toBe('upcoming')
    await employee().action('updateCycle', { id: later.id, clear: ['dates'] })
    expect((await statuses(s)).Later).toBe('draft')
  })

  it('[S38] a new space plans in cycles until an admin turns them off; cycles need both dates or none, end today or later and never overlap', async () => {
    const s = await space(employee())
    expect(await employee().collection('spaces').get(s.id)).toMatchObject({ cycles: true, modules: true })
    await employee().action('updateSpace', { id: s.id, cycles: false })
    expect(await failure(employee().action('createCycle', { space: s.id, name: 'Off' }))).toMatchObject({ status: 409 })
    await employee().action('updateSpace', { id: s.id, cycles: true })
    expect(await failure(employee().action('createCycle', { space: s.id, name: 'Half', start: day(1) }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('createCycle', { space: s.id, name: 'Past', start: day(-20), end: day(-10) }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('createCycle', { space: s.id, name: 'Backwards', start: day(5), end: day(1) }))).toMatchObject({ status: 400 })
    await cycle(s, 'First', 0, 13)
    expect(await failure(employee().action('createCycle', { space: s.id, name: 'Overlap', start: day(13), end: day(20) }))).toMatchObject({ status: 409 })
    const second = await cycle(s, 'Second', 14, 27)
    expect(await failure(employee().action('updateCycle', { id: second.id, start: day(10) }))).toMatchObject({ status: 409 })
  })

  it('[S39] a task is in one cycle of its space at a time, and leaves it when the cycle is deleted or the task moves to another space', async () => {
    const s = await planned()
    const now = await cycle(s, 'Now', 0, 13)
    const next = await cycle(s, 'Next', 14, 27)
    const t = await task(employee(), { space: s.id, title: 'Planned', cycle: now.id })
    expect(await cycleOfTask(t.id)).toBe(now.id)
    await employee().action('updateTask', { id: t.id, cycle: next.id })
    expect(await cycleOfTask(t.id)).toBe(next.id)
    expect(((await employee().action('listTasks', { space: s.id, cycle: next.id })) as TaskList).tasks.map((x) => x.task.id)).toEqual([t.id])
    await employee().action('deleteCycle', { id: next.id })
    expect(await cycleOfTask(t.id)).toBeNull()
    await employee().action('updateTask', { id: t.id, cycle: now.id })
    const elsewhere = await space(employee())
    await employee().action('moveToSpace', { id: t.id, space: elsewhere.id })
    expect(await cycleOfTask(t.id)).toBeNull()
    await employee().action('updateTask', { id: (await task(employee(), { space: s.id, title: 'Unplanned', cycle: now.id })).id, clear: ['cycle'] })
  })

  it('[S40] a task takes no cycle of another space and no completed cycle', async () => {
    const s = await planned()
    const other = await planned()
    const foreign = await cycle(other, 'Theirs', 0, 13)
    const done = await cycle(s, 'Done', 0, 13)
    await employee().action('completeCycle', { id: done.id })
    const t = await task(employee(), { space: s.id, title: 'Homeless' })
    expect(await failure(employee().action('updateTask', { id: t.id, cycle: foreign.id }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('updateTask', { id: t.id, cycle: done.id }))).toMatchObject({ status: 409 })
    expect(await failure(employee().action('createTask', { space: s.id, title: 'Late', cycle: done.id }))).toMatchObject({ status: 409 })
  })

  it('[S41] the active cycle completes early, hands its unfinished tasks once to the next, which starts early; completed cycles are archived', async () => {
    const s = await planned()
    const now = await cycle(s, 'Now', -5, 8)
    const next = await cycle(s, 'Next', 9, 22)
    const open = await task(employee(), { space: s.id, title: 'Open', cycle: now.id })
    const done = await task(employee(), { space: s.id, title: 'Done', cycle: now.id, stage: stageNamed(s, 'Done').id })
    await employee().action('completeCycle', { id: now.id })
    const completed = (await employee().collection('cycles').get(now.id)) as unknown as Cycle
    expect(completed.end).toBe(completed.completedAt!.slice(0, 10))
    expect(await statuses(s)).toMatchObject({ Now: 'completed', Next: 'upcoming' })
    expect(await employee().collection('tasks').get(open.id)).toMatchObject({ cycle: now.id, state: 'todo' })
    expect(await employee().action('transferCycle', { from: now.id, to: next.id })).toEqual({ moved: 1, left: 0 })
    expect(await cycleOfTask(open.id)).toBe(next.id)
    expect(await cycleOfTask(done.id)).toBe(now.id)
    await employee().action('startCycle', { id: next.id })
    expect(await employee().collection('cycles').get(next.id)).toMatchObject({ start: completed.end })
    expect((await statuses(s)).Next).toBe('active')
    await employee().action('archiveCycle', { id: now.id, archived: true })
    expect(await statuses(s)).toEqual({ Next: 'active' })
  })

  it('[S42] only the next upcoming cycle starts early and only while none is active; completed cycles are not edited, deleted or transferred twice', async () => {
    const s = await planned()
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    const now = await cycle(s, 'Now', 0, 6)
    const next = await cycle(s, 'Next', 7, 13)
    const after = await cycle(s, 'After', 14, 20)
    const target = await cycle(s, 'Target')
    expect(await failure(employee().action('startCycle', { id: next.id }))).toMatchObject({ status: 409 })
    expect(await failure(employee().action('archiveCycle', { id: now.id, archived: true }))).toMatchObject({ status: 409 })
    expect(await failure(colleague().action('deleteCycle', { id: target.id }))).toMatchObject({ status: 403 })
    await task(employee(), { space: s.id, title: 'Open', cycle: now.id })
    await employee().action('completeCycle', { id: now.id })
    expect(await failure(employee().action('startCycle', { id: after.id }))).toMatchObject({ status: 409 })
    expect(await failure(employee().action('updateCycle', { id: now.id, name: 'Renamed' }))).toMatchObject({ status: 409 })
    expect(await failure(employee().action('deleteCycle', { id: now.id }))).toMatchObject({ status: 409 })
    expect(await failure(employee().action('completeCycle', { id: now.id }))).toMatchObject({ status: 409 })
    await employee().action('transferCycle', { from: now.id, to: target.id })
    expect(await failure(employee().action('transferCycle', { from: now.id, to: next.id }))).toMatchObject({ status: 409 })
  })

  it('[S54] the workspace cycles list holds the cycles of every space the person reads, with their space, and none of private spaces they are not in', async () => {
    const a = await planned()
    const b = await planned()
    const hidden = await space(employee(), { private: true })
    await employee().action('updateSpace', { id: hidden.id, cycles: true })
    const one = await cycle(a, 'Sprint A', 0, 13)
    const two = await cycle(b, 'Sprint B', 0, 13)
    const secret = await cycle(hidden, 'Secret sprint', 0, 13)
    const mine = ((await employee().action('workspaceCycles', {})) as WorkspaceCycles).cycles
    expect(mine.find((c) => c.cycle.id === one.id)).toMatchObject({ status: 'active', space: { id: a.id } })
    expect(mine.find((c) => c.cycle.id === two.id)?.space.id).toBe(b.id)
    expect(mine.some((c) => c.cycle.id === secret.id)).toBe(true)
    const theirs = ((await colleague().action('workspaceCycles', {})) as WorkspaceCycles).cycles
    expect(theirs.some((c) => c.cycle.id === one.id)).toBe(true)
    expect(theirs.some((c) => c.cycle.id === secret.id)).toBe(false)
  })

  it('[S43] progress counts tasks and points done out of all but cancelled ones, and the burn-down shows what was left each day', async () => {
    const s = await planned()
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '3', '5'] })
    const points = Object.fromEntries(((await employee().collection('estimates').list({ where: { space: s.id } })) as unknown as Estimate[]).map((e) => [e.name, e.id]))
    const now = await cycle(s, 'Now', -2, 4)
    await task(employee(), { space: s.id, title: 'Done', cycle: now.id, estimate: points['3'], stage: stageNamed(s, 'Done').id })
    await task(employee(), { space: s.id, title: 'Open', cycle: now.id, estimate: points['5'] })
    await task(employee(), { space: s.id, title: 'Small', cycle: now.id, estimate: points['1'] })
    await task(employee(), { space: s.id, title: 'Dropped', cycle: now.id, estimate: points['5'], stage: stageNamed(s, 'Cancelled').id })
    const listed = ((await employee().action('listCycles', { space: s.id })) as CycleList).cycles[0]!
    expect(listed.progress).toEqual({ total: 3, done: 1, points: 9, donePoints: 3, byState: { done: 1, started: 0, todo: 2, backlog: 0 } })
    const detail = (await employee().action('cycleDetail', { id: now.id })) as CycleDetail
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

  it('[S45] a task has several assignees who are each told, a start date on or before its due date, and labels have a colour and a group', async () => {
    const s = await space(employee())
    const made = await task(employee(), { space: s.id, title: 'Pair on it', assignees: [COLLEAGUE, MEMBER], start: '2027-01-04', due: '2027-01-08' })
    expect(made.task).toMatchObject({ assignees: [COLLEAGUE, MEMBER], start: '2027-01-04', due: '2027-01-08', subscribers: [EMPLOYEE, COLLEAGUE, MEMBER] })
    expect(await notices(colleague(), 'A task was assigned to you', made.id)).toBe(1)
    expect(await notices(member(), 'A task was assigned to you', made.id)).toBe(1)
    const list = async (filter: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, ...filter })) as TaskList).tasks.map((x) => x.task.title)
    expect(await list({ assignee: MEMBER })).toEqual(['Pair on it'])
    expect(await list({ assignee: COLLEAGUE })).toEqual(['Pair on it'])
    expect(((await member().action('myTasks', {})) as TaskList).tasks.some((x) => x.task.id === made.id)).toBe(true)
    const next = (await employee().action('updateTask', { id: made.id, assignees: [MEMBER, EMPLOYEE] })) as unknown as Task
    expect(next.assignees).toEqual([MEMBER, EMPLOYEE])
    expect(await notices(member(), 'A task was assigned to you', made.id)).toBe(1)
    expect(await notices(employee(), 'A task was assigned to you', made.id)).toBe(0)
    expect(await list({ assignee: COLLEAGUE })).toEqual([])
    expect(await failure(employee().action('updateTask', { id: made.id, start: '2027-02-01' }))).toMatchObject({ code: 'invalid' })
    expect(await failure(employee().action('createTask', { space: s.id, title: 'Backwards', start: '2027-02-01', due: '2027-01-01' }))).toMatchObject({ code: 'invalid' })
    expect(await failure(employee().action('createTask', { space: s.id, title: 'Stranger', assignees: ['00000000-0000-4000-8000-000000000000'] }))).toMatchObject({ code: 'invalid' })
    const cleared = (await employee().action('updateTask', { id: made.id, clear: ['start', 'assignees'] })) as unknown as Task
    expect([cleared.start ?? null, cleared.assignees ?? null]).toEqual([null, null])
    expect(await list({ unassigned: true })).toEqual(['Pair on it'])
    const group = await employee().collection('labels').insert({ name: `platform-${newKey()}`, color: '#1d4ed8' })
    const ios = await employee().collection('labels').insert({ name: `ios-${newKey()}`, color: '#16a34a', parent: group.id })
    expect(ios).toMatchObject({ color: '#16a34a', parent: group.id })
    await employee().collection('labels').delete(group.id)
    expect((await employee().collection('labels').get(ios.id))?.parent ?? null).toBeNull()
  })

  it('[S46] tasks block, relate to and duplicate each other, seen from both sides, one relation per pair, and carry web links', async () => {
    const s = await space(employee())
    const a = await task(employee(), { space: s.id, title: 'API' })
    const b = await task(employee(), { space: s.id, title: 'Screen' })
    const c = await task(employee(), { space: s.id, title: 'Same screen' })
    await employee().action('relate', { task: b.id, other: a.key, kind: 'blockedBy' })
    await employee().action('relate', { task: c.id, other: b.id, kind: 'duplicates' })
    const kinds = async (id: string) => ((await employee().action('taskDetail', { id })) as TaskDetail).relations.map((r) => [r.kind, r.task.title])
    expect(await kinds(a.id)).toEqual([['blocks', 'Screen']])
    expect(await kinds(b.id)).toEqual([['blockedBy', 'API'], ['duplicatedBy', 'Same screen']])
    await employee().action('relate', { task: a.id, other: b.id, kind: 'relates' })
    expect(await kinds(b.id)).toEqual([['relates', 'API'], ['duplicatedBy', 'Same screen']])
    expect(await failure(employee().action('relate', { task: a.id, other: a.id, kind: 'relates' }))).toMatchObject({ code: 'invalid' })
    expect(await failure(employee().action('relate', { task: a.id, other: 'NOPE-1', kind: 'relates' }))).toMatchObject({ status: 404 })
    const rel = ((await employee().action('taskDetail', { id: c.id })) as TaskDetail).relations[0]!
    await employee().action('unrelate', { id: rel.id })
    expect(await kinds(c.id)).toEqual([])
    const link = (await employee().action('addLink', { task: a.id, url: 'https://github.com/org/repo/pull/12', title: 'Pull request' })) as { id: string }
    expect(await failure(employee().action('addLink', { task: a.id, url: 'javascript:alert(1)' }))).toMatchObject({ code: 'invalid' })
    await employee().action('editLink', { id: link.id, title: '' })
    expect(((await employee().action('taskDetail', { id: a.id })) as TaskDetail).links.map((l) => [l.url, l.title ?? null])).toEqual([['https://github.com/org/repo/pull/12', null]])
    await employee().action('removeLink', { id: link.id })
    expect(((await employee().action('taskDetail', { id: a.id })) as TaskDetail).links).toEqual([])
  })

  it('[S47] the activity of a task names who created it and each change of its fields, with values by name', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Draft', priority: 1 })
    await colleague().action('updateTask', { id: t.id, title: 'Final', priority: 4, assignees: [MEMBER] })
    await employee().action('moveTask', { id: t.id, stage: stageNamed(s, 'Done').id })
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

  it('[S48] the board groups tasks by priority, assignee or label with lanes, hides empty groups on request, and lists filter by due dates, dated and top-level tasks or the subtasks of one', async () => {
    const s = await space(employee())
    const label = await employee().collection('labels').insert({ name: `ux-${newKey()}`, color: '#2563eb' })
    const a = await task(employee(), { space: s.id, title: 'Urgent pair', priority: 4, assignees: [COLLEAGUE, MEMBER], labels: [label.id], due: '2027-03-10' })
    await task(employee(), { space: s.id, title: 'Low alone', priority: 1, assignees: [COLLEAGUE], start: '2027-03-01' })
    await task(employee(), { space: s.id, title: 'Nobody', priority: 1 })
    await task(employee(), { space: s.id, title: 'Sub', parent: a.id })
    await task(employee(), { space: s.id, title: 'Later', stage: stageNamed(s, 'Backlog').id, priority: 4 })
    const grouped = async (input: Record<string, unknown>) => (await employee().action('board', { space: s.id, ...input })) as Board
    const byPriority = await grouped({ by: 'priority' })
    expect(byPriority.columns.map((c) => [c.id, c.tasks.map((x) => x.task.title)])).toEqual([['4', ['Urgent pair']], ['1', ['Low alone', 'Nobody']], ['0', ['Sub']]])
    expect((await grouped({ by: 'priority', empty: true })).columns.map((c) => c.id)).toEqual(['4', '3', '2', '1', '0'])
    const byPerson = await grouped({ by: 'assignee', topLevel: true })
    const names = (b: Board) => Object.fromEntries(b.columns.map((c) => [c.name || c.id, c.tasks.map((x) => x.task.title).sort()]))
    expect(names(byPerson)).toMatchObject({ [TEST_PEOPLE.colleague.name]: ['Low alone', 'Urgent pair'], [TEST_PEOPLE.member.name]: ['Urgent pair'], '-': ['Nobody'] })
    const lanes = await grouped({ by: 'priority', sub: 'label', topLevel: true })
    expect(lanes.lanes!.map((l) => [l.name || l.id, l.columns.map((c) => c.id)])).toEqual([[label.name, ['4']], ['-', ['1']]])
    expect((await grouped({ by: 'stage', group: 'backlog' })).columns.map((c) => c.name)).toEqual(['Backlog'])
    const list = async (input: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, ...input })) as TaskList).tasks.map((x) => x.task.title)
    expect(await list({ dueFrom: '2027-03-05', dueBy: '2027-03-31' })).toEqual(['Urgent pair'])
    expect((await list({ dated: true, orderBy: 'start' })).sort()).toEqual(['Low alone', 'Urgent pair'])
    expect(await list({ topLevel: true, title: 'Sub' })).toEqual([])
    expect(await list({ parent: a.id, group: 'all' })).toEqual(['Sub'])
    expect(await list({ parent: a.id, topLevel: true, group: 'all' })).toEqual(['Sub'])
    expect(await list({ parent: [a.id, s.id], group: 'all' })).toEqual(['Sub'])
    expect((await list({ unassigned: true, group: 'active' })).sort()).toEqual(['Nobody', 'Sub'])
  })

  it('[S49] views are saved private or shared, starred into the navigation, changed only by who saved them or an admin', async () => {
    const s = await space(employee())
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    const state = { display: { layout: 'list', by: 'priority' }, filters: { priority: '4' } }
    const mine = (await employee().action('saveView', { space: s.id, name: 'Mine only', state })) as unknown as SavedView
    const team = (await employee().action('saveView', { space: s.id, name: 'Team', state, shared: true })) as unknown as SavedView
    const seen = async (as: Client) => ((await as.action('listViews', { space: s.id })) as { views: SavedView[] }).views.map((v) => v.name)
    expect(await seen(employee())).toEqual(['Mine only', 'Team'])
    expect(await seen(colleague())).toEqual(['Team'])
    expect(await failure(colleague().action('saveView', { id: team.id, name: 'Mine now', state }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(colleague().action('deleteView', { id: mine.id }))).toMatchObject({ status: 404 })
    await colleague().action('favoriteView', { id: team.id, on: true })
    const starred = async (as: Client) => ((await as.action('listViews', { favorites: true })) as { views: SavedView[] }).views.filter((v) => v.space === s.id).map((v) => v.id)
    expect(await starred(colleague())).toEqual([team.id])
    expect(await starred(employee())).toEqual([])
    expect(await failure(employee().action('saveView', { space: s.id, name: 'Broken', state: 'nope' }))).toMatchObject({ code: 'invalid' })
    await employee().action('deleteView', { id: team.id })
    expect(await seen(colleague())).toEqual([])
  })

  it('[S49] workspace views find my tasks across spaces', async () => {
    const s = await space(employee())
    const other = await space(colleague())
    const tag = newKey()
    const a = await task(employee(), { space: s.id, title: `Assigned ${tag}`, assignees: [COLLEAGUE] })
    const b = await task(colleague(), { space: other.id, title: `Made ${tag}` })
    await task(employee(), { space: s.id, title: `Other ${tag}` })
    const find = async (input: Record<string, unknown>) => ((await colleague().action('findTasks', { ...input, title: tag })) as { tasks: KeyedTask[] }).tasks.map((x) => x.key)
    expect(await find({ mine: 'assigned' })).toEqual([a.key])
    expect(await find({ mine: 'created' })).toEqual([b.key])
    expect((await find({ mine: 'subscribed' })).sort()).toEqual([a.key, b.key].sort())
  })

  it('[S50] modules group tasks of their space across cycles with a status, lead and dates, count progress, and leave tasks when deleted', async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, modules: false })
    expect(await failure(employee().action('createModule', { space: s.id, name: 'Off' }))).toMatchObject({ status: 409 })
    await employee().action('updateSpace', { id: s.id, modules: true })
    const checkout = (await employee().action('createModule', { space: s.id, name: 'Checkout', lead: COLLEAGUE, members: [MEMBER], start: '2027-01-01', target: '2027-02-01' })) as unknown as Module
    const search = (await employee().action('createModule', { space: s.id, name: 'Search', status: 'planned' })) as unknown as Module
    expect(checkout).toMatchObject({ status: 'backlog', lead: COLLEAGUE, members: [MEMBER] })
    const a = await task(employee(), { space: s.id, title: 'Pay', modules: [checkout.id, search.id] })
    await task(employee(), { space: s.id, title: 'Ship', modules: [checkout.id], stage: stageNamed(s, 'Done').id })
    await task(employee(), { space: s.id, title: 'Drop', modules: [checkout.id], stage: stageNamed(s, 'Cancelled').id })
    const other = await space(employee())
    expect(await failure(employee().action('createTask', { space: other.id, title: 'Wrong', modules: [checkout.id] }))).toMatchObject({ status: 400 })
    const listed = ((await employee().action('listModules', { space: s.id })) as { modules: ModuleSummary[] }).modules
    expect(listed.map((m) => [m.module.name, m.progress.total, m.progress.done])).toEqual([['Checkout', 2, 1], ['Search', 1, 0]])
    expect(listed[0]!.progress.byState).toEqual({ done: 1, started: 0, todo: 1, backlog: 0 })
    const detail = (await employee().action('moduleDetail', { id: checkout.id })) as ModuleDetail
    expect(detail.tasks.map((x) => x.task.title).sort()).toEqual(['Drop', 'Pay', 'Ship'])
    expect(await failure(employee().action('updateModule', { id: checkout.id, start: '2027-03-01' }))).toMatchObject({ code: 'invalid' })
    await employee().action('updateModule', { id: checkout.id, status: 'started', clear: ['lead'] })
    const grouped = (await employee().action('board', { space: s.id, by: 'module' })) as Board
    expect(grouped.columns.map((c) => [c.name, c.tasks.map((x) => x.task.title).sort()])).toEqual([['Checkout', ['Drop', 'Pay', 'Ship']], ['Search', ['Pay']]])
    expect(((await employee().action('listTasks', { space: s.id, module: search.id })) as TaskList).tasks.map((x) => x.task.title)).toEqual(['Pay'])
    await employee().action('updateModule', { id: search.id, status: 'cancelled' })
    await employee().action('archiveModule', { id: search.id, archived: true })
    expect(((await employee().action('listModules', { space: s.id, archived: true })) as { modules: ModuleSummary[] }).modules.map((m) => m.module.name)).toEqual(['Search'])
    await employee().action('archiveModule', { id: search.id, archived: false })
    expect(await failure(colleague().action('deleteModule', { id: search.id }))).toMatchObject({ code: 'forbidden' })
    await employee().action('deleteModule', { id: search.id })
    expect((await employee().collection('tasks').get(a.id))?.modules).toEqual([checkout.id])
  })

  it('[S71] only completed or cancelled modules are archived, and each person keeps their own favourite modules', async () => {
    const s = await space(employee())
    const m = (await employee().action('createModule', { space: s.id, name: 'Billing', status: 'started' })) as unknown as Module
    expect(await failure(employee().action('archiveModule', { id: m.id, archived: true }))).toMatchObject({ status: 409 })
    await employee().action('updateModule', { id: m.id, status: 'completed' })
    await employee().action('archiveModule', { id: m.id, archived: true })
    await employee().action('archiveModule', { id: m.id, archived: false })
    await employee().action('favoriteModule', { id: m.id, on: true })
    await colleague().action('favoriteModule', { id: m.id, on: true })
    await employee().action('favoriteModule', { id: m.id, on: false })
    expect((await employee().collection('modules').get(m.id))?.favorites).toEqual([COLLEAGUE])
  })

  it('[S72] a module carries web links that its space edits, and an archived module takes no new ones', async () => {
    const s = await space(employee())
    const m = (await employee().action('createModule', { space: s.id, name: 'Docs', status: 'completed' })) as unknown as Module
    expect(await failure(employee().action('addModuleLink', { module: m.id, url: 'javascript:alert(1)' }))).toMatchObject({ status: 400 })
    const link = (await employee().action('addModuleLink', { module: m.id, url: 'https://example.com/spec', title: ' Spec ' })) as { id: string }
    expect(await employee().collection('moduleLinks').get(link.id)).toMatchObject({ module: m.id, url: 'https://example.com/spec', title: 'Spec' })
    await colleague().action('editModuleLink', { id: link.id, title: '' })
    expect((await employee().collection('moduleLinks').get(link.id))?.title ?? null).toBeNull()
    await employee().action('archiveModule', { id: m.id, archived: true })
    expect(await failure(employee().action('addModuleLink', { module: m.id, url: 'https://example.com/other' }))).toMatchObject({ status: 409 })
    await employee().action('removeModuleLink', { id: link.id })
    expect(await employee().collection('moduleLinks').list({ where: { module: m.id } })).toEqual([])
  })

  it('[S51] requests wait in the intake of a space until a member accepts, declines, snoozes or marks them as duplicates, and stay off the board and lists meanwhile', async () => {
    const s = await space(employee())
    expect(await failure(colleague().action('submitRequest', { space: s.id, title: 'Too early' }))).toMatchObject({ status: 409 })
    await employee().action('updateSpace', { id: s.id, intake: true })
    const ask = async (title: string) => (await colleague().action('submitRequest', { space: s.id, title, description: 'Please' })) as { id: string; key: string }
    const a = await ask('Dark mode')
    const b = await ask('Export to PDF')
    const c = await ask('Night theme')
    const d = await ask('Later maybe')
    const pending = async () => ((await employee().action('listRequests', { space: s.id })) as { tasks: KeyedTask[] }).tasks.map((x) => x.task.title).sort()
    expect(await pending()).toEqual(['Dark mode', 'Export to PDF', 'Later maybe', 'Night theme'])
    expect(((await employee().action('listTasks', { space: s.id, group: 'all' })) as TaskList).tasks).toEqual([])
    const accepted = (await employee().action('triageRequest', { id: a.id, decision: 'accept' })) as unknown as Task
    expect(accepted).toMatchObject({ state: 'todo' })
    expect(accepted.intake ?? null).toBeNull()
    expect(await notices(colleague(), 'Your request was accepted', a.id)).toBe(1)
    await employee().action('triageRequest', { id: b.id, decision: 'decline' })
    await employee().action('triageRequest', { id: c.id, decision: 'duplicate', of: a.key })
    expect(await failure(employee().action('triageRequest', { id: d.id, decision: 'snooze', until: '2020-01-01' }))).toMatchObject({ code: 'invalid' })
    await employee().action('triageRequest', { id: d.id, decision: 'snooze', until: '2099-01-01' })
    expect(await pending()).toEqual([])
    const by = async (status: string) => ((await employee().action('listRequests', { space: s.id, status })) as { tasks: KeyedTask[] }).tasks.map((x) => x.task.title)
    expect([await by('declined'), await by('duplicate'), await by('snoozed')]).toEqual([['Export to PDF'], ['Night theme'], ['Later maybe']])
    expect(((await employee().action('taskDetail', { id: c.id })) as TaskDetail).relations.map((r) => [r.kind, r.task.title])).toEqual([['duplicates', 'Dark mode']])
    expect(((await employee().action('listTasks', { space: s.id, group: 'all' })) as TaskList).tasks.map((x) => x.task.title)).toEqual(['Dark mode'])
    expect(await failure(employee().action('triageRequest', { id: a.id, decision: 'decline' }))).toMatchObject({ status: 409 })
  })

  it('[S80] a saved view keeps a description and an icon of the space icons, and workspace views narrow to one space', async () => {
    const s = await space(employee())
    const state = { display: { layout: 'list' }, filters: {} }
    const view = (await employee().action('saveView', { space: s.id, name: 'Bugs', description: 'Open bugs', icon: 'code', state })) as unknown as SavedView
    expect(view).toMatchObject({ name: 'Bugs', description: 'Open bugs', icon: 'code' })
    expect(await failure(employee().action('saveView', { id: view.id, name: 'Bugs', icon: 'rocket-ship', state }))).toMatchObject({ code: 'invalid' })
    const cleared = (await employee().action('saveView', { id: view.id, name: 'Bugs', state })) as unknown as SavedView
    expect(cleared.icon ?? null).toBeNull()
    const other = await space(employee())
    const tag = newKey()
    const a = await task(employee(), { space: s.id, title: `Here ${tag}` })
    await task(employee(), { space: other.id, title: `There ${tag}` })
    const found = ((await employee().action('findTasks', { space: s.id, title: tag })) as { tasks: KeyedTask[] }).tasks.map((x) => x.key)
    expect(found).toEqual([a.key])
  })

  it('[S81] a request carries priority, assignees, labels and a due date, and the intake filters, orders, pages and counts its requests per status', async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, intake: true })
    const label = await employee().collection('labels').insert({ name: `ask-${newKey()}` })
    const first = (await colleague().action('submitRequest', { space: s.id, title: 'First', priority: 4, assignees: [MEMBER], labels: [label.id], due: '2099-01-31' })) as Made
    await colleague().action('submitRequest', { space: s.id, title: 'Second' })
    await member().action('submitRequest', { space: s.id, title: 'Third' })
    expect(await employee().collection('tasks').get(first.id)).toMatchObject({ priority: 4, assignees: [MEMBER], labels: [label.id], due: '2099-01-31', intake: 'pending' })
    expect(await failure(colleague().action('submitRequest', { space: s.id, title: 'Nobody', assignees: ['not-a-person'] }))).toMatchObject({ code: 'invalid' })
    const list = async (input: Record<string, unknown>) => (await employee().action('listRequests', { space: s.id, ...input })) as RequestList
    const names = async (input: Record<string, unknown>) => (await list(input)).tasks.map((x) => x.task.title)
    expect(await names({})).toEqual(['Third', 'Second', 'First'])
    expect(await names({ ascending: true })).toEqual(['First', 'Second', 'Third'])
    expect(await names({ priority: 4 })).toEqual(['First'])
    expect(await names({ assignee: MEMBER })).toEqual(['First'])
    expect(await names({ label: label.id })).toEqual(['First'])
    expect(await names({ author: MEMBER })).toEqual(['Third'])
    const day = ((await employee().collection('tasks').get(first.id)) as unknown as Task).createdAt.slice(0, 10)
    const yesterday = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)
    expect((await names({ createdFrom: day, createdTo: day })).length).toBe(3)
    expect(await names({ createdTo: yesterday })).toEqual([])
    expect(await names({ updatedFrom: day, author: COLLEAGUE, ascending: true })).toEqual(['First', 'Second'])
    const paged = await list({ ascending: true, limit: 1, offset: 1 })
    expect([paged.tasks.map((x) => x.task.title), paged.total]).toEqual([['Second'], 3])
    await employee().action('triageRequest', { id: first.id, decision: 'decline' })
    expect((await list({})).counts).toEqual({ pending: 2, snoozed: 0, declined: 1, duplicate: 0 })
    expect((await list({ author: MEMBER })).counts).toEqual({ pending: 1, snoozed: 0, declined: 0, duplicate: 0 })
  })

  it('[S82] a snoozed request is brought back to pending at once, and only a snoozed one', async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, intake: true })
    const ask = (await colleague().action('submitRequest', { space: s.id, title: 'Later' })) as Made
    expect(await failure(employee().action('triageRequest', { id: ask.id, decision: 'unsnooze' }))).toMatchObject({ status: 409 })
    await employee().action('triageRequest', { id: ask.id, decision: 'snooze', until: '2099-01-01' })
    const back = (await employee().action('triageRequest', { id: ask.id, decision: 'unsnooze' })) as unknown as Task
    expect([back.intake, back.snoozedUntil ?? null]).toEqual(['pending', null])
    expect(((await employee().action('listRequests', { space: s.id })) as RequestList).tasks.map((x) => x.task.id)).toEqual([ask.id])
  })

  it('[S83] who sent a request or an admin of the space deletes it while it is in intake, with its comments and relations', async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, intake: true })
    const ask = (await colleague().action('submitRequest', { space: s.id, title: 'Remove me' })) as Made
    const twin = (await colleague().action('submitRequest', { space: s.id, title: 'Remove me too' })) as Made
    const kept = await task(employee(), { space: s.id, title: 'Kept' })
    await employee().action('addComment', { task: ask.id, text: 'Why?' })
    await employee().action('triageRequest', { id: twin.id, decision: 'duplicate', of: ask.id })
    expect(await failure(member().action('deleteRequest', { id: ask.id }))).toMatchObject({ code: 'forbidden' })
    await colleague().action('deleteRequest', { id: ask.id })
    expect(await employee().collection('tasks').get(ask.id).catch(() => null)).toBeNull()
    expect(await employee().collection('comments').list({ where: { task: ask.id } })).toEqual([])
    await employee().action('deleteRequest', { id: twin.id })
    expect(await failure(employee().action('deleteRequest', { id: kept.id }))).toMatchObject({ status: 409 })
  })

  it('[S55] a task draft is seen and changed only by who wrote it, and is deleted by them', async () => {
    const s = await space(employee())
    const draft = (await employee().collection('drafts').insert({ person: EMPLOYEE, space: s.id, title: 'Half an idea', priority: 2 })) as { id: string }
    expect(await employee().collection('drafts').get(draft.id)).toMatchObject({ title: 'Half an idea', priority: 2 })
    expect(await colleague().collection('drafts').get(draft.id)).toBeNull()
    expect((await colleague().collection('drafts').list({ where: { space: s.id } })).length).toBe(0)
    await failure(colleague().collection('drafts').update(draft.id, { title: 'Mine now' }))
    expect(await failure(colleague().collection('drafts').insert({ person: EMPLOYEE, space: s.id, title: 'For you' }))).toBeTruthy()
    await employee().collection('drafts').delete(draft.id)
    expect(await employee().collection('drafts').get(draft.id)).toBeNull()
  })

  it('[S56] quick links and stickies on Home are seen and changed only by who keeps them', async () => {
    const link = (await employee().collection('quickLinks').insert({ person: EMPLOYEE, title: 'Handbook', url: 'https://example.com/handbook' })) as { id: string }
    const note = (await employee().collection('stickies').insert({ person: EMPLOYEE, text: 'Call the printer' })) as { id: string }
    expect(await employee().collection('quickLinks').get(link.id)).toMatchObject({ title: 'Handbook' })
    expect(await colleague().collection('quickLinks').get(link.id)).toBeNull()
    expect(await colleague().collection('stickies').get(note.id)).toBeNull()
    await failure(colleague().collection('stickies').update(note.id, { text: 'Changed' }))
    expect(await employee().collection('stickies').get(note.id)).toMatchObject({ text: 'Call the printer' })
    await employee().collection('stickies').delete(note.id)
    await employee().collection('quickLinks').delete(link.id)
    expect(await employee().collection('stickies').get(note.id)).toBeNull()
  })

  it('[S57] each person keeps their own favourite spaces, and admins give a space an icon and a colour', async () => {
    const s = await space(employee())
    await employee().action('favoriteSpace', { id: s.id, on: true })
    await colleague().action('favoriteSpace', { id: s.id, on: true })
    await colleague().action('favoriteSpace', { id: s.id, on: false })
    expect(((await employee().collection('spaces').get(s.id)) as unknown as Space).favorites).toEqual([EMPLOYEE])
    await employee().action('updateSpace', { id: s.id, icon: 'code', color: 'teal' })
    expect(await employee().collection('spaces').get(s.id)).toMatchObject({ icon: 'code', color: 'teal' })
    expect(await failure(employee().action('updateSpace', { id: s.id, icon: 'not-an-icon' }))).toMatchObject({ status: 400 })
    expect(await failure(colleague().action('updateSpace', { id: s.id, color: 'red' }))).toMatchObject({ code: 'forbidden' })
    await employee().action('updateSpace', { id: s.id, icon: '', color: '' })
    const cleared = (await employee().collection('spaces').get(s.id)) as unknown as Space
    expect([cleared.icon ?? null, cleared.color ?? null]).toEqual([null, null])
  })

  it('[S58] workspace analytics count tasks per space split by priority, and leave out spaces the person does not read', async () => {
    const a = await space(employee())
    const hidden = await space(employee(), { private: true })
    await task(employee(), { space: a.id, title: 'Urgent one', priority: 4 })
    await task(employee(), { space: a.id, title: 'Urgent two', priority: 4 })
    await task(employee(), { space: a.id, title: 'Low one', priority: 1 })
    await task(employee(), { space: hidden.id, title: 'Secret', priority: 4 })
    const mine = (await employee().action('workspaceAnalytics', { x: 'space', split: 'priority' })) as Analytics
    const at = mine.x.findIndex((g) => g.id === a.id)
    const column = (p: string) => mine.values[mine.split.findIndex((s) => s.id === p)]![at]
    expect([column('4'), column('1'), column('0')]).toEqual([2, 1, 0])
    expect(mine.x.some((g) => g.id === hidden.id)).toBe(true)
    const theirs = (await colleague().action('workspaceAnalytics', { x: 'space' })) as Analytics
    expect(theirs.x.some((g) => g.id === hidden.id)).toBe(false)
    expect(theirs.values[0]![theirs.x.findIndex((g) => g.id === a.id)]).toBe(3)
  })

  it('[S59] a person\'s profile lists the tasks assigned to them that the viewer reads', async () => {
    const s = await space(employee())
    const tag = newKey()
    const theirs = await task(employee(), { space: s.id, title: `For the colleague ${tag}`, assignees: [COLLEAGUE] })
    const hidden = await space(employee(), { private: true })
    const secret = await task(employee(), { space: hidden.id, title: `Private for the colleague ${tag}`, assignees: [COLLEAGUE] })
    const seen = ((await member().action('findTasks', { mine: 'assigned', person: COLLEAGUE, title: tag })) as { tasks: KeyedTask[] }).tasks.map((x) => x.task.id)
    expect(seen).toContain(theirs.id)
    expect(seen).not.toContain(secret.id)
  })

  it('[S60] what a person opened last is theirs alone, one entry per task or space', async () => {
    const s = await space(employee())
    const at = new Date().toISOString()
    await employee().collection('recents').insert({ person: EMPLOYEE, kind: 'space', target: s.id, at })
    expect(await failure(employee().collection('recents').insert({ person: EMPLOYEE, kind: 'space', target: s.id, at }))).toMatchObject({ code: 'conflict' })
    expect((await colleague().collection('recents').list({ where: { target: s.id } })).length).toBe(0)
    expect((await employee().collection('recents').list({ where: { target: s.id } })).length).toBe(1)
  })

  it('[S61] work item types carry custom properties whose values are checked, kept per type and filtered on', async () => {
    const s = await space(employee())
    expect(await failure(colleague().action('addTaskType', { space: s.id, name: 'Nope' }))).toMatchObject({ code: 'forbidden' })
    const bug = (await employee().action('addTaskType', { space: s.id, name: 'Bug', icon: 'code' })) as unknown as TaskType
    const idea = (await employee().action('addTaskType', { space: s.id, name: 'Idea' })) as unknown as TaskType
    const severity = (await employee().action('addTaskField', { taskType: bug.id, name: 'Severity', kind: 'select', options: ['Low', 'High'] })) as unknown as TaskField
    const points = (await employee().action('addTaskField', { taskType: bug.id, name: 'Points', kind: 'number' })) as unknown as TaskField
    const link = (await employee().action('addTaskField', { taskType: bug.id, name: 'Report', kind: 'url' })) as unknown as TaskField
    const impact = (await employee().action('addTaskField', { taskType: idea.id, name: 'Impact', kind: 'text' })) as unknown as TaskField
    const high = severity.options!.find((o) => o.label === 'High')!.id
    const renamed = (await employee().action('updateTaskField', { id: severity.id, name: 'Priority level', options: [...severity.options!, { label: 'Critical' }] })) as unknown as TaskField
    expect([renamed.name, renamed.options!.find((o) => o.label === 'High')!.id, renamed.options!.length]).toEqual(['Priority level', high, 3])
    expect(await failure(employee().action('updateTaskField', { id: points.id, options: ['x'] }))).toMatchObject({ status: 400 })
    expect(((await employee().action('updateTaskType', { id: idea.id, name: 'Feature', icon: 'sparkles' })) as unknown as TaskType).name).toBe('Feature')
    const extra = (await employee().action('addTaskField', { taskType: idea.id, name: 'Extra', kind: 'checkbox' })) as unknown as TaskField
    await employee().action('removeTaskField', { id: extra.id })
    expect(await employee().collection('taskFields').get(extra.id)).toBeNull()
    const made = await task(employee(), { space: s.id, title: 'Crash on save', type: bug.id, values: { [severity.id]: high, [points.id]: '3' } })
    expect(made.task).toMatchObject({ type: bug.id, values: { [severity.id]: high, [points.id]: '3' } })
    expect(await failure(employee().action('createTask', { space: s.id, title: 'Bad', type: bug.id, values: { [severity.id]: 'nope' } }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('createTask', { space: s.id, title: 'Bad', type: bug.id, values: { [impact.id]: 'x' } }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('createTask', { space: s.id, title: 'Bad', values: { [points.id]: '1' } }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('updateTask', { id: made.id, values: { [link.id]: 'ftp://x' } }))).toMatchObject({ status: 400 })
    await employee().action('updateTask', { id: made.id, values: { [link.id]: 'https://example.com/r/1', [severity.id]: null } })
    expect(((await employee().collection('tasks').get(made.id)) as unknown as Task).values).toEqual({ [points.id]: '3', [link.id]: 'https://example.com/r/1' })
    const copy = (await employee().action('copyTask', { id: made.id })) as { task: Task }
    expect(copy.task).toMatchObject({ type: bug.id, values: { [points.id]: '3' } })
    expect(((await employee().action('listTasks', { space: s.id, type: bug.id, group: 'all' })) as TaskList).tasks.map((x) => x.task.id).sort()).toEqual([made.id, copy.task.id].sort())
    await employee().action('updateTask', { id: made.id, type: idea.id })
    const moved = (await employee().collection('tasks').get(made.id)) as unknown as Task
    expect([moved.type, moved.values ?? null]).toEqual([idea.id, null])
    expect(await failure(employee().action('removeTaskType', { id: bug.id }))).toMatchObject({ code: 'conflict' })
    await employee().action('updateTask', { id: copy.task.id, clear: ['type'] })
    await employee().action('removeTaskType', { id: bug.id })
    expect(await employee().collection('taskTypes').get(bug.id)).toBeNull()
    expect(await employee().collection('taskFields').get(severity.id)).toBeNull()
  })

  it('[S62] admins keep task templates with a type and its property values, checked like a task', async () => {
    const s = await space(employee())
    const bug = (await employee().action('addTaskType', { space: s.id, name: 'Bug' })) as unknown as TaskType
    const severity = (await employee().action('addTaskField', { taskType: bug.id, name: 'Severity', kind: 'select', options: ['Low', 'High'] })) as unknown as TaskField
    const high = severity.options!.find((o) => o.label === 'High')!.id
    expect(await failure(colleague().action('saveTemplate', { space: s.id, name: 'Mine' }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(employee().action('saveTemplate', { space: s.id, name: 'Loose', values: { [severity.id]: high } }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('saveTemplate', { space: s.id, name: 'Wrong', type: bug.id, values: { [severity.id]: 'nope' } }))).toMatchObject({ status: 400 })
    const made = (await employee().action('saveTemplate', { space: s.id, name: 'Bug report', title: 'Bug: ', type: bug.id, priority: 3, assignees: [COLLEAGUE], values: { [severity.id]: high } })) as unknown as TaskTemplate
    expect(made).toMatchObject({ name: 'Bug report', title: 'Bug: ', type: bug.id, priority: 3, assignees: [COLLEAGUE], values: { [severity.id]: high } })
    const changed = (await employee().action('saveTemplate', { space: s.id, id: made.id, name: 'Crash report', type: bug.id })) as unknown as TaskTemplate
    expect([changed.name, changed.title ?? null, changed.values ?? null]).toEqual(['Crash report', null, null])
    expect((await colleague().collection('taskTemplates').list({ where: { space: s.id } })).length).toBe(1)
    await employee().action('removeTemplate', { id: made.id })
    expect(await employee().collection('taskTemplates').get(made.id)).toBeNull()
  })

  it('[S63] only done or cancelled tasks are archived, and a task is deleted with its comments and relations by who made it or an admin', async () => {
    const s = await space(employee())
    const open = await task(employee(), { space: s.id, title: 'Still open' })
    expect(await failure(employee().action('archiveTask', { id: open.id, archived: true }))).toMatchObject({ code: 'conflict' })
    const parent = await task(employee(), { space: s.id, title: 'Parent' })
    const child = await task(employee(), { space: s.id, title: 'Child', parent: parent.id })
    await employee().action('addComment', { task: parent.id, text: 'A note' })
    await employee().action('relate', { task: parent.id, other: open.id, kind: 'blocks' })
    expect(await failure(colleague().action('deleteTask', { id: parent.id }))).toMatchObject({ code: 'forbidden' })
    await employee().action('deleteTask', { id: parent.id })
    expect(await employee().collection('tasks').get(parent.id)).toBeNull()
    expect((await employee().collection('comments').list({ where: { task: parent.id } })).length).toBe(0)
    expect((await employee().collection('relations').list({ where: { other: open.id } })).length).toBe(0)
    expect(((await employee().collection('tasks').get(child.id)) as unknown as Task).parent ?? null).toBeNull()
  })

  it('[S64] filters take several values, created by and date ranges; order flips on request; lists count subtasks, files and links; empty stages hide on request', async () => {
    const s = await space(employee())
    const a = await task(employee(), { space: s.id, title: 'Alpha', priority: 4, start: '2027-03-01' })
    const b = await task(employee(), { space: s.id, title: 'Beta', priority: 1, start: '2027-03-10' })
    const c = await task(colleague(), { space: s.id, title: 'Gamma', priority: 2, stage: stageNamed(s, 'In progress').id })
    await task(employee(), { space: s.id, title: 'Child', parent: a.id })
    await employee().action('addLink', { task: a.id, url: 'https://example.com/spec' })
    const titles = async (input: Record<string, unknown>) => ((await employee().action('listTasks', { space: s.id, group: 'all', ...input })) as TaskList).tasks.map((x) => x.task.title)
    expect((await titles({ priority: [4, 1] })).sort()).toEqual(['Alpha', 'Beta'])
    expect(await titles({ author: COLLEAGUE })).toEqual(['Gamma'])
    expect(await titles({ state: ['started'] })).toEqual(['Gamma'])
    expect(await titles({ stage: [stageNamed(s, 'In progress').id, stageNamed(s, 'Done').id] })).toEqual(['Gamma'])
    expect(await titles({ startFrom: '2027-03-05', startBy: '2027-03-31' })).toEqual(['Beta'])
    expect(await titles({ orderBy: 'priority', direction: 'asc', topLevel: true })).toEqual(['Beta', 'Gamma', 'Alpha'])
    expect(await failure(employee().action('listTasks', { space: s.id, priority: [9] }))).toMatchObject({ status: 400 })
    const counted = ((await employee().action('listTasks', { space: s.id, group: 'all', topLevel: true })) as TaskList).tasks.find((x) => x.task.id === a.id)!
    expect(counted.counts).toEqual({ subtasks: 1, attachments: 0, links: 1 })
    const board = (await employee().action('board', { space: s.id, empty: false })) as Board
    expect(board.columns.map((col) => col.name)).toEqual(['To do', 'In progress'])
    expect(c.id).toBeTruthy()
    expect(b.id).toBeTruthy()
  })

  it('[S100] an existing task gets, changes and loses its parent: a top-level task of its space, never itself, and not when it has subtasks', async () => {
    const s = await space(employee())
    const other = await space(employee())
    const parent = await task(employee(), { space: s.id, title: 'Parent' })
    const next = await task(employee(), { space: s.id, title: 'Next parent' })
    const loose = await task(employee(), { space: s.id, title: 'Loose' })
    const elsewhere = await task(employee(), { space: other.id, title: 'Elsewhere' })
    const parentOf = async (id: string) => ((await employee().collection('tasks').get(id)) as unknown as Task).parent ?? null
    await employee().action('updateTask', { id: loose.id, parent: parent.id })
    expect(await parentOf(loose.id)).toBe(parent.id)
    expect(((await employee().action('taskDetail', { id: parent.id })) as TaskDetail).subtasks.map((x) => x.id)).toEqual([loose.id])
    await employee().action('updateTask', { id: loose.id, parent: next.id })
    expect(await parentOf(loose.id)).toBe(next.id)
    expect(await failure(employee().action('updateTask', { id: loose.id, parent: loose.id }))).toMatchObject({ code: 'invalid' })
    expect(await failure(employee().action('updateTask', { id: loose.id, parent: elsewhere.id }))).toMatchObject({ code: 'invalid' })
    const grand = await task(employee(), { space: s.id, title: 'Grandchild' })
    expect(await failure(employee().action('updateTask', { id: grand.id, parent: loose.id }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('updateTask', { id: next.id, parent: parent.id }))).toMatchObject({ code: 'conflict' })
    await employee().action('updateTask', { id: loose.id, clear: ['parent'] })
    expect(await parentOf(loose.id)).toBeNull()
    expect(((await employee().action('taskActivity', { id: loose.id })) as { entries: Activity[] }).entries.filter((e) => e.field === 'parent').map((e) => [e.from, e.to])).toEqual([[null, 'Parent'], ['Parent', 'Next parent'], ['Next parent', null]])
  })

  it('[S53] people react to tasks and comments, tasks are copied, earlier descriptions come back, and tasks export as CSV or JSON', async () => {
    const s = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Ship, "fast"', description: 'First', priority: 3, assignees: [COLLEAGUE] })
    const said = (await employee().action('addComment', { task: t.id, text: 'Looks good' })) as { id: string }
    await employee().action('react', { task: t.id, emoji: '👍' })
    await colleague().action('react', { task: t.id, emoji: '👍' })
    await colleague().action('react', { task: t.id, comment: said.id, emoji: '🎉' })
    const sums = async () => ((await employee().action('taskDetail', { id: t.id })) as TaskDetail).reactions.map((r) => [r.comment, r.emoji, r.count, r.mine])
    expect(await sums()).toEqual([[null, '👍', 2, true], [said.id, '🎉', 1, false]])
    await employee().action('react', { task: t.id, emoji: '👍' })
    expect(await sums()).toEqual([[null, '👍', 1, false], [said.id, '🎉', 1, false]])
    const copy = (await employee().action('copyTask', { id: t.id })) as { id: string; key: string; task: Task }
    expect(copy.task).toMatchObject({ title: 'Ship, "fast"', priority: 3, assignees: [COLLEAGUE], description: 'First', stage: t.task.stage })
    expect(copy.key).not.toBe(t.key)
    await employee().action('updateTask', { id: t.id, description: 'Second' })
    const versions = ((await employee().action('descriptionHistory', { id: t.id })) as { versions: Array<{ text: string | null }> }).versions.map((v) => v.text)
    expect(versions).toEqual(['Second', 'First'])
    const csv = (await employee().action('exportTasks', { space: s.id, format: 'csv' })) as { name: string; content: string; count: number }
    expect(csv.count).toBe(2)
    expect(csv.name).toMatch(new RegExp(`^${s.key}-\\d{4}-\\d{2}-\\d{2}\\.csv$`))
    expect(csv.content.split('\r\n')[0]).toBe('key,title,stage,state,priority,assignees,labels,estimate,cycle,modules,start,due,created,closed,description')
    expect(csv.content).toContain(`${t.key},"Ship, ""fast""",To do,todo,high,${TEST_PEOPLE.colleague.name}`)
    const json = JSON.parse(((await employee().action('exportTasks', { space: s.id, format: 'json' })) as { content: string }).content) as Array<{ key: string }>
    expect(json.map((r) => r.key).sort()).toEqual([t.key, copy.key].sort())
  })
})

describe('space settings and personal pages', () => {
  it('[S90] an admin changes the key of a space, and its tasks are found by the new key only; a key is checked and unique', async () => {
    const s = await space(employee())
    const other = await space(employee())
    const t = await task(employee(), { space: s.id, title: 'Keyed' })
    const key = newKey().slice(0, 6)
    expect(await failure(colleague().action('updateSpace', { id: s.id, key }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(employee().action('updateSpace', { id: s.id, key: 'X1' }))).toMatchObject({ code: 'invalid' })
    expect(await failure(employee().action('updateSpace', { id: s.id, key: other.key }))).toMatchObject({ code: 'conflict' })
    await employee().action('updateSpace', { id: s.id, key: key.toLowerCase() })
    expect(((await employee().action('findTask', { key: `${key}-1` })) as Made).id).toBe(t.id)
    expect(await failure(employee().action('findTask', { key: t.key }))).toMatchObject({ code: 'not_found' })
  })

  it('[S91] a space has a lead and a default assignee among its members, who gets new tasks that name nobody', async () => {
    const s = await space(employee())
    expect(await failure(employee().action('updateSpace', { id: s.id, defaultAssignee: COLLEAGUE }))).toMatchObject({ code: 'invalid' })
    await employee().action('addMembers', { space: s.id, people: [COLLEAGUE], role: 'admin' })
    expect(((await employee().collection('members').list({ where: { space: s.id, person: COLLEAGUE } })) as unknown as Member[])[0]?.role).toBe('admin')
    await employee().action('updateSpace', { id: s.id, lead: EMPLOYEE, defaultAssignee: COLLEAGUE })
    expect(await employee().collection('spaces').get(s.id)).toMatchObject({ lead: EMPLOYEE, defaultAssignee: COLLEAGUE })
    expect((await task(employee(), { space: s.id, title: 'Nobody named' })).task.assignees).toEqual([COLLEAGUE])
    expect((await task(employee(), { space: s.id, title: 'Me', assignees: [EMPLOYEE] })).task.assignees).toEqual([EMPLOYEE])
    expect((await task(employee(), { space: s.id, title: 'Nobody', assignees: [] })).task.assignees ?? []).toEqual([])
    await employee().action('updateSpace', { id: s.id, defaultAssignee: '' })
    expect((await task(employee(), { space: s.id, title: 'Plain' })).task.assignees ?? []).toEqual([])
  })

  it('[S92] new tasks start in the default stage, which cannot be removed; untouched tasks are cancelled into a cancelled stage only', async () => {
    const s = await space(employee())
    const review = stageNamed(s, 'In review')
    expect(await failure(employee().action('updateSpace', { id: s.id, defaultStage: 'nope' }))).toMatchObject({ code: 'invalid' })
    await employee().action('updateSpace', { id: s.id, defaultStage: review.id })
    expect((await task(employee(), { space: s.id, title: 'Starts in review' })).task.stage).toBe(review.id)
    expect((await task(employee(), { space: s.id, title: 'Chosen', stage: stageNamed(s, 'Done').id })).task.stage).toBe(stageNamed(s, 'Done').id)
    expect(await failure(employee().action('removeStage', { id: review.id }))).toMatchObject({ code: 'conflict' })
    expect(await failure(employee().action('updateSpace', { id: s.id, closeStage: stageNamed(s, 'Done').id }))).toMatchObject({ code: 'invalid' })
    const wontfix = (await employee().action('addStage', { space: s.id, name: 'Won\'t fix', category: 'cancelled' })) as unknown as Stage
    await employee().action('updateSpace', { id: s.id, closeStage: wontfix.id, autoClose: 4 })
    expect(await employee().collection('spaces').get(s.id)).toMatchObject({ closeStage: wontfix.id, autoClose: 4 })
    expect(await employee().action('runAutomation', { space: s.id })).toEqual({ archived: 0, closed: 0 })
  })

  it('[S93] an admin gives a stage a colour and a description, when adding it or later', async () => {
    const s = await space(employee())
    expect(await failure(employee().action('addStage', { space: s.id, name: 'QA', category: 'started', color: 'blue' }))).toMatchObject({ code: 'invalid' })
    const qa = (await employee().action('addStage', { space: s.id, name: 'QA', category: 'started', color: '#2563eb', description: 'Checked by a tester' })) as unknown as Stage
    expect([qa.color, qa.description]).toEqual(['#2563eb', 'Checked by a tester'])
    const todo = stageNamed(s, 'To do')
    expect(await failure(employee().action('renameStage', { id: todo.id, name: 'To do', color: 'green' }))).toMatchObject({ code: 'invalid' })
    await employee().action('renameStage', { id: todo.id, name: 'Ready', color: '#16a34a', description: '  Picked for the next days ' })
    expect(await employee().collection('stages').get(todo.id)).toMatchObject({ name: 'Ready', color: '#16a34a', description: 'Picked for the next days' })
    await employee().action('renameStage', { id: todo.id, name: 'Ready', color: '', description: '' })
    const cleared = (await employee().collection('stages').get(todo.id)) as unknown as Stage
    expect([cleared.color ?? null, cleared.description ?? null]).toEqual([null, null])
  })

  it('[S94] a space with views turned off takes no new saved views until they are on again', async () => {
    const s = await space(employee())
    const state = { display: { layout: 'list' } }
    await employee().action('updateSpace', { id: s.id, views: false })
    expect(await failure(employee().action('saveView', { space: s.id, name: 'Blocked', state }))).toMatchObject({ code: 'conflict' })
    await employee().action('saveView', { name: 'Workspace view', state })
    await employee().action('updateSpace', { id: s.id, views: true })
    expect(((await employee().action('saveView', { space: s.id, name: 'Allowed', state })) as unknown as SavedView).name).toBe('Allowed')
  })

  const twoSpaces = async () => {
    const a = await space(employee())
    const b = await space(employee())
    const first = await task(employee(), { space: a.id, title: 'A one', assignees: [EMPLOYEE] })
    await task(employee(), { space: a.id, title: 'A two', assignees: [EMPLOYEE] })
    await task(employee(), { space: b.id, title: 'B one', assignees: [EMPLOYEE] })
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
    const only = (await employee().action('workspaceAnalytics', { x: 'space', spaces: [a.id] })) as Analytics
    expect([only.x.map((g) => g.id), only.total]).toEqual([[a.id], 2])
    const overview = (await employee().action('analyticsOverview', { spaces: [a.id, b.id] })) as AnalyticsOverview
    expect(overview).toMatchObject({ spaces: 2, people: 1, tasks: 3, cycles: 0, intake: 0 })
    expect(overview.active.filter((x) => [a.id, b.id].includes(x.space.id)).map((x) => [x.space.id, x.total, x.closed]).sort()).toEqual([[a.id, 2, 0], [b.id, 1, 0]].sort())
    const trend = (await employee().action('analyticsTrend', { spaces: [a.id, b.id] })) as AnalyticsTrend
    expect([trend.by, trend.x.at(-1), trend.created.at(-1), trend.resolved.at(-1)]).toEqual(['month', `${first.task.createdAt.slice(0, 7)}-01`, 3, 0])
    expect(await failure(employee().action('analyticsOverview', { spaces: ['nope'] }))).toMatchObject({ code: 'invalid' })
  })

  it('[S150] the analytics overview counts admins and members, every request that went through intake and saved views, and lists every space read with its closed share whatever spaces are named', async () => {
    const a = await space(employee())
    const other = await space(employee())
    await employee().action('addMembers', { space: a.id, people: [COLLEAGUE] })
    await employee().action('updateSpace', { id: a.id, intake: true, views: true })
    await task(employee(), { space: a.id, title: 'Open' })
    await task(employee(), { space: a.id, title: 'Shipped', stage: stageNamed(a, 'Done').id })
    await task(employee(), { space: a.id, title: 'Dropped', stage: stageNamed(a, 'Cancelled').id })
    const asked = (await colleague().action('submitRequest', { space: a.id, title: 'Please' })) as { id: string }
    await colleague().action('submitRequest', { space: a.id, title: 'Again' })
    await employee().action('triageRequest', { id: asked.id, decision: 'decline' })
    await employee().action('saveView', { space: a.id, name: 'Mine', state: { display: { layout: 'list' }, filters: {} } })
    const o = (await employee().action('analyticsOverview', { spaces: [a.id] })) as AnalyticsOverview
    expect(o).toMatchObject({ spaces: 1, people: 2, admins: 1, members: 1, tasks: 3, intake: 2, views: 1 })
    expect(o.active.find((x) => x.space.id === a.id)).toMatchObject({ total: 3, closed: 2 })
    expect(o.active.some((x) => x.space.id === other.id)).toBe(true)
  })

  it('[S151] created and resolved run per month for spaces and per day over a cycle; resolved are the tasks created then that are done now', async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, cycles: true })
    const today = ((await employee().collection('spaces').get(s.id)) as unknown as Space).createdAt!.slice(0, 10)
    const day = (offset: number) => new Date(Date.parse(today) + offset * 86_400_000).toISOString().slice(0, 10)
    const sprint = (await employee().action('createCycle', { space: s.id, name: 'Sprint', start: day(-2), end: day(3) })) as unknown as Cycle
    const draft = (await employee().action('createCycle', { space: s.id, name: 'Draft' })) as unknown as Cycle
    await task(employee(), { space: s.id, title: 'In sprint', cycle: sprint.id })
    await task(employee(), { space: s.id, title: 'Done in sprint', cycle: sprint.id, stage: stageNamed(s, 'Done').id })
    await task(employee(), { space: s.id, title: 'Outside' })
    const month = (await employee().action('analyticsTrend', { spaces: [s.id] })) as AnalyticsTrend
    expect([month.by, month.x, month.created, month.resolved]).toEqual(['month', [`${today.slice(0, 7)}-01`], [3], [1]])
    const daily = (await employee().action('analyticsTrend', { cycle: sprint.id })) as AnalyticsTrend
    expect(daily.by).toBe('day')
    expect(daily.x).toEqual([day(-2), day(-1), today, day(1), day(2), day(3)])
    expect([daily.created[2], daily.resolved[2], daily.created.reduce((a, b) => a + b, 0)]).toEqual([2, 1, 2])
    expect(((await employee().action('analyticsTrend', { cycle: draft.id })) as AnalyticsTrend).x).toEqual([])
  })

  it('[S152] customized analytics go along stages with their colours, due days, modules and the day created, split by any other property, over a module or a cycle', async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, modules: true })
    const mod = (await employee().action('createModule', { space: s.id, name: 'Checkout' })) as unknown as Module
    const one = await task(employee(), { space: s.id, title: 'One', priority: 4, due: '2027-01-15', modules: [mod.id] })
    await task(employee(), { space: s.id, title: 'Two', priority: 1, due: '2027-01-15', stage: stageNamed(s, 'Done').id })
    await task(employee(), { space: s.id, title: 'Three', priority: 4 })
    const read = async (input: Record<string, unknown>) => (await employee().action('workspaceAnalytics', { spaces: [s.id], ...input })) as Analytics
    const byStage = await read({ x: 'stage', split: 'priority' })
    const todo = stageNamed(s, 'To do')
    expect(byStage.x.map((g) => g.id).sort()).toEqual([todo.id, stageNamed(s, 'Done').id].sort())
    expect(byStage.x.find((g) => g.id === todo.id)?.color ?? null).toBe(todo.color ?? null)
    expect(byStage.values[byStage.split.findIndex((x) => x.id === '4')]![byStage.x.findIndex((g) => g.id === todo.id)]).toBe(2)
    const byDue = await read({ x: 'due' })
    expect([byDue.x.map((g) => g.id), byDue.values[0]]).toEqual([['2027-01-15', NONE], [2, 1]])
    const byModule = await read({ x: 'module', split: 'state' })
    expect(byModule.x.map((g) => g.id)).toEqual([mod.id, NONE])
    expect(byModule.values[byModule.split.findIndex((x) => x.id === 'done')]![1]).toBe(1)
    const byCreated = await read({ x: 'created', split: 'priority' })
    expect([byCreated.x.map((g) => g.id), byCreated.total]).toEqual([[one.task.createdAt.slice(0, 10)], 3])
    expect(byCreated.values[byCreated.split.findIndex((x) => x.id === '4')]![0]).toBe(2)
    const inModule = (await employee().action('workspaceAnalytics', { module: mod.id, x: 'priority' })) as Analytics
    expect(inModule.total).toBe(1)
    expect(await failure(employee().action('workspaceAnalytics', { module: '00000000-0000-4000-8000-000000000000', x: 'priority' }))).toMatchObject({ code: 'not_found' })
  })
})

describe('spaces in the navigation and the spaces list', () => {
  it('[S110] a new space takes its icon, colour and lead at once, and the lead becomes an admin of it', async () => {
    const key = newKey()
    const made = (await employee().action('createSpace', { name: `Lead ${key}`, key, lead: COLLEAGUE, icon: 'code', color: 'teal' })) as Made
    expect(await employee().collection('spaces').get(made.id)).toMatchObject({ lead: COLLEAGUE, icon: 'code', color: 'teal', cycles: true, modules: true })
    expect(((await employee().collection('members').list({ where: { space: made.id, person: COLLEAGUE } })) as unknown as Member[])[0]?.role).toBe('admin')
    expect(await failure(employee().action('createSpace', { name: 'Bad', key: newKey(), icon: 'not-an-icon' }))).toMatchObject({ status: 400 })
    expect(await failure(employee().action('createSpace', { name: 'Bad', key: newKey(), lead: 'nobody' }))).toMatchObject({ status: 400 })
  })

  it('[S111] an admin deletes a space with its tasks, their comments and relations, its cycles, modules, views, drafts and members; others may not', async () => {
    const s = await space(employee())
    const other = await space(employee())
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    const a = await task(employee(), { space: s.id, title: 'Goes' })
    const b = await task(employee(), { space: s.id, title: 'Goes too', parent: a.id })
    const stays = await task(employee(), { space: other.id, title: 'Stays' })
    await employee().action('addComment', { task: a.id, text: 'A note' })
    await employee().action('relate', { task: stays.id, other: a.id, kind: 'relates' })
    await employee().action('createModule', { space: s.id, name: 'Gone' })
    await employee().action('saveView', { space: s.id, name: 'Gone', state: { display: {}, filters: {} } })
    await colleague().action('saveView', { space: s.id, name: 'Only mine', state: { display: {}, filters: {} } })
    await colleague().collection('drafts').insert({ person: COLLEAGUE, space: s.id, title: 'Half' })
    expect(await failure(colleague().action('deleteSpace', { id: s.id }))).toMatchObject({ code: 'forbidden' })
    await employee().action('deleteSpace', { id: s.id })
    expect(await employee().collection('spaces').get(s.id)).toBeNull()
    expect(await employee().collection('tasks').get(a.id)).toBeNull()
    expect(await employee().collection('tasks').get(b.id)).toBeNull()
    expect((await employee().collection('comments').list({ where: { task: a.id } })).length).toBe(0)
    expect((await employee().collection('relations').list({ where: { task: stays.id } })).length).toBe(0)
    expect((await employee().collection('modules').list({ where: { space: s.id } })).length).toBe(0)
    expect((await employee().collection('members').list({ where: { space: s.id } })).length).toBe(0)
    expect((await colleague().collection('drafts').list({ where: { space: s.id } })).length).toBe(0)
    expect(await employee().collection('tasks').get(stays.id)).toMatchObject({ title: 'Stays' })
  })

  it('[S112] anyone joins an open space as a member and leaves it again; a private or archived space is not joined', async () => {
    const open = await space(employee())
    const closed = await space(employee(), { private: true })
    const joined = (await colleague().action('joinSpace', { id: open.id })) as unknown as Member
    expect(joined).toMatchObject({ space: open.id, person: COLLEAGUE, role: 'member' })
    expect(((await colleague().action('joinSpace', { id: open.id })) as unknown as Member).id).toBe(joined.id)
    expect(await failure(colleague().action('joinSpace', { id: closed.id }))).toBeTruthy()
    await colleague().action('removeMember', { space: open.id, person: COLLEAGUE })
    await employee().action('archiveSpace', { id: open.id, archived: true })
    expect(await failure(colleague().action('joinSpace', { id: open.id }))).toMatchObject({ code: 'conflict' })
  })

  it('[S113] each person orders the spaces they are a member of for themselves, before another or to the end', async () => {
    const a = await space(member())
    const b = await space(member())
    const c = await space(member())
    await member().action('setMember', { space: a.id, person: COLLEAGUE, role: 'member' })
    const order = async (as: Client, person: string) => {
      const rows = ((await as.collection('members').list({ where: { person }, limit: 500 })) as unknown as Member[]).filter((r) => [a.id, b.id, c.id].includes(r.space))
      return rows.sort((x, y) => ((x.rank ?? '') < (y.rank ?? '') ? -1 : 1)).map((r) => r.space)
    }
    await member().action('moveSpace', { space: c.id, before: a.id })
    await member().action('moveSpace', { space: a.id })
    const mine = await order(member(), MEMBER)
    expect(mine.indexOf(c.id)).toBeLessThan(mine.indexOf(b.id))
    expect(mine.indexOf(b.id)).toBeLessThan(mine.indexOf(a.id))
    const theirs = ((await colleague().collection('members').list({ where: { person: COLLEAGUE, space: a.id } })) as unknown as Member[])[0]
    expect(theirs?.rank ?? null).toBeNull()
    expect(await failure(colleague().action('moveSpace', { space: b.id }))).toMatchObject({ code: 'conflict' })
  })

  it('[S115] each person orders their favourites and keeps them in folders only they see; a folder goes with the favourites in it', async () => {
    const s = await space(employee())
    const other = await space(employee())
    await employee().action('favoriteSpace', { id: s.id, on: true })
    await employee().action('favoriteSpace', { id: other.id, on: true })
    const folder = (await employee().collection('favoritePlaces').insert({ person: EMPLOYEE, name: 'Launch', rank: rankBetween(null, null) })) as { id: string }
    expect(await colleague().collection('favoritePlaces').get(folder.id)).toBeNull()
    await failure(colleague().collection('favoritePlaces').update(folder.id, { name: 'Mine' }))
    expect(await failure(colleague().action('arrangeFavorites', { folder: folder.id, paths: [`/spaces/${s.id}`] }))).toMatchObject({ code: 'not_found' })
    await employee().action('arrangeFavorites', { paths: [`/spaces/${other.id}`, `/favorites/${folder.id}`] })
    await employee().action('arrangeFavorites', { folder: folder.id, paths: [`/spaces/${s.id}`] })
    expect(await failure(employee().action('arrangeFavorites', { folder: folder.id, paths: [`/favorites/${folder.id}`] }))).toMatchObject({ status: 400 })
    const rows = (await employee().collection('favoritePlaces').list({ where: { person: EMPLOYEE } })) as unknown as Array<{ id: string; path?: string | null; folder?: string | null; rank: string }>
    const at = (path: string) => rows.find((r) => r.path === path)
    expect(at(`/spaces/${s.id}`)?.folder).toBe(folder.id)
    expect(at(`/spaces/${other.id}`)!.rank < rows.find((r) => r.id === folder.id)!.rank).toBe(true)
    await employee().action('removeFavoriteFolder', { id: folder.id })
    expect(await employee().collection('favoritePlaces').get(folder.id)).toBeNull()
    expect(((await employee().collection('spaces').get(s.id)) as unknown as Space).favorites ?? null).toBeNull()
    expect(((await employee().collection('spaces').get(other.id)) as unknown as Space).favorites).toEqual([EMPLOYEE])
  })
})

describe('Plane parity', () => {
  it('[S120] the board groups tasks by who created them, in lanes too, and the archive groups archived tasks the same way', async () => {
    const s = await space(employee())
    await employee().action('setMember', { space: s.id, person: COLLEAGUE, role: 'member' })
    await task(employee(), { space: s.id, title: 'Mine', priority: 2 })
    const theirs = await task(colleague(), { space: s.id, title: 'Theirs', priority: 4, stage: stageNamed(s, 'Done').id })
    const grouped = async (input: Record<string, unknown>) => (await employee().action('board', { space: s.id, ...input })) as Board
    const names = (b: Board) => Object.fromEntries(b.columns.map((c) => [c.name || c.id, c.tasks.map((x) => x.task.title)]))
    expect(names(await grouped({ by: 'author' }))).toEqual({ [TEST_PEOPLE.employee.name]: ['Mine'], [TEST_PEOPLE.colleague.name]: ['Theirs'] })
    const lanes = await grouped({ by: 'priority', sub: 'author' })
    expect(Object.fromEntries(lanes.lanes!.map((l) => [l.name, l.columns.map((c) => c.id)]))).toEqual({ [TEST_PEOPLE.colleague.name]: ['4'], [TEST_PEOPLE.employee.name]: ['2'] })
    await employee().action('archiveTask', { id: theirs.id, archived: true })
    expect(names(await grouped({ by: 'author', archived: true, group: 'all' }))).toEqual({ [TEST_PEOPLE.colleague.name]: ['Theirs'] })
  })

  it('[S121] tasks are found by whom they mention, in the description from creation or a change and in comments', async () => {
    const s = await space(employee())
    const at = (id: string, name: string) => `@[${name}](person:${id})`
    await task(employee(), { space: s.id, title: 'Asked at once', description: `Please ${at(COLLEAGUE, TEST_PEOPLE.colleague.name)}` })
    const later = await task(employee(), { space: s.id, title: 'Asked later' })
    await employee().action('updateTask', { id: later.id, description: `Now ${at(MEMBER, TEST_PEOPLE.member.name)}` })
    const talked = await task(employee(), { space: s.id, title: 'Talked about' })
    await employee().action('addComment', { task: talked.id, text: `Look ${at(COLLEAGUE, TEST_PEOPLE.colleague.name)}` })
    await task(employee(), { space: s.id, title: 'Quiet' })
    const found = async (mention: unknown) => ((await employee().action('listTasks', { space: s.id, mention })) as TaskList).tasks.map((x) => x.task.title).sort()
    expect(await found(COLLEAGUE)).toEqual(['Asked at once', 'Talked about'])
    expect(await found([MEMBER, COLLEAGUE])).toEqual(['Asked at once', 'Asked later', 'Talked about'])
  })

  it('[S122] the activity of a task tells who accepted it from intake, related it to another task and added a link', async () => {
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, intake: true })
    const asked = (await colleague().action('submitRequest', { space: s.id, title: 'Please fix' })) as { id: string }
    await employee().action('triageRequest', { id: asked.id, decision: 'accept' })
    const other = await task(employee(), { space: s.id, title: 'Other' })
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
    const s = await space(employee())
    await employee().action('updateSpace', { id: s.id, timezone: 'Europe/Berlin', cycles: true })
    expect(((await employee().collection('spaces').get(s.id)) as unknown as Space).timezone).toBe('Europe/Berlin')
    expect(await failure(employee().action('updateSpace', { id: s.id, timezone: 'Mars/Olympus' }))).toMatchObject({ code: 'invalid' })
    await employee().action('updateSpace', { id: s.id, timezone: '' })
    expect(((await employee().collection('spaces').get(s.id)) as unknown as Space).timezone ?? null).toBeNull()
    const cycle = (await employee().action('createCycle', { space: s.id, name: 'Sprint' })) as { id: string }
    await task(employee(), { space: s.id, title: 'Pair', cycle: cycle.id, assignees: [COLLEAGUE, MEMBER] })
    await task(employee(), { space: s.id, title: 'Solo', cycle: cycle.id, assignees: [COLLEAGUE] })
    const listed = ((await employee().action('listCycles', { space: s.id })) as CycleList).cycles.find((c) => c.cycle.id === cycle.id)!
    expect([...(listed.members ?? [])].sort()).toEqual([COLLEAGUE, MEMBER].sort())
  })

  it('[S124] workspace analytics sum estimate points instead of counting tasks when asked', async () => {
    const s = await space(employee())
    await employee().action('setEstimates', { space: s.id, kind: 'points', values: ['1', '2', '3', '5', '8'] })
    const point = async (name: string) => ((await employee().collection('estimates').list({ where: { space: s.id, name } })) as unknown as Estimate[])[0]!.id
    await task(employee(), { space: s.id, title: 'Big', priority: 4, estimate: await point('8') })
    await task(employee(), { space: s.id, title: 'Small', priority: 4, estimate: await point('2') })
    await task(employee(), { space: s.id, title: 'Unsized', priority: 1 })
    const read = async (input: Record<string, unknown>) => (await employee().action('workspaceAnalytics', { spaces: [s.id], ...input })) as Analytics
    const counted = await read({ x: 'priority' })
    const summed = await read({ x: 'priority', metric: 'points' })
    const at = (a: Analytics, p: string) => a.values[0]![a.x.findIndex((g) => g.id === p)]
    expect([at(counted, '4'), at(counted, '1'), counted.total]).toEqual([2, 1, 3])
    expect([at(summed, '4'), at(summed, '1'), summed.total]).toEqual([10, 0, 10])
    const bySpace = await read({ x: 'space', split: 'priority', metric: 'points' })
    expect(bySpace.values[bySpace.split.findIndex((x) => x.id === '4')]![0]).toBe(10)
  })

  it('[S153] anyone finds members by a part of their name, with the ids a lead or an assignee takes', async () => {
    const found = (await member().action('findPeople', { query: TEST_PEOPLE.colleague.name.slice(1, 5).toUpperCase() })) as { people: { id: string; name: string }[] }
    expect(found.people.map((p) => p.id)).toContain(COLLEAGUE)
    expect(found.people.every((p) => p.name.toLowerCase().includes(TEST_PEOPLE.colleague.name.slice(1, 5).toLowerCase()))).toBe(true)
    const all = (await member().action('findPeople', { limit: 2 })) as { people: unknown[] }
    expect(all.people).toHaveLength(2)
  })
})
