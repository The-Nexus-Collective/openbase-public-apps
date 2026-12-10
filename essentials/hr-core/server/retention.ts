import { defineAction } from '@openbase/app-sdk/server'
import { f, type CustomField } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isGone } from '../shared/hr'
import { countingEmployment } from '../shared/zones'
import { DEFAULT_RETENTION_YEARS, dueStep, holdEnd, plannedOn, polishFileYears, remindsToday, retentionAction, retentionOf, type RetentionStep } from '../shared/retention'
import { reduceDocuments, removeAllDocuments } from './documents'
import { conflict, forbidden, hasRight, hrOfPerson, listAll, notFound, requireAnyHr, requireHr, requireHrOfPerson, type Ctx, type Rec } from './model'
import { companyHr, type Lang } from './reminders'
import type { PersonDay } from './zones'
import { daysOf, personDay } from './zones'

const EXIT_DETAILS = ['exitType', 'noticeReceivedOn', 'exitReason', 'regretted'] as const

type Due = { employee: string; name: string; lastDay: string; reduceFrom: string; deleteFrom: string; stage: 'keep' | 'reduce' | 'delete'; reducedOn: string | null; held: boolean; polish: boolean; plannedOn: string | null }

const toldOf = (person: Rec<'employees'>) => ({ step: (person.retentionStep ?? null) as RetentionStep | null, on: person.retentionNoticeOn ?? null })

/** Where a former person stands: the last day of their last employment and the longest retention period of the legal entities they worked for. */
export async function dueOf(ctx: Ctx, person: Rec<'employees'>, entities: Map<string, Rec<'legalEntities'>>, auto = false): Promise<Due | null> {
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
  const stage: Due['stage'] = held ? 'keep' : today >= dates.deleteFrom ? 'delete' : today >= dates.reduceFrom ? 'reduce' : 'keep'
  const due = { stage, held, reducedOn: person.reducedOn ?? null }
  return { employee: person.id, name: `${person.firstName} ${person.lastName}`, lastDay, ...dates, ...due, polish: fileYears > 0, plannedOn: plannedOn(due, toldOf(person), auto) }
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
      'Former people whose data may be reduced or deleted now: for each, the last day worked, from when the record may be reduced to name, employment periods and personnel number (after the retention period of the legal entity, default 3 years after the end of the exit year), from when it may be deleted (10 years after the end of the exit year), and `plannedOn`, the day the daily run takes the step HR was told of (30 days after telling) where the retention settings let it, else null. HR with the deletion right, for the people they cover.',
    effect: 'read',
  },
  async (_input, ctx) => {
    const scope = await requireAnyHr(ctx)
    if (!hasRight(scope, 'deletion')) throw forbidden('Only HR with the deletion right sees who may be reduced or deleted')
    const entities = await entitiesOf(ctx)
    const auto = await takesSteps(ctx)
    const former = await listAll(ctx, 'employees', { state: { in: ['former', 'reduced'] } })
    const rows: Due[] = []
    for (const p of former) {
      const due = await dueOf(ctx, p, entities, auto)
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
    return reduceRecord(ctx, person)
  },
)

