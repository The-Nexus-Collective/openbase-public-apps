import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { destroyBy, destroyNotice, holdEnd, tellFrom } from '../shared/retention'
import { fileHasParts } from './documents'
import { companyHr, dateIn, type Lang } from './reminders'
import { dueOf } from './retention'
import { conflict, hrOfPerson, invalid, listAll, notFound, requireAnyHr, teamMembers, trimmed, type Ctx, type Rec } from './model'
import type { PersonDay } from './zones'
import { personDay } from './zones'

type Hold = Rec<'fileHolds'>

const view = (h: Hold) => ({ id: h.id, employee: h.employee, noticedOn: h.noticedOn, endedOn: h.endedOn ?? null, toldOn: h.toldOn ?? null, note: h.note ?? null, tellFrom: h.endedOn ? tellFrom(h.endedOn) : null, keptUntil: holdEnd(h) })

async function requireFileHr(ctx: Ctx, employee: string): Promise<Rec<'employees'>> {
  const scope = await requireAnyHr(ctx)
  const person = await ctx.db.collection('employees').get(employee)
  if (!person || !(await hrOfPerson(ctx, scope, person.id))) throw notFound('Person')
  return person
}

export const fileHoldList = defineAction(
  app,
  {
    description: 'Proceedings a person’s Polish file is or may be evidence in: when HR learned of them, when they ended, when the former employee was told they may collect the file, from when HR tells them (12 months after the end) and until when the file is kept. HR of the person.',
    effect: 'read',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
    output: { holds: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const person = await requireFileHr(ctx, input.employee)
    return { holds: (await listAll(ctx, 'fileHolds', { employee: person.id })).sort((a, b) => b.noticedOn.localeCompare(a.noticedOn)).map(view) }
  },
)

export const saveFileHold = defineAction(
  app,
  {
    title: 'Record proceedings holding a file',
    description:
      'Records proceedings a person’s Polish file is or may be evidence in, or changes them when `hold` is given: when HR learned of them, when they ended with a final decision, and when HR told the former employee they may collect the file within 30 days. While they run, and until 12 months after they ended and the person was told, nothing of the file is reduced, deleted or drops documents (art. 94⁵ § 2 KP, as read here); HR is reminded when to tell. Fields left out keep their value. HR of the person; only a Polish file. Returns the hold.',
    effect: 'write',
    input: {
      hold: f.ref('fileHolds', { label: 'Hold', description: 'The hold to change; empty records one.' }),
      employee: f.ref('employees', { label: 'Person', description: 'Whose file; for a new hold.' }),
      noticedOn: f.date({ label: 'Learned of it on', description: 'Default today.' }),
      endedOn: f.date({ label: 'Ended on', description: 'The day the proceedings ended with a final decision; null while they run.' }),
      toldOn: f.date({ label: 'Told about collecting on', description: 'When HR told the former employee they may collect the file within 30 days.' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { hold: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const rows = ctx.db.collection('fileHolds')
    const old = input.hold ? await rows.get(input.hold) : null
    if (input.hold && !old) throw notFound('Hold')
    const employee = old?.employee ?? input.employee
    if (!employee) throw invalid('Name the person whose file it holds', ['employee: required'])
    if (old && input.employee && input.employee !== old.employee) throw invalid('A hold stays with its person', ['employee: as before'])
    const person = await requireFileHr(ctx, employee)
    if (!(await fileHasParts(ctx, person.id))) throw conflict('Proceedings hold only the file of someone employed in Poland here; mark documents to keep for others')
    const noticedOn = input.noticedOn ?? old?.noticedOn ?? (await personDay(ctx, person.id))
    const endedOn = input.endedOn === undefined ? (old?.endedOn ?? null) : input.endedOn
    const toldOn = input.toldOn === undefined ? (old?.toldOn ?? null) : input.toldOn
    if (endedOn && endedOn < noticedOn) throw invalid('Proceedings end after HR learned of them', ['endedOn: on or after noticedOn'])
    if (toldOn && !endedOn) throw invalid('The person is told once the proceedings ended', ['toldOn: needs endedOn'])
    const values = { noticedOn, endedOn, toldOn, note: input.note === undefined ? (old?.note ?? null) : trimmed(input.note) || null, hr: (await teamMembers(ctx, await listAll(ctx, 'employments', { employee: person.id }))).team }
    const saved = old ? await rows.update(old.id, values) : await rows.insert({ employee: person.id, ...values })
    return { hold: view(saved) }
  },
)

const TEXT = {
  tell: {
    en: (n: string) => `${n}: tell them they may collect their file within 30 days`,
    de: (n: string) => `${n}: mitteilen, dass die Akte binnen 30 Tagen abgeholt werden kann`,
    pl: (n: string) => `${n}: zawiadom o możliwości odbioru dokumentacji w ciągu 30 dni`,
    nb: (n: string) => `${n}: si fra at mappen kan hentes innen 30 dager`,
  },
  open: {
    en: (n: string, d: string) => `${n}: the Polish file may be destroyed now, at the latest by ${d}`,
    de: (n: string, d: string) => `${n}: die polnische Akte kann jetzt vernichtet werden, spätestens bis ${d}`,
    pl: (n: string, d: string) => `${n}: dokumentację można teraz zniszczyć, najpóźniej do ${d}`,
    nb: (n: string, d: string) => `${n}: den polske mappen kan nå destrueres, senest innen ${d}`,
  },
  soon: {
    en: (n: string, d: string) => `${n}: destroy the Polish file by ${d}`,
    de: (n: string, d: string) => `${n}: die polnische Akte bis ${d} vernichten`,
    pl: (n: string, d: string) => `${n}: zniszcz dokumentację do ${d}`,
    nb: (n: string, d: string) => `${n}: destruer den polske mappen innen ${d}`,
  },
  late: {
    en: (n: string, d: string) => `${n}: the Polish file was to be destroyed by ${d}`,
    de: (n: string, d: string) => `${n}: die polnische Akte war bis ${d} zu vernichten`,
    pl: (n: string, d: string) => `${n}: dokumentacja miała zostać zniszczona do ${d}`,
    nb: (n: string, d: string) => `${n}: den polske mappen skulle vært destruert innen ${d}`,
  },
} as const
const LANGS = ['de', 'pl', 'nb'] as const

/**
 * Tells HR of the person when to tell a former employee they may collect a
 * held file, and HR of the whole company when a Polish file may be destroyed:
 * when the 12 months open after the collection month, a month before they
 * close, and once they have closed (art. 94⁷ § 1 KP).
 */
export async function sendFileReminders(ctx: Ctx, dayOf: PersonDay): Promise<number> {
  const company = await companyHr(ctx)
  let sent = 0
  const tell = (await listAll(ctx, 'fileHolds')).filter((h) => h.endedOn && !h.toldOn && dayOf(h.employee) >= tellFrom(h.endedOn))
  for (const h of tell) {
    const person = await ctx.db.collection('employees').get(h.employee)
    const to = [...new Set([...company, ...(h.hr ?? [])])]
    if (!person || !to.length) continue
    const name = `${person.firstName} ${person.lastName}`
    await ctx.notify({ to, record: { collection: 'fileHolds', id: h.id }, title: TEXT.tell.en(name), translations: Object.fromEntries(LANGS.map((l) => [l, { title: TEXT.tell[l](name) }])), path: `/people/${person.id}`, key: `file-hold:${h.id}:tell`, group: `person:${person.id}` })
    sent++
  }
  const entities = new Map((await listAll(ctx, 'legalEntities')).map((e) => [e.id, e]))
  for (const person of await listAll(ctx, 'employees', { state: { in: ['former', 'reduced'] } })) {
    const due = await dueOf(ctx, person, entities)
    if (!due || !due.polish || due.held) continue
    const when = destroyNotice(due.deleteFrom, dayOf(person.id))
    if (!when || !company.length) continue
    const by = destroyBy(due.deleteFrom)
    const name = `${person.firstName} ${person.lastName}`
    const text = (lang: Lang | 'en') => TEXT[when][lang](name, dateIn(lang as Lang, by))
    await ctx.notify({ to: company, record: { collection: 'employees', id: person.id }, title: text('en'), translations: Object.fromEntries(LANGS.map((l) => [l, { title: text(l) }])), path: `/people/${person.id}`, key: `file-destroy:${person.id}:${when}:${due.deleteFrom}`, group: `person:${person.id}` })
    sent++
  }
  return sent
}
