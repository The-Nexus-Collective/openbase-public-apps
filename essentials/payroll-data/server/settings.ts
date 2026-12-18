import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { legalEntities, quietly, text } from '../shared/hr'
import { PRORATION, RELATIONSHIPS, VARIABLE_ITEMS } from '../shared/settings'
import { isDay, rulesState } from '../rules/core'
import { payrollPackFor } from '../rules/registry'
import { invalid, reader, requireAdmin, requireAnyPayroll, hasRole, scopeOf, teamsOf } from './model'
import { todayOfCompany, zonesOf } from './zones'

export const saveSettings = defineAction(
  app,
  {
    title: 'Save payroll settings',
    description:
      'Saves a legal entity’s payroll settings from a day on: relationships not paid through payroll, where variable items come from (the month before by default, P8), payday, the day of the close reminder, four eyes for the close through the Approvals app, and how the pro rata hint divides pay (P7). The same day again replaces that row. Payroll admins only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
      validFrom: f.date({ required: true, label: 'Valid from' }),
      notOnPayroll: f.json({ label: 'Not on payroll', description: 'Relationships of HR Core this legal entity does not pay through payroll.' }),
      variableItems: f.enum(VARIABLE_ITEMS, { label: 'Variable items from' }),
      payDay: f.number({ integer: true, label: 'Payday' }),
      reminderDay: f.number({ integer: true, label: 'Close reminder on day' }),
      proration: f.enum(PRORATION, { label: 'Pro rata hint by' }),
      fourEyes: f.boolean({ label: 'Four eyes' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const issues: string[] = []
    if (!isDay(input.validFrom)) issues.push('validFrom: a day as YYYY-MM-DD')
    if (input.payDay != null && !(Number.isInteger(input.payDay) && input.payDay >= 1 && input.payDay <= 31)) issues.push('payDay: a whole number from 1 to 31')
    if (input.reminderDay != null && !(Number.isInteger(input.reminderDay) && input.reminderDay >= 1 && input.reminderDay <= 28)) issues.push('reminderDay: a whole number from 1 to 28')
    const notOnPayroll = input.notOnPayroll ?? []
    if (!Array.isArray(notOnPayroll) || notOnPayroll.some((r) => !(RELATIONSHIPS as readonly unknown[]).includes(r))) issues.push(`notOnPayroll: a list of ${RELATIONSHIPS.join(', ')}`)
    const entity = (await legalEntities(reader(ctx))).find((e) => e.ref === input.legalEntity)
    if (!entity) issues.push('legalEntity: not a legal entity HR Core shares with you')
    if (issues.length || !entity) throw invalid('The settings are incomplete', issues)
    const data = {
      legalEntity: entity.ref,
      name: entity.name.slice(0, 200),
      validFrom: input.validFrom,
      notOnPayroll: [...new Set(notOnPayroll as string[])],
      variableItems: input.variableItems ?? null,
      payDay: input.payDay ?? null,
      reminderDay: input.reminderDay ?? null,
      proration: input.proration ?? null,
      fourEyes: input.fourEyes ?? null,
      note: input.note?.trim() || null,
      team: (await scopeOf(ctx, entity.ref)).team,
    }
    const rows = ctx.db.collection('settings')
    const [existing] = await rows.list({ where: { legalEntity: entity.ref, validFrom: input.validFrom }, limit: 1 })
    const saved = existing ? await rows.update(existing.id, data, { expectedVersion: existing.version }) : await rows.insert(data)
    return { id: saved.id }
  },
)

export const legalEntityList = defineAction(
  app,
  {
    description:
      'The legal entities HR Core shares with the caller, each with its name, country, whether country rules apply (active, no rules, no country) with the day they were last checked against their sources (`asOf`, CP1), the payroll categories of its country and the employer numbers it keeps.',
    api: true,
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireAnyPayroll(ctx)
    const all = await hasRole(ctx, 'payroll')
    const mine = all ? [] : (await teamsOf(ctx)).payroll
    const zones = await zonesOf(ctx)
    return {
      items: await Promise.all(
        (await legalEntities(reader(ctx))).filter((e) => all || mine.includes(e.ref)).map(async (e) => {
          const pack = payrollPackFor(e.country)
          // Locations with a company number of their own (DE establishments) are chosen from HR Core's locations of the legal entity.
          const found = await quietly(() => reader(ctx).list('location@1', { where: { legalEntity: e.ref }, limit: 100 }), { items: [] })
          const locations = found.items.filter((l) => l.format === 'location@1').map((l) => ({ ref: l.ref, name: text(l.name) ?? '' }))
          return { ...e, timeZone: zones.ofLegalEntity(e.ref), rules: rulesState(pack, e.country), asOf: pack.asOf, categories: pack.categories.map((c) => c.key), employerFields: pack.employer, locations }
        }),
      ),
    }
  },
)

export const lawValues = defineAction(
  app,
  {
    description:
      'The values of a country’s payroll rules in force on a day (today when `on` is empty), each with its unit, the day it applies from and until, its source and how the source was read (`checked`), and `asOf`, the day the pack was last checked against its sources: the minimum wage, the mini-job limit, deadlines and retention periods. Never stored per company; a change in the law is a new row of the pack.',
    api: true,
    effect: 'read',
    input: {
      country: f.string({ required: true, maxLength: 2, label: 'Country', description: 'ISO 3166-1 alpha-2, e.g. DE or PL.' }),
      on: f.date({ label: 'On' }),
    },
    output: { items: f.json({ required: true }), asOf: f.date(), on: f.string({ required: true, description: 'The day the values are in force on.' }) },
  },
  async (input, ctx) => {
    await requireAnyPayroll(ctx)
    const on = input.on ?? (await todayOfCompany(ctx))
    if (!isDay(on)) throw invalid('on: a day as YYYY-MM-DD')
    const pack = payrollPackFor(input.country)
    const items = pack.values
      .filter((v) => v.validFrom <= on && (v.validUntil === null || on <= v.validUntil))
      .map(({ key, value, unit, validFrom, validUntil, source, url, checked, note }) => ({ key, value, unit, validFrom, validUntil, source, url: url ?? null, checked, note: note ?? null }))
      .sort((a, b) => a.key.localeCompare(b.key))
    return { items, asOf: pack.asOf, on }
  },
)

export const finishSetup = defineAction(
  app,
  {
    title: 'Mark the setup done',
    description: 'A payroll admin marks the setup of HR Payroll data done (done: true), so the setup checklist on Settings no longer shows, or shows it again (false). Payroll admins only.',
    effect: 'write',
    input: { done: f.boolean({ required: true, label: 'Done' }) },
    output: { done: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const rows = ctx.db.collection('setup')
    const [row] = await rows.list({ limit: 1 })
    const values = input.done ? { doneAt: new Date().toISOString() } : { doneAt: null }
    const saved = row ? await rows.update(row.id, values) : await rows.insert(values)
    return { done: Boolean(saved.doneAt) }
  },
)

/**
 * Whether HR Core has an employment the calling payroll person reads: the first setup step, and what payroll's pages
 * wait for (the first tester of HR Leave did not know HR Core needs people first). Not installed, no people and no
 * read right all answer false; one read, never a count.
 */
export const peopleReady = defineAction(
  app,
  {
    description: 'Whether HR Core has at least one employment the calling payroll person may read (`people`). False while HR Core is not installed or has no people yet. Payroll roles and payroll teams.',
    effect: 'read',
    input: {},
    output: { people: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    await requireAnyPayroll(ctx)
    const page = await quietly(() => reader(ctx).list('employment@1', { limit: 1 }), { items: [] })
    return { people: page.items.some((i) => i.format === 'employment@1') }
  },
)
