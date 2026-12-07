import { defineAction } from '@openbase/app-sdk/server'
import { f, type CustomField } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isGone } from '../shared/hr'
import { PRIVATE_DATES, REMINDER_DATES, YEARLY_DATES, dueOccurrence, nextOccurrence, type Occurrence, type ReminderDate } from '../shared/reminders'
import { addDays } from '../shared/dates'
import { forbidden, hrOfPerson, invalid, listAll, notFound, requireAnyHr, teamMembers, trimmed, type Ctx, type HrScope, type Rec } from './model'
import { currentOf, nameOf } from './people'
import type { PersonDay } from './zones'
import { companyDay, personDay } from './zones'

const MAX_PEOPLE = 20

/** Whether the caller may set up, change or see a reminder: HR of the person (with the personal-details right for private dates), or HR of the whole company for one about everyone. */
async function mayHandle(ctx: Ctx, scope: HrScope, employee: string | null | undefined, about: ReminderDate): Promise<boolean> {
  if (!employee) return scope.all
  return hrOfPerson(ctx, scope, employee, PRIVATE_DATES.includes(about) ? 'personalDetails' : undefined)
}

/** The date fields a workspace added to people and employments that reminders may count from; sensitive ones stay out, their dates are for nobody's inbox. */
async function dateFields(ctx: Ctx): Promise<CustomField[]> {
  const [people, employments] = await Promise.all([ctx.customFields.list('employees'), ctx.customFields.list('employments')])
  return [...people, ...employments].filter((c) => c.type === 'date' && !c.archived && !c.sensitive)
}

/** Who reads a reminder besides HR of the whole company: the HR teams of the person, only those with the personal-details right for private dates. */
async function readersOf(ctx: Ctx, employee: string | null, about: ReminderDate): Promise<string[]> {
  if (!employee) return []
  const employments = await listAll(ctx, 'employments', { employee })
  const members = await teamMembers(ctx, employments)
  return PRIVATE_DATES.includes(about) ? members.private : members.team
}

