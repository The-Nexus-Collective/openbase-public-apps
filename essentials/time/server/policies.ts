import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { LIMITS } from '../shared/settings'
import { DAY } from '../shared/time'
import { conflict, invalid, notFound, requireSetup } from './model'

const MAX_PEOPLE = 200

export const savePolicy = defineAction(
  app,
  {
    title: 'Save policy',
    description:
      'HR saves a policy for a group of people inside their legal entity (§1, §3, §11): clock on or off, own timesheet or read-only, an overtime account or none (the hourly paid), whether managers correct time, and company values that differ for them (edit window, workday split, deficits, hours covered by the salary, balance limits, time-off factor). Empty fields keep the legal entity’s settings. Saving with an id changes that policy.',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 60, label: 'Policy' }),
      name: f.string({ required: true, maxLength: 120, label: 'Name' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
      clock: f.boolean({ label: 'Clock in and out' }),
      timesheet: f.boolean({ label: 'Own timesheet' }),
      account: f.boolean({ label: 'Overtime account' }),
      managersCorrect: f.boolean({ label: 'Managers correct time' }),
      editDays: f.number({ min: LIMITS.editDays.min, max: LIMITS.editDays.max, integer: true, label: 'Days people change their entries' }),
      splitHours: f.number({ min: LIMITS.splitHours.min, max: LIMITS.splitHours.max, integer: true, label: 'Break that starts a new workday' }),
      countDeficits: f.boolean({ label: 'Count hours below target' }),
      weekly: f.boolean({ label: 'Count overtime per week' }),
      coveredHours: f.number({ min: 0, max: 100, label: 'Hours a month covered by the salary' }),
      lowerCap: f.number({ min: -500, max: 0, label: 'Lowest balance' }),
      upperCap: f.number({ min: 0, max: 2000, label: 'Highest balance' }),
      timeOffFactor: f.number({ min: 0.5, max: 3, label: 'Hours off per overtime hour' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireSetup(ctx)
    const name = input.name.trim()
    if (!name) throw invalid('Name the policy', ['name: required'])
    const { id, ...rest } = input
    const data = { ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v ?? null])), name, note: input.note?.trim() || null }
    const rows = ctx.db.collection('policies')
    if (id) {
      const had = await rows.get(id)
      if (!had) throw notFound('Policy')
      return { id: (await rows.update(had.id, data, { expectedVersion: had.version })).id }
    }
    return { id: (await rows.insert(data as never)).id }
  },
)

export const assignPolicy = defineAction(
  app,
  {
    title: 'Assign policy',
    description:
      'HR assigns a policy to one or many people from a day, until a day or for good (§1). After `to` they fall back to their legal entity’s settings; a later assignment takes over from its own day. HR Time admins only.',
    effect: 'write',
    input: {
      policy: f.ref('policies', { required: true, label: 'Policy' }),
      people: f.people({ required: true, label: 'People' }),
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ label: 'Until' }),
    },
    output: { assigned: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireSetup(ctx)
    const issues: string[] = []
    if (!input.people.length || input.people.length > MAX_PEOPLE) issues.push(`people: 1 to ${MAX_PEOPLE}`)
    if (!DAY.test(input.from)) issues.push('from: a day')
    if (input.to && (!DAY.test(input.to) || input.to < input.from)) issues.push('to: a day not before from')
    if (issues.length) throw invalid('The assignment is not complete', issues)
    if (!(await ctx.db.collection('policies').get(input.policy))) throw notFound('Policy')
    const rows = ctx.db.collection('assignments')
    for (const person of [...new Set(input.people)]) {
      const same = await rows.list({ where: { person, from: input.from }, limit: 5 })
      if (same.length) throw conflict('A person already has an assignment from that day: end or change it first')
      await rows.insert({ person, policy: input.policy, from: input.from, to: input.to ?? null })
    }
    return { assigned: new Set(input.people).size }
  },
)

export const endAssignment = defineAction(
  app,
  {
    title: 'End policy assignment',
    description: 'HR ends a person’s policy assignment on a day (its last day); from the next day the legal entity’s settings apply again, unless another assignment starts. HR Time admins only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 60, label: 'Assignment' }), to: f.date({ required: true, label: 'Last day' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireSetup(ctx)
    const row = await ctx.db.collection('assignments').get(input.id)
    if (!row) throw notFound('Assignment')
    if (!DAY.test(input.to) || input.to < row.from) throw invalid('The last day is before the assignment starts', ['to: not before from'])
    return { id: (await ctx.db.collection('assignments').update(row.id, { to: input.to }, { expectedVersion: row.version })).id }
  },
)
