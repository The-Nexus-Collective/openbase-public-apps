import { defineAction } from '@openbase/app-sdk/server'
import { f, type CustomField } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isGone } from '../shared/hr'
import { DEFAULT_RETENTION_YEARS, holdEnd, polishFileYears, retentionOf } from '../shared/retention'
import { reduceDocuments, removeAllDocuments } from './documents'
import { conflict, forbidden, hasRight, hrOfPerson, listAll, notFound, requireAnyHr, requireHrOfPerson, type Ctx, type Rec } from './model'
import type { PersonDay } from './zones'
import { personDay } from './zones'

const EXIT_DETAILS = ['exitType', 'noticeReceivedOn', 'exitReason', 'regretted'] as const

type Due = { employee: string; name: string; lastDay: string; reduceFrom: string; deleteFrom: string; stage: 'keep' | 'reduce' | 'delete'; reducedOn: string | null; held: boolean; polish: boolean }

/** Where a former person stands: the last day of their last employment and the longest retention period of the legal entities they worked for. */
export async function dueOf(ctx: Ctx, person: Rec<'employees'>, entities: Map<string, Rec<'legalEntities'>>): Promise<Due | null> {
  if (!isGone(person.state)) return null
  const employments = await listAll(ctx, 'employments', { employee: person.id })
  const ends = employments.map((e) => e.exitDate).filter((d): d is string => Boolean(d)).sort()
  const lastDay = ends[ends.length - 1]
  if (!lastDay) return null
  const years = Math.max(DEFAULT_RETENTION_YEARS, ...employments.map((e) => entities.get(e.legalEntity)?.retentionYears ?? DEFAULT_RETENTION_YEARS))
  // Poland keeps the whole file 10 or 50 years (PL32), whatever the legal entity's own period.
  const fileYears = Math.max(0, ...employments.filter((e) => entities.get(e.legalEntity)?.country === 'PL').map(polishFileYears))
  const today = await personDay(ctx, person.id)
  const r = retentionOf(lastDay, today, years, fileYears)
  // Proceedings keep the whole file until they ended and the person was told (art. 94⁵ § 2 KP); nothing goes before.
  const holds = (await listAll(ctx, 'fileHolds', { employee: person.id })).map(holdEnd)
  const held = holds.some((end) => end === null || end > today)
  const after = holds.filter((end): end is string => end !== null).sort().pop()
  const later = (d: string) => (after && after > d ? after : d)
  const dates = { reduceFrom: later(r.reduceFrom), deleteFrom: later(r.deleteFrom) }
  const stage = held ? 'keep' : today >= dates.deleteFrom ? 'delete' : today >= dates.reduceFrom ? 'reduce' : 'keep'
  return { employee: person.id, name: `${person.firstName} ${person.lastName}`, lastDay, ...dates, stage, reducedOn: person.reducedOn ?? null, held, polish: fileYears > 0 }
}

/**
 * Values of the fields a workspace added to a person or an employment. The
 * small record keeps only what HR Core names, so they go: sensitive ones
 * erased from the history too, the others cleared like the work email.
 * Hidden ones count, so a value HR cannot read is not left behind.
 */
async function clearCustomValues(ctx: Ctx, collection: 'employees' | 'employments', record: { id: string; masked?: string[] } & Record<string, unknown>, fields: readonly CustomField[]): Promise<Record<string, null>> {
  const key = (c: CustomField) => `$${c.key}`
  const held = fields.filter((c) => c.collection === collection && ((record[key(c)] ?? null) !== null || (record.masked ?? []).includes(key(c))))
  const sensitive = held.filter((c) => c.sensitive).map(key)
  if (sensitive.length) await ctx.db.collection(collection).erase(record.id, { fields: sensitive as never })
  return Object.fromEntries(held.filter((c) => !c.sensitive).map((c) => [key(c), null]))
}

async function entitiesOf(ctx: Ctx): Promise<Map<string, Rec<'legalEntities'>>> {
  return new Map((await listAll(ctx, 'legalEntities')).map((e) => [e.id, e]))
}