export const saveReminder = defineAction(
  app,
  {
    title: 'Save reminder',
    description:
      'Creates or changes a reminder: on a date, or days before (negative: after) a date of the person: birthday, work anniversary, start, end of a fixed term, last day, end of probation, work permit, or a date field the workspace added. It goes to HR of the person, the manager, the person or named people, once per date; birthdays and anniversaries every year. Without a person it applies to everyone who works here (HR of the whole company only). Returns the reminder.',
    effect: 'write',
    api: true,
    input: {
      reminder: f.ref('reminders', { label: 'Reminder', description: 'The reminder to change; empty creates one.' }),
      employee: f.ref('employees', { label: 'Person', description: 'Empty: everyone who works here.' }),
      title: f.string({ maxLength: 200, label: 'Reminder' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
      about: f.enum(REMINDER_DATES, { label: 'Date' }),
      date: f.date({ label: 'On', description: 'For about date.' }),
      field: f.string({ maxLength: 80, label: 'Date field', description: 'For about field: the key of an added date field of people or employments.' }),
      daysBefore: f.number({ min: -365, max: 365, integer: true, label: 'Days before' }),
      yearly: f.boolean({ label: 'Every year' }),
      toHr: f.boolean({ label: 'HR' }),
      toManager: f.boolean({ label: 'Manager' }),
      toPerson: f.boolean({ label: 'The person' }),
      people: f.people({ label: 'Also to' }),
      done: f.boolean({ label: 'Done', description: 'true marks it done, so it is not sent again; false opens it again.' }),
    },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const old = input.reminder ? await ctx.db.collection('reminders').get(input.reminder) : null
    if (input.reminder && !old) throw notFound('Reminder')
    if (old && !(await mayHandle(ctx, scope, old.employee, old.about as ReminderDate))) throw forbidden('Only HR of this person changes this reminder')
    const employee = old ? (old.employee ?? null) : (input.employee ?? null)
    if (old && input.employee !== undefined && (input.employee ?? null) !== employee) throw invalid('A reminder stays with its person', ['employee: as before'])
    if (employee && !(await ctx.db.collection('employees').get(employee))) throw notFound('Person')
    const about = (input.about ?? old?.about) as ReminderDate | undefined
    if (!about) throw invalid('Say which date the reminder is about', ['about: required'])
    if (!(await mayHandle(ctx, scope, employee, about))) {
      throw forbidden(!employee ? 'Only HR of the whole company sets up reminders for everyone' : PRIVATE_DATES.includes(about) ? 'Only HR with the personal-details right sets up reminders about a birthday or a work permit' : 'Only HR of this person sets up reminders about them')
    }
    const title = trimmed(input.title === undefined ? old?.title : input.title)
    if (!title) throw invalid('A reminder needs a text', ['title: required'])
    const date = input.date === undefined ? (old?.date ?? null) : (input.date ?? null)
    const field = trimmed(input.field === undefined ? old?.field : input.field)
    const issues: string[] = []
    if (about === 'date' && !date) issues.push('date: required for a fixed date')
    if (about === 'date' && !employee) issues.push('about: a reminder for everyone counts from a date of each person')
    if (about === 'field') {
      const fields = await dateFields(ctx)
      if (!field || !fields.some((c) => c.key === field)) issues.push('field: the key of an added date field of people or employments')
    }
    const toHr = input.toHr ?? old?.toHr ?? true
    const toManager = input.toManager ?? old?.toManager ?? false
    const toPerson = input.toPerson ?? old?.toPerson ?? false
    const people = [...new Set(input.people === undefined ? [...(old?.people ?? [])] : [...(input.people ?? [])])]
    if (people.length > MAX_PEOPLE) issues.push(`people: at most ${MAX_PEOPLE}`)
    if (!toHr && !toManager && !toPerson && !people.length) issues.push('toHr: name at least one recipient')
    if (issues.length) throw invalid('The reminder is incomplete', issues)
    const values = {
      title,
      note: trimmed(input.note === undefined ? old?.note : input.note),
      about,
      date: about === 'date' ? date : null,
      field: about === 'field' ? field : null,
      daysBefore: input.daysBefore ?? old?.daysBefore ?? 0,
      yearly: YEARLY_DATES.includes(about) || Boolean(input.yearly ?? old?.yearly),
      toHr,
      toManager,
      toPerson,
      people,
      doneOn: input.done === undefined ? (old?.doneOn ?? null) : input.done ? (employee ? await personDay(ctx, employee) : await companyDay(ctx)) : null,
      hr: await readersOf(ctx, employee, about),
    }
    return old ? ctx.db.collection('reminders').update(old.id, values) : ctx.db.collection('reminders').insert({ employee, ...values })
  },
)

export const deleteReminder = defineAction(
  app,
  {
    title: 'Delete reminder',
    description: 'Deletes a reminder; the ones HR Core sends by itself (end of a fixed term, of probation, a work permit) stay.',
    effect: 'write',
    input: { reminder: f.ref('reminders', { required: true, label: 'Reminder' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const r = await ctx.db.collection('reminders').get(input.reminder)
    if (!r) throw notFound('Reminder')
    if (!(await mayHandle(ctx, scope, r.employee, r.about as ReminderDate))) throw forbidden('Only HR of this person deletes this reminder')
    await ctx.db.collection('reminders').delete(r.id)
    return { removed: r.id }
  },
)

type Sources = { person: Rec<'employees'>; current: Rec<'employments'> | null; details: Rec<'personalDetails'> | null }

/** The date a reminder counts from for one person, or null when the person has none. */
function baseOf(r: Pick<Rec<'reminders'>, 'about' | 'date' | 'field'>, s: Sources): string | null {
  const e = s.current
  const custom = (rec: unknown) => {
    const v = r.field ? (rec as Record<string, unknown> | null)?.[`$${r.field}`] : null
    return typeof v === 'string' ? v : null
  }
  switch (r.about as ReminderDate) {
    case 'date':
      return r.date ?? null
    case 'birthday':
      return s.details?.dateOfBirth ?? null
    case 'anniversary':
      return e ? (e.seniorityDate ?? e.startDate) : null
    case 'start':
      return e?.startDate ?? null
    case 'contractEnd':
      return e?.contractEndDate ?? null
    case 'lastDay':
      return e ? (e.lastWorkingDay ?? e.exitDate ?? null) : null
    case 'probationEnd':
      return e?.probationEndDate ?? null
    case 'workPermit':
      return s.details?.workPermitValidUntil ?? null
    case 'field':
      return custom(s.person) ?? custom(e)
  }
}

const occurrenceInput = (r: Pick<Rec<'reminders'>, 'about' | 'yearly' | 'daysBefore'>, base: string | null) => ({
  base,
  yearly: Boolean(r.yearly) || YEARLY_DATES.includes(r.about as ReminderDate),
  daysBefore: r.daysBefore ?? 0,
  anniversary: r.about === 'anniversary',
})

type ReminderRow = {
  id: string
  title: string
  note: string | null
  about: ReminderDate
  date: string | null
  field: string | null
  daysBefore: number
  yearly: boolean
  toHr: boolean
  toManager: boolean
  toPerson: boolean
  people: string[]
  done: boolean
  everyone: boolean
  next: Occurrence | null
}

/** The reminders HR Core sends by itself, to HR and the manager (a work permit to HR only). */
type AutomaticRow = { kind: 'contractEnd' | 'probationEnd' | 'workPermit'; date: string; sendOn: string[] }

export const listReminders = defineAction(
  app,
  {
    description:
      'The reminders about a person, with when each comes next: their own, the ones for everyone, and the ones HR Core sends by itself (end of a fixed term eight and two weeks ahead, end of probation four weeks ahead, a work permit three months ahead). Without a person: the reminders for everyone, for HR of the whole company. HR of the person only; private dates only with the personal-details right.',
    effect: 'read',
    input: { employee: f.ref('employees', { label: 'Person' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    if (!input.employee) {
      if (!scope.all) throw forbidden('Only HR of the whole company sees the reminders for everyone')
      const rules = (await listAll(ctx, 'reminders', { employee: null })).map((r) => rowOf(r, null))
      return { reminders: rules, automatic: [] as AutomaticRow[], fields: await fieldsOf(ctx) }
    }
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person || !(await hrOfPerson(ctx, scope, person.id))) throw notFound('Person')
    const privateOk = await hrOfPerson(ctx, scope, person.id, 'personalDetails')
    const employments = await listAll(ctx, 'employments', { employee: person.id })
    const day = await personDay(ctx, person.id)
    const current = currentOf(employments)
    const [details] = privateOk ? await ctx.db.collection('personalDetails').list({ where: { employee: person.id }, limit: 1 }) : []
    const sources: Sources = { person, current, details: details ?? null }
    const own = await listAll(ctx, 'reminders', { employee: person.id })
    const rules = scope.all ? await listAll(ctx, 'reminders', { employee: null }) : []
    const visible = [...own, ...rules].filter((r) => privateOk || !PRIVATE_DATES.includes(r.about as ReminderDate))
    const rows = visible.map((r) => rowOf(r, nextOccurrence(occurrenceInput(r, baseOf(r, sources)), day)))
    const automatic: AutomaticRow[] = []
    if (current && current.state !== 'left') {
      const otherExit = current.exitDate && current.exitType !== 'fixed-term-end'
      if (current.contractEndDate && current.contractEndDate >= day && !otherExit) automatic.push({ kind: 'contractEnd', date: current.contractEndDate, sendOn: [addDays(current.contractEndDate, -56), addDays(current.contractEndDate, -14)] })
      if (current.probationEndDate && current.probationEndDate >= day && !current.probationOutcome) automatic.push({ kind: 'probationEnd', date: current.probationEndDate, sendOn: [addDays(current.probationEndDate, -28)] })
    }
    if (privateOk && details?.workPermitValidUntil && details.workPermitValidUntil >= day) automatic.push({ kind: 'workPermit', date: details.workPermitValidUntil, sendOn: [addDays(details.workPermitValidUntil, -90)] })
    return { reminders: rows.sort((a, b) => (a.next?.sendOn ?? '9999').localeCompare(b.next?.sendOn ?? '9999')), automatic, fields: await fieldsOf(ctx) }
  },
)

async function fieldsOf(ctx: Ctx): Promise<{ key: string; label: string }[]> {
  return (await dateFields(ctx)).map((c) => ({ key: c.key, label: c.label }))
}

function rowOf(r: Rec<'reminders'>, next: Occurrence | null): ReminderRow {
  return {
    id: r.id,
    title: r.title,
    note: r.note ?? null,
    about: r.about as ReminderDate,
    date: r.date ?? null,
    field: r.field ?? null,
    daysBefore: r.daysBefore ?? 0,
    yearly: Boolean(r.yearly),
    toHr: Boolean(r.toHr),
    toManager: Boolean(r.toManager),
    toPerson: Boolean(r.toPerson),
    people: [...(r.people ?? [])],
    done: Boolean(r.doneOn),
    everyone: !r.employee,
    next: r.doneOn ? null : next,
  }
}

export type Lang = 'en' | 'de' | 'pl' | 'nb'

const WHAT: Record<ReminderDate, Record<Lang, (date: string, years: number | null, field: string) => string>> = {
  date: { en: (d) => `on ${d}`, de: (d) => `am ${d}`, pl: (d) => `dnia ${d}`, nb: (d) => `den ${d}` },
  birthday: { en: (d) => `birthday on ${d}`, de: (d) => `Geburtstag am ${d}`, pl: (d) => `urodziny ${d}`, nb: (d) => `bursdag ${d}` },
  anniversary: {
    en: (d, y) => `${y} ${y === 1 ? 'year' : 'years'} at the company on ${d}`,
    de: (d, y) => `${y} ${y === 1 ? 'Jahr' : 'Jahre'} im Unternehmen am ${d}`,
    pl: (d, y) => `${y} ${y === 1 ? 'rok' : (y ?? 0) % 10 >= 2 && (y ?? 0) % 10 <= 4 && ((y ?? 0) % 100 < 12 || (y ?? 0) % 100 > 14) ? 'lata' : 'lat'} w firmie ${d}`,
    nb: (d, y) => `${y} år i selskapet ${d}`,
  },
  start: { en: (d) => `starts on ${d}`, de: (d) => `Eintritt am ${d}`, pl: (d) => `rozpoczęcie pracy ${d}`, nb: (d) => `begynner ${d}` },
  contractEnd: { en: (d) => `fixed-term contract ends on ${d}`, de: (d) => `Befristung endet am ${d}`, pl: (d) => `umowa na czas określony kończy się ${d}`, nb: (d) => `midlertidig kontrakt slutter ${d}` },
  lastDay: { en: (d) => `last day on ${d}`, de: (d) => `letzter Tag am ${d}`, pl: (d) => `ostatni dzień ${d}`, nb: (d) => `siste dag ${d}` },
  probationEnd: { en: (d) => `probation ends on ${d}`, de: (d) => `Probezeit endet am ${d}`, pl: (d) => `okres próbny kończy się ${d}`, nb: (d) => `prøvetiden slutter ${d}` },
  workPermit: { en: (d) => `work permit valid until ${d}`, de: (d) => `Arbeitserlaubnis gültig bis ${d}`, pl: (d) => `zezwolenie na pracę ważne do ${d}`, nb: (d) => `arbeidstillatelse gyldig til ${d}` },
  field: { en: (d, _y, f) => `${f} on ${d}`, de: (d, _y, f) => `${f} am ${d}`, pl: (d, _y, f) => `${f} ${d}`, nb: (d, _y, f) => `${f} ${d}` },
}

/** A date as people of a language read it; the worker formats in UTC, so no time zone moves the day. */
export function dateIn(lang: Lang, date: string): string {
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
  } catch {
    return date
  }
}

/** HR of the whole company: the holders of the hr role and the workspace admins, who hold it by default. */
export async function companyHr(ctx: Ctx): Promise<string[]> {
  const [holders, everyone] = await Promise.all([ctx.access.members('hr'), ctx.people.list()])
  return [...new Set([...holders.map((h) => h.userId), ...everyone.filter((p) => p.role === 'admin').map((p) => p.id)])]
}

/**
 * Sends the reminders HR set up that are due today, each once per person and
 * date (the key names both), so a run that missed days catches up within a
 * week. Private dates reach only HR with the personal-details right and the
 * person; a birthday also the manager and named people once the person shares
 * it, a work permit never.
 */
export async function sendHrReminders(ctx: Ctx, dayOf: PersonDay): Promise<number> {
  const open = (await listAll(ctx, 'reminders')).filter((r) => !r.doneOn)
  if (!open.length) return 0
  const people = (await listAll(ctx, 'employees')).filter((p) => !isGone(p.state))
  const byId = new Map(people.map((p) => [p.id, p]))
  const employments = await listAll(ctx, 'employments')
  const details = new Map((await listAll(ctx, 'personalDetails')).map((d) => [d.employee, d]))
  const fields = new Map((await dateFields(ctx)).map((c) => [c.key, c.label]))
  const hr = await companyHr(ctx)
  let sent = 0
  for (const r of open) {
    const targets = r.employee ? [byId.get(r.employee)].filter((p): p is Rec<'employees'> => Boolean(p)) : people
    const about = r.about as ReminderDate
    const isPrivate = PRIVATE_DATES.includes(about)
    for (const person of targets) {
      const current = currentOf(employments.filter((e) => e.employee === person.id))
      if (!current || current.state === 'left') continue
      const d = details.get(person.id) ?? null
      const occ = dueOccurrence(occurrenceInput(r, baseOf(r, { person, current, details: d })), dayOf(person.id))
      if (!occ) continue
      if (about === 'field' && !fields.has(r.field ?? '')) continue
      const shared = about === 'birthday' && Boolean(d?.shareBirthday)
      const others = !isPrivate || shared
      const manager = r.toManager && others && current.manager ? byId.get(current.manager) : null
      const insiders = new Set<string>([
        ...(r.toHr ? [...hr, ...(isPrivate ? (d?.privateHr ?? []) : (current.teamHr ?? []))] : []),
        ...(manager?.account ? [manager.account] : []),
        ...(r.toPerson && person.account ? [person.account] : []),
      ])
      if (!r.toPerson && person.account) insiders.delete(person.account)
      const outsiders = (others ? [...(r.people ?? [])] : []).filter((id) => !insiders.has(id) && (r.toPerson || id !== person.account))
      const name = nameOf(person)
      const label = fields.get(r.field ?? '') ?? ''
      const text = (lang: Lang) => `${name}: ${r.title} (${WHAT[about][lang](dateIn(lang, occ.date), occ.years, label)})`
      const translations = Object.fromEntries((['de', 'pl', 'nb'] as const).map((l) => [l, { title: text(l), ...(r.note ? { body: r.note } : {}) }]))
      const key = `reminder:${r.id}:${person.id}:${occ.date}`
      const body = r.note ?? undefined
      if (insiders.size) {
        await ctx.notify({ to: [...insiders], record: { collection: 'employees', id: person.id }, title: text('en'), ...(body ? { body } : {}), translations, path: `/people/${person.id}`, key, group: `person:${person.id}` })
        sent++
      }
      if (outsiders.length) {
        // Named people may not read the person's record; the directory entry everyone reads carries the notification.
        const [entry] = await ctx.db.collection('directory').list({ where: { employee: person.id }, limit: 1 })
        if (entry) {
          await ctx.notify({ to: outsiders, record: { collection: 'directory', id: entry.id }, title: text('en'), ...(body ? { body } : {}), translations, path: `/org?person=${person.id}`, key, group: `person:${person.id}` })
          sent++
        }
      }
    }
  }
  return sent
}
