import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { everyOf, formats, jobsOf, quietly } from './hr'
import { CYCLE_STATES } from '../shared/cycles'
import { isHr, isPerson, listAll, requireHr } from './model'

export const myAccess = defineAction(
  app,
  { description: 'Whether the caller is HR for compensation (workspace admins and the role).', effect: 'read', input: {}, output: { hr: f.boolean({ required: true }) } },
  async (_input, ctx) => ({ hr: await isHr(ctx) }),
)

/**
 * What the navigation offers the caller, so nobody sees a page that only says it is for HR (UI rule 1). HR's pages are
 * HR's alone; Review cycles, Pay changes and the pay gap page also go to those who have something there.
 */
export const myMenu = defineAction(
  app,
  {
    description:
      'Which pages the caller has something on: everything for HR (compensation); for others Review cycles while a cycle they take part in is not archived, Pay changes when they lead people or asked for a change, and the pay gap page once HR shared a report.',
    effect: 'read',
    input: {},
    output: { hr: f.boolean({ required: true }), cycles: f.boolean({ required: true }), changes: f.boolean({ required: true }), gap: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    if (!isPerson(ctx)) return { hr: false, cycles: false, changes: false, gap: false }
    const me = await ctx.access.me()
    if (me.isAdmin || me.roles.includes('hr')) return { hr: true, cycles: true, changes: true, gap: true }
    // The collections' access leaves each count with what the caller reads: their cycles, the changes they asked for, shared reports.
    const [cycles, changes, gap] = await Promise.all([
      ctx.db.collection('cycles').count({ state: { in: CYCLE_STATES.filter((s) => s !== 'archived') } }),
      me.reports.length ? Promise.resolve(1) : ctx.db.collection('changes').count(),
      ctx.db.collection('gapReports').count(),
    ])
    return { hr: false, cycles: cycles > 0, changes: changes > 0, gap: gap > 0 }
  },
)

export const setupState = defineAction(
  app,
  {
    description:
      'What the setup checklist shows HR: whether HR Core has a person with an employment the caller reads (`people`), whether it has a job catalog with levels, whether the caller reads any pay in HR Core (HR with the pay right), whether bands, evaluated jobs, own weights and confirmed categories exist, and whether HR marked the setup done. HR (compensation).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [people, jobs, pay, bands, evaluations, categories, settings, setup] = await Promise.all([
      quietly(() => formats(ctx).list('employment@1', { limit: 1 }), { items: [], next: null }),
      jobsOf(ctx),
      everyOf(ctx, 'compensation@1').then((x) => x.length > 0),
      ctx.db.collection('bands').count(),
      listAll(ctx, 'evaluations'),
      ctx.db.collection('categories').count(),
      ctx.db.collection('settings').list({ limit: 1 }),
      ctx.db.collection('setup').list({ limit: 1 }),
    ])
    return {
      people: people.items.length > 0,
      catalog: jobs.some((j) => j.level),
      payVisible: pay,
      bands: bands > 0,
      evaluated: evaluations.some((e) => e.scores),
      weights: Boolean(settings[0]?.weights),
      categories: categories > 0,
      done: Boolean(setup[0]?.doneAt),
    }
  },
)

export const finishSetup = defineAction(
  app,
  {
    title: 'Mark the setup done',
    description: 'HR marks the setup of HR Compensation done (done: true), so the setup checklist in Settings no longer shows for anyone, or shows it again (false). HR (compensation) only.',
    effect: 'write',
    input: { done: f.boolean({ required: true, label: 'Done' }) },
    output: { done: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const rows = ctx.db.collection('setup')
    const [row] = await rows.list({ limit: 1 })
    const values = input.done ? { doneAt: new Date().toISOString() } : { doneAt: null }
    const saved = row ? await rows.update(row.id, values) : await rows.insert(values)
    return { done: Boolean(saved.doneAt) }
  },
)