export const retentionOverview = defineAction(
  app,
  {
    description:
      'Former people whose data may be reduced or deleted now: for each, the last day worked, from when the record may be reduced to name, employment periods and personnel number (after the retention period of the legal entity, default 3 years after the end of the exit year), and from when it may be deleted (10 years after the end of the exit year). HR with the deletion right, for the people they cover.',
    effect: 'read',
  },
  async (_input, ctx) => {
    const scope = await requireAnyHr(ctx)
    if (!hasRight(scope, 'deletion')) throw forbidden('Only HR with the deletion right sees who may be reduced or deleted')
    const entities = await entitiesOf(ctx)
    const former = await listAll(ctx, 'employees', { state: { in: ['former', 'reduced'] } })
    const rows: Due[] = []
    for (const p of former) {
      const due = await dueOf(ctx, p, entities)
      if (due && (due.stage === 'delete' || (due.stage === 'reduce' && !due.reducedOn)) && (await hrOfPerson(ctx, scope, p.id, 'deletion'))) rows.push(due)
    }
    return { due: rows.sort((a, b) => a.lastDay.localeCompare(b.lastDay)) }
  },
)

export const reducePerson = defineAction(
  app,
  {
    title: 'Reduce to the small record',
    description:
      'Once the retention period after a person left has passed: deletes their personal details, planned and past changes of name and address, their pay, HR’s notes and reminders, their shared birthday and the documents of their file that have no longer period of their own and are not marked keep, erases why and how they left, and removes work email, display name, the link to their account and the values of fields the workspace added. Name, employment periods and personnel numbers stay. HR with the deletion right; refused before the period has passed.',
    effect: 'write',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    await requireHrOfPerson(ctx, person.id, 'deletion')
    const due = await dueOf(ctx, person, await entitiesOf(ctx))
    if (due?.held) throw conflict('Proceedings hold this file: it is kept until they ended and the person was told they may collect it')
    if (!due || due.stage === 'keep') throw conflict(`The record is kept until ${due?.reduceFrom ?? 'the person has left'}`)
    // First, so a custom value HR may not change stops the reduction before anything is deleted.
    const custom = await ctx.customFields.list()
    const employments = await listAll(ctx, 'employments', { employee: person.id })
    for (const e of employments) {
      const cleared = await clearCustomValues(ctx, 'employments', e, custom)
      if (Object.keys(cleared).length) await ctx.db.collection('employments').update(e.id, cleared as never)
    }
    const personCleared = await clearCustomValues(ctx, 'employees', person, custom)
    for (const d of await listAll(ctx, 'personalDetails', { employee: person.id })) await ctx.db.collection('personalDetails').delete(d.id)
    for (const c of await listAll(ctx, 'personalChanges', { employee: person.id })) await ctx.db.collection('personalChanges').delete(c.id)
    for (const c of await listAll(ctx, 'proposals', { employee: person.id })) await ctx.db.collection('proposals').delete(c.id)
    for (const s of await listAll(ctx, 'signings', { employee: person.id })) await ctx.db.collection('signings').delete(s.id)
    for (const p of await listAll(ctx, 'signingPreviews', { employee: person.id })) await ctx.db.collection('signingPreviews').delete(p.id)
    for (const n of await listAll(ctx, 'notes', { employee: person.id })) await ctx.db.collection('notes').delete(n.id)
    await reduceDocuments(ctx, person)
    for (const r of await listAll(ctx, 'reminders', { employee: person.id })) await ctx.db.collection('reminders').delete(r.id)
    for (const r of await listAll(ctx, 'copyRequests', { employee: person.id })) await ctx.db.collection('copyRequests').delete(r.id)
    for (const r of await listAll(ctx, 'termChanges', { employee: person.id })) await ctx.db.collection('termChanges').delete(r.id)
    if (person.account) for (const b of await listAll(ctx, 'birthdays', { person: person.account })) await ctx.db.collection('birthdays').delete(b.id)
    for (const e of employments) {
      if (EXIT_DETAILS.some((k) => e[k] !== null && e[k] !== undefined)) await ctx.db.collection('employments').erase(e.id, { fields: [...EXIT_DETAILS] })
    }
    await ctx.db.collection('employees').update(person.id, { ...personCleared, workEmail: null, displayName: null, account: null, managers: [], reducedOn: await personDay(ctx, person.id) } as unknown as Partial<Rec<'employees'>>)
    // Last, so apps holding copies hear `employee@1` `reduced` only once the reduction is done.
    return person.state === 'reduced' ? ((await ctx.db.collection('employees').get(person.id)) ?? person) : ctx.db.collection('employees').transition(person.id, 'reduce')
  },
)

