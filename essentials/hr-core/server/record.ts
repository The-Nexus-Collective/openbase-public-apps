import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { conflict, forbidden, hasRight, teamMembers, hrOf, hrOfPerson, hrScope, invalid, listAll, notFound, requireAnyHr, requireHrOfPerson } from './model'
import { removeEverything } from './retention'
import { companyDay, daysOf, personDay } from './zones'

export const addNote = defineAction(
  app,
  {
    title: 'Add HR note',
    description: 'Adds a note about a person: a conversation, an agreement, something to keep in mind. Only HR of the person with the notes right reads notes, never the person or their managers. Returns the note.',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      text: f.text({ required: true, maxLength: 4000, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    await requireHrOfPerson(ctx, person.id, 'notes')
    const text = input.text.trim()
    if (!text) throw invalid('A note needs text', ['text: required'])
    const members = await teamMembers(ctx, await listAll(ctx, 'employments', { employee: person.id }))
    return ctx.db.collection('notes').insert({ employee: person.id, text, teamHr: members.notes })
  },
)

export const removeNote = defineAction(
  app,
  {
    title: 'Delete HR note',
    description: 'Deletes an HR note. HR of the person with the notes right only.',
    effect: 'write',
    input: { note: f.ref('notes', { required: true, label: 'Note' }) },
  },
  async (input, ctx) => {
    const note = await ctx.db.collection('notes').get(input.note)
    if (!note) throw notFound('Note')
    await requireHrOfPerson(ctx, note.employee, 'notes')
    await ctx.db.collection('notes').delete(note.id)
    return { removed: note.id }
  },
)

/**
 * A copy of what HR Core keeps about one person (GDPR Art. 15), as the caller
 * may read it: HR of the person gets everything, the person their own data
 * without HR's notes.
 */
export const personData = defineAction(
  app,
  {
    title: 'Copy of a person’s data',
    description:
      'Everything HR Core keeps about one person, for a request under GDPR Art. 15: the person, each employment with its dated org entries and working times, personal details, planned and past changes of name and address, the documents of the personnel file the caller reads (title, category, date, file name and SHA-256, not the files), and for HR also HR’s notes and reminders. HR of the person and the person themself. Returns the data and when it was made.',
    effect: 'read',
    api: true,
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const self = Boolean(person.account) && person.account === ctx.user.id
    const hr = await hrOfPerson(ctx, await hrScope(ctx), person.id)
    if (!self && !hr) throw forbidden('Only the person themself and their HR get a copy of their data')
    const employments = await listAll(ctx, 'employments', { employee: person.id })
    const ids = employments.map((e) => e.id).slice(0, 50)
    const [assignments, times, details, changes, notes, reminders, documents, categories] = await Promise.all([
      ids.length ? listAll(ctx, 'orgAssignments', { employment: { in: ids } }) : [],
      ids.length ? listAll(ctx, 'workingTimes', { employment: { in: ids } }) : [],
      listAll(ctx, 'personalDetails', { employee: person.id }),
      listAll(ctx, 'personalChanges', { employee: person.id }),
      hr && (await hrOfPerson(ctx, await hrScope(ctx), person.id, 'notes')) ? listAll(ctx, 'notes', { employee: person.id }) : [],
      hr ? listAll(ctx, 'reminders', { employee: person.id }) : [],
      listAll(ctx, 'personnelDocuments', { employee: person.id }),
      listAll(ctx, 'documentCategories'),
    ])
    const categoryName = new Map(categories.map((c) => [c.id, c.name ?? c.system ?? '']))
    const plain = <T extends Record<string, unknown>>(r: T) => {
      const { teamHr: _teamHr, exitHr: _exitHr, privateHr: _privateHr, viewers: _viewers, managers: _managers, hr: _hr, ...rest } = r as T & { teamHr?: unknown; exitHr?: unknown; privateHr?: unknown; viewers?: unknown; managers?: unknown; hr?: unknown }
      return rest
    }
    return {
      madeOn: await personDay(ctx, person.id),
      person: plain(person),
      employments: employments.map((e) => ({
        ...plain(e),
        orgAssignments: assignments.filter((a) => a.employment === e.id).map(plain),
        workingTimes: times.filter((w) => w.employment === e.id).map(plain),
      })),
      personalDetails: details.map(plain),
      personalChanges: changes.map(plain),
      notes: notes.map(plain),
      reminders: reminders.map(plain),
      documents: documents.map((d) => ({ title: d.title, category: categoryName.get(d.category) ?? '', date: d.date, comment: d.comment ?? null, file: d.file.name, sha256: d.sha256, addedAt: d.createdAt ?? null, acknowledgedAt: d.acknowledgedAt ?? null })),
    }
  },
)

/**
 * Deletes a person HR entered by mistake, before any of their employments
 * started. Once someone has worked here, their record stays until the
 * retention period allows reducing and deleting it.
 */
export const removeHire = defineAction(
  app,
  {
    title: 'Delete hire entered by mistake',
    description: 'Deletes a person and everything about them while none of their employments has started yet, e.g. a hire entered twice or for someone who did not sign. Refused once an employment started; then the retention period decides. HR of the person with the deletion right.',
    effect: 'write',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    await requireHrOfPerson(ctx, person.id, 'deletion')
    const employments = await listAll(ctx, 'employments', { employee: person.id })
    const days = await daysOf(ctx)
    if (employments.some((e) => e.state !== 'hired' || e.startDate <= days.of(e))) {
      throw conflict('This person has worked here: their record stays until the retention period allows deleting it')
    }
    await removeEverything(ctx, person.id, employments)
    return { removed: person.id }
  },
)

/**
 * People with a recognised severe disability or equal status (§ 2 SGB IX),
 * for the yearly notice to the employment agency (§ 163 SGB IX): degree,
 * equal status, valid until and their employment this year. Health data:
 * HR with the personal-details right only.
 */
export const disabilityList = defineAction(
  app,
  {
    title: 'Severely disabled people',
    description:
      'People with a degree of disability of 50 or more, or equal status, whose employment runs in `year` (default: this year): name, personnel number, legal entity, degree, equal status, valid until, and the employment’s start and end within the year, for the notice under § 163 SGB IX. HR with the personal-details right only; each person only for HR who covers them.',
    effect: 'read',
    api: true,
    input: { year: f.number({ integer: true, min: 2000, max: 2200, label: 'Year' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    if (!hasRight(scope, 'personalDetails')) throw forbidden('Only HR with the personal-details right sees health data')
    if (!hasRight(scope, 'export')) throw forbidden('Only HR with the export right exports this list')
    const year = input.year ?? Number((await companyDay(ctx)).slice(0, 4))
    const [first, last] = [`${year}-01-01`, `${year}-12-31`]
    const details = (await listAll(ctx, 'personalDetails')).filter((d) => (d.disabilityDegree ?? 0) >= 50 || d.disabilityEqualStatus)
    const entities = new Map((await listAll(ctx, 'legalEntities')).map((l) => [l.id, l.name]))
    const rows = []
    for (const d of details) {
      const person = await ctx.db.collection('employees').get(d.employee)
      if (!person) continue
      const employments = (await listAll(ctx, 'employments', { employee: person.id })).filter((e) => e.startDate <= last && (!e.exitDate || e.exitDate >= first) && hrOf(scope, e, 'personalDetails'))
      for (const e of employments) {
        rows.push({
          employee: person.id,
          name: `${person.lastName}, ${person.firstName}`,
          personnelNumber: e.personnelNumber ?? null,
          legalEntity: entities.get(e.legalEntity) ?? null,
          degree: d.disabilityDegree ?? null,
          equalStatus: Boolean(d.disabilityEqualStatus),
          validUntil: d.disabilityValidUntil ?? null,
          from: e.startDate > first ? e.startDate : first,
          to: e.exitDate && e.exitDate < last ? e.exitDate : last,
        })
      }
    }
    return { year, people: rows.sort((a, b) => a.name.localeCompare(b.name)) }
  },
)
