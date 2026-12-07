import { defineAction, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition } from '@openbase/app-sdk'
import app, { ATTACHMENT_MAX_MB } from '../openbase.app'
import { adfToMarkdown, categoryOf, cycleFrom, ISSUE_FIELDS, MEDIA_ORIGIN, mentionedUsers, numberOf, priorityOf, siteOf, sprintOf, sprintsOf, stableId, type JiraComment, type JiraIssue, type JiraSprint, type JiraUser } from '../shared/jira'
import { CATEGORIES, DEFAULT_STAGES, KEY, MAX_ESTIMATES, MAX_STAGES, mentionsIn, rankAfter, type Category, type Cycle, type Estimate, type Space, type Stage, type Task } from '../shared/project'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>
type Site = { id: string; site: string; email: string; token?: string }
type Import = { id: string; version: number; project: string; name: string; space?: string | null; cursor?: string | null; done?: boolean | null; customFields?: { sprint?: string; points?: string } | null }

const BATCH = 50
const FILES = 5
const MAX_FILE_BYTES = ATTACHMENT_MAX_MB * 1024 * 1024
const LABEL_MAX = 40

const invalid = (message: string) => new OpenBaseError(400, 'invalid', message)
const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)

async function requireAdmin(ctx: Ctx): Promise<void> {
  if (ctx.user.agent || (await ctx.access.me().catch(() => null))?.isAdmin !== true) throw forbidden('Only workspace admins import from Jira')
}

async function siteRecord(ctx: Ctx): Promise<Site | null> {
  return ((await ctx.db.collection('jiraSites').list({ limit: 1 }))[0] as unknown as Site | undefined) ?? null
}

const authOf = (site: Site) => `Basic ${btoa(`${site.email}:${site.token}`)}`