export const deletePerson = defineAction(
  app,
  {
    title: 'Delete for good',
    description: 'Ten years after the end of the year a person left: deletes the person and everything HR Core keeps about them, employments, dated changes, working time, pay and documents included. HR with the deletion right; refused before then, and while a document is marked keep.',
    effect: 'write',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    await requireHrOfPerson(ctx, person.id, 'deletion')
    const due = await dueOf(ctx, person, await entitiesOf(ctx))
    if (due?.held) throw conflict('Proceedings hold this file: it is kept until they ended and the person was told they may collect it')
    if (!due || due.stage !== 'delete') throw conflict(`The small record is kept until ${due?.deleteFrom ?? 'ten years after the person left'}`)
    await removeEverything(ctx, person.id)
    return { removed: person.id }
  },
)

/** Deletes a person and everything HR Core keeps about them. */
export async function removeEverything(ctx: Ctx, employee: string): Promise<void> {
  const erasedOn = await personDay(ctx, employee)
  // First, so a document HR marked to keep stops the deletion before anything is gone.
  await removeAllDocuments(ctx, employee)
  const employments = await listAll(ctx, 'employments', { employee })
  for (const e of employments) {
    for (const a of await listAll(ctx, 'orgAssignments', { employment: e.id })) {
      for (const c of await listAll(ctx, 'costShares', { assignment: a.id })) await ctx.db.collection('costShares').delete(c.id)
      await ctx.db.collection('orgAssignments').delete(a.id)
    }
    for (const w of await listAll(ctx, 'workingTimes', { employment: e.id })) {
      for (const x of await listAll(ctx, 'workingTimeWeeks', { workingTime: w.id })) await ctx.db.collection('workingTimeWeeks').delete(x.id)
      await ctx.db.collection('workingTimes').delete(w.id)
    }
    for (const t of await listAll(ctx, 'termChanges', { employment: e.id })) await ctx.db.collection('termChanges').delete(t.id)
  }
  // Later employments name earlier ones as `previous`; delete the newest first.
  for (const e of [...employments].sort((a, b) => b.startDate.localeCompare(a.startDate))) await ctx.db.collection('employments').delete(e.id)
  for (const name of ['personalDetails', 'personalChanges', 'notes', 'reminders', 'copyRequests', 'fileHolds', 'proposals', 'signings', 'signingPreviews'] as const) for (const x of await listAll(ctx, name, { employee })) await ctx.db.collection(name).delete(x.id)
  // The record itself goes with the next daily run (dropErased). Until then it keeps only the name, so apps hearing `employee@1` `erased` can still read
  // whom it named: the platform passes a contract event only for a record the app may read, and a deleted one it may not.
  const person = await ctx.db.collection('employees').get(employee)
  if (!person || person.state === 'erased') return
  await ctx.db.collection('employees').update(employee, { title: null, displayName: null, workEmail: null, workPhone: null, account: null, accountInvite: null, accountGuest: null, managers: [], erasedOn } as unknown as Partial<Rec<'employees'>>)
  await ctx.db.collection('employees').transition(employee, 'erase')
}

/** Deletes the records erased before `day`: their apps have heard `erased` by then. */
export async function dropErased(ctx: Ctx, dayOf: PersonDay): Promise<number> {
  let dropped = 0
  for (const p of await listAll(ctx, 'employees', { state: 'erased' })) {
    if (p.erasedOn && p.erasedOn >= dayOf(p.id)) continue
    await ctx.db.collection('employees').delete(p.id)
    dropped++
  }
  return dropped
}
