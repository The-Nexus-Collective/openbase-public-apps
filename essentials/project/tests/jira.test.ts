import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { adfToMarkdown, categoryOf, numberOf, priorityOf, siteOf, stableId } from '../shared/jira'
import { cycleStatus, type Board, type TaskList, type Cycle, type Estimate, type Space, type Stage, type Task } from '../shared/project'

type Failure = { code?: string; message?: string }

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
const SITE = 'https://mr.atlassian.net'
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const newKey = () => Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * 26)]).join('')

const user = (persona: 'employee' | 'colleague' | 'member', email = true) => ({ accountId: `acc-${persona}`, displayName: TEST_PEOPLE[persona].name, ...(email ? { emailAddress: `${persona}@test.openbase.one` } : {}) })
const stranger = { accountId: 'acc-stranger', displayName: 'Former Contractor' }

function issues(project: string) {
  return [
    {
      id: '10001',
      key: `${project}-1`,
      fields: {
        summary: 'Checkout fails on Safari',
        description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Steps from ' }, { type: 'mention', attrs: { id: 'acc-colleague', text: '@Test Colleague' } }, { type: 'text', text: ' here', marks: [{ type: 'strong' }] }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'open cart' }] }] }] }] },
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'High' },
        assignee: user('employee'),
        creator: user('colleague'),
        labels: ['backend'],
        issuetype: { name: 'Bug' },
        parent: { id: '9000', key: `${project}-0`, fields: { summary: 'Payments', issuetype: { name: 'Epic', hierarchyLevel: 1 } } },
        created: '2025-02-03T10:00:00.000+0000',
        updated: '2025-02-10T12:00:00.000+0000',
        customfield_10020: [{ id: 4, name: 'Sprint 4', state: 'closed', startDate: '2025-02-01T09:00:00.000Z', endDate: '2025-02-14T17:00:00.000Z', completeDate: '2025-02-14T16:00:00.000Z' }],
        customfield_10016: 3,
      },
    },
    {
      id: '10005',
      key: `${project}-5`,
      fields: {
        summary: 'Write the regression test',
        status: { name: 'Done', statusCategory: { key: 'done' } },
        priority: { name: 'Medium' },
        assignee: stranger,
        creator: user('employee'),
        issuetype: { name: 'Sub-task', subtask: true },
        parent: { id: '10001', key: `${project}-1` },
        created: '2025-02-04T09:00:00.000+0000',
        updated: '2025-02-05T09:00:00.000+0000',
        resolutiondate: '2025-02-05T09:00:00.000+0000',
      },
    },
    {
      id: '10007',
      key: `${project}-7`,
      fields: {
        summary: 'Old idea',
        status: { name: "Won't Do", statusCategory: { key: 'done' } },
        priority: { name: 'Lowest' },
        creator: stranger,
        issuetype: { name: 'Task' },
        created: '2025-01-01T09:00:00.000+0000',
      },
    },
  ]
}

type Rule = { match: string; status: number; body: string; headers?: Record<string, string> }

const searched = (site: string, found: unknown[]): Rule => ({ match: `GET ${site}/rest/api/3/search/jql`, status: 200, body: JSON.stringify({ issues: found, isLast: true }) })

const hostOf = (project: string) => `${project.toLowerCase()}.atlassian.net`

async function connect(project: string, search?: (site: string) => Rule[]) {
  const host = hostOf(project)
  const SITE = `https://${host}`
  const a = admin()
  await Promise.all([
    a.action('jiraConnect', { site: host, email: 'importer@mr.example', token: 'secret-token' }),
    a.http.script(
      [
        { match: `GET ${SITE}/rest/api/3/project/search`, status: 200, body: JSON.stringify({ values: [{ id: '1', key: project, name: 'Move Republic app' }], isLast: true }) },
        { match: `GET ${SITE}/rest/api/3/field`, status: 200, body: JSON.stringify([{ id: 'customfield_10020', name: 'Sprint' }, { id: 'customfield_10016', name: 'Story point estimate' }]) },
        ...(search ? search(SITE) : [searched(SITE, issues(project))]),
      ],
      { reset: true },
    ),
  ])
  await a.http.decide(SITE, 'approved')
  return a
}