async function jira<T>(ctx: Ctx, site: Site, path: string): Promise<T> {
  const res = await ctx.http.fetch({ url: `${site.site}${path}`, headers: { authorization: authOf(site), accept: 'application/json' }, timeoutMs: 30_000 })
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
      imports: await Promise.all(imports.map(async (i) => ({ id: i.id, project: i.project, name: i.name, space: i.space ?? null, done: !!i.done && (await ctx.db.collection('jiraFiles').count({ import: i.id })) === 0, tasks: i.space ? await ctx.db.collection('tasks').count({ space: i.space }) : 0 }))),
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
  for (const u of users) if (u?.accountId && (!byId.has(u.accountId) || u.emailAddress)) byId.set(u.accountId, { ...byId.get(u.accountId), ...u })
  const known = new Map<string, string | null>()
  const rows = new Map<string, string>()
  const ids = [...byId.keys()]
  for (let i = 0; i < ids.length; i += 50) {
    for (const r of await ctx.db.collection('jiraPeople').list({ where: { accountId: { in: ids.slice(i, i + 50) } }, limit: 50 })) {
      known.set(r.accountId, r.person ?? null)
      rows.set(r.accountId, r.id)
    }
  }
  const open = [...byId.values()].filter((u) => !known.get(u.accountId))
  const emails = [...new Set(open.map((u) => u.emailAddress?.toLowerCase()).filter((e): e is string => !!e))]
  const matched = new Map<string, string>()
  for (let i = 0; i < emails.length; i += 200) for (const m of await ctx.people.byEmail(emails.slice(i, i + 200))) matched.set(m.email.toLowerCase(), m.person.id)
  for (const u of open) {
    const person = (u.emailAddress && matched.get(u.emailAddress.toLowerCase())) || null
    const row = rows.get(u.accountId)
    if (row && person) await ctx.db.collection('jiraPeople').update(row, { person })
    else if (!row) await ctx.db.collection('jiraPeople').insert({ accountId: u.accountId, name: u.displayName ?? u.accountId, ...(person ? { person } : {}) }).catch(() => undefined)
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

function note(issue: JiraIssue, unsized: number | null): string {
  return [`From Jira ${issue.key}`, ...(unsized !== null ? [`Story points: ${unsized}`] : [])].join(' · ')
}

async function cyclesFor(ctx: Ctx, site: Site, space: Space, sprints: JiraSprint[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const unique = [...new Map(sprints.map((s) => [s.id, s])).values()]
  if (!unique.length) return out
  if (!space.cycles) await ctx.db.collection('spaces').update(space.id, { cycles: true })
  const now = new Date().toISOString()
  const records = []
  for (const sprint of unique) {
    const id = await stableId(site.site, 'sprint', String(sprint.id))
    out.set(sprint.id, id)
    const data = cycleFrom(sprint)
    const was = (await ctx.db.collection('cycles').get(id)) as unknown as Cycle | null
    if (!was) {
      const at = sprint.startDate ? new Date(sprint.startDate).toISOString() : now
      records.push({ id, createdAt: at < now ? at : now, createdBy: null, data: { space: space.id, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null)), name: data.name } })
    } else if (was.space === space.id && (Object.keys(data) as (keyof typeof data)[]).some((k) => (was[k] ?? null) !== data[k])) {
      await ctx.db.collection('cycles').update(id, data)
    }
  }
  if (records.length) await ctx.db.collection('cycles').import(records)
  return out
}

async function estimatesFor(ctx: Ctx, space: Space, values: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const wanted = [...new Set(values.filter((v) => Number.isFinite(v) && v >= 0 && v <= 1000))]
  if (!wanted.length || space.estimates === 'categories') return out
  if (!space.estimates) await ctx.db.collection('spaces').update(space.id, { estimates: 'points' })
  const existing = (await ctx.db.collection('estimates').list({ where: { space: space.id }, limit: MAX_ESTIMATES * 2 })) as unknown as Estimate[]
  for (const e of existing) if (e.points != null) out.set(e.points, e.id)
  let count = existing.length
  for (const v of wanted.sort((a, b) => a - b)) {
    if (out.has(v) || count >= MAX_ESTIMATES) continue
    const made = (await ctx.db.collection('estimates').insert({ space: space.id, name: String(v), points: v, position: v })) as unknown as Estimate
    out.set(v, made.id)
    count++
  }
  return out
}

async function commentsOf(ctx: Ctx, site: Site, issue: JiraIssue): Promise<JiraComment[]> {
  const first = issue.fields.comment?.comments ?? []
  const total = issue.fields.comment?.total ?? first.length
  const all = [...first]
  while (all.length < total && all.length < 2000) {
    const page = await jira<{ comments: JiraComment[] }>(ctx, site, `/rest/api/3/issue/${issue.id}/comment?startAt=${all.length}&maxResults=100&orderBy=created`)
    if (!page.comments?.length) break
    all.push(...page.comments)
  }
  return all
}

async function copyFiles(ctx: Ctx, site: Site, run: Import): Promise<{ copied: number; failed: number; left: number }> {
  let copied = 0
  let failed = 0
  for (const q of await ctx.db.collection('jiraFiles').list({ where: { import: run.id }, limit: FILES })) {
    if (q.task) {
      const got = await ctx.http
        .download({ url: q.url, headers: { authorization: authOf(site) }, collection: 'attachments', field: 'file', name: q.name, timeoutMs: 120_000 })
        .catch((err: unknown) => {
          if (err instanceof OpenBaseError && err.code === 'limit' && /larger than/i.test(err.message)) return { file: null }
          throw err
        })
      if (got.file) {
        await ctx.db.collection('attachments').insert({ task: q.task, file: got.file, source: q.source }).catch(() => undefined)
        copied++
      } else failed++
    }
    await ctx.db.collection('jiraFiles').delete(q.id)
  }
  return { copied, failed, left: await ctx.db.collection('jiraFiles').count({ import: run.id }) }
}

const jiraStep = defineAction(
  app,
  {
    description: 'Imports the next batch of a Jira import: up to 50 issues with their comments, keeping their numbers, authors and times, their sprints as cycles and story points as estimates, and updating issues that changed in Jira; once every issue is read, copies the attachments a few at a time. Returns what it did and whether the import is done. For workspace admins',
    effect: 'write',
    input: { import: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const site = await connected(ctx)
    const run = (await ctx.db.collection('jiraImports').get(input.import)) as unknown as Import | null
    if (!run?.space) throw invalid('No such Jira import, or its space was deleted')
    if (run.done) {
      const files = await copyFiles(ctx, site, run)
      return { imported: 0, skipped: 0, updated: 0, comments: 0, files: files.copied, failed: files.failed, left: files.left, done: files.left === 0 }
    }
    const space = run.space
    const spaceRecord = (await ctx.db.collection('spaces').get(space)) as unknown as Space
    const jql = encodeURIComponent(`project = "${run.project}" ORDER BY key ASC`)
    const page = await jira<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
      ctx,
      site,
      `/rest/api/3/search/jql?jql=${jql}&maxResults=${BATCH}&fields=${[...ISSUE_FIELDS, ...Object.values(run.customFields ?? {})].join(',')}${run.cursor ? `&nextPageToken=${encodeURIComponent(run.cursor)}` : ''}`,
    )
    const issues = page.issues ?? []
    const sprintField = run.customFields?.sprint
    const pointsField = run.customFields?.points
    const sprints = issues.map((i) => (sprintField ? sprintsOf(i.fields[sprintField]) : []))
    const cycles = await cyclesFor(ctx, site, spaceRecord, sprints.flat())
    const sizes = issues.map((i) => (pointsField && typeof i.fields[pointsField] === 'number' ? (i.fields[pointsField] as number) : null))
    const estimates = await estimatesFor(ctx, spaceRecord, sizes.filter((v): v is number => v !== null))
    const comments = await Promise.all(issues.map((i) => commentsOf(ctx, site, i)))
    const people = await peopleFor(ctx, [
      ...issues.flatMap((i) => [i.fields.assignee, i.fields.creator, i.fields.reporter, ...mentionedUsers(i.fields.description)]),
      ...comments.flat().flatMap((c) => [c.author, ...mentionedUsers(c.body)]),
    ].filter((u): u is JiraUser => !!u))
    const person = (u: JiraUser | null | undefined) => (u?.accountId ? people.get(u.accountId) ?? null : null)
    const markdown = (doc: JiraIssue['fields']['description']) => adfToMarkdown(doc, (accountId) => people.get(accountId) ?? null)
    const stages = (await ctx.db.collection('stages').list({ where: { space }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_STAGES })) as unknown as Stage[]
    const labels = new Map<string, string>()
    const lastRanks = new Map<string, string | null>()
    const nextRank = async (stage: string) => {
      if (!lastRanks.has(stage)) lastRanks.set(stage, ((await ctx.db.collection('tasks').list({ where: { stage }, orderBy: { field: 'rank', direction: 'desc' }, limit: 1 }))[0]?.rank as string | undefined) ?? null)
      const rank = rankAfter(lastRanks.get(stage) ?? null)
      lastRanks.set(stage, rank)
      return rank
    }
    const ids = await Promise.all(issues.map((i) => stableId(site.site, 'issue', i.id)))
    const parentIds = await Promise.all(issues.map((i) => (i.fields.parent && i.fields.issuetype?.subtask ? stableId(site.site, 'issue', i.fields.parent.id) : Promise.resolve(null))))
    const wanted = [...new Set(parentIds.filter((p): p is string => !!p && !ids.includes(p)))]
    const present = new Set((await Promise.all(wanted.map((id) => ctx.db.collection('tasks').get(id)))).flatMap((t) => (t ? [t.id] : [])))
    const existing = new Map((await Promise.all(ids.map((id) => ctx.db.collection('tasks').get(id)))).flatMap((t) => (t ? [[t.id, t as unknown as Task & { updatedAt: string }] as const] : [])))
    const records = []
    let updated = 0
    let unchanged = 0
    for (const [n, issue] of issues.entries()) {
      const fx = issue.fields
      const stage = await stageFor(ctx, space, stages, fx.status)
      const epic = fx.parent && !fx.issuetype?.subtask ? fx.parent.fields?.summary : null
      const type = fx.issuetype?.name
      const names = [...(fx.labels ?? []), ...(type && !fx.issuetype?.subtask && type !== 'Task' ? [type] : []), ...(epic ? [`Epic: ${epic}`] : [])]
      const body = markdown(fx.description)
      const assignee = person(fx.assignee)
      const creator = person(fx.creator) ?? person(fx.reporter)
      const category = stage.category
      const closedAt = category === 'done' || category === 'cancelled' ? new Date((fx.resolutiondate as string | undefined) ?? fx.updated ?? fx.created).toISOString() : null
      const size = sizes[n]!
      const estimate = size !== null ? (estimates.get(size) ?? null) : null
      const sprint = sprintOf(sprints[n]!)
      const cycle = sprint ? (cycles.get(sprint.id) ?? null) : null
      const fields = {
        title: (fx.summary ?? issue.key).trim().slice(0, 300) || issue.key,
        description: `${body ? `${body}\n\n` : ''}---\n${note(issue, size !== null && !estimate ? size : null)}`.slice(0, 50000),

        priority: priorityOf(fx.priority?.name),
        labels: names.length ? await labelIds(ctx, labels, names) : [],
      }
      const was = existing.get(ids[n]!)
      if (was) {
        if (!fx.updated || new Date(fx.updated) <= new Date(was.updatedAt)) {
          unchanged++
          continue
        }
        await ctx.db.collection('tasks').update(was.id, {
          ...fields,
          estimate,
          cycle,
          assignees: assignee ? [assignee] : null,
          due: fx.duedate ?? null,
          closedAt,
          ...(was.stage === stage.id ? {} : { stage: stage.id, state: category, rank: await nextRank(stage.id) }),
        })
        updated++
        continue
      }
      const parent = parentIds[n] && (present.has(parentIds[n]!) || ids.slice(0, n).includes(parentIds[n]!)) ? parentIds[n]! : null
      const number = numberOf(issue.key)
      records.push({
        id: ids[n]!,
        createdAt: fx.created,
        updatedAt: fx.updated && fx.updated >= fx.created ? fx.updated : fx.created,
        createdBy: creator,
        data: {
          space,
          ...fields,
          stage: stage.id,
          state: category,
          rank: await nextRank(stage.id),
          subscribers: [...new Set([creator, assignee, ...comments[n]!.map((c) => person(c.author))].filter((p): p is string => !!p))],
          ...(assignee ? { assignees: [assignee] } : {}),
          ...(creator ? { author: creator } : {}),
          ...(fx.duedate ? { due: fx.duedate } : {}),
          ...(parent ? { parent } : {}),
          ...(closedAt ? { closedAt } : {}),
          ...(number ? { number } : {}),
          ...(estimate ? { estimate } : {}),
          ...(cycle ? { cycle } : {}),
        },
      })
    }
    const result = records.length ? await ctx.db.collection('tasks').import(records) : { imported: [], skipped: [] }
    const commentRecords = []
    for (const [n, list] of comments.entries()) {
      for (const c of list) {
        const author = person(c.author)
        const text = markdown(c.body).slice(0, 20000) || '…'
        const mentioned = mentionsIn(text)
        commentRecords.push({
          id: await stableId(site.site, 'comment', c.id),
          createdAt: c.created,
          updatedAt: c.updated && c.updated >= c.created ? c.updated : c.created,
          createdBy: author,
          data: { task: ids[n]!, text, ...(author ? { author } : { externalAuthor: (c.author?.displayName ?? 'Jira').slice(0, 200) }), ...(mentioned.length ? { mentions: mentioned } : {}) },
        })
      }
    }
    let imported = 0
    for (let i = 0; i < commentRecords.length; i += 500) imported += (await ctx.db.collection('comments').import(commentRecords.slice(i, i + 500))).imported.length
    const found = issues.flatMap((issue, n) => (issue.fields.attachment ?? []).map((a) => ({ task: ids[n]!, a })))
    let tooLarge = 0
    for (const { task, a } of found) {
      if ((a.size ?? 0) > MAX_FILE_BYTES) {
        tooLarge++
        continue
      }
      const source = await stableId(site.site, 'attachment', a.id)
      if ((await ctx.db.collection('attachments').count({ source })) > 0) continue
      await ctx.db.collection('jiraFiles').insert({ import: run.id, task, source, url: a.content, name: a.filename.slice(0, 255) }).catch(() => undefined)
    }
    const read = page.isLast !== false || !page.nextPageToken || !issues.length
    await ctx.db.collection('jiraImports').update(run.id, { done: read, cursor: read ? null : page.nextPageToken! })
    const left = await ctx.db.collection('jiraFiles').count({ import: run.id })
    return { imported: result.imported.length, skipped: result.skipped.length + unchanged, updated, comments: imported, files: 0, failed: tooLarge, left, done: read && left === 0 }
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
