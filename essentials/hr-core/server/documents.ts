import { defineAction } from '@openbase/app-sdk/server'
import { f, type FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isGone } from '../shared/hr'
import { COUNTRIES_WITH_PARTS, DEFAULT_EXPIRY_NOTICE_DAYS, DOCUMENT_SOURCES, documentDeleteFrom, expiryNotices, FILE_PARTS, MAX_DOCUMENT_RETENTION_YEARS, PERSON_ACCESS, RETENTION_FROM, SYSTEM_CATEGORIES, SYSTEM_DEFAULTS, SYSTEM_PARTS, type CategorySettings, type FilePart } from '../shared/documents'
import { addDays } from '../shared/dates'
import { kindFits } from '../shared/dok'
import { holdEnd, polishFileFrom } from '../shared/retention'
import { companyHr, dateIn, type Lang } from './reminders'
import { conflict, forbidden, hasRight, hrOfPerson, hrScope, invalid, isAnyHr, listAll, notFound, requireAnyHr, requireHr, teamMembers, type Ctx, type HrScope, type Rec } from './model'
import { personDay, personDaysOf, type PersonDay } from './zones'

export type Category = Rec<'documentCategories'>
type Doc = Rec<'personnelDocuments'>

const MAX_LIST = 500

/** The categories every workspace starts with, made once by the first HR action or trigger that needs them. */
export async function ensureCategories(ctx: Ctx): Promise<Category[]> {
  const have = await listAll(ctx, 'documentCategories')
  const missing = SYSTEM_CATEGORIES.filter((s) => !have.some((c) => c.system === s))
  if (!missing.length) return have
  const dataOf = (system: (typeof SYSTEM_CATEGORIES)[number]) => {
    const d = SYSTEM_DEFAULTS[system]
    return { system, person: d.person, managers: d.managers, health: d.health, retentionYears: d.retentionYears, retentionFrom: d.retentionFrom, position: SYSTEM_CATEGORIES.indexOf(system) }
  }
  try {
    await ctx.db.atomic({ operations: missing.map((system) => ({ op: 'insert' as const, collection: 'documentCategories' as const, data: dataOf(system) })) })
  } catch {
    // Two first calls at once: the unique system key lets one of them win, category by category.
    for (const system of missing) await ctx.db.collection('documentCategories').insert(dataOf(system)).catch(() => undefined)
  }
  return listAll(ctx, 'documentCategories')
}

const settingsOf = (c: Category): CategorySettings => ({ person: c.person, managers: Boolean(c.managers) && !c.health, health: Boolean(c.health), retentionYears: c.retentionYears ?? null, retentionFrom: c.retentionFrom ?? 'exit', expiryNoticeDays: c.expiryNoticeDays ?? DEFAULT_EXPIRY_NOTICE_DAYS })

/** Who reads a document besides HR: the person when the category shows it to them, their managers when it allows and it is no health data. */
/** Whether a person's file has parts: they are or were employed by a legal entity in a country whose files have them (Poland). */
export async function fileHasParts(ctx: Ctx, employee: string): Promise<boolean> {
  const entities = new Set((await listAll(ctx, 'employments', { employee })).map((e) => e.legalEntity))
  for (const id of entities) {
    const entity = await ctx.db.collection('legalEntities').get(id)
    if (entity?.country && COUNTRIES_WITH_PARTS.includes(entity.country)) return true
  }
  return false
}

/** The part a category's documents go to by default: its own, else its system category's. */
export const defaultPartOf = (c: Category): FilePart | null => (c.part as FilePart | null | undefined) ?? (c.system ? SYSTEM_PARTS[c.system] : null)

export function readersOf(category: Category, person: Pick<Rec<'employees'>, 'account' | 'managers'>): string[] {
  const s = settingsOf(category)
  const ids = [...(s.person !== 'none' && person.account ? [person.account] : []), ...(s.managers ? [...(person.managers ?? [])] : [])]
  return [...new Set(ids)].sort().slice(0, 200)
}

/** HR teams' members who see a document: everyone covering the person, only those with the personal-details right for health data. */
export const hrOfDocument = (category: Category, members: { team: readonly string[]; private: readonly string[] }) => [...(category.health ? members.private : members.team)].sort()

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** Writes `readers` and `hr` on the documents of one person or one category, after their account, managers, HR teams or the category changed. */
export async function refreshDocumentAccess(ctx: Ctx, where: { employee: string } | { category: string }): Promise<void> {
  if ('employee' in where) await refreshCopyRequestAccess(ctx, where.employee)
  const docs = await listAll(ctx, 'personnelDocuments', where)
  if (!docs.length) return
  const categories = new Map((await listAll(ctx, 'documentCategories')).map((c) => [c.id, c]))
  const byPerson = new Map<string, Doc[]>()
  for (const d of docs) byPerson.set(d.employee, [...(byPerson.get(d.employee) ?? []), d])
  for (const [employee, own] of byPerson) {
    const person = await ctx.db.collection('employees').get(employee)
    if (!person) continue
    const members = await teamMembers(ctx, await listAll(ctx, 'employments', { employee }))
    for (const d of own) {
      const category = categories.get(d.category)
      if (!category) continue
      await writeAccess(ctx, d, readersOf(category, person), hrOfDocument(category, members))
    }
  }
}

/** HR covering the person reads their copy requests, as it reads their file. */
async function refreshCopyRequestAccess(ctx: Ctx, employee: string): Promise<void> {
  const requests = await listAll(ctx, 'copyRequests', { employee })
  if (!requests.length) return
  const { team } = await teamMembers(ctx, await listAll(ctx, 'employments', { employee }))
  for (const r of requests) if (!same(team, [...(r.hr ?? [])].sort())) await ctx.db.collection('copyRequests').update(r.id, { hr: team })
}

export async function writeAccess(ctx: Ctx, d: Doc, readers: string[], hr: string[]): Promise<void> {
  const patch: { readers?: string[]; hr?: string[] } = {}
  if (!same(readers, [...(d.readers ?? [])].sort())) patch.readers = readers
  if (!same(hr, [...(d.hr ?? [])].sort())) patch.hr = hr
  if (Object.keys(patch).length) await ctx.db.collection('personnelDocuments').update(d.id, patch)
}