async function imported(project: string, search?: (site: string) => Rule[]) {
  const a = await connect(project, search)
  const started = (await a.action('jiraStart', { project, name: 'Move Republic app' })) as { import: string; space: string; key: string }
  return { a, started, site: `https://${hostOf(project)}` }
}

describe('jira mapping', () => {
  it('[S30] reads sites, statuses, priorities, keys and rich text the way Jira means them', async () => {
    expect(siteOf('MR.atlassian.net/')).toBe(SITE)
    expect(siteOf('https://evil.example')).toBeNull()
    expect(categoryOf({ name: 'Backlog', statusCategory: { key: 'new' } })).toBe('backlog')
    expect(categoryOf({ name: 'Selected', statusCategory: { key: 'new' } })).toBe('todo')
    expect(categoryOf({ name: "Won't Do", statusCategory: { key: 'done' } })).toBe('cancelled')
    expect([priorityOf('Highest'), priorityOf('High'), priorityOf('Medium'), priorityOf('Lowest'), priorityOf(undefined)]).toEqual([4, 3, 2, 1, 0])
    expect([numberOf('MR-12'), numberOf('MR-0'), numberOf('nope')]).toEqual(['12', null, null])
    expect(await stableId(SITE, 'issue', '1')).toBe(await stableId(SITE, 'issue', '1'))
    expect(await stableId(SITE, 'issue', '1')).not.toBe(await stableId(SITE, 'issue', '2'))
    expect(adfToMarkdown(issues('MR')[0]!.fields.description, (id) => (id === 'acc-colleague' ? 'p1' : null))).toBe('Steps from @[Test Colleague](person:p1) **here**\n\n- open cart')
  })
})