/** Reduces a former person to the small record: by HR (reducePerson), or by the daily run once the step HR was told of is due (followRetention). */
async function reduceRecord(ctx: Ctx, person: Rec<'employees'>): Promise<Rec<'employees'>> {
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
  await ctx.db.collection('employees').update(person.id, { ...personCleared, workEmail: null, displayName: null, account: null, managers: [], reducedOn: await personDay(ctx, person.id), retentionStep: null, retentionNoticeOn: null } as unknown as Partial<Rec<'employees'>>)
  // Last, so apps holding copies hear `employee@1` `reduced` only once the reduction is done.
  return person.state === 'reduced' ? ((await ctx.db.collection('employees').get(person.id)) ?? person) : ctx.db.collection('employees').transition(person.id, 'reduce')
}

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
export async function removeEverything(ctx: Ctx, employee: string, read?: readonly Rec<'employments'>[]): Promise<void> {
  const [days, employments] = await Promise.all([daysOf(ctx), read ?? listAll(ctx, 'employments', { employee })])
  const counting = countingEmployment(employments)
  const erasedOn = counting ? days.of(counting) : days.company
  // First, so a document HR marked to keep stops the deletion before anything is gone.
  await removeAllDocuments(ctx, employee)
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

/** Whether the workspace lets HR Core take the retention steps itself (retentionSettings.takeSteps); off by default. */
export async function takesSteps(ctx: Ctx): Promise<boolean> {
  const [settings] = await ctx.db.collection('retentionSettings').list({ limit: 1 })
  return Boolean(settings?.takeSteps)
}

export const saveRetentionSettings = defineAction(
  app,
  {
    title: 'Set automatic retention steps',
    description:
      'Sets whether HR Core reduces and deletes former people itself (`takeSteps`). Off (default): HR takes each step, reminded every week while one waits. On: the daily run takes a step 30 days after HR first heard of it, unless proceedings hold the file; a kept document still stops a deletion. Only HR of the whole company; every change is in the history.',
    effect: 'write',
    input: { takeSteps: f.boolean({ required: true, label: 'Take retention steps automatically' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const [have] = await ctx.db.collection('retentionSettings').list({ limit: 1 })
    const takeSteps = Boolean(input.takeSteps)
    return have ? ctx.db.collection('retentionSettings').update(have.id, { takeSteps }) : ctx.db.collection('retentionSettings').insert({ takeSteps })
  },
)

type Lang4 = Lang | 'en'
const plural = (lang: Lang4, n: number, forms: Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }) => forms[new Intl.PluralRules(lang).select(n)] ?? forms.other

/** The weekly reminder: how many former people wait for a retention step, and where HR takes it. */
const WAITING_TEXT: Record<Lang4, (n: number) => string> = {
  en: (n) => `${n} former ${plural('en', n, { one: 'person waits', other: 'people wait' })} to be reduced or deleted after the retention period. Take the steps under Settings → Retention.`,
  de: (n) => `${n} ${plural('de', n, { one: 'ehemalige Person wartet', other: 'ehemalige Personen warten' })} nach Ablauf der Aufbewahrungsfrist darauf, reduziert oder gelöscht zu werden. Führe die Schritte unter Einstellungen → Aufbewahrung aus.`,
  pl: (n) => `${n} ${plural('pl', n, { one: 'była osoba czeka', few: 'byłe osoby czekają', many: 'byłych osób czeka', other: 'byłej osoby czeka' })} po upływie okresu przechowywania na ograniczenie lub usunięcie danych. Wykonaj te kroki w Ustawienia → Przechowywanie.`,
  nb: (n) => `${n} ${plural('nb', n, { one: 'tidligere ansatt venter', other: 'tidligere ansatte venter' })} på å bli redusert eller slettet etter oppbevaringstiden. Ta stegene under Innstillinger → Oppbevaring.`,
}

/** What HR hears once HR Core took a step itself (the workspace lets it), or could not. */
const STEP_TEXT: Record<'done' | 'failed', Record<RetentionStep, Record<Lang4, (name: string) => string>>> = {
  done: {
    reduce: {
      en: (n) => `${n}: reduced to name, employment periods and personnel number after the retention period.`,
      de: (n) => `${n}: Nach Ablauf der Aufbewahrungsfrist auf Name, Beschäftigungszeiten und Personalnummer reduziert.`,
      pl: (n) => `${n}: po upływie okresu przechowywania dane ograniczono do imienia i nazwiska, okresów zatrudnienia i numeru.`,
      nb: (n) => `${n}: redusert til navn, ansettelsesperioder og ansattnummer etter oppbevaringstiden.`,
    },
    delete: {
      en: (n) => `${n}: deleted for good after the retention period.`,
      de: (n) => `${n}: Nach Ablauf der Aufbewahrungsfrist endgültig gelöscht.`,
      pl: (n) => `${n}: po upływie okresu przechowywania usunięto na stałe.`,
      nb: (n) => `${n}: slettet for godt etter oppbevaringstiden.`,
    },
  },
  failed: {
    reduce: {
      en: (n) => `${n}: HR Core could not reduce the record after the retention period. Check the person under Settings → Retention.`,
      de: (n) => `${n}: HR Core konnte die Akte nach Ablauf der Aufbewahrungsfrist nicht reduzieren. Prüfe die Person unter Einstellungen → Aufbewahrung.`,
      pl: (n) => `${n}: HR Core nie mógł ograniczyć danych po upływie okresu przechowywania. Sprawdź tę osobę w Ustawienia → Przechowywanie.`,
      nb: (n) => `${n}: HR Core kunne ikke redusere opplysningene etter oppbevaringstiden. Sjekk personen under Innstillinger → Oppbevaring.`,
    },
    delete: {
      en: (n) => `${n}: HR Core could not delete the person after the retention period, e.g. because a document is kept. Check the person under Settings → Retention.`,
      de: (n) => `${n}: HR Core konnte die Person nach Ablauf der Aufbewahrungsfrist nicht löschen, z. B. weil ein Dokument behalten wird. Prüfe die Person unter Einstellungen → Aufbewahrung.`,
      pl: (n) => `${n}: HR Core nie mógł usunąć tej osoby po upływie okresu przechowywania, np. dlatego że dokument jest zachowany. Sprawdź tę osobę w Ustawienia → Przechowywanie.`,
      nb: (n) => `${n}: HR Core kunne ikke slette personen etter oppbevaringstiden, f.eks. fordi et dokument beholdes. Sjekk personen under Innstillinger → Oppbevaring.`,
    },
  },
}

const LANGS = ['de', 'pl', 'nb'] as const

export type RetentionRun = { told: number; waiting: number; reminded: boolean; reduced: number; deleted: number; failed: number }

/**
 * The retention steps the law calls for (Art. 5 (1) e, Art. 17 GDPR;
 * OPEN-234, R39). HR takes them: the daily run notes when a former person's
 * step falls due and reminds HR with the deletion right in one notice, that
 * day and every Monday while any step waits. Only where the retention
 * settings let it does the run take a step itself, 30 days after HR first
 * heard of it; a step that fails (a document kept) is told and tried again.
 */
export async function followRetention(ctx: Ctx, dayOf: PersonDay): Promise<RetentionRun> {
  const run: RetentionRun = { told: 0, waiting: 0, reminded: false, reduced: 0, deleted: 0, failed: 0 }
  const former = await listAll(ctx, 'employees', { state: { in: ['former', 'reduced'] } })
  if (!former.length) return run
  const [entities, auto, company, teams] = await Promise.all([entitiesOf(ctx), takesSteps(ctx), companyHr(ctx), listAll(ctx, 'hrTeams')])
  const deleters = new Set(teams.filter((t) => t.deletion).flatMap((t) => [...(t.people ?? [])]))
  const hrOf = (person: Rec<'employees'>) => [...new Set([...company, ...(person.teamHr ?? []).filter((m) => deleters.has(m))])]
  const waiting: Rec<'employees'>[] = []
  for (const person of former) {
    const due = await dueOf(ctx, person, entities)
    if (!due) continue
    const today = dayOf(person.id)
    const next = retentionAction(due, toldOf(person), today, auto)
    if (next?.kind === 'clear') {
      await ctx.db.collection('employees').update(person.id, { retentionStep: null, retentionNoticeOn: null } as unknown as Partial<Rec<'employees'>>)
      continue
    }
    if (next?.kind === 'tell') {
      await ctx.db.collection('employees').update(person.id, { retentionStep: next.step, retentionNoticeOn: today })
      run.told++
    }
    if (next?.kind !== 'take') {
      if (dueStep(due)) waiting.push(person)
      continue
    }
    const to = hrOf(person)
    const name = `${person.firstName} ${person.lastName}`
    // A person deleted for good is no record HR reads any more: that notice hangs on the legal entity they last worked for.
    const last = (await listAll(ctx, 'employments', { employee: person.id })).sort((a, b) => (a.exitDate ?? '').localeCompare(b.exitDate ?? '')).pop()
    const tell = async (kind: keyof typeof STEP_TEXT, key: string) => {
      if (!to.length) return
      const record = kind === 'done' && next.step === 'delete' && last ? { collection: 'legalEntities' as const, id: last.legalEntity } : { collection: 'employees' as const, id: person.id }
      const text = (lang: Lang4) => STEP_TEXT[kind][next.step][lang](name)
      await ctx.notify({ to, record, title: text('en'), translations: Object.fromEntries(LANGS.map((l) => [l, { title: text(l) }])), path: '/settings', key, group: 'retention' })
    }
    try {
      if (next.step === 'reduce') await reduceRecord(ctx, person)
      else await removeEverything(ctx, person.id)
      run[next.step === 'reduce' ? 'reduced' : 'deleted']++
      await tell('done', `retention:${person.id}:${next.step}:done`)
    } catch {
      run.failed++
      waiting.push(person)
      await tell('failed', `retention:${person.id}:${next.step}:failed:${person.retentionNoticeOn ?? today}`)
    }
  }
  run.waiting = waiting.length
  const today = dayOf(null)
  const to = [...new Set(waiting.flatMap(hrOf))]
  if (!to.length || !remindsToday(run.told, waiting.length, today)) return run
  const n = waiting.length
  await ctx.notify({
    to,
    record: { collection: 'employees', id: waiting[0]!.id },
    title: WAITING_TEXT.en(n),
    translations: Object.fromEntries(LANGS.map((l) => [l, { title: WAITING_TEXT[l](n) }])),
    path: '/settings',
    key: `retention:waiting:${today}`,
    group: 'retention',
  })
  run.reminded = true
  return run
}
