import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, dateIn } from '../shared/dates'
import { COPY_DAYS, COPY_FORMS, FILE_PARTS, copyRequestNotice, type CopyForm } from '../shared/documents'
import { fileHasParts } from './documents'
import { conflict, hrOfPerson, invalid, listAll, notFound, requireAnyHr, teamMembers, trimmed, type Ctx, type Rec } from './model'
import { nameOf } from './people'
import { companyHr } from './reminders'
import type { PersonDay } from './zones'
import { personDay } from './zones'

type CopyRequest = Rec<'copyRequests'>

const view = (r: CopyRequest) => ({
  id: r.id,
  employee: r.employee,
  receivedOn: r.receivedOn,
  dueOn: r.dueOn,
  requester: r.requester ?? null,
  parts: Array.isArray(r.parts) ? r.parts.filter((p): p is string => typeof p === 'string') : [],
  form: (r.form ?? null) as CopyForm | null,
  givenOn: r.givenOn ?? null,
  note: r.note ?? null,
})

async function requireFileHr(ctx: Ctx, employee: string): Promise<Rec<'employees'>> {
  const scope = await requireAnyHr(ctx)
  const person = await ctx.db.collection('employees').get(employee)
  if (!person || !(await hrOfPerson(ctx, scope, person.id))) throw notFound('Person')
  return person
}

export const copyRequestList = defineAction(
  app,
  {
    description: 'The requests for a copy of one person’s Polish personnel file, newest first, each with when it came in, when it is due (30 days after), who asked, the parts asked for and when and how it was given. HR of the person.',
    effect: 'read',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
    output: { requests: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const person = await requireFileHr(ctx, input.employee)
    const rows = await listAll(ctx, 'copyRequests', { employee: person.id })
    return { requests: rows.sort((a, b) => b.receivedOn.localeCompare(a.receivedOn)).map(view) }
  },
)

export const saveCopyRequest = defineAction(
  app,
  {
    title: 'Record a copy request',
    description:
      'Records a request for a copy of a Polish personnel file, in full or of some parts, from the person, a former employee or after their death a family member who proved they may (§ 16 ust. 2, § 18 ust. 3 [DOK], OP34), or changes one when `request` is given. It is due 30 days after it came in; HR of the person is reminded a week before and once it is late, until it is marked given (`givenOn` with `form`: electronic, printout or originals). Fields left out keep their value. HR of the person; only files of someone employed in Poland. Returns the request.',
    effect: 'write',
    input: {
      request: f.ref('copyRequests', { label: 'Request', description: 'The request to change; empty records a new one.' }),
      employee: f.ref('employees', { label: 'Person', description: 'Whose file; for a new request.' }),
      receivedOn: f.date({ label: 'Received on', description: 'When the request came in; empty for a new one: today.' }),
      requester: f.string({ maxLength: 200, label: 'Asked by', description: 'Empty: the person themself; else the family member who asked.' }),
      parts: f.enums(FILE_PARTS, { label: 'Parts', description: 'The parts a to e asked for; empty: the whole file.' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
      givenOn: f.date({ label: 'Given on', description: 'When the copy was given; null opens the request again.' }),
      form: f.enum(COPY_FORMS, { label: 'Given as' }),
    },
    output: { request: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const rows = ctx.db.collection('copyRequests')
    const old = input.request ? await rows.get(input.request) : null
    if (input.request && !old) throw notFound('Request')
    const employee = old?.employee ?? input.employee
    if (!employee) throw invalid('Name the person whose file is asked for', ['employee: required'])
    if (old && input.employee && input.employee !== old.employee) throw invalid('A request stays with its person', ['employee: as before'])
    const person = await requireFileHr(ctx, employee)
    if (!(await fileHasParts(ctx, person.id))) throw conflict('Copy requests are kept for the file of someone employed in Poland')
    const receivedOn = input.receivedOn ?? old?.receivedOn ?? (await personDay(ctx, person.id))
    const givenOn = input.givenOn === undefined ? (old?.givenOn ?? null) : input.givenOn
    const form = input.form === undefined ? (old?.form ?? null) : input.form
    if (givenOn && givenOn < receivedOn) throw invalid('A copy is given after the request came in', ['givenOn: on or after receivedOn'])
    if (givenOn && !form) throw invalid('Say how the copy was given', ['form: electronic, printout or originals'])
    const members = await teamMembers(ctx, await listAll(ctx, 'employments', { employee: person.id }))
    const values = {
      receivedOn,
      dueOn: addDays(receivedOn, COPY_DAYS),
      requester: input.requester === undefined ? (old?.requester ?? null) : trimmed(input.requester) || null,
      parts: input.parts === undefined ? (old?.parts ?? null) : input.parts?.length ? [...new Set(input.parts)].sort() : null,
      note: input.note === undefined ? (old?.note ?? null) : trimmed(input.note) || null,
      givenOn,
      form: givenOn ? form : null,
      hr: members.team,
    }
    const saved = old ? await rows.update(old.id, values) : await rows.insert({ employee: person.id, ...values })
    return { request: view(saved) }
  },
)

const TEXT = {
  soon: {
    en: (n: string, d: string) => `${n}: copy of the personnel file due on ${d}`,
    de: (n: string, d: string) => `${n}: Kopie der Personalakte fällig am ${d}`,
    pl: (n: string, d: string) => `${n}: kopia akt osobowych do wydania do ${d}`,
    nb: (n: string, d: string) => `${n}: kopi av personalmappen forfaller ${d}`,
  },
  late: {
    en: (n: string, d: string) => `${n}: copy of the personnel file was due on ${d}`,
    de: (n: string, d: string) => `${n}: Kopie der Personalakte war am ${d} fällig`,
    pl: (n: string, d: string) => `${n}: termin wydania kopii akt osobowych minął ${d}`,
    nb: (n: string, d: string) => `${n}: kopi av personalmappen forfalt ${d}`,
  },
} as const

/** Tells HR of the person a week before an open copy request is due, and once when it is late. */
export async function sendCopyRequestReminders(ctx: Ctx, dayOf: PersonDay): Promise<number> {
  const open = (await listAll(ctx, 'copyRequests')).filter((r) => copyRequestNotice(r, dayOf(r.employee)))
  if (!open.length) return 0
  const company = await companyHr(ctx)
  let sent = 0
  for (const r of open) {
    const kind = copyRequestNotice(r, dayOf(r.employee))!
    const person = await ctx.db.collection('employees').get(r.employee)
    if (!person) continue
    const to = [...new Set([...company, ...(r.hr ?? [])])]
    if (!to.length) continue
    const name = nameOf(person)
    await ctx.notify({
      to,
      record: { collection: 'copyRequests', id: r.id },
      title: TEXT[kind].en(name, dateIn('en', r.dueOn)),
      translations: { de: { title: TEXT[kind].de(name, dateIn('de', r.dueOn)) }, pl: { title: TEXT[kind].pl(name, dateIn('pl', r.dueOn)) }, nb: { title: TEXT[kind].nb(name, dateIn('nb', r.dueOn)) } },
      path: `/people/${person.id}`,
      key: `copy-request:${r.id}:${kind}:${r.dueOn}`,
      group: `person:${person.id}`,
    })
    sent++
  }
  return sent
}
