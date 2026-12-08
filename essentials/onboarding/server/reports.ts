import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, daysBetween, type Responsible, type Texts } from '../engine'
import { localDay } from '../shared/day'
import { formats, quietly } from './hr'
import { listAll, requireHr } from './model'
import { myScope } from './scopes'
import { zoneOfRun, zonesOf } from './zones'

const text = (v: unknown) => (typeof v === 'string' && v ? v : null)
const startOf = (r: { anchors?: unknown }) => ((r.anchors ?? {}) as Record<string, string | null>).start ?? null

/** HR's start page (§8): how many onboardings run, how many are late, before or after the start, and starting soon. */
export const overview = defineAction(
  app,
  {
    title: 'Onboardings at a glance',
    description:
      'Counts of the onboardings the caller may see: open, with late steps, on track, before the start, in the first weeks, starting within 14 days, and closed in the last 30 days. HR sees every run, managers their reports’ runs.',
    api: true,
    effect: 'read',
    input: {},
    output: { open: f.number({ required: true }), late: f.number({ required: true }), onTrack: f.number({ required: true }), beforeStart: f.number({ required: true }), firstWeeks: f.number({ required: true }), startingSoon: f.number({ required: true }), closedRecently: f.number({ required: true }) },
  },
  async (_input, ctx) => {
    const zones = await zonesOf(ctx)
    // Each run counts in its person's day.
    const runs = (await listAll(ctx, 'runs', {})).map((r) => { const zone = zoneOfRun(zones, r); return { ...r, zone, day: localDay(zone), start: startOf(r) } })
    const open = runs.filter((r) => r.state === 'open')
    const late = open.filter((r) => (r.late ?? 0) > 0).length
    return {
      open: open.length,
      late,
      onTrack: open.length - late,
      beforeStart: open.filter((r) => (r.start ?? '9999') > r.day).length,
      firstWeeks: open.filter((r) => (r.start ?? '9999') <= r.day).length,
      startingSoon: open.filter((r) => r.start && r.start > r.day && r.start <= addDays(r.day, 14)).length,
      closedRecently: runs.filter((r) => r.state === 'closed' && !!r.closedAt && localDay(r.zone, new Date(r.closedAt)) >= addDays(r.day, -30)).length,
    }
  },
)

type StepRow = { template: string | null; key: string; name: Texts; total: number; done: number; skipped: number; open: number; late: number; doneLate: number; avgDays: number | null }

/**
 * Step reports (§8, better than Personio): per step of a template how many runs had it, how many are done, skipped,
 * open and late, how many were done after their due day, and the average days from the run's start of the step to
 * done; and who holds the late steps now, by group and by person.
 */
export const stepReport = defineAction(
  app,
  {
    title: 'Step report',
    description:
      'Per template step: how often it ran, done, skipped, open, late now, done after its due day, and the average days to done; and the open late steps by the group and by the person responsible. Optionally for one template and for runs started from a day. HR (onboarding) only.',
    effect: 'read',
    input: { template: f.string({ maxLength: 80 }), from: f.date({ description: 'Runs created on or after this day.' }) },
    output: { steps: f.json({ required: true }), groups: f.json({ required: true }), people: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const zones = await zonesOf(ctx)
    const runs = (await listAll(ctx, 'runs', input.template ? { template: input.template } : {})).map((r) => { const zone = zoneOfRun(zones, r); return { ...r, zone, day: localDay(zone) } }).filter((r) => !input.from || localDay(r.zone, new Date(r.createdAt)) >= input.from)
    const byRun = new Map(runs.map((r) => [r.id, r]))
    const rows = new Map<string, StepRow & { days: number[] }>()
    const groups = new Map<string, number>()
    const people = new Map<string, number>()
    for (const s of await listAll(ctx, 'steps', {})) {
      const run = byRun.get(s.run)
      if (!run) continue
      const id = `${run.template ?? ''}:${s.key}`
      const row = rows.get(id) ?? { template: run.template ?? null, key: s.key, name: (s.name ?? {}) as Texts, total: 0, done: 0, skipped: 0, open: 0, late: 0, doneLate: 0, avgDays: null, days: [] }
      row.total++
      if (s.state === 'done') {
        row.done++
        const doneOn = s.doneAt ? localDay(run.zone, new Date(s.doneAt)) : ''
        if (s.due && doneOn > s.due) row.doneLate++
        if (doneOn) row.days.push(Math.max(0, daysBetween(localDay(run.zone, new Date(s.createdAt)), doneOn)))
      } else if (s.state === 'skipped') row.skipped++
      else {
        row.open++
        if (run.state === 'open' && s.due && s.due < run.day) {
          row.late++
          for (const r of (s.responsible ?? []) as Responsible[]) if (r.role === 'group') groups.set(r.ref, (groups.get(r.ref) ?? 0) + 1)
          for (const p of s.people ?? []) people.set(p, (people.get(p) ?? 0) + 1)
        }
      }
      rows.set(id, row)
    }
    const steps = [...rows.values()].map(({ days, ...r }) => ({ ...r, avgDays: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null })).sort((a, b) => b.late - a.late || b.doneLate - a.doneLate || a.key.localeCompare(b.key))
    return {
      steps,
      groups: [...groups].map(([group, late]) => ({ group, late })).sort((a, b) => b.late - a.late),
      people: [...people].map(([person, late]) => ({ person, late })).sort((a, b) => b.late - a.late),
    }
  },
)

/**
 * New hires HR Core holds without an onboarding (§7.2, bulk start): employments that start from 30 days ago on, have
 * no exit and no run here. Up to 200, by start; names as HR Core gives them.
 */
export const hiresWithoutRun = defineAction(
  app,
  {
    title: 'New hires without an onboarding',
    description: 'Employments of HR Core starting from 30 days ago on, without an exit and without an onboarding here, by start day, up to 200: to start their onboardings at once. Each says why its onboarding did not start on its own, where known (unread, noTemplate). HR (onboarding) only, with what HR Core lets them read.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const zones = await zonesOf(ctx)
    const have = new Set((await listAll(ctx, 'runs', {})).map((r) => r.employment))
    // Why a hire's run did not start on its own, where the app kept it (OPEN-224).
    const missed = new Map((await listAll(ctx, 'starts', {})).map((m) => [m.employment, m.problem]))
    const items: { employment: string; name: string; startDate: string; legalEntity: string | null; problem: string | null }[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10 && items.length < 200; page++) {
      const res = await quietly(() => formats(ctx).list('employment@1', { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
      for (const e of res.items) {
        const start = typeof e.startDate === 'string' ? e.startDate : null
        const from = addDays(localDay(zones.ofEmployment({ location: text(e.location), legalEntity: text(e.legalEntity) })), -30)
        if (!start || start < from || e.exitDate || have.has(e.ref)) continue
        const who = typeof e.employee === 'string' ? await quietly(() => formats(ctx).get(e.employee as string), null) : null
        const name = who ? (typeof who.displayName === 'string' && who.displayName ? who.displayName : `${String(who.firstName ?? '')} ${String(who.lastName ?? '')}`.trim()) : ''
        items.push({ employment: e.ref, name, startDate: start, legalEntity: typeof e.legalEntity === 'string' ? e.legalEntity : null, problem: missed.get(e.ref) ?? null })
        if (items.length >= 200) break
      }
      if (!res.next) break
      cursor = res.next
    }
    // HR limited to some legal entities sees their new hires only (OPEN-242).
    const mine = await myScope(ctx)
    return { items: items.filter((h) => !mine || mine(h.legalEntity)).sort((a, b) => a.startDate.localeCompare(b.startDate)) }
  },
)
