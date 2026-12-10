import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { CATEGORY_BASES } from '../shared/categories'
import { CRITERIA, DEFAULT_CATEGORY_WIDTH, DEFAULT_WEIGHTS, scoreIssues, suggestGroups, totalOf, weightIssues, type Scores, type Weights } from '../shared/pay'
import { companyDay, formats, jobsOf, placesOf, quietly, text } from './hr'
import { invalid, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'

/** The weights and group width in force: HR's, else equal weights and groups of 10 points. */
export async function settingsOf(ctx: Ctx): Promise<{ weights: Weights; categoryWidth: number; record: Rec<'settings'> | null }> {
  const [record] = await ctx.db.collection('settings').list({ limit: 1 })
  const stored = record?.weights
  const weights = stored && !weightIssues(stored).length ? (stored as Weights) : DEFAULT_WEIGHTS
  return { weights, categoryWidth: record?.categoryWidth ?? DEFAULT_CATEGORY_WIDTH, record: record ?? null }
}

const validScores = (s: unknown): s is Scores => Boolean(s) && typeof s === 'object' && !scoreIssues(s as Record<string, unknown>).length

export const evaluationData = defineAction(
  app,
  {
    description:
      'Everything the job evaluation page needs: HR Core’s job catalog, each job’s points on the four criteria (skills, effort, responsibility, working conditions), its weighted total and pay category, the weights in force, the pay categories with their jobs, and the legal entities. HR (compensation).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [jobs, places, evaluations, categories, settings] = await Promise.all([jobsOf(ctx), placesOf(ctx), listAll(ctx, 'evaluations'), listAll(ctx, 'categories'), settingsOf(ctx)])
    const byJob = new Map(evaluations.map((e) => [e.job, e]))
    return {
      today: companyDay(places.entities),
      weights: settings.weights,
      categoryWidth: settings.categoryWidth,
      weightsSet: Boolean(settings.record?.weights),
      legalEntities: places.entities.map((e) => ({ ref: e.ref, name: e.name })),
      jobs: jobs.map((j) => {
        const e = byJob.get(j.ref)
        return { ...j, evaluation: e ? { id: e.id, scores: validScores(e.scores) ? e.scores : null, total: e.total ?? null, category: e.category ?? null, evaluatedOn: e.evaluatedOn ?? null, note: e.note ?? null } : null }
      }),
      categories: categories
        .map((c) => ({ ...c, jobs: evaluations.filter((e) => e.category === c.id).map((e) => e.job) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }
  },
)

export const saveWeights = defineAction(
  app,
  {
    title: 'Set the weights of the criteria',
    description:
      'Sets how much each of the four criteria counts in a job’s total, in percent adding up to 100 (skills, effort, responsibility, working conditions), and how many points wide a suggested group of jobs is (2 to 50). Every evaluated job’s total is counted again with the new weights. HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      weights: f.json<Record<string, number>>({ required: true, label: 'Weights', description: '{ "skills": 30, "effort": 20, "responsibility": 30, "conditions": 20 }' }),
      categoryWidth: f.number({ min: 2, max: 50, integer: true, label: 'Points per suggested group' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const given = input.weights ?? {}
    const issues = weightIssues(given)
    if (issues.length) throw invalid('The weights do not add up', issues)
    const weights = Object.fromEntries(CRITERIA.map((c) => [c, given[c]!])) as Weights
    const { record } = await settingsOf(ctx)
    const values = { weights, ...(input.categoryWidth !== undefined ? { categoryWidth: input.categoryWidth } : {}) }
    const saved = record ? await ctx.db.collection('settings').update(record.id, values) : await ctx.db.collection('settings').insert(values)
    for (const e of await listAll(ctx, 'evaluations')) {
      if (!validScores(e.scores)) continue
      const total = totalOf(e.scores, weights)
      if (total !== e.total) await ctx.db.collection('evaluations').update(e.id, { total })
    }
    return { weights: saved.weights, categoryWidth: saved.categoryWidth ?? DEFAULT_CATEGORY_WIDTH }
  },
)

/** The evaluation record of a job, made when the job is first evaluated or put into a category. */
async function evaluationOf(ctx: Ctx, job: string): Promise<{ record: Rec<'evaluations'> | null; name: string | null }> {
  const [record] = await ctx.db.collection('evaluations').list({ where: { job }, limit: 1 })
  const item = await quietly(() => formats(ctx).get(job), null)
  if (!item || (item.format && item.format !== 'job@1')) throw invalid('That is no job of HR Core’s catalog', ['job: a job@1 ref'])
  return { record: record ?? null, name: text(item.name) }
}

export const saveEvaluation = defineAction(
  app,
  {
    title: 'Evaluate a job',
    description:
      'Gives a job of HR Core’s catalog 1 to 10 points on each of the four criteria of Art. 4(4) of Directive 2023/970 (skills, effort, responsibility, working conditions), with a note on why; Compensation counts the weighted total. The job keeps its category until HR changes it. HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      job: f.string({ required: true, maxLength: 300, label: 'Job', description: 'A job@1 ref.' }),
      scores: f.json<Record<string, number>>({ required: true, label: 'Points', description: '{ "skills": 7, "effort": 5, "responsibility": 6, "conditions": 3 }' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const given = input.scores ?? {}
    const issues = scoreIssues(given)
    if (issues.length) throw invalid('The points are not right', issues)
    const scores = Object.fromEntries(CRITERIA.map((c) => [c, given[c]!])) as Scores
    const { record, name } = await evaluationOf(ctx, input.job)
    const { weights } = await settingsOf(ctx)
    const places = await placesOf(ctx)
    const values = { job: input.job, jobName: name, scores, total: totalOf(scores, weights), evaluatedOn: companyDay(places.entities), evaluatedBy: ctx.user.id, ...(input.note !== undefined ? { note: trimmed(input.note) } : {}) }
    return record ? ctx.db.collection('evaluations').update(record.id, values) : ctx.db.collection('evaluations').insert(values)
  },
)

export const suggestCategories = defineAction(
  app,
  {
    description:
      'Suggests pay categories of equal value: evaluated jobs whose totals lie in the same range of points (the group width in Settings), highest first, and the jobs not evaluated yet grouped by their grade. Only a suggestion: HR confirms each category, with who agreed to it. HR (compensation).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [jobs, evaluations, settings] = await Promise.all([jobsOf(ctx), listAll(ctx, 'evaluations'), settingsOf(ctx)])
    const byJob = new Map(evaluations.map((e) => [e.job, e]))
    const scored = jobs.flatMap((j) => {
      const e = byJob.get(j.ref)
      return e && validScores(e.scores) && typeof e.total === 'number' ? [{ job: j.ref, name: j.name, total: e.total, category: e.category ?? null }] : []
    })
    const unscored = jobs.filter((j) => !scored.some((s) => s.job === j.ref))
    const grades = new Map<string, { job: string; name: string }[]>()
    for (const j of unscored) grades.set(j.grade ?? '', [...(grades.get(j.grade ?? '') ?? []), { job: j.ref, name: j.name }])
    return {
      byScore: suggestGroups(scored, settings.categoryWidth),
      byGrade: [...grades.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([grade, list]) => ({ grade: grade || null, jobs: list })),
    }
  },
)

export const saveCategory = defineAction(
  app,
  {
    title: 'Save a pay category',
    description:
      'Adds or changes a pay category: workers doing the same work or work of equal value, the group pay is compared in (Art. 3(1)(h) Directive 2023/970). Its name, the legal entity (empty: all), what it rests on (the job evaluation, the grade, or a pay group of a collective agreement), who agreed to it and when, and its jobs: each job named moves into this category; a job left out of `jobs` that was in it leaves it. Saving confirms it as the caller today. HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      category: f.ref('categories', { label: 'Category', description: 'Empty adds one.' }),
      name: f.string({ required: true, maxLength: 120, label: 'Name' }),
      legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
      basis: f.enum(CATEGORY_BASES, { required: true, label: 'Rests on' }),
      description: f.text({ maxLength: 2000, label: 'Description' }),
      agreedWith: f.string({ maxLength: 300, label: 'Agreed with' }),
      agreedOn: f.date({ label: 'Agreed on' }),
      jobs: f.json<string[]>({ required: true, label: 'Jobs', description: 'job@1 refs, at most 500.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = trimmed(input.name)
    if (!name) throw invalid('A category needs a name', ['name: required'])
    if (!Array.isArray(input.jobs) || input.jobs.length > 500 || input.jobs.some((j) => typeof j !== 'string')) throw invalid('Name the jobs as a list', ['jobs: job@1 refs, at most 500'])
    if (input.agreedOn && !trimmed(input.agreedWith)) throw invalid('Say who agreed', ['agreedWith: required with agreedOn'])
    const places = await placesOf(ctx)
    const values = {
      name,
      legalEntity: input.legalEntity || null,
      basis: input.basis,
      description: trimmed(input.description),
      agreedWith: trimmed(input.agreedWith),
      agreedOn: input.agreedOn ?? null,
      confirmedBy: ctx.user.id,
      confirmedOn: companyDay(places.entities),
    }
    let category: Rec<'categories'>
    if (input.category) {
      const have = await ctx.db.collection('categories').get(input.category)
      if (!have) throw notFound('Category')
      category = await ctx.db.collection('categories').update(have.id, values)
    } else category = await ctx.db.collection('categories').insert(values)
    const wanted = new Set(input.jobs)
    for (const e of await listAll(ctx, 'evaluations', { category: category.id })) if (!wanted.has(e.job)) await ctx.db.collection('evaluations').update(e.id, { category: null })
    for (const job of wanted) {
      const { record, name: jobName } = await evaluationOf(ctx, job)
      if (record) {
        if (record.category !== category.id) await ctx.db.collection('evaluations').update(record.id, { category: category.id })
      } else await ctx.db.collection('evaluations').insert({ job, jobName, category: category.id })
    }
    return { ...category, jobs: [...wanted] }
  },
)

export const deleteCategory = defineAction(
  app,
  {
    title: 'Delete a pay category',
    description: 'Removes a pay category; its jobs belong to no category until HR puts them into another one, and count by their grade meanwhile. HR (compensation).',
    effect: 'write',
    api: true,
    input: { category: f.ref('categories', { required: true, label: 'Category' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const have = await ctx.db.collection('categories').get(input.category)
    if (!have) throw notFound('Category')
    for (const e of await listAll(ctx, 'evaluations', { category: have.id })) await ctx.db.collection('evaluations').update(e.id, { category: null })
    await ctx.db.collection('categories').delete(have.id)
    return { removed: have.id }
  },
)