describe('jira import', () => {
  it('[S31][S155] only workspace admins connect and see the connection, and the site must be a Jira Cloud address', async () => {
    const [refused, intranet] = await Promise.all([
      failure(employee().action('jiraConnect', { site: 'mr.atlassian.net', email: 'a@b.example', token: 't' })),
      failure(admin().action('jiraConnect', { site: 'intranet.example', email: 'a@b.example', token: 't' })),
    ])
    expect(refused).toMatchObject({ code: 'forbidden' })
    expect(intranet).toMatchObject({ code: 'invalid' })
    await admin().action('jiraConnect', { site: 'mr.atlassian.net', email: 'importer@mr.example', token: 'secret-token' })
    const [read, hidden] = await Promise.all([admin().action('jiraOverview', {}), failure(employee().action('jiraOverview', {}))])
    const overview = read as { site: { site: string }; origins: { origin: string; status: string }[] }
    expect(overview.site.site).toBe(SITE)
    expect(overview.origins.map((o) => o.origin)).toEqual(expect.arrayContaining(['https://api.media.atlassian.com', SITE]))
    expect(JSON.stringify(overview)).not.toContain('secret-token')
    expect(hidden).toMatchObject({ code: 'forbidden' })
    const [stored, closed] = await Promise.all([admin().collection('jiraSites').list({ where: { site: SITE } }), employee().collection('jiraSites').list().catch(() => [])])
    expect(stored[0]).toMatchObject({ site: SITE, token: 'secret-token' })
    expect(closed).toHaveLength(0)
  })

  it('[S16] applies the same three-day cutoff to Done and Cancelled before counting or paging', async () => {
    const project = newKey()
    const rows = issues(project)
    const closed = [rows[1]!, rows[2]!]
    const fixture = [1, -1].flatMap((side, i) => closed.map(({ fields }, j) => {
      const n = 1 + 2 * i + j
      const resolutiondate = new Date(Date.now() - 3 * 86_400_000 + side * 60_000).toISOString()
      return { id: String(10000 + n), key: `${project}-${n}`, fields: { ...fields, parent: undefined, resolutiondate } }
    }))
    const { a, started } = await imported(project, (site) => [searched(site, fixture)])
    await a.action('jiraStep', { import: started.import })
    const space = started.space
    const list = async (filters: Record<string, unknown>) => a.action('listTasks', { space, showCancelled: true, ...filters }) as Promise<TaskList>
    const first = await list({ limit: 1 })
    const second = await list({ limit: 1, offset: 1 })
    expect(first.total).toBe(2)
    expect([...first.tasks, ...second.tasks].map((x) => x.key).sort()).toEqual([`${project}-1`, `${project}-2`])
    expect((await list({ showCancelled: false })).total).toBe(1)
    expect((await list({ closedWindow: '7' })).total).toBe(4)
    expect((await list({ state: 'done', closedWindow: 'never' })).total).toBe(0)
    expect((await list({ title: `${project}-4`, showCancelled: false })).tasks.map((x) => x.key)).toEqual([`${project}-4`])
    expect((await list({})).total).toBe(2)
  })

  it('[S16] switching layouts keeps older Done and Cancelled hidden until explicitly requested', async () => {
    const { a, started } = await imported(newKey())
    await a.action('jiraStep', { import: started.import })
    const query = { space: started.space, showCancelled: true }
    const board = async (closedWindow: string) => (await a.action('board', { ...query, by: 'none', closedWindow }) as Board).columns.flatMap((c) => c.tasks.map((x) => x.task.id)).sort()
    const list = async (filters: Record<string, unknown>) => (await a.action('listTasks', { ...query, ...filters }) as TaskList).tasks.map((x) => x.task.id).sort()
    const tasks = await a.collection('tasks').list({ where: { space: started.space } }) as unknown as Task[]
    const open = tasks.filter((x) => x.state === 'started').map((x) => x.id)
    const closed = tasks.filter((x) => x.state === 'done' || x.state === 'cancelled').map((x) => x.id).sort()
    expect(await board('3')).toEqual(open)
    expect(await list({})).toEqual(open)
    expect(await list({ group: 'closed' })).toEqual(closed)
    expect(await list({ closedWindow: 'always' })).toEqual(await board('always'))
    expect(await list({ closedWindow: 'always' })).toEqual([...open, ...closed].sort())
    expect(await list({})).toEqual(open)
  })

  it('[S32] imports a project into a new space with its numbers, stages, people, labels, subtasks and times', async () => {
    const project = newKey()
    const a = await connect(project)
    const [projects, start] = await Promise.all([a.action('jiraProjects', {}), a.action('jiraStart', { project, name: 'Move Republic app' })])
    expect(projects).toEqual({ projects: [{ id: '1', key: project, name: 'Move Republic app' }] })
    const started = start as { import: string; space: string; key: string }
    expect(started.key).toBe(project)
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 3, skipped: 0, updated: 0, done: true })
    const [listed, staged] = await Promise.all([a.collection('tasks').list({ where: { space: started.space }, limit: 10 }), a.collection('stages').list({ where: { space: started.space }, limit: 50 })])
    const tasks = listed as unknown as Task[]
    const byNumber = Object.fromEntries(tasks.map((t) => [t.number, t]))
    expect(Object.keys(byNumber).sort()).toEqual(['1', '5', '7'])
    const stages = staged as unknown as Stage[]
    const stageName = (id: string) => stages.find((s) => s.id === id)?.name
    const bug = byNumber['1']!
    expect(bug).toMatchObject({ title: 'Checkout fails on Safari', state: 'started', priority: 3, assignees: [TEST_PEOPLE.employee.id], createdBy: TEST_PEOPLE.colleague.id, createdAt: '2025-02-03T10:00:00.000Z' })
    expect(stageName(bug.stage)).toBe('In progress')
    expect(bug.description).toContain(`@[Test Colleague](person:${TEST_PEOPLE.colleague.id})`)
    expect(bug.description).toContain(`From Jira ${project}-1`)
    expect(bug.description).not.toContain('Story points')
    const [sprint, estimate, labels, next] = await Promise.all([
      a.collection('cycles').get(bug.cycle!),
      a.collection('estimates').get(bug.estimate!),
      a.collection('labels').list({ limit: 500 }),
      employee().action('createTask', { space: started.space, title: 'After the import' }),
    ])
    expect(sprint).toMatchObject({ name: 'Sprint 4', start: '2025-02-01', end: '2025-02-14' })
    expect(estimate).toMatchObject({ name: '3', points: 3 })
    expect(labels.filter((l) => (bug.labels ?? []).includes(l.id)).map((l) => l.name).sort()).toEqual(['Bug', 'Epic: Payments', 'backend'])
    expect(byNumber['5']).toMatchObject({ parent: bug.id, state: 'done', closedAt: '2025-02-05T09:00:00.000Z' })
    expect(byNumber['5']!.assignees ?? null).toBeNull()
    expect(byNumber['7']).toMatchObject({ state: 'cancelled', priority: 1, createdBy: null })
    expect(stageName(byNumber['7']!.stage)).toBe("Won't Do")
    expect((next as { key: string }).key).toBe(`${project}-8`)
  })

  it('[S32] a Jira person nobody matched is matched to a member by an admin', async () => {
    const project = newKey()
    const { a, started } = await imported(project)
    await a.action('jiraStep', { import: started.import })
    const overview = (await a.action('jiraOverview', {})) as { unmatched: { accountId: string; name: string }[] }
    expect(overview.unmatched.map((u) => u.accountId)).toContain('acc-stranger')
    await a.action('jiraMatch', { accountId: 'acc-stranger', person: TEST_PEOPLE.member.id })
    expect(((await a.action('jiraOverview', {})) as { unmatched: { accountId: string }[] }).unmatched.map((u) => u.accountId)).not.toContain('acc-stranger')
  })

  it('[S32] an import runs again without duplicates, and only for admins', async () => {
    const project = newKey()
    const { a, started, site } = await imported(project)
    await a.action('jiraStep', { import: started.import })
    const [, , refused] = await Promise.all([
      a.action('jiraRerun', { import: started.import }),
      a.http.script([searched(site, issues(project))], { reset: true }),
      failure(employee().action('jiraStep', { import: started.import })),
    ])
    expect(refused).toMatchObject({ code: 'forbidden' })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 0, skipped: 3, updated: 0, done: true })
  })

  it('[S33] a Jira key that is no space key needs one of its own', async () => {
    const a = await connect('MOVEREP')
    await a.action('jiraProjects', {})
    expect(await failure(a.action('jiraStart', { project: 'MOVEREP', name: 'Long key' }))).toMatchObject({ code: 'invalid' })
    const key = newKey()
    const started = (await a.action('jiraStart', { project: 'MOVEREP', name: 'Long key', key })) as { import: string; key: string }
    expect(started.key).toBe(key)
  })

  const todo = { name: 'To Do', statusCategory: { key: 'new' } }
  const done = { name: 'Done', statusCategory: { key: 'done' } }
  const said = (id: string, author: unknown, text: string, created: string) => ({ id, author, created, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } })
  const first = [said('1', user('colleague'), 'Seen it too', '2025-03-01T09:00:00.000+0000'), said('2', { accountId: 'acc-auditor', displayName: 'Visiting Auditor' }, 'Fixed upstream?', '2025-03-01T10:00:00.000+0000')]
  const issue = (site: string, project: string, summary: string, updated: string, status: { name: string; statusCategory: { key: string } }, comments: unknown[], files = true) => ({
    id: '20001',
    key: `${project}-3`,
    fields: {
      summary,
      status,
      priority: { name: 'Medium' },
      creator: user('employee'),
      issuetype: { name: 'Task' },
      created: '2025-03-01T08:00:00.000+0000',
      updated,
      comment: { comments, total: comments.length },
      attachment: files ? [{ id: '501', filename: 'trace.log', content: `${site}/rest/api/3/attachment/content/501`, size: 12 }] : [],
    },
  })
  const withComments = (project: string, files = true) => (site: string): Rule[] => [
    searched(site, [issue(site, project, 'Flaky deploy', '2025-03-01T10:00:00.000+0000', todo, first, files)]),
    { match: `GET ${site}/rest/api/3/attachment/content/501`, status: 200, headers: { 'content-type': 'text/plain' }, body: 'stack trace' },
  ]

  it('[S34] brings comments and attachments along', async () => {
    const project = newKey()
    const { a, started } = await imported(project, withComments(project))
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 1, comments: 2, left: 1, done: false })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ files: 1, left: 0, done: true })
    const [task] = (await a.collection('tasks').list({ where: { space: started.space }, limit: 5 })) as unknown as Task[]
    const [comments, files] = await Promise.all([
      a.collection('comments').list({ where: { task: task!.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 10 }),
      a.collection('attachments').list({ where: { task: task!.id }, limit: 5 }),
    ])
    expect(comments.map((c) => [c.author ?? null, c.externalAuthor ?? null, c.text, c.createdAt])).toEqual([
      [TEST_PEOPLE.colleague.id, null, 'Seen it too', '2025-03-01T09:00:00.000Z'],
      [null, 'Visiting Auditor', 'Fixed upstream?', '2025-03-01T10:00:00.000Z'],
    ])
    expect(task!.subscribers).toEqual(expect.arrayContaining([TEST_PEOPLE.employee.id, TEST_PEOPLE.colleague.id]))
    expect(files.map((f) => f.file?.name)).toEqual(['trace.log'])
  })

  it('[S34] an attachment over the field limit is skipped and counted, the others are still copied', async () => {
    const project = newKey()
    const { a, started } = await imported(project, (site) => {
      const [search, answer] = withComments(project)(site)
      const found = JSON.parse((search as { body: string }).body) as { issues: { fields: { attachment: unknown[] } }[] }
      found.issues[0]!.fields.attachment.unshift({ id: '500', filename: 'recording.mov', content: `${site}/rest/api/3/attachment/content/500`, size: 2 * 1024 * 1024 * 1024 })
      return [{ ...search!, body: JSON.stringify(found) }, answer!]
    })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 1, failed: 1, left: 1, done: false })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ files: 1, failed: 0, left: 0, done: true })
    const [task] = (await a.collection('tasks').list({ where: { space: started.space }, limit: 5 })) as unknown as Task[]
    const files = await a.collection('attachments').list({ where: { task: task!.id }, limit: 5 })
    expect(files.map((f) => f.file?.name)).toEqual(['trace.log'])
  })

  it('[S34] a second run takes what changed in Jira, without its attachments twice', async () => {
    const project = newKey()
    const { a, started, site } = await imported(project, withComments(project))
    await a.action('jiraStep', { import: started.import })
    const [, listed] = await Promise.all([a.action('jiraStep', { import: started.import }), a.collection('tasks').list({ where: { space: started.space }, limit: 5 })])
    const [task] = listed as unknown as Task[]
    await Promise.all([
      a.action('jiraRerun', { import: started.import }),
      a.http.script([searched(site, [issue(site, project, 'Flaky deploy fixed', '2025-03-05T10:00:00.000+0000', done, [...first, said('3', user('employee'), 'Shipped', '2025-03-05T10:00:00.000+0000')])])], { reset: true }),
    ])
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 0, updated: 1, comments: 1, left: 0, done: true })
    const [record, files] = await Promise.all([a.collection('tasks').get(task!.id), a.collection('attachments').list({ where: { task: task!.id }, limit: 5 })])
    expect(record).toMatchObject({ title: 'Flaky deploy fixed', state: 'done' })
    expect(files).toHaveLength(1)
  })

  it('[S34] a second run leaves a task changed here since', async () => {
    const project = newKey()
    const { a, started, site } = await imported(project, withComments(project, false))
    await a.action('jiraStep', { import: started.import })
    const [task] = (await a.collection('tasks').list({ where: { space: started.space }, limit: 5 })) as unknown as Task[]
    await Promise.all([
      employee().action('updateTask', { id: task!.id, title: 'Renamed here' }),
      a.action('jiraRerun', { import: started.import }),
      a.http.script([searched(site, [issue(site, project, 'Jira title', '2025-03-06T10:00:00.000+0000', done, [])])], { reset: true }),
    ])
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ updated: 0, skipped: 1 })
    expect(await a.collection('tasks').get(task!.id)).toMatchObject({ title: 'Renamed here' })
  })

  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString()
  const past = { id: 7, name: 'Sprint 7', state: 'closed', goal: 'Payments', startDate: '2025-04-01T09:00:00.000Z', endDate: '2025-04-14T17:00:00.000Z', completeDate: '2025-04-14T15:00:00.000Z' }
  const active = { id: 8, name: 'Sprint 8', state: 'active', startDate: day(-3), endDate: day(10) }
  const future = { id: 9, name: 'Sprint 9', state: 'future' }
  const sprinted = (project: string, id: string, n: number, sprints: unknown[], points: number | null, updated: string) => ({
    id,
    key: `${project}-${n}`,
    fields: { summary: `Issue ${n}`, status: { name: 'To Do', statusCategory: { key: 'new' } }, issuetype: { name: 'Task' }, created: '2025-04-01T08:00:00.000+0000', updated, customfield_10020: sprints, customfield_10016: points },
  })
  const sprints = (project: string) => [
    sprinted(project, '30001', 1, [past, active], 5, '2025-04-02T08:00:00.000+0000'),
    sprinted(project, '30002', 2, [future], 8, '2025-04-02T08:00:00.000+0000'),
    sprinted(project, '30003', 3, [], 0.5, '2025-04-02T08:00:00.000+0000'),
  ]
  const cyclesOf = async (a: ReturnType<typeof admin>, space: string) => Object.fromEntries(((await a.collection('cycles').list({ where: { space }, limit: 10 })) as unknown as Cycle[]).map((c) => [c.name, c]))
  const tasksOf = async (a: ReturnType<typeof admin>, space: string) => Object.fromEntries(((await a.collection('tasks').list({ where: { space }, limit: 10 })) as unknown as Task[]).map((t) => [t.number, t]))

  it('[S44] Jira sprints become cycles of the space and story points its estimates', async () => {
    const project = newKey()
    const { a, started } = await imported(project, (site) => [searched(site, sprints(project))])
    await a.action('jiraStep', { import: started.import })
    const [space, cycles, estimates, tasks] = await Promise.all([
      a.collection('spaces').get(started.space),
      cyclesOf(a, started.space),
      a.collection('estimates').list({ where: { space: started.space }, limit: 20 }),
      tasksOf(a, started.space),
    ])
    expect(space).toMatchObject({ cycles: true, estimates: 'points' })
    expect(Object.fromEntries(Object.entries(cycles).map(([k, c]) => [k, cycleStatus(c)]))).toEqual({ 'Sprint 7': 'completed', 'Sprint 8': 'active', 'Sprint 9': 'draft' })
    expect(cycles['Sprint 7']).toMatchObject({ description: 'Payments', completedAt: '2025-04-14T15:00:00.000Z' })
    expect((estimates as unknown as Estimate[]).map((e) => e.points).sort((x, y) => x! - y!)).toEqual([0.5, 5, 8])
    expect(tasks['1']!.cycle).toBe(cycles['Sprint 8']!.id)
    expect(tasks['2']!.cycle).toBe(cycles['Sprint 9']!.id)
    expect(tasks['3']!.cycle ?? null).toBeNull()
  })

  it('[S44] a second run follows a sprint that closed', async () => {
    const project = newKey()
    const { a, started, site } = await imported(project, (site) => [searched(site, sprints(project))])
    await a.action('jiraStep', { import: started.import })
    const closed = { ...active, state: 'closed', completeDate: day(0) }
    const [cycles, tasks] = await Promise.all([
      cyclesOf(a, started.space),
      tasksOf(a, started.space),
      a.action('jiraRerun', { import: started.import }),
      a.http.script([searched(site, [sprinted(project, '30001', 1, [past, closed, future], 5, '2025-04-20T08:00:00.000+0000')])], { reset: true }),
    ])
    await a.action('jiraStep', { import: started.import })
    const [sprint, task, space] = await Promise.all([a.collection('cycles').get(cycles['Sprint 8']!.id), a.collection('tasks').get(tasks['1']!.id), a.collection('spaces').get(started.space)])
    expect(cycleStatus(sprint as unknown as Cycle)).toBe('completed')
    expect((task as unknown as Task).cycle).toBe(cycles['Sprint 9']!.id)
    expect((space as unknown as Space).cycles).toBe(true)
  })

  it('[S52] the automation of a space archives tasks closed months ago and cancels open ones untouched as long, only when the space asks for it', async () => {
    const project = newKey()
    const { a, started } = await imported(project)
    await a.action('jiraStep', { import: started.import })
    expect(await a.action('runAutomation', { space: started.space })).toEqual({ archived: 0, closed: 0 })
    await a.action('updateSpace', { id: started.space, autoArchive: 1, autoClose: 3 })
    const [run, refused] = await Promise.all([a.action('runAutomation', { space: started.space }), failure(createTestClient(app, { as: 'colleague' }).action('runAutomation', { space: started.space }))])
    expect(run).toEqual({ archived: 2, closed: 1 })
    expect(refused).toMatchObject({ status: 403 })
    const tasks = (await a.collection('tasks').list({ where: { space: started.space }, limit: 10 })) as unknown as Task[]
    const byNumber = Object.fromEntries(tasks.map((t) => [t.number, t]))
    expect([byNumber['5']!.archived, byNumber['7']!.archived]).toEqual([true, true])
    expect(byNumber['1']).toMatchObject({ state: 'cancelled' })
    expect(byNumber['1']!.archived ?? null).toBeNull()
  })
})
