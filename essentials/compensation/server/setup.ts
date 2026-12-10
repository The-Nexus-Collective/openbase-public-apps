import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { everyOf, jobsOf } from './hr'
import { isHr, listAll, requireHr } from './model'

export const myAccess = defineAction(
  app,
  { description: 'Whether the caller is HR for compensation (workspace admins and the role).', effect: 'read', input: {}, output: { hr: f.boolean({ required: true }) } },
  async (_input, ctx) => ({ hr: await isHr(ctx) }),
)

export const setupState = defineAction(
  app,
  {
    description:
      'What the setup checklist shows HR: whether HR Core has a job catalog with levels, whether the caller reads any pay in HR Core (HR with the pay right), whether bands, evaluated jobs, own weights and confirmed categories exist, and whether HR marked the setup done. HR (compensation).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [jobs, pay, bands, evaluations, categories, settings, setup] = await Promise.all([
      jobsOf(ctx),
      everyOf(ctx, 'compensation@1').then((x) => x.length > 0),
      ctx.db.collection('bands').count(),
      listAll(ctx, 'evaluations'),
      ctx.db.collection('categories').count(),
      ctx.db.collection('settings').list({ limit: 1 }),
      ctx.db.collection('setup').list({ limit: 1 }),
    ])
    return {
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
