import { defineAction, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition } from '@openbase/app-sdk'
import app from '../openbase.app'
import { adfToMarkdown, categoryOf, ISSUE_FIELDS, MEDIA_ORIGIN, numberOf, priorityOf, siteOf, stableId, type JiraIssue, type JiraUser } from '../shared/jira'
import { CATEGORIES, DEFAULT_STAGES, KEY, MAX_STAGES, rankAfter, type Category, type Stage } from '../shared/project'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>
type Site = { id: string; site: string; email: string; token?: string }
type Import = { id: string; version: number; project: string; name: string; space?: string | null; cursor?: string | null; done?: boolean | null; customFields?: { sprint?: string; points?: string } | null }

const BATCH = 50
const LABEL_MAX = 40

const invalid = (message: string) => new OpenBaseError(400, 'invalid', message)
const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)

async function requireAdmin(ctx: Ctx): Promise<void> {
  if (ctx.user.agent || (await ctx.access.me().catch(() => null))?.isAdmin !== true) throw forbidden('Only workspace admins import from Jira')
}

async function siteRecord(ctx: Ctx): Promise<Site | null> {
  return ((await ctx.db.collection('jiraSites').list({ limit: 1 }))[0] as unknown as Site | undefined) ?? null
}

async function jira<T>(ctx: Ctx, site: Site, path: string): Promise<T> {
  const res = await ctx.http.fetch({ url: `${site.site}${path}`, headers: { authorization: `Basic ${btoa(`${site.email}:${site.token}`)}`, accept: 'application/json' }, timeoutMs: 30_000 })
  if (res.status === 401 || res.status === 403) throw forbidden('Jira refused the e-mail address and API token; connect again with a new token')
  if (res.status >= 400) throw new OpenBaseError(502, 'unavailable', `Jira answered ${res.status} for ${path.split('?')[0]}`)
  return JSON.parse(res.body) as T
}

async function connected(ctx: Ctx): Promise<Site> {
  const site = await siteRecord(ctx)
  if (!site?.token) throw invalid('Connect a Jira site first')
  return site
}

const jiraConnect = defineAction(
  app,
  {
    description: 'Connects the Jira Cloud site the workspace imports from, with the e-mail address and API token of a Jira account; asks a workspace admin to approve calls to it. For workspace admins',
    effect: 'write',
    input: { site: f.string({ required: true, maxLength: 120, description: 'e.g. example.atlassian.net' }), email: f.string({ required: true, maxLength: 200 }), token: f.string({ required: true, maxLength: 400 }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const site = siteOf(input.site)
    if (!site) throw invalid('The Jira site is an address such as example.atlassian.net')
    const email = input.email.trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw invalid('The e-mail address of the Jira account is needed')
    const data = { site, email, token: input.token.trim() }
    const existing = await siteRecord(ctx)
    if (existing) await ctx.db.collection('jiraSites').update(existing.id, data)
    else await ctx.db.collection('jiraSites').insert(data)
    await ctx.http.origins.request({ origin: site, purpose: 'Reads the projects, issues, comments and people of the Jira site to import them into OpenProject' })
    await ctx.http.origins.request({ origin: MEDIA_ORIGIN, purpose: 'Downloads the attachments of Jira issues to import them into OpenProject' })
    return { site, email }
  },
)

const jiraOverview = defineAction(
  app,
  { description: 'The connected Jira site, whether calls to it are approved, the imports and the Jira people not yet matched to anyone here. For workspace admins', effect: 'read', input: {} },
  async (_input, ctx) => {
    await requireAdmin(ctx)
    const site = await siteRecord(ctx)
    const origins = site ? (await ctx.http.origins.list()).filter((o) => o.origin === site.site || o.origin === MEDIA_ORIGIN).map((o) => ({ origin: o.origin, status: o.status })) : []
    const imports = (await ctx.db.collection('jiraImports').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })) as unknown as Import[]
    const unmatched = (await ctx.db.collection('jiraPeople').list({ where: { person: { empty: true } }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 })).map((p) => ({ accountId: p.accountId, name: p.name ?? p.accountId }))
    return {
      site: site ? { site: site.site, email: site.email } : null,
      origins,
      imports: await Promise.all(imports.map(async (i) => ({ id: i.id, project: i.project, name: i.name, space: i.space ?? null, done: !!i.done, tasks: i.space ? await ctx.db.collection('tasks').count({ space: i.space }) : 0 }))),
      unmatched,
    }
  },
)

