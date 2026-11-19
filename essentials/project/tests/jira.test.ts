import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { adfToMarkdown, categoryOf, numberOf, priorityOf, siteOf, stableId } from '../shared/jira'
import type { Stage, Task } from '../shared/project'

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
        customfield_10020: [{ name: 'Sprint 4' }],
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

async function connect(project: string) {
  const a = admin()
  await a.action('jiraConnect', { site: 'mr.atlassian.net', email: 'importer@mr.example', token: 'secret-token' })
  await a.http.decide(SITE, 'approved')
  await a.http.script(
    [
      { match: `GET ${SITE}/rest/api/3/project/search`, status: 200, body: JSON.stringify({ values: [{ id: '1', key: project, name: 'Move Republic app' }], isLast: true }) },
      { match: `GET ${SITE}/rest/api/3/field`, status: 200, body: JSON.stringify([{ id: 'customfield_10020', name: 'Sprint' }, { id: 'customfield_10016', name: 'Story point estimate' }]) },
      { match: `GET ${SITE}/rest/api/3/search/jql`, status: 200, body: JSON.stringify({ issues: issues(project), isLast: true }) },
    ],
    { reset: true },
  )
  return a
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
  it('[S31] only workspace admins connect, and the site must be a Jira Cloud address', async () => {
    expect(await failure(employee().action('jiraConnect', { site: 'mr.atlassian.net', email: 'a@b.example', token: 't' }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(admin().action('jiraConnect', { site: 'intranet.example', email: 'a@b.example', token: 't' }))).toMatchObject({ code: 'invalid' })
    await admin().action('jiraConnect', { site: 'mr.atlassian.net', email: 'importer@mr.example', token: 'secret-token' })
    const overview = (await admin().action('jiraOverview', {})) as { site: { site: string }; origins: { origin: string; status: string }[] }
    expect(overview.site.site).toBe(SITE)
    expect(overview.origins.map((o) => o.origin).sort()).toEqual(['https://api.media.atlassian.com', SITE])
    expect(JSON.stringify(overview)).not.toContain('secret-token')
    expect(await failure(employee().action('jiraOverview', {}))).toMatchObject({ code: 'forbidden' })
  })

  it('[S32] imports a project into a new space with its numbers, stages, people, labels, subtasks and times, and runs again without duplicates', async () => {
    const project = newKey()
    const a = await connect(project)
    expect(await a.action('jiraProjects', {})).toEqual({ projects: [{ id: '1', key: project, name: 'Move Republic app' }] })
    const started = (await a.action('jiraStart', { project, name: 'Move Republic app' })) as { import: string; space: string; key: string }
    expect(started.key).toBe(project)
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 3, skipped: 0, updated: 0, done: true })
    const tasks = (await a.collection('tasks').list({ where: { space: started.space }, limit: 10 })) as unknown as Task[]
    const byNumber = Object.fromEntries(tasks.map((t) => [t.number, t]))
    expect(Object.keys(byNumber).sort()).toEqual(['1', '5', '7'])
    const stages = (await a.collection('stages').list({ where: { space: started.space }, limit: 50 })) as unknown as Stage[]
    const stageName = (id: string) => stages.find((s) => s.id === id)?.name
    const bug = byNumber['1']!
    expect(bug).toMatchObject({ title: 'Checkout fails on Safari', state: 'started', priority: 3, assignee: TEST_PEOPLE.employee.id, createdBy: TEST_PEOPLE.colleague.id, createdAt: '2025-02-03T10:00:00.000Z' })
    expect(stageName(bug.stage)).toBe('In progress')
    expect(bug.description).toContain(`@[Test Colleague](person:${TEST_PEOPLE.colleague.id})`)
    expect(bug.description).toContain(`From Jira ${project}-1 · Sprint: Sprint 4 · Story points: 3`)
    const labelNames = (await a.collection('labels').list({ limit: 500 })).filter((l) => (bug.labels ?? []).includes(l.id)).map((l) => l.name).sort()
    expect(labelNames).toEqual(['Bug', 'Epic: Payments', 'backend'])
    expect(byNumber['5']).toMatchObject({ parent: bug.id, state: 'done', closedAt: '2025-02-05T09:00:00.000Z' })
    expect(byNumber['5']!.assignee ?? null).toBeNull()
    expect(byNumber['7']).toMatchObject({ state: 'cancelled', priority: 1, createdBy: null })
    expect(stageName(byNumber['7']!.stage)).toBe("Won't Do")
    const next = (await employee().action('createTask', { space: started.space, title: 'After the import' })) as { key: string }
    expect(next.key).toBe(`${project}-8`)
    const overview = (await a.action('jiraOverview', {})) as { unmatched: { accountId: string; name: string }[] }
    expect(overview.unmatched.map((u) => u.accountId)).toContain('acc-stranger')
    await a.action('jiraMatch', { accountId: 'acc-stranger', person: TEST_PEOPLE.member.id })
    expect(((await a.action('jiraOverview', {})) as { unmatched: { accountId: string }[] }).unmatched.map((u) => u.accountId)).not.toContain('acc-stranger')
    await a.action('jiraRerun', { import: started.import })
    await a.http.script([{ match: `GET ${SITE}/rest/api/3/search/jql`, status: 200, body: JSON.stringify({ issues: issues(project), isLast: true }) }], { reset: true })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 0, skipped: 3, updated: 0, done: true })
    expect(await failure(employee().action('jiraStep', { import: started.import }))).toMatchObject({ code: 'forbidden' })
  })

  it('[S33] a Jira key that is no space key needs one of its own', async () => {
    const a = await connect('MOVEREP')
    await a.action('jiraProjects', {})
    expect(await failure(a.action('jiraStart', { project: 'MOVEREP', name: 'Long key' }))).toMatchObject({ code: 'invalid' })
    const key = newKey()
    const started = (await a.action('jiraStart', { project: 'MOVEREP', name: 'Long key', key })) as { import: string; key: string }
    expect(started.key).toBe(key)
  })

  it('[S34] brings comments and attachments along, and a second run takes what changed in Jira unless it changed here since', async () => {
    const project = newKey()
    const a = await connect(project)
    const started = (await a.action('jiraStart', { project, name: 'Comments' })) as { import: string; space: string }
    const issue = (summary: string, updated: string, status: { name: string; statusCategory: { key: string } }, comments: unknown[]) => ({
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
        attachment: [{ id: '501', filename: 'trace.log', content: `${SITE}/rest/api/3/attachment/content/501`, size: 12 }],
      },
    })
    const said = (id: string, author: unknown, text: string, created: string) => ({ id, author, created, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } })
    const first = [said('1', user('colleague'), 'Seen it too', '2025-03-01T09:00:00.000+0000'), said('2', { accountId: 'acc-auditor', displayName: 'Visiting Auditor' }, 'Fixed upstream?', '2025-03-01T10:00:00.000+0000')]
    const todo = { name: 'To Do', statusCategory: { key: 'new' } }
    await a.http.script([{ match: `GET ${SITE}/rest/api/3/search/jql`, status: 200, body: JSON.stringify({ issues: [issue('Flaky deploy', '2025-03-01T10:00:00.000+0000', todo, first)], isLast: true }) }], { reset: true })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 1, comments: 2, left: 1, done: false })
    await a.http.script([{ match: `GET ${SITE}/rest/api/3/attachment/content/501`, status: 200, headers: { 'content-type': 'text/plain' }, body: 'stack trace' }], { reset: true })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ files: 1, left: 0, done: true })
    const [task] = (await a.collection('tasks').list({ where: { space: started.space }, limit: 5 })) as unknown as Task[]
    const said1 = await a.collection('comments').list({ where: { task: task!.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 10 })
    expect(said1.map((c) => [c.author ?? null, c.externalAuthor ?? null, c.text, c.createdAt])).toEqual([
      [TEST_PEOPLE.colleague.id, null, 'Seen it too', '2025-03-01T09:00:00.000Z'],
      [null, 'Visiting Auditor', 'Fixed upstream?', '2025-03-01T10:00:00.000Z'],
    ])
    expect(task!.subscribers).toEqual(expect.arrayContaining([TEST_PEOPLE.employee.id, TEST_PEOPLE.colleague.id]))
    const files = await a.collection('attachments').list({ where: { task: task!.id }, limit: 5 })
    expect(files.map((f) => f.file?.name)).toEqual(['trace.log'])
    const done = { name: 'Done', statusCategory: { key: 'done' } }
    await a.action('jiraRerun', { import: started.import })
    await a.http.script([{ match: `GET ${SITE}/rest/api/3/search/jql`, status: 200, body: JSON.stringify({ issues: [issue('Flaky deploy fixed', '2025-03-05T10:00:00.000+0000', done, [...first, said('3', user('employee'), 'Shipped', '2025-03-05T10:00:00.000+0000')])], isLast: true }) }], { reset: true })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ imported: 0, updated: 1, comments: 1, left: 0, done: true })
    expect(await a.collection('tasks').get(task!.id)).toMatchObject({ title: 'Flaky deploy fixed', state: 'done' })
    expect(await a.collection('attachments').list({ where: { task: task!.id }, limit: 5 })).toHaveLength(1)
    await employee().action('updateTask', { id: task!.id, title: 'Renamed here' })
    await a.action('jiraRerun', { import: started.import })
    await a.http.script([{ match: `GET ${SITE}/rest/api/3/search/jql`, status: 200, body: JSON.stringify({ issues: [issue('Jira title', '2025-03-06T10:00:00.000+0000', done, [])], isLast: true }) }], { reset: true })
    expect(await a.action('jiraStep', { import: started.import })).toMatchObject({ updated: 0, skipped: 1 })
    expect(await a.collection('tasks').get(task!.id)).toMatchObject({ title: 'Renamed here' })
  })
})