/** HR of the person for a category: covering them, with the personal-details right for health data. */
export async function hrFor(ctx: Ctx, scope: HrScope, employee: string, category: Category): Promise<boolean> {
  return isAnyHr(scope) && hrOfPerson(ctx, scope, employee, category.health ? 'personalDetails' : undefined)
}

export async function categoryOf(ctx: Ctx, id: string): Promise<Category> {
  const c = await ctx.db.collection('documentCategories').get(id)
  if (!c) throw notFound('Category')
  return c
}

export async function personOf(ctx: Ctx, id: string): Promise<Rec<'employees'>> {
  const p = await ctx.db.collection('employees').get(id)
  if (!p) throw notFound('Person')
  return p
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The last day of a former person's last employment, from which retention by exit counts. */
/** The first day a Polish file may lose documents: after its period (PL32) and the collection month (art. 94⁷ KP); null without a Polish employment or before the exit. */
async function polishFileUntil(ctx: Ctx, person: Rec<'employees'>, lastDay: string | null): Promise<string | null> {
  if (!lastDay) return null
  const employments = await listAll(ctx, 'employments', { employee: person.id })
  const ids = [...new Set(employments.map((e) => e.legalEntity))]
  const entities = ids.length ? await ctx.db.collection('legalEntities').list({ where: { id: { in: ids } }, limit: ids.length }) : []
  const polish = new Set(entities.filter((x) => x.country === 'PL').map((x) => x.id))
  return polishFileFrom(employments.filter((e) => polish.has(e.legalEntity)), lastDay)
}

/** A kind given for a document of `part`, refused when it does not fit; empty is the default. */
function checkedKind(kind: string | null | undefined, part: FilePart | null): string | null {
  const k = kind?.trim()
  if (!k) return null
  if (!kindFits(k, part)) throw invalid('This kind does not belong to the part of the file', [`kind: ${part ? `a code of part ${part.toUpperCase()}` : 'a § 6 code (6pkt1a–6pkt4)'}`])
  return k
}

/** Whether proceedings hold the person's file today: one still open, or its person not told yet, or its end not reached. */
async function heldFile(ctx: Ctx, employee: string): Promise<boolean> {
  const day = await personDay(ctx, employee)
  return (await listAll(ctx, 'fileHolds', { employee })).some((h) => {
    const end = holdEnd(h)
    return end === null || end > day
  })
}

/** A document's own deletion day, never before its Polish file may lose documents. */
const notBefore = (from: string | null, until: string | null): string | null => (from && until && until > from ? until : from)

async function lastDayOf(ctx: Ctx, person: Rec<'employees'>): Promise<string | null> {
  if (!isGone(person.state)) return null
  const ends = (await listAll(ctx, 'employments', { employee: person.id })).map((e) => e.exitDate).filter((d): d is string => Boolean(d)).sort()
  return ends[ends.length - 1] ?? null
}

const NOTICE = {
  added: { en: 'A document was added to your personnel file', de: 'Deiner Personalakte wurde ein Dokument hinzugefügt', pl: 'Do Twoich akt osobowych dodano dokument', nb: 'Et dokument ble lagt til i personalmappen din' },
  confirm: { en: 'Please confirm you read a document in your personnel file', de: 'Bitte bestätige, dass du ein Dokument in deiner Personalakte gelesen hast', pl: 'Potwierdź, że przeczytałeś dokument w swoich aktach osobowych', nb: 'Bekreft at du har lest et dokument i personalmappen din' },
  rejected: { en: 'HR did not accept a document you added to your personnel file', de: 'HR hat ein Dokument, das du deiner Personalakte hinzugefügt hast, nicht angenommen', pl: 'Dział HR nie przyjął dokumentu dodanego przez Ciebie do akt osobowych', nb: 'HR godtok ikke et dokument du la til i personalmappen din' },
} as const

const LANGS = ['de', 'pl', 'nb'] as const

const TO_REVIEW: Record<Lang, (name: string) => string> = {
  en: (n) => `${n}: a new document in the personnel file to review`,
  de: (n) => `${n}: neues Dokument in der Personalakte zu prüfen`,
  pl: (n) => `${n}: nowy dokument w aktach osobowych do sprawdzenia`,
  nb: (n) => `${n}: nytt dokument i personalmappen til gjennomgang`,
}

const EXPIRY: Record<'before' | 'after', Record<Lang, (name: string, title: string, date: string) => string>> = {
  before: {
    en: (n, t, d) => `${n}: “${t}” is valid until ${d}`,
    de: (n, t, d) => `${n}: „${t}“ ist gültig bis ${d}`,
    pl: (n, t, d) => `${n}: „${t}” – ważność do ${d}`,
    nb: (n, t, d) => `${n}: «${t}» er gyldig til ${d}`,
  },
  after: {
    en: (n, t, d) => `${n}: “${t}” expired on ${d}`,
    de: (n, t, d) => `${n}: „${t}“ ist am ${d} abgelaufen`,
    pl: (n, t, d) => `${n}: „${t}” – ważność upłynęła ${d}`,
    nb: (n, t, d) => `${n}: «${t}» utløp ${d}`,
  },
}

/** HR to tell about a document: the HR teams that see it, or HR of the whole company when no team covers the person (never for health data, which only HR with the personal-details right sees). */
async function hrToTell(ctx: Ctx, doc: Doc, category: Category | undefined): Promise<string[]> {
  const teams = [...(doc.hr ?? [])]
  if (teams.length || category?.health) return teams
  return companyHr(ctx)
}

/** Tells HR that the person added a document to their own file, so they review it. */
async function tellHrAboutUpload(ctx: Ctx, person: Rec<'employees'>, doc: Doc, category: Category): Promise<void> {
  const to = (await hrToTell(ctx, doc, category)).filter((id) => id !== ctx.user.id)
  if (!to.length) return
  const name = `${person.firstName} ${person.lastName}`
  await ctx
    .notify({
      to,
      record: { collection: 'personnelDocuments', id: doc.id },
      title: TO_REVIEW.en(name),
      translations: Object.fromEntries(LANGS.map((l) => [l, { title: TO_REVIEW[l](name) }])),
      path: `/people/${person.id}`,
      key: `document:${doc.id}:review`,
      group: `documents:${person.id}`,
    })
    .catch(() => undefined)
}

/** Tells the person about a document in their file; never its title or content, and not when they added it themself. */
async function tellAboutDocument(ctx: Ctx, person: Rec<'employees'>, doc: Doc, kind: keyof typeof NOTICE): Promise<void> {
  if (!person.account || person.account === ctx.user.id || !(doc.readers ?? []).includes(person.account)) return
  const t = NOTICE[kind]
  // A notice that cannot be sent must not undo the document it reports.
  await ctx
    .notify({
      to: [person.account],
      record: { collection: 'personnelDocuments', id: doc.id },
      title: t.en,
      translations: { de: { title: t.de }, pl: { title: t.pl }, nb: { title: t.nb } },
      path: `/people/${person.id}`,
      key: `document:${doc.id}:${kind}`,
      group: `documents:${person.id}`,
    })
    .catch(() => undefined)
}

const documentView = (d: Doc, deleteFrom: string | null) => ({
  id: d.id,
  employee: d.employee,
  category: d.category,
  title: d.title,
  date: d.date,
  part: d.part ?? null,
  kind: d.kind ?? null,
  comment: d.comment ?? null,
  file: d.file,
  sha256: d.sha256,
  addedBy: d.addedBy ?? null,
  source: d.source,
  addedAt: d.createdAt ?? null,
  acknowledge: Boolean(d.acknowledge),
  acknowledgedAt: d.acknowledgedAt ?? null,
  keep: Boolean(d.keep),
  keepReason: d.keepReason ?? null,
  validUntil: d.validUntil ?? null,
  toReview: d.source === 'person' && !d.reviewedAt,
  reviewedAt: d.reviewedAt ?? null,
  reviewedBy: d.reviewedBy ?? null,
  deleteFrom,
})

const categoryView = (c: Category) => ({ id: c.id, system: c.system ?? null, name: c.name ?? null, ...settingsOf(c), part: defaultPartOf(c), archived: Boolean(c.archived), position: c.position ?? 0 })

const byPosition = (a: Category, b: Category) => (a.position ?? 0) - (b.position ?? 0) || (a.name ?? a.system ?? '').localeCompare(b.name ?? b.system ?? '')

export const documentCategoryList = defineAction(
  app,
  {
    title: 'Document categories',
    description: 'The categories of the personnel file in their order, with who besides HR sees their documents, whether they are health data and how long they are kept.',
    effect: 'read',
    api: true,
    input: {},
  },
  async (_input, ctx) => {
    const scope = await hrScope(ctx)
    const categories = isAnyHr(scope) && scope.all ? await ensureCategories(ctx) : await listAll(ctx, 'documentCategories')
    return { categories: categories.sort(byPosition).map(categoryView) }
  },
)

export const personnelFile = defineAction(
  app,
  {
    title: 'Personnel file',
    description:
      'The documents of one person the caller may read, newest first, with their categories: HR of the person sees all (health data only with the personal-details right), the person the categories shown to them, managers the categories that allow it. Says per category whether the caller may add documents, and whether they manage the file.',
    effect: 'read',
    api: true,
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await personOf(ctx, input.employee)
    const scope = await hrScope(ctx)
    const hr = isAnyHr(scope) && (await hrOfPerson(ctx, scope, person.id))
    const health = hr && (await hrOfPerson(ctx, scope, person.id, 'personalDetails'))
    const categories = (scope.all ? await ensureCategories(ctx) : await listAll(ctx, 'documentCategories')).sort(byPosition)
    const self = Boolean(person.account) && person.account === ctx.user.id
    const lastDay = await lastDayOf(ctx, person)
    const docs = (await listAll(ctx, 'personnelDocuments', { employee: person.id })).sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    const byId = new Map(categories.map((c) => [c.id, c]))
    return {
      person: { id: person.id, name: `${person.firstName} ${person.lastName}`, former: isGone(person.state) },
      self,
      manage: hr,
      // A Polish file shows its documents in parts A to E.
      parts: await fileHasParts(ctx, person.id),
      categories: categories.map((c) => ({ ...categoryView(c), canAdd: !c.archived && ((hr && (!c.health || health)) || (self && c.person === 'upload')) })),
      documents: docs.map((d) => {
        const c = byId.get(d.category)
        return { ...documentView(d, c ? documentDeleteFrom(settingsOf(c), d.date, lastDay) : null), canChange: hr && (!c?.health || health), canRemove: (hr && (!c?.health || health)) || (self && d.source === 'person' && d.addedBy === ctx.user.id && !d.reviewedAt), canReview: hr && (!c?.health || health) && d.source === 'person' && !d.reviewedAt }
      }),
    }
  },
)

export const addDocument = defineAction(
  app,
  {
    title: 'Add a document to the personnel file',
    description:
      'Files an uploaded file (upload it for personnelDocuments.file first) into a person’s file under a category, with title, date, comment, an optional valid-until date and, in a Polish file, its part (a to e; default: the category’s), and keeps the SHA-256 of its bytes. HR of the person (health data only with the personal-details right), or the person themself in categories that let them upload; HR is then told to review it. With acknowledge the person is asked to confirm reading it; the person is told about a document they can see unless notify is false. Returns the document.',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      category: f.ref('documentCategories', { required: true, label: 'Category' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      date: f.date({ label: 'Date', description: 'The document’s own date; default today.' }),
      comment: f.text({ maxLength: 2000, label: 'Comment' }),
      file: f.file({ required: true, maxSizeMb: 25, label: 'File' }),
      validUntil: f.date({ label: 'Valid until' }),
      acknowledge: f.boolean({ label: 'Ask to confirm reading' }),
      notify: f.boolean({ label: 'Tell the person', description: 'Default true when the person sees the category.' }),
      part: f.enum(FILE_PARTS, { label: 'Part of the file', description: 'Poland: a to e (A recruitment and medical checks, B course of the employment, C its end, D penalties, E sobriety checks); left out, the category’s default part in a Polish file.' }),
      kind: f.string({ maxLength: 8, label: 'Kind in a Polish file', description: 'The code of § 3 or § 6 of the regulation on employee documentation for its part, e.g. Bb; left out, the default.' }),
    },
  },
  async (input, ctx) => {
    const person = await personOf(ctx, input.employee)
    const category = await categoryOf(ctx, input.category)
    if (category.archived) throw conflict('This category takes no new documents')
    const scope = await hrScope(ctx)
    const hr = await hrFor(ctx, scope, person.id, category)
    const self = Boolean(person.account) && person.account === ctx.user.id
    if (!hr && !(self && category.person === 'upload')) {
      throw forbidden(self ? 'You add documents only to categories that let you upload' : 'Only HR of this person adds documents here; health data needs the personal-details right')
    }
    const doc = await fileDocument(ctx, person, category, { ...input, file: input.file as FileRef, source: hr ? 'hr' : 'person', acknowledge: hr ? Boolean(input.acknowledge) : false })
    if (!hr) await tellHrAboutUpload(ctx, person, doc, category)
    return documentView(doc, null)
  },
)

/**
 * Another app files a document into a person's file (`employee@1` `file`,
 * ADR 0007 §7, ADR 0015): a signed contract, a payslip, a certificate. The
 * person who runs the calling app sends a file grant; HR Core copies the
 * bytes, so the file stays whatever the other app does later. Who may is as
 * for addDocument: HR of the person (health data only with the
 * personal-details right), or the person themself in a category that lets
 * them upload. An app calling as itself has no person and sends no files.
 */
export const fileFromApp = defineAction(
  app,
  {
    title: 'File a document from another app',
    description:
      'Files a document another app hands over (a file grant) into a person’s file under a system category (contract, reference, payroll, identity, qualification, health, correspondence, other), with title, date, comment and an optional valid-until date, as the person who runs that app: HR of the person (health data only with the personal-details right), or the person themself where the category lets them upload. HR Core keeps a copy of the bytes and their SHA-256. With acknowledge the person is asked to confirm reading it; the person is told about a document they can see unless notify is false. Returns the document’s id.',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      document: f.document({ required: true, label: 'Document' }),
      category: f.enum(SYSTEM_CATEGORIES, { required: true, label: 'Category' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      date: f.date({ label: 'Date', description: 'The document’s own date; default today.' }),
      comment: f.text({ maxLength: 2000, label: 'Comment' }),
      validUntil: f.date({ label: 'Valid until' }),
      acknowledge: f.boolean({ label: 'Ask to confirm reading' }),
      notify: f.boolean({ label: 'Tell the person', description: 'Default true when the person sees the category.' }),
      part: f.enum(FILE_PARTS, { label: 'Part of the file', description: 'Poland: a to e (A recruitment and medical checks, B course of the employment, C its end, D penalties, E sobriety checks); left out, the category’s default part in a Polish file.' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) throw forbidden('A document is filed by a person; an app acting as itself cannot hand one over')
    const person = await personOf(ctx, input.employee)
    const scope = await hrScope(ctx)
    const categories = isAnyHr(scope) && scope.all ? await ensureCategories(ctx) : await listAll(ctx, 'documentCategories')
    const category = categories.find((c) => c.system === input.category)
    if (!category) throw conflict('The personnel file has no such category yet; HR of the whole company opens the settings once to set it up')
    if (category.archived) throw conflict('This category takes no new documents')
    const hr = await hrFor(ctx, scope, person.id, category)
    const self = Boolean(person.account) && person.account === ctx.user.id
    if (!hr && !(self && category.person === 'upload')) {
      throw forbidden(self ? 'You add documents only to categories that let you upload' : 'Only HR of this person files documents here; health data needs the personal-details right')
    }
    const { file, bytes } = await ctx.files.openDocument(input.document as Parameters<Ctx['files']['openDocument']>[0])
    if (bytes.byteLength > 25 * 1024 * 1024) throw invalid('A document is at most 25 MB', ['document: at most 25 MB'])
    const stored = (await ctx.files.upload({ collection: 'personnelDocuments', field: 'file', name: file.name, contentType: file.contentType ?? 'application/octet-stream' }, bytes)) as FileRef
    const doc = await fileDocument(ctx, person, category, { ...input, file: stored, source: 'app', acknowledge: hr ? Boolean(input.acknowledge) : false })
    if (!hr) await tellHrAboutUpload(ctx, person, doc, category)
    return { id: doc.id }
  },
)

/** Files a stored file into a person's file and keeps the SHA-256 of its bytes; the caller checked who may. */
export async function fileDocument(
  ctx: Ctx,
  person: Rec<'employees'>,
  category: Category,
  input: { title: string; date?: string | null; comment?: string | null; file: FileRef; validUntil?: string | null; acknowledge: boolean; notify?: boolean | null; source: (typeof DOCUMENT_SOURCES)[number]; part?: FilePart | null; kind?: string | null },
): Promise<Doc> {
  const title = input.title.trim()
  if (!title) throw invalid('A document needs a title', ['title: required'])
  const date = input.date ?? (await personDay(ctx, person.id))
  if (input.validUntil && input.validUntil < date) throw invalid('A document cannot expire before its own date', ['validUntil: on or after date'])
  const { bytes } = await ctx.files.read(input.file.id)
  const sha256 = hex(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  const members = await teamMembers(ctx, await listAll(ctx, 'employments', { employee: person.id }))
  // A part given wins; otherwise a Polish file takes the category's default part, other files none.
  const part = input.part !== undefined && input.part !== null ? input.part : (await fileHasParts(ctx, person.id)) ? defaultPartOf(category) : null
  const kind = checkedKind(input.kind, part)
  const doc = await ctx.db.collection('personnelDocuments').insert({
    employee: person.id,
    category: category.id,
    title,
    date,
    comment: input.comment?.trim() || null,
    file: input.file,
    sha256,
    validUntil: input.validUntil ?? null,
    part,
    kind,
    addedBy: ctx.user.id,
    source: input.source,
    acknowledge: input.acknowledge,
    readers: readersOf(category, person),
    hr: hrOfDocument(category, members),
  })
  if (input.notify !== false) await tellAboutDocument(ctx, person, doc, doc.acknowledge ? 'confirm' : 'added')
  return doc
}

export const updateDocument = defineAction(
  app,
  {
    title: 'Change a document of the personnel file',
    description:
      'Changes title, date, comment, valid-until date (null clears it) or category of a document, asks the person to confirm reading it, or marks it to keep beyond its retention period (with a reason). The file itself never changes: a new file is a new document. HR of the person, for the old and the new category.',
    effect: 'write',
    api: true,
    input: {
      document: f.ref('personnelDocuments', { required: true, label: 'Document' }),
      title: f.string({ maxLength: 200, label: 'Title' }),
      date: f.date({ label: 'Date' }),
      comment: f.text({ maxLength: 2000, label: 'Comment' }),
      category: f.ref('documentCategories', { label: 'Category' }),
      validUntil: f.date({ label: 'Valid until' }),
      acknowledge: f.boolean({ label: 'Ask to confirm reading' }),
      keep: f.boolean({ label: 'Keep' }),
      keepReason: f.string({ maxLength: 300, label: 'Why it is kept' }),
      part: f.enum(FILE_PARTS, { label: 'Part of the file', description: 'Poland: a to e; null takes it out of the parts.' }),
      kind: f.string({ maxLength: 8, label: 'Kind in a Polish file', description: 'The code of § 3 or § 6 of the regulation on employee documentation for its part, e.g. Bb; null: the default.' }),
    },
  },
  async (input, ctx) => {
    const doc = await ctx.db.collection('personnelDocuments').get(input.document)
    if (!doc) throw notFound('Document')
    const person = await personOf(ctx, doc.employee)
    const scope = await hrScope(ctx)
    const from = await categoryOf(ctx, doc.category)
    const to = input.category ? await categoryOf(ctx, input.category) : from
    if (!(await hrFor(ctx, scope, person.id, from)) || !(await hrFor(ctx, scope, person.id, to))) throw forbidden('Only HR of this person changes documents here; health data needs the personal-details right')
    if (to.id !== from.id && to.archived) throw conflict('This category takes no new documents')
    const patch: Record<string, unknown> = {}
    if (input.title !== undefined && input.title !== null) {
      const title = input.title.trim()
      if (!title) throw invalid('A document needs a title', ['title: required'])
      patch.title = title
    }
    if (input.date) patch.date = input.date
    if (input.validUntil !== undefined) patch.validUntil = input.validUntil
    const validUntil = input.validUntil !== undefined ? input.validUntil : (doc.validUntil ?? null)
    if (validUntil && validUntil < (input.date ?? doc.date)) throw invalid('A document cannot expire before its own date', ['validUntil: on or after date'])
    if (input.comment !== undefined) patch.comment = input.comment?.trim() || null
    if (input.part !== undefined) patch.part = input.part
    // A kind that no longer fits a new part falls back to the default; one given must fit.
    if (input.kind !== undefined) patch.kind = checkedKind(input.kind, (input.part !== undefined ? input.part : doc.part) ?? null)
    else if (input.part !== undefined && doc.kind && !kindFits(doc.kind, input.part ?? null)) patch.kind = null
    if (to.id !== from.id) {
      patch.category = to.id
      patch.readers = readersOf(to, person)
      patch.hr = hrOfDocument(to, await teamMembers(ctx, await listAll(ctx, 'employments', { employee: person.id })))
    }
    const asks = input.acknowledge === true && !doc.acknowledge
    if (input.acknowledge !== undefined && input.acknowledge !== null) patch.acknowledge = input.acknowledge
    if (input.acknowledge === false) patch.acknowledgedAt = null
    if (input.keep !== undefined && input.keep !== null) {
      patch.keep = input.keep
      patch.keepReason = input.keep ? input.keepReason?.trim() || doc.keepReason || null : null
    } else if (input.keepReason !== undefined) patch.keepReason = doc.keep ? input.keepReason?.trim() || null : null
    const next = Object.keys(patch).length ? await ctx.db.collection('personnelDocuments').update(doc.id, patch as Partial<Doc>) : doc
    if (asks) await tellAboutDocument(ctx, person, next, 'confirm')
    return documentView(next, null)
  },
)

export const removeDocument = defineAction(
  app,
  {
    title: 'Delete a document of the personnel file',
    description:
      'Deletes a document; the revision-safe history keeps that it existed and who deleted it. HR of the person (health data only with the personal-details right), or the person for a document they added themself as long as HR has not reviewed it. A document marked keep is refused.',
    effect: 'write',
    api: true,
    input: { document: f.ref('personnelDocuments', { required: true, label: 'Document' }) },
  },
  async (input, ctx) => {
    const doc = await ctx.db.collection('personnelDocuments').get(input.document)
    if (!doc) throw notFound('Document')
    const person = await personOf(ctx, doc.employee)
    const category = await categoryOf(ctx, doc.category)
    const own = doc.source === 'person' && doc.addedBy === ctx.user.id && person.account === ctx.user.id && !doc.reviewedAt
    if (!own && !(await hrFor(ctx, await hrScope(ctx), person.id, category))) throw forbidden('Only HR of this person deletes documents here; health data needs the personal-details right')
    if (doc.keep) throw conflict('The document is marked to keep; take that off first')
    await ctx.db.collection('personnelDocuments').delete(doc.id)
    return { removed: doc.id }
  },
)

export const acknowledgeDocument = defineAction(
  app,
  {
    title: 'Confirm reading a document',
    description: 'The person confirms they read a document of their own file that HR asked them to. Only the person themself.',
    effect: 'write',
    api: true,
    input: { document: f.ref('personnelDocuments', { required: true, label: 'Document' }) },
  },
  async (input, ctx) => {
    const doc = await ctx.db.collection('personnelDocuments').get(input.document)
    if (!doc) throw notFound('Document')
    const person = await personOf(ctx, doc.employee)
    if (!person.account || person.account !== ctx.user.id) throw forbidden('Only the person confirms reading their own documents')
    if (!doc.acknowledge) throw conflict('Nobody asked to confirm reading this document')
    if (doc.acknowledgedAt) return documentView(doc, null)
    return documentView(await ctx.db.collection('personnelDocuments').update(doc.id, { acknowledgedAt: new Date().toISOString() }), null)
  },
)

export const documentList = defineAction(
  app,
  {
    title: 'Documents across people',
    description: `The documents of the personnel files the caller manages as HR, newest first, with the person's name: filtered by category, person, title, a timeframe of the document date, or only those waiting for the person to confirm reading. At most ${MAX_LIST}; more says there are others.`,
    effect: 'read',
    api: true,
    input: {
      category: f.ref('documentCategories', { label: 'Category' }),
      employee: f.ref('employees', { label: 'Person' }),
      query: f.string({ maxLength: 200, label: 'Title contains' }),
      from: f.date({ label: 'From' }),
      until: f.date({ label: 'Until' }),
      unconfirmed: f.boolean({ label: 'Waiting for confirmation' }),
      toReview: f.boolean({ label: 'To review', description: 'Only documents the person added themself that HR has not reviewed.' }),
      expiring: f.boolean({ label: 'Expiring', description: 'Only documents with a valid-until date within their category’s notice period or already past, that no later document of the same category replaced; soonest first.' }),
    },
  },
  async (input, ctx) => {
    await requireAnyHr(ctx)
    const where: Record<string, unknown> = {}
    if (input.category) where.category = input.category
    if (input.employee) where.employee = input.employee
    if (input.unconfirmed) where.acknowledge = true
    if (input.toReview) where.source = 'person'
    const q = input.query?.trim().toLowerCase()
    const all = await listAll(ctx, 'personnelDocuments', where as never)
    const expiring = input.expiring ? await expiringIds(ctx, all, await personDaysOf(ctx)) : null
    const docs = all
      .filter((d) => (!q || d.title.toLowerCase().includes(q)) && (!input.from || d.date >= input.from) && (!input.until || d.date <= input.until) && (!input.unconfirmed || !d.acknowledgedAt) && (!input.toReview || !d.reviewedAt) && (!expiring || expiring.has(d.id)))
      .sort((a, b) => (expiring ? String(a.validUntil).localeCompare(String(b.validUntil)) : 0) || b.date.localeCompare(a.date) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    const shown = docs.slice(0, MAX_LIST)
    const names = new Map<string, string>()
    for (const id of new Set(shown.map((d) => d.employee))) {
      const p = await ctx.db.collection('employees').get(id)
      if (p) names.set(id, `${p.firstName} ${p.lastName}`)
    }
    return { documents: shown.map((d) => ({ ...documentView(d, null), name: names.get(d.employee) ?? '' })), more: docs.length > MAX_LIST }
  },
)

export const reviewDocument = defineAction(
  app,
  {
    title: 'Review a document the person added',
    description:
      'HR accepts a document the person added to their own file, after which only HR changes or deletes it; or does not accept it with a reason, which deletes it and tells the person why. HR of the person (health data only with the personal-details right).',
    effect: 'write',
    api: true,
    input: {
      document: f.ref('personnelDocuments', { required: true, label: 'Document' }),
      accept: f.boolean({ required: true, label: 'Accept' }),
      reason: f.text({ maxLength: 1000, label: 'Why not', description: 'Required when not accepted; the person reads it.' }),
    },
  },
  async (input, ctx) => {
    const doc = await ctx.db.collection('personnelDocuments').get(input.document)
    if (!doc) throw notFound('Document')
    const person = await personOf(ctx, doc.employee)
    const category = await categoryOf(ctx, doc.category)
    if (!(await hrFor(ctx, await hrScope(ctx), person.id, category))) throw forbidden('Only HR of this person reviews documents here; health data needs the personal-details right')
    if (doc.source !== 'person') throw conflict('Only documents the person added themself are reviewed')
    if (doc.reviewedAt) throw conflict('This document was reviewed already')
    if (input.accept) {
      return documentView(await ctx.db.collection('personnelDocuments').update(doc.id, { reviewedAt: new Date().toISOString(), reviewedBy: ctx.user.id }), null)
    }
    const reason = input.reason?.trim()
    if (!reason) throw invalid('Say why the document is not accepted', ['reason: required when not accepted'])
    if (doc.keep) throw conflict('The document is marked to keep; take that off first')
    await ctx.db.collection('personnelDocuments').delete(doc.id)
    if (person.account && person.account !== ctx.user.id) {
      const [entry] = await ctx.db.collection('directory').list({ where: { employee: person.id }, limit: 1 })
      // The document is gone, so the notice hangs on the directory entry every member reads.
      if (entry) {
        const t = NOTICE.rejected
        await ctx
          .notify({
            to: [person.account],
            record: { collection: 'directory', id: entry.id },
            title: t.en,
            body: reason,
            translations: { de: { title: t.de, body: reason }, pl: { title: t.pl, body: reason }, nb: { title: t.nb, body: reason } },
            path: `/people/${person.id}`,
            key: `document:${doc.id}:rejected`,
            group: `documents:${person.id}`,
          })
          .catch(() => undefined)
      }
    }
    return { removed: doc.id }
  },
)

/** A document whose valid-until date a later document of the same person and category outlasts was renewed: it reminds nobody and is not expiring. */
function renewed(doc: Doc, others: readonly Doc[]): boolean {
  return Boolean(doc.validUntil) && others.some((o) => o.id !== doc.id && o.employee === doc.employee && o.category === doc.category && Boolean(o.validUntil) && String(o.validUntil) > String(doc.validUntil))
}

/** Ids of documents with a valid-until date inside their category's notice period or past it, not renewed, of people still here. */
async function expiringIds(ctx: Ctx, docs: readonly Doc[], dayOf: PersonDay): Promise<Set<string>> {
  const dated = docs.filter((d) => d.validUntil)
  if (!dated.length) return new Set()
  const categories = new Map((await listAll(ctx, 'documentCategories')).map((c) => [c.id, c]))
  const siblings = await listAll(ctx, 'personnelDocuments')
  const out = new Set<string>()
  for (const d of dated) {
    const c = categories.get(d.category)
    if (!c || renewed(d, siblings)) continue
    if (expiryNotices(String(d.validUntil), settingsOf(c).expiryNoticeDays).before <= dayOf(d.employee)) out.add(d.id)
  }
  return out
}

/**
 * Reminds the readers of documents that expire: their category's notice days
 * before the valid-until date and the day after it, each once (the key names
 * the date), so a run that missed days catches up within a week. Goes to HR
 * who see the document and the person and managers the category shows it to;
 * not for a document a later one of the same category renewed, nor for people
 * who left.
 */
export async function sendDocumentExpiry(ctx: Ctx, dayOf: PersonDay): Promise<number> {
  const docs = (await listAll(ctx, 'personnelDocuments')).filter((d) => d.validUntil)
  if (!docs.length) return 0
  const categories = new Map((await listAll(ctx, 'documentCategories')).map((c) => [c.id, c]))
  const people = new Map<string, Rec<'employees'> | null>()
  let sent = 0
  for (const d of docs) {
    const c = categories.get(d.category)
    if (!c || renewed(d, docs)) continue
    const validUntil = String(d.validUntil)
    const when = expiryNotices(validUntil, settingsOf(c).expiryNoticeDays)
    const day = dayOf(d.employee)
    const kind = ([['after', when.after], ['before', when.before]] as const).find(([, on]) => on <= day && day <= addDays(on, 6))?.[0]
    if (!kind) continue
    if (kind === 'before' && day >= when.after) continue
    if (!people.has(d.employee)) people.set(d.employee, (await ctx.db.collection('employees').get(d.employee)) ?? null)
    const person = people.get(d.employee)
    if (!person || isGone(person.state)) continue
    const to = [...new Set([...(await hrToTell(ctx, d, c)), ...(d.readers ?? [])])]
    if (!to.length) continue
    const name = `${person.firstName} ${person.lastName}`
    const text = (lang: Lang) => EXPIRY[kind][lang](name, d.title, dateIn(lang, validUntil))
    await ctx.notify({
      to,
      record: { collection: 'personnelDocuments', id: d.id },
      title: text('en'),
      translations: Object.fromEntries(LANGS.map((l) => [l, { title: text(l) }])),
      path: `/people/${person.id}`,
      key: `document:${d.id}:expiry:${validUntil}:${kind}`,
      group: `documents:${person.id}`,
    })
    sent++
  }
  return sent
}

/** Documents whose category's own retention period has passed, unless kept, of people the caller covers with the deletion right. */
async function dueDocuments(ctx: Ctx, scope: HrScope): Promise<{ doc: Doc; deleteFrom: string; name: string }[]> {
  const categories = (await listAll(ctx, 'documentCategories')).filter((c) => c.retentionYears !== null && c.retentionYears !== undefined)
  if (!categories.length) return []
  const dayOf = await personDaysOf(ctx)
  const out: { doc: Doc; deleteFrom: string; name: string }[] = []
  const people = new Map<string, { person: Rec<'employees'>; lastDay: string | null; until: string | null; allowed: boolean; held: boolean }>()
  for (const c of categories) {
    for (const d of await listAll(ctx, 'personnelDocuments', { category: c.id })) {
      if (d.keep) continue
      let p = people.get(d.employee)
      if (!p) {
        const person = await ctx.db.collection('employees').get(d.employee)
        if (!person) continue
        const lastDay = await lastDayOf(ctx, person)
        p = { person, lastDay, until: await polishFileUntil(ctx, person, lastDay), allowed: await hrOfPerson(ctx, scope, person.id, 'deletion'), held: await heldFile(ctx, person.id) }
        people.set(d.employee, p)
      }
      if (!p.allowed || p.held) continue
      const deleteFrom = notBefore(documentDeleteFrom(settingsOf(c), d.date, p.lastDay), p.until)
      if (deleteFrom && deleteFrom <= dayOf(d.employee)) out.push({ doc: d, deleteFrom, name: `${p.person.firstName} ${p.person.lastName}` })
    }
  }
  return out.sort((a, b) => a.deleteFrom.localeCompare(b.deleteFrom))
}

export const documentsDue = defineAction(
  app,
  {
    title: 'Documents due for deletion',
    description: 'Documents whose category keeps them for a period of its own that has passed, counted from the end of the year the person left or of the document’s year; documents marked keep are left out. HR with the deletion right, for the people they cover.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const scope = await requireAnyHr(ctx)
    if (!hasRight(scope, 'deletion')) throw forbidden('Only HR with the deletion right sees which documents may be deleted')
    const due = await dueDocuments(ctx, scope)
    return { documents: due.slice(0, MAX_LIST).map(({ doc, deleteFrom, name }) => ({ ...documentView(doc, deleteFrom), name })), more: due.length > MAX_LIST }
  },
)

export const deleteDueDocuments = defineAction(
  app,
  {
    title: 'Delete documents due for deletion',
    description: 'Deletes documents whose retention period has passed. Each must still be due and not marked keep, or nothing is deleted. HR with the deletion right.',
    effect: 'write',
    input: { documents: f.json<string[]>({ required: true, label: 'Documents', description: 'Ids of documents from documentsDue, at most 200.' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    if (!hasRight(scope, 'deletion')) throw forbidden('Only HR with the deletion right deletes documents after their retention period')
    const ids = Array.isArray(input.documents) ? [...new Set(input.documents.filter((x): x is string => typeof x === 'string'))] : []
    if (!ids.length || ids.length > 200) throw invalid('Name between 1 and 200 documents', ['documents: 1 to 200 ids'])
    const due = new Set((await dueDocuments(ctx, scope)).map((d) => d.doc.id))
    const notDue = ids.filter((id) => !due.has(id))
    if (notDue.length) throw conflict(`${notDue.length} of these documents are not due for deletion`)
    for (const id of ids) await ctx.db.collection('personnelDocuments').delete(id)
    return { removed: ids.length }
  },
)

export const saveDocumentCategory = defineAction(
  app,
  {
    title: 'Save a document category',
    description:
      'Adds a category or changes one: name (empty keeps a system category’s name in each language), whether the person sees its documents (none, read, upload), whether managers see them, whether they are health data (then only HR with the personal-details right, never managers), its own retention in years and from when it counts, how many days before a document expires its readers are reminded, archived and order. HR of the whole company.',
    effect: 'write',
    input: {
      category: f.ref('documentCategories', { label: 'Category', description: 'Empty adds one.' }),
      name: f.string({ maxLength: 100, label: 'Name' }),
      person: f.enum(PERSON_ACCESS, { label: 'The person' }),
      managers: f.boolean({ label: 'Managers see them' }),
      health: f.boolean({ label: 'Health data' }),
      retentionYears: f.number({ integer: true, min: 0, max: MAX_DOCUMENT_RETENTION_YEARS, label: 'Keep for (years)', description: 'null: with the person’s record.' }),
      retentionFrom: f.enum(RETENTION_FROM, { label: 'Counted from' }),
      archived: f.boolean({ label: 'Archived' }),
      position: f.number({ integer: true, min: 0, max: 1000, label: 'Order' }),
      expiryNoticeDays: f.number({ integer: true, min: 0, max: 365, label: 'Remind before expiry (days)', description: 'null: 60 days.' }),
      part: f.enum(FILE_PARTS, { label: 'Part in a Polish file', description: 'a to e: where its documents go by default in a Polish personnel file; null: the system category’s default, else outside the parts.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    await ensureCategories(ctx)
    const name = input.name === undefined ? undefined : input.name?.trim() || null
    const have = input.category ? await categoryOf(ctx, input.category) : null
    if (!have && !name) throw invalid('A new category needs a name', ['name: required'])
    const health = input.health ?? have?.health ?? false
    const values = {
      ...(name !== undefined ? { name } : {}),
      ...(input.person ? { person: input.person } : {}),
      managers: health ? false : (input.managers ?? have?.managers ?? false),
      health,
      ...(input.retentionYears !== undefined ? { retentionYears: input.retentionYears } : {}),
      ...(input.retentionFrom ? { retentionFrom: input.retentionFrom } : {}),
      ...(input.archived !== undefined && input.archived !== null ? { archived: input.archived } : {}),
      ...(input.position !== undefined && input.position !== null ? { position: input.position } : {}),
      ...(input.expiryNoticeDays !== undefined ? { expiryNoticeDays: input.expiryNoticeDays } : {}),
      ...(input.part !== undefined ? { part: input.part } : {}),
    }
    if (!have) {
      const all = await listAll(ctx, 'documentCategories')
      return categoryView(await ctx.db.collection('documentCategories').insert({ person: 'none', retentionFrom: 'exit', position: Math.min(1000, Math.max(0, ...all.map((c) => c.position ?? 0)) + 1), ...values }))
    }
    if (!have.system && values.name === null) throw invalid('A category HR added needs a name', ['name: required'])
    const next = await ctx.db.collection('documentCategories').update(have.id, values)
    await refreshDocumentAccess(ctx, { category: next.id })
    return categoryView(next)
  },
)

export const deleteDocumentCategory = defineAction(
  app,
  {
    title: 'Delete a document category',
    description: 'Deletes a category HR added that holds no documents. System categories and categories with documents are archived instead. HR of the whole company.',
    effect: 'write',
    input: { category: f.ref('documentCategories', { required: true, label: 'Category' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await categoryOf(ctx, input.category)
    if (c.system) throw conflict('System categories are archived, not deleted')
    const [one] = await ctx.db.collection('personnelDocuments').list({ where: { category: c.id }, limit: 1 })
    if (one) throw conflict('The category holds documents; archive it instead')
    await ctx.db.collection('documentCategories').delete(c.id)
    return { removed: c.id }
  },
)

/**
 * What happens to a person's documents when HR reduces the record: those
 * without a period of their own, or whose period has passed, go; documents
 * marked keep and those still within a longer period of their category stay.
 */
export async function reduceDocuments(ctx: Ctx, person: Rec<'employees'>): Promise<void> {
  const categories = new Map((await listAll(ctx, 'documentCategories')).map((c) => [c.id, c]))
  const lastDay = await lastDayOf(ctx, person)
  const until = await polishFileUntil(ctx, person, lastDay)
  const day = await personDay(ctx, person.id)
  // A Polish file loses nothing before its period has passed (PL32), nor while proceedings hold it.
  if ((until && until > day) || (await heldFile(ctx, person.id))) return
  for (const d of await listAll(ctx, 'personnelDocuments', { employee: person.id })) {
    if (d.keep) continue
    const c = categories.get(d.category)
    const from = c ? documentDeleteFrom(settingsOf(c), d.date, lastDay) : null
    if (from === null || from <= day) await ctx.db.collection('personnelDocuments').delete(d.id)
  }
}

/** Before a person is deleted for good: refused while a document is kept, else every document goes. */
export async function removeAllDocuments(ctx: Ctx, employee: string): Promise<void> {
  const docs = await listAll(ctx, 'personnelDocuments', { employee })
  if (docs.some((d) => d.keep)) throw conflict('A document of this person is marked to keep; take that off first')
  for (const d of docs) await ctx.db.collection('personnelDocuments').delete(d.id)
}