const jiraProjects = defineAction(
  app,
  { description: 'The projects of the connected Jira site, by key and name. For workspace admins', effect: 'read', input: {} },
  async (_input, ctx) => {
    await requireAdmin(ctx)
    const site = await connected(ctx)
    const out: { id: string; key: string; name: string }[] = []
    for (let startAt = 0; startAt < 1000; startAt += 50) {
      const page = await jira<{ values: { id: string; key: string; name: string }[]; isLast?: boolean }>(ctx, site, `/rest/api/3/project/search?startAt=${startAt}&maxResults=50&orderBy=key`)
      out.push(...page.values.map((p) => ({ id: p.id, key: p.key, name: p.name })))
      if (page.isLast !== false || !page.values.length) break
    }
    return { projects: out }
  },
)

const jiraStart = defineAction(
  app,
  {
    description: 'Starts importing a Jira project into a new space. The space takes the project key when it is 2 to 6 capital letters, otherwise the key given. Run jiraStep until it says done. For workspace admins',
    effect: 'write',
    input: { project: f.string({ required: true, maxLength: 20, description: 'Key of the Jira project' }), name: f.string({ required: true, maxLength: 200 }), key: f.string({ maxLength: 6, description: 'Key of the new space when the Jira key does not fit' }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const site = await connected(ctx)
    const key = (input.key || input.project).trim().toUpperCase()
    if (!KEY.test(key)) throw invalid(`The space key has 2 to 6 capital letters; ${input.project} does not fit, so give one`)
    const fields = await jira<{ id: string; name: string }[]>(ctx, site, '/rest/api/3/field')
    const sprint = fields.find((x) => x.name === 'Sprint')?.id
    const points = fields.find((x) => /^story point(s| estimate)$/i.test(x.name))?.id
    const me = ctx.user.id
    const out = await ctx.db.atomic({
      operations: [
        { op: 'insert', collection: 'spaces', as: 'space', data: { name: input.name.trim().slice(0, 80), key, open: true, owners: [me] } },
        { op: 'insert', collection: 'members', data: { space: { result: 'space' }, person: me, role: 'admin' } },
        ...DEFAULT_STAGES.map((s, i) => ({ op: 'insert' as const, collection: 'stages' as const, data: { space: { result: 'space' }, name: s.name, category: s.category, position: i + 1 } })),
        { op: 'insert', collection: 'jiraImports', as: 'import', data: { project: input.project, name: input.name, space: { result: 'space' }, customFields: { ...(sprint ? { sprint } : {}), ...(points ? { points } : {}) } } },
      ],
    })
    return { import: (out.results[out.results.length - 1] as { id: string }).id, space: (out.results[0] as { id: string }).id, key }
  },
)

async function peopleFor(ctx: Ctx, users: JiraUser[]): Promise<Map<string, string | null>> {
  const byId = new Map<string, JiraUser>()
  for (const u of users) if (u?.accountId) byId.set(u.accountId, u)
  const known = new Map<string, string | null>()
  if (!byId.size) return known
  const rows = await ctx.db.collection('jiraPeople').list({ where: { accountId: { in: [...byId.keys()].slice(0, 50) } }, limit: 50 })
  for (const r of rows) known.set(r.accountId, r.person ?? null)
  const fresh = [...byId.values()].filter((u) => !known.has(u.accountId))
  const emails = [...new Set(fresh.map((u) => u.emailAddress?.toLowerCase()).filter((e): e is string => !!e))]
  const matched = new Map((emails.length ? await ctx.people.byEmail(emails.slice(0, 200)) : []).map((m) => [m.email.toLowerCase(), m.person.id]))
  for (const u of fresh) {
    const person = (u.emailAddress && matched.get(u.emailAddress.toLowerCase())) || null
    await ctx.db.collection('jiraPeople').insert({ accountId: u.accountId, name: u.displayName ?? u.accountId, ...(person ? { person } : {}) }).catch(() => undefined)
    known.set(u.accountId, person)
  }
  return known
}

async function stageFor(ctx: Ctx, space: string, stages: Stage[], status: { name: string; statusCategory?: { key: string } } | undefined): Promise<Stage> {
  const name = (status?.name ?? '').trim().slice(0, 40)
  const same = stages.find((s) => s.name.toLowerCase() === name.toLowerCase())
  if (same) return same
  const category: Category = categoryOf(status)
  if (!name || stages.length >= MAX_STAGES) return stages.find((s) => s.category === category) ?? stages[0]!
  const before = stages.filter((s) => CATEGORIES.indexOf(s.category) <= CATEGORIES.indexOf(category))
  const prev = before[before.length - 1]
  const next = stages[before.length]
  const position = prev && next ? (prev.position + next.position) / 2 : prev ? prev.position + 1 : next ? next.position - 1 : 1
  const made = (await ctx.db.collection('stages').insert({ space, name, category, position })) as unknown as Stage
  stages.splice(before.length, 0, made)
  return made
}

async function labelIds(ctx: Ctx, cache: Map<string, string>, names: string[]): Promise<string[]> {
  const out: string[] = []
  for (const raw of names) {
    const name = raw.trim().slice(0, LABEL_MAX)
    if (!name) continue
    const k = name.toLowerCase()
    if (!cache.has(k)) {
      const found = (await ctx.db.collection('labels').list({ where: { name }, limit: 1 }))[0]
      const id = found?.id ?? (await ctx.db.collection('labels').insert({ name }).catch(async () => (await ctx.db.collection('labels').list({ where: { name }, limit: 1 }))[0]))?.id
      if (id) cache.set(k, id)
    }
    const id = cache.get(k)
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

function note(issue: JiraIssue, custom: Import['customFields']): string {
  const parts = [`From Jira ${issue.key}`]
  const sprints = custom?.sprint ? (issue.fields[custom.sprint] as { name?: string }[] | null | undefined) : null
  if (Array.isArray(sprints) && sprints.length) parts.push(`Sprint: ${sprints.map((s) => s?.name).filter(Boolean).join(', ')}`)
  const points = custom?.points ? issue.fields[custom.points] : null
  if (typeof points === 'number') parts.push(`Story points: ${points}`)
  return parts.join(' · ')
}

const jiraStep = defineAction(
  app,
  {
    description: 'Imports the next batch of up to 50 issues of a Jira import, keeping their numbers, authors and times; returns how many and whether the import is done. For workspace admins',
    effect: 'write',
    input: { import: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const site = await connected(ctx)
    const run = (await ctx.db.collection('jiraImports').get(input.import)) as unknown as Import | null
    if (!run?.space) throw invalid('No such Jira import, or its space was deleted')
    if (run.done) return { imported: 0, skipped: 0, done: true }
    const space = run.space
    const jql = encodeURIComponent(`project = "${run.project}" ORDER BY key ASC`)
    const page = await jira<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
      ctx,
      site,
      `/rest/api/3/search/jql?jql=${jql}&maxResults=${BATCH}&fields=${[...ISSUE_FIELDS, 'resolutiondate', ...Object.values(run.customFields ?? {})].join(',')}${run.cursor ? `&nextPageToken=${encodeURIComponent(run.cursor)}` : ''}`,
    )
    const issues = page.issues ?? []
    const people = await peopleFor(ctx, issues.flatMap((i) => [i.fields.assignee, i.fields.creator, i.fields.reporter].filter((u): u is JiraUser => !!u)))
    const person = (u: JiraUser | null | undefined) => (u?.accountId ? people.get(u.accountId) ?? null : null)
    const stages = (await ctx.db.collection('stages').list({ where: { space }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_STAGES })) as unknown as Stage[]
    const labels = new Map<string, string>()
    const lastRanks = new Map<string, string | null>()
    const ids = await Promise.all(issues.map((i) => stableId(site.site, 'issue', i.id)))
    const parentIds = await Promise.all(issues.map((i) => (i.fields.parent && i.fields.issuetype?.subtask ? stableId(site.site, 'issue', i.fields.parent.id) : Promise.resolve(null))))
    const wanted = [...new Set(parentIds.filter((p): p is string => !!p && !ids.includes(p)))]
    const present = new Set((await Promise.all(wanted.map((id) => ctx.db.collection('tasks').get(id)))).flatMap((t) => (t ? [t.id] : [])))
    const records = []
    for (const [n, issue] of issues.entries()) {
      const fx = issue.fields
      const stage = await stageFor(ctx, space, stages, fx.status)
      if (!lastRanks.has(stage.id)) lastRanks.set(stage.id, ((await ctx.db.collection('tasks').list({ where: { stage: stage.id }, orderBy: { field: 'rank', direction: 'desc' }, limit: 1 }))[0]?.rank as string | undefined) ?? null)
      const rank = rankAfter(lastRanks.get(stage.id) ?? null)
      lastRanks.set(stage.id, rank)
      const epic = fx.parent && !fx.issuetype?.subtask ? fx.parent.fields?.summary : null
      const type = fx.issuetype?.name
      const names = [...(fx.labels ?? []), ...(type && !fx.issuetype?.subtask && type !== 'Task' ? [type] : []), ...(epic ? [`Epic: ${epic}`] : [])]
      const body = adfToMarkdown(fx.description, (accountId) => people.get(accountId) ?? null)
      const assignee = person(fx.assignee)
      const creator = person(fx.creator) ?? person(fx.reporter)
      const category = stage.category
      const parent = parentIds[n] && (present.has(parentIds[n]!) || ids.slice(0, n).includes(parentIds[n]!)) ? parentIds[n]! : null
      const number = numberOf(issue.key)
      records.push({
        id: ids[n]!,
        createdAt: fx.created,
        updatedAt: fx.updated && fx.updated >= fx.created ? fx.updated : fx.created,
        createdBy: creator,
        data: {
          space,
          title: (fx.summary ?? issue.key).trim().slice(0, 300) || issue.key,
          description: `${body ? `${body}\n\n` : ''}---\n${note(issue, run.customFields)}`.slice(0, 50000),
          stage: stage.id,
          state: category,
          priority: priorityOf(fx.priority?.name),
          rank,
          subscribers: [...new Set([creator, assignee].filter((p): p is string => !!p))],
          ...(assignee ? { assignee } : {}),
          ...(fx.duedate ? { due: fx.duedate } : {}),
          ...(parent ? { parent } : {}),
          ...(names.length ? { labels: await labelIds(ctx, labels, names) } : {}),
          ...(category === 'done' || category === 'cancelled' ? { closedAt: new Date((fx.resolutiondate as string | undefined) ?? fx.updated ?? fx.created).toISOString() } : {}),
          ...(number ? { number } : {}),
        },
      })
    }
    const result = records.length ? await ctx.db.collection('tasks').import(records) : { imported: [], skipped: [] }
    const done = page.isLast !== false || !page.nextPageToken || !issues.length
    await ctx.db.collection('jiraImports').update(run.id, { done, cursor: done ? null : page.nextPageToken! })
    return { imported: result.imported.length, skipped: result.skipped.length, done }
  },
)

const jiraMatch = defineAction(
  app,
  { description: 'Matches a Jira account to a person of the workspace, for issues imported after it. For workspace admins', effect: 'write', input: { accountId: f.string({ required: true, maxLength: 128 }), person: f.person({ required: true }) } },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const row = (await ctx.db.collection('jiraPeople').list({ where: { accountId: input.accountId }, limit: 1 }))[0]
    if (!row) throw invalid('No such Jira account among the imported ones')
    return ctx.db.collection('jiraPeople').update(row.id, { person: input.person })
  },
)

const jiraRerun = defineAction(
  app,
  { description: 'Reads a Jira import again from its first issue; issues already imported are skipped. For workspace admins', effect: 'write', input: { import: f.string({ required: true }) } },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const run = (await ctx.db.collection('jiraImports').get(input.import)) as unknown as Import | null
    if (!run?.space) throw invalid('No such Jira import, or its space was deleted')
    return ctx.db.collection('jiraImports').update(run.id, { cursor: null, done: false })
  },
)

export const jiraActions = { jiraConnect, jiraOverview, jiraProjects, jiraStart, jiraStep, jiraRerun, jiraMatch }
