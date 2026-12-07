import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { inEffect } from '../shared/dates'
import type { ChartPerson, ChartPlaceholder, ChartTeam } from '../shared/org-tree'
import { conflict, existing, forbidden, invalid, isHr, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'
import { nameOf } from './people'
import { refreshCoveredTeams, refreshTeamHr } from './sync'
import { companyDay } from './zones'

/** The teams as they stand on `date`: today's, with the planned changes up to that day applied in their order. */
function teamsOn(teams: readonly Rec<'teams'>[], changes: readonly Rec<'teamChanges'>[], date: string): ChartTeam[] {
  const out = new Map<string, ChartTeam>(teams.map((t) => [t.id, { id: t.id, name: t.name, kind: t.kind ?? null, parent: t.parent ?? null, lead: t.lead ?? null }]))
  const due = changes.filter((c) => !c.applied && c.validFrom <= date).sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  for (const c of due) {
    const t = out.get(c.team)
    if (t) out.set(c.team, { ...t, name: c.name, parent: c.parent ?? null, lead: c.lead ?? null })
  }
  return [...out.values()]
}

/** Whether a team would sit inside itself with this parent, in the tree as it stands then. */
function insideItself(teams: readonly ChartTeam[], team: string, parent: string | null): boolean {
  const byId = new Map(teams.map((t) => [t.id, t]))
  let at = parent
  for (let depth = 0; at; depth++) {
    if (at === team || depth > 50) return true
    at = byId.get(at)?.parent ?? null
  }
  return false
}

export const orgChart = defineAction(
  app,
  {
    description:
      'The org chart: everyone who works here with name, job title, team, location and manager (people HR took out of the chart left away), the teams with their parent and lead, and the open positions and placeholders. Every member reads it for today. HR of the whole company may ask for another `date`: the people, their managers and teams as the dated entries have them then, and the planned team changes up to that day.',
    effect: 'read',
    input: { date: f.date({ label: 'On', description: 'YYYY-MM-DD; default today. Another day: HR of the whole company only.' }) },
  },
  async (input, ctx) => {
    const day = await companyDay(ctx)
    const date = input.date ?? day
    const hr = await isHr(ctx)
    if (date !== day && !hr) throw forbidden('Only HR of the whole company sees the org chart on another day')
    const [teams, placeholders, locations, changes] = await Promise.all([
      listAll(ctx, 'teams'),
      listAll(ctx, 'chartPlaceholders'),
      listAll(ctx, 'locations'),
      hr ? listAll(ctx, 'teamChanges', { applied: false }) : Promise.resolve([] as Rec<'teamChanges'>[]),
    ])
    let people: ChartPerson[]
    if (date === day) {
      people = (await listAll(ctx, 'directory'))
        .filter((d) => d.employee)
        .map((d) => ({ id: d.employee!, name: d.name, account: d.account ?? null, manager: d.manager ?? null, jobTitle: d.jobTitle ?? null, team: d.team ?? null, location: d.location ?? null, relationship: d.relationship ?? null, hidden: Boolean(d.hidden) }))
    } else {
      // On another day: the employments running then, with the org entry valid then.
      const [persons, employments, entries] = await Promise.all([listAll(ctx, 'employees'), listAll(ctx, 'employments'), listAll(ctx, 'orgAssignments')])
      const byPerson = new Map(persons.map((p) => [p.id, p]))
      const byEmployment = new Map<string, Rec<'orgAssignments'>[]>()
      for (const a of entries) byEmployment.set(a.employment, [...(byEmployment.get(a.employment) ?? []), a])
      const seen = new Set<string>()
      people = []
      for (const e of employments.sort((a, b) => b.startDate.localeCompare(a.startDate))) {
        if (e.startDate > date || (e.exitDate && e.exitDate < date) || seen.has(e.employee)) continue
        const p = byPerson.get(e.employee)
        if (!p) continue
        seen.add(e.employee)
        const org = inEffect(byEmployment.get(e.id) ?? [], date)
        const v = org ?? e
        people.push({ id: p.id, name: nameOf(p), account: p.account ?? null, manager: v.manager ?? null, jobTitle: v.jobTitle ?? null, team: v.team ?? null, location: v.location ?? null, relationship: e.relationship ?? null, hidden: Boolean(p.hiddenInOrgChart) })
      }
    }
    return {
      date,
      people,
      teams: teamsOn(teams, changes, date),
      placeholders: placeholders.map((x): ChartPlaceholder => ({ id: x.id, title: x.title, open: Boolean(x.open), manager: x.manager ?? null, team: x.team ?? null, note: x.note ?? null })),
      locations: locations.map((l) => ({ id: l.id, name: l.name })),
      planned: changes.map((c) => ({ id: c.id, team: c.team, validFrom: c.validFrom, name: c.name, parent: c.parent ?? null, lead: c.lead ?? null })),
      hr,
    }
  },
)

export const savePlaceholder = defineAction(
  app,
  {
    title: 'Save org chart placeholder',
    description: 'Adds an open position or a placeholder (e.g. an external board) to the org chart, or changes one: its title, whether it is an open position, whom it reports to, its team and a note. HR only. Returns it.',
    effect: 'write',
    input: {
      placeholder: f.ref('chartPlaceholders', { label: 'Placeholder', description: 'Leave out to add one.' }),
      title: f.string({ maxLength: 200, label: 'Title' }),
      open: f.boolean({ label: 'Open position' }),
      manager: f.string({ maxLength: 200, label: 'Reports to', description: 'A person of HR Core: the id, or its ref.' }),
      team: f.ref('teams', { label: 'Team' }),
      note: f.text({ maxLength: 500, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const old = input.placeholder ? await ctx.db.collection('chartPlaceholders').get(input.placeholder) : null
    if (input.placeholder && !old) throw notFound('Placeholder')
    const title = trimmed(input.title === undefined ? old?.title : input.title)
    if (!title) throw invalid('A placeholder needs a title', ['title: required'])
    if (input.team && !(await ctx.db.collection('teams').get(input.team))) throw notFound('Team')
    const manager = input.manager ? (await existing(ctx, 'employees', input.manager, 'manager')).id : input.manager === undefined ? (old?.manager ?? null) : null
    const values = {
      title,
      open: input.open ?? old?.open ?? true,
      manager,
      team: input.team === undefined ? (old?.team ?? null) : (input.team ?? null),
      note: trimmed(input.note === undefined ? old?.note : input.note),
    }
    return old ? ctx.db.collection('chartPlaceholders').update(old.id, values) : ctx.db.collection('chartPlaceholders').insert(values)
  },
)

export const deletePlaceholder = defineAction(
  app,
  {
    title: 'Delete org chart placeholder',
    description: 'Takes an open position or placeholder out of the org chart. HR only.',
    effect: 'write',
    input: { placeholder: f.ref('chartPlaceholders', { required: true, label: 'Placeholder' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const x = await ctx.db.collection('chartPlaceholders').get(input.placeholder)
    if (!x) throw notFound('Placeholder')
    await ctx.db.collection('chartPlaceholders').delete(x.id)
    return { removed: x.id }
  },
)

export const planTeamChange = defineAction(
  app,
  {
    title: 'Plan team change',
    description:
      'Plans a restructuring from a date after today: a team’s new name, the team it then belongs to (null: top level) and its lead. Left out, each stays as planned for that day. A change of the same team and date is replaced. The daily run applies it on its day; until then HR sees it in the org chart for that date. Changes today: saveTeam. Returns the planned change.',
    effect: 'write',
    input: {
      team: f.ref('teams', { required: true, label: 'Team' }),
      validFrom: f.date({ required: true, label: 'From', description: 'A day after today.' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
      parent: f.ref('teams', { label: 'Part of' }),
      lead: f.string({ maxLength: 200, label: 'Lead', description: 'A person of HR Core: the id, or its ref.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.validFrom <= (await companyDay(ctx))) throw invalid('A planned change starts after today; change the team itself for today', ['validFrom: after today'])
    const team = await ctx.db.collection('teams').get(input.team)
    if (!team) throw notFound('Team')
    const [teams, changes] = await Promise.all([listAll(ctx, 'teams'), listAll(ctx, 'teamChanges', { applied: false })])
    const then = teamsOn(teams, changes.filter((c) => !(c.team === team.id && c.validFrom === input.validFrom)), input.validFrom)
    const planned = then.find((t) => t.id === team.id)!
    const parent = input.parent === undefined ? planned.parent : (input.parent ?? null)
    if (parent && !teams.some((t) => t.id === parent)) throw notFound('Parent team')
    if (insideItself(then, team.id, parent)) throw invalid('A team cannot sit inside itself', ['parent: a team outside this one'])
    const lead = input.lead ? (await existing(ctx, 'employees', input.lead, 'lead')).id : input.lead === undefined ? planned.lead : null
    const name = input.name === undefined ? planned.name : trimmed(input.name)
    if (!name) throw invalid('A team needs a name', ['name: required'])
    const values = { name, parent, lead, applied: false }
    const same = changes.find((c) => c.team === team.id && c.validFrom === input.validFrom)
    return same ? ctx.db.collection('teamChanges').update(same.id, values) : ctx.db.collection('teamChanges').insert({ team: team.id, validFrom: input.validFrom, ...values })
  },
)

export const cancelTeamChange = defineAction(
  app,
  {
    title: 'Cancel planned team change',
    description: 'Removes a planned team change that has not taken effect yet. HR only.',
    effect: 'write',
    input: { change: f.ref('teamChanges', { required: true, label: 'Planned change' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('teamChanges').get(input.change)
    if (!c) throw notFound('Planned change')
    if (c.applied) throw conflict('This change has taken effect; change the team itself')
    await ctx.db.collection('teamChanges').delete(c.id)
    return { removed: c.id }
  },
)

/** The daily run applies the planned team changes whose day has come, oldest first; one that would put a team inside itself waits. */
export async function applyTeamChanges(ctx: Ctx, day: string): Promise<number> {
  const due = (await listAll(ctx, 'teamChanges', { applied: false })).filter((c) => c.validFrom <= day).sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  let applied = 0
  for (const c of due) {
    const teams = await listAll(ctx, 'teams')
    const here = teams.map((t) => ({ id: t.id, name: t.name, kind: t.kind ?? null, parent: t.parent ?? null, lead: t.lead ?? null }))
    if (!teams.some((t) => t.id === c.team) || insideItself(here, c.team, c.parent ?? null)) continue
    await ctx.db.collection('teams').update(c.team, { name: c.name, parent: c.parent ?? null, lead: c.lead ?? null })
    await ctx.db.collection('teamChanges').update(c.id, { applied: true })
    applied++
  }
  if (applied && (await refreshCoveredTeams(ctx))) await refreshTeamHr(ctx)
  return applied
}
