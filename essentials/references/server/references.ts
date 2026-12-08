import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { packKey, PACKS, phraseOf, type ModulePack } from '../rules/pack'
import { CATEGORIES, DELIVERY, GRADES, REFERENCE_KINDS, REFERENCE_STATES, REFERENCE_TYPES, SATISFACTORY, TEMPLATES, TEXT_LANGUAGES, type Category, type TextLanguage } from '../shared/references'
import { strings } from '../shared/strings'
import { formats, ownEmployments, quietly, reportingLine, titleOf, workOf, type Work } from './hr'
import { conflict, forbidden, invalid, isHr, isPerson, listAll, notFound, requireHr, type Ctx, type Rec } from './model'
import { todayOfEmployment } from './zones'

export type RefRec = Rec<'references'>
type Assessment = { grades: Partial<Record<Category, number | null>>; notes: Partial<Record<Category, string>> }
type Values = Record<string, string | null>

const PACK = PACKS.DE as ModulePack

/** HR for references: the holders of the role and the workspace admins, who hold it by default. */
export async function hrPeople(ctx: Ctx): Promise<string[]> {
  const [holders, everyone] = await Promise.all([ctx.access.members('hr'), ctx.people.list({ limit: 500 })])
  return [...new Set([...holders.map((h) => h.userId), ...everyone.filter((p) => p.role === 'admin').map((p) => p.id)])]
}

/** A notice to HR for references about one reference, in each person's language. */
export async function tellHr(ctx: Ctx, r: Pick<RefRec, 'id' | 'name'>, title: 'requestedTitle' | 'interimSuggestedTitle' | 'correctionTitle', key: string): Promise<void> {
  const one = (lang: 'en' | 'de' | 'pl' | 'nb') => ({ title: strings.for(lang)(title, { name: r.name ?? '' }).slice(0, 200) })
  await ctx.notify({ to: await hrPeople(ctx), ...one('en'), translations: { de: one('de'), pl: one('pl'), nb: one('nb') }, key, path: `/references/${r.id}`, record: { collection: 'references', id: r.id } })
}

/** The caller's reference of an interim reference References suggests itself when the manager changes (O26). */
export const SUGGESTED = 'suggested:manager-change'

const valuesOf = (w: Work): Values => ({
  name: w.name,
  firstName: w.firstName,
  lastName: w.lastName,
  start: w.start,
  end: w.end,
  jobTitle: w.jobTitle,
  jobDescription: w.jobDescription,
  legalEntity: w.legalEntityName,
})

/** Which template a relationship takes (Z6): a trainee's reference states the training; an intern's the internship. */
export const templateOf = (relationship: string | null): (typeof TEMPLATES)[number] => (relationship === 'apprentice' ? 'trainee' : relationship === 'intern' ? 'internship' : 'employee')

async function requireRef(ctx: Ctx, id: string): Promise<RefRec> {
  const r = await ctx.db.collection('references').get(id)
  if (!r) throw notFound('Reference')
  return r
}

/** Who drafts: HR, and the manager named on the reference (O19). */
async function mayDraft(ctx: Ctx, r: RefRec): Promise<boolean> {
  if (await isHr(ctx)) return true
  return isPerson(ctx) && r.manager === ctx.user.id
}

async function requireDraft(ctx: Ctx, r: RefRec): Promise<void> {
  if (!(await mayDraft(ctx, r))) throw forbidden('Only HR (references) and the manager drafting this reference change it')
  if (r.state !== 'requested' && r.state !== 'drafting') throw conflict('The reference is final, issued or cancelled')
}

/** Moves a requested reference into drafting; answers the current record. */
async function drafting(ctx: Ctx, r: RefRec, data: Record<string, unknown>): Promise<RefRec> {
  const rows = ctx.db.collection('references')
  const current = r.state === 'requested' ? await rows.transition(r.id, 'start', { expectedVersion: r.version }) : r
  return rows.update(current.id, data as never, { expectedVersion: current.version })
}

/** The last issued interim reference of the employment, which a final one starts from (Z5). */
async function lastInterim(ctx: Ctx, employment: string, not?: string): Promise<RefRec | null> {
  const issued = (await listAll(ctx, 'references', { employment, kind: 'interim', state: 'issued' })).filter((r) => r.id !== not)
  return issued.sort((a, b) => String(b.issuedOn ?? '').localeCompare(String(a.issuedOn ?? '')))[0] ?? null
}

/** Opens a reference for an employment, or answers the open one of the same kind. */
export async function openReference(ctx: Ctx, input: { employment: string; kind: (typeof REFERENCE_KINDS)[number]; due?: string | null; reference?: string | null; why?: string | null }): Promise<RefRec> {
  const [open] = (await listAll(ctx, 'references', { employment: input.employment, kind: input.kind })).filter((r) => r.state !== 'issued' && r.state !== 'cancelled')
  if (open) return open
  const work = await workOf(ctx, input.employment)
  if (!work) throw invalid('employment: HR Core does not share this employment with you')
  const hr = await isHr(ctx)
  // The person asks for their own interim reference while they work, and for their final one once HR Core records the
  // end (§ 109 GewO, OPEN-235): a leaver may no longer open HR Core, so they ask in References itself.
  const own = isPerson(ctx) && work.account === ctx.user.id && (input.kind === 'interim' || !!work.end)
  if (!hr && !own) throw forbidden('Only HR (references) asks for a reference; a person asks for their own interim reference, and for their final one once HR Core records the end')
  const basedOn = input.kind === 'final' ? await lastInterim(ctx, input.employment) : null
  const made = await ctx.db.collection('references').insert({
    employee: work.employee,
    employment: work.employment,
    person: work.account,
    name: work.name.slice(0, 300),
    legalEntity: work.legalEntity,
    kind: input.kind,
    type: 'qualified',
    template: templateOf(work.relationship),
    language: 'de',
    due: input.due ?? null,
    why: input.why?.trim() || null,
    requestedBy: ctx.user.app?.name ?? ctx.user.id,
    callerReference: input.reference ?? null,
    manager: work.manager,
    values: valuesOf(work),
    duties: work.jobDescription,
    basedOn: basedOn?.id ?? null,
    readers: [],
    state: 'requested',
  })
  return made
}

export const requestReference = defineAction(
  app,
  {
    title: 'Ask for a job reference',
    description:
      'Asks for a job reference for an employment HR Core holds: final at its end, interim while it runs (O26), by a due day; `reference` is the caller’s own id. An employment with an open reference of the same kind gets that one. A final reference starts from the last interim one (Z5). HR is told. HR (references); the person for their own interim reference, and for their own final one once HR Core records the end of the employment; also `reference@1` `request`, as HR Offboarding’s reference step calls it (O27).',
    effect: 'write',
    api: true,
    input: {
      employment: f.string({ required: true, maxLength: 300, description: 'The employment@1 ref.' }),
      kind: f.enum(REFERENCE_KINDS, { required: true }),
      due: f.date(),
      reference: f.string({ maxLength: 200 }),
      why: f.text({ maxLength: 500, description: 'For an interim reference: why it is asked for.' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => ({ id: (await openReference(ctx, input)).id }),
)

export const updateReference = defineAction(
  app,
  {
    title: 'Set up a reference',
    description:
      'Sets what a reference is before it is final: simple or qualified (qualified unless the person asks for a simple one), the template (employee, trainee, intern), the language of the text (German or English, O23), the manager who assesses and drafts it, who signs it and their position (senior to the person, Z4; a new signer brings the job title HR Core holds for them unless a position is given), the due day, the reason for an interim reference, whether the person leads others, and the tasks (for a trainee also the aim and skills, Z6). HR (references) only.',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 80 }),
      type: f.enum(REFERENCE_TYPES),
      template: f.enum(TEMPLATES),
      language: f.enum(TEXT_LANGUAGES),
      manager: f.person(),
      signer: f.person(),
      signerTitle: f.string({ maxLength: 200 }),
      due: f.date(),
      why: f.text({ maxLength: 500 }),
      leads: f.boolean(),
      duties: f.text({ maxLength: 4000 }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await requireRef(ctx, input.id)
    await requireDraft(ctx, r)
    const { id: _id, ...rest } = input
    const data: Record<string, unknown> = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
    // A new signer brings their position from HR Core (Z4); a position HR types wins, and one HR Core lacks stays empty.
    if (input.signer !== undefined && input.signerTitle === undefined && input.signer !== r.signer) data.signerTitle = input.signer ? await titleOf(ctx, input.signer, await todayOfEmployment(ctx, await workOf(ctx, r.employment))) : null
    return { id: (await drafting(ctx, r, data)).id }
  },
)

export const signerChoices = defineAction(
  app,
  {
    title: 'Who may sign a reference',
    description:
      'The people above the person in HR Core’s reporting line, nearest first, with the job title each works under (Z4): the signer HR picks for a reference, whose position is printed under the signature. HR can still pick anyone else, or sign as HR. HR (references) only.',
    effect: 'read',
    input: { id: f.string({ required: true, maxLength: 80 }) },
    output: { items: f.json({ required: true, description: '[{ person, name, title }]' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await requireRef(ctx, input.id)
    const work = await workOf(ctx, r.employment)
    const line = await reportingLine(ctx, work?.managerRef ?? null, await todayOfEmployment(ctx, work))
    const people = await Promise.all(line.map((s) => ctx.people.get(s.person)))
    return { items: line.map((s, i) => ({ person: s.person, name: people[i]?.name ?? '', title: s.title })) }
  },
)

export const saveAssessment = defineAction(
  app,
  {
    title: 'Assess for a reference',
    description:
      'The manager’s assessment for a qualified reference (O24): a grade per category from 1 (very good) to 5 (poor), 3 being satisfactory, with an optional note; leadership only for people who lead others; the closing formula is optional (Z3). A grade below satisfactory needs its reason, kept for HR with the draft (Z2). Never shown to the person; deleted when the reference is issued (O20). The manager drafting it and HR (references).',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), grades: f.json({ required: true, description: '{ "expertise": 2, "wayOfWorking": 2, "results": 2, "conduct": 1, "leadership": null, "closing": 2 }' }), notes: f.json({ description: '{ category: text }; required for a grade of 4 or 5.' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const r = await requireRef(ctx, input.id)
    await requireDraft(ctx, r)
    const issues: string[] = []
    const grades: Assessment['grades'] = {}
    const notes: Assessment['notes'] = {}
    const raw = (input.grades ?? {}) as Record<string, unknown>
    const rawNotes = (input.notes ?? {}) as Record<string, unknown>
    if (typeof raw !== 'object' || Array.isArray(raw)) throw invalid('grades: { category: 1–5 }')
    for (const [k, v] of Object.entries(raw)) {
      if (!(CATEGORIES as readonly string[]).includes(k)) issues.push(`grades.${k}: one of ${CATEGORIES.join(', ')}`)
      else if (v !== null && !(GRADES as readonly unknown[]).includes(v)) issues.push(`grades.${k}: 1 to 5`)
      else grades[k as Category] = v as number | null
    }
    for (const [k, v] of Object.entries(rawNotes)) {
      if (!(CATEGORIES as readonly string[]).includes(k) || typeof v !== 'string' || v.length > 2000) issues.push(`notes.${k}: a text of at most 2000 characters`)
      else if (v.trim()) notes[k as Category] = v.trim()
    }
    for (const [k, g] of Object.entries(grades)) if (typeof g === 'number' && g > SATISFACTORY && !notes[k as Category]) issues.push(`notes.${k}: the reason for a grade below satisfactory (Z2)`)
    if (issues.length) throw invalid('The assessment is incomplete', issues)
    return { id: (await drafting(ctx, r, { assessment: { grades, notes } })).id }
  },
)

/** The modules HR wrote for a legal entity (or every one), which win over the pack's. */
async function ownModules(ctx: Ctx, legalEntity: string | null) {
  const rows = (await listAll(ctx, 'modules', {})).filter((m) => !m.archived && (!m.legalEntity || m.legalEntity === legalEntity))
  // A legal entity's own module wins over one for every legal entity.
  return rows.sort((a, b) => Number(Boolean(b.legalEntity)) - Number(Boolean(a.legalEntity)))
}

const fill = (text: string, values: Values, lang: TextLanguage) =>
  text.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_m, k: string) => {
    const v = values[k]
    if (!v) return ''
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${v}T00:00:00Z`)) : v
  })

/**
 * The draft of a reference from the pack and HR's own modules (O23): the introduction with type and length of the
 * work, the tasks, for a qualified one the modules for the manager's grades in order, the reason of an interim one
 * and the closing; for a final one the categories whose grade differs from the last interim reference (Z5).
 */
export async function compose(ctx: Ctx, r: RefRec) {
  const lang = (r.language ?? 'de') as TextLanguage
  const values: Values = { ...((r.values ?? {}) as Values), why: r.why ?? null }
  const own = await ownModules(ctx, r.legalEntity ?? null)
  const a = (r.assessment ?? { grades: {}, notes: {} }) as Assessment
  const used: string[] = []
  const pick = (category: Category, grade: number) => {
    const mine = own.find((m) => m.category === category && m.grade === grade && m.language === lang)
    if (mine) {
      used.push(`own:${mine.id}@${mine.version}`)
      return mine.text
    }
    const m = PACK.modules.find((x) => x.category === category && x.grade === grade && x.language === lang)
    if (m) used.push(packKey(PACK, m))
    return m?.text ?? ''
  }
  const phrase = (key: string) => phraseOf(PACK, key, lang)
  const final = r.kind === 'final'
  const template = r.template ?? 'employee'
  const intro = template === 'trainee' ? (final ? 'introTraineeFinal' : 'introTraineeInterim') : template === 'internship' ? (final ? 'introInternshipFinal' : 'introInternshipInterim') : final ? 'introFinal' : 'introInterim'
  const parts: string[] = [phrase(intro)]
  if (r.duties?.trim()) parts.push(`${phrase(template === 'trainee' ? 'trainingAim' : final ? 'dutiesFinal' : 'dutiesInterim')}\n${r.duties.trim()}`)
  const missing: string[] = []
  if (r.type !== 'simple') {
    const order: Category[] = ['expertise', 'wayOfWorking', 'results', ...(r.leads ? (['leadership'] as const) : []), 'conduct']
    for (const c of order) {
      const g = a.grades[c]
      if (typeof g === 'number') parts.push(pick(c, g))
      else missing.push(c)
    }
  }
  if (!final && r.why?.trim()) parts.push(phrase('interimWhy'))
  if (final) {
    const closing = a.grades.closing
    if (r.type === 'simple') parts.push(phrase('simpleClosing'))
    else if (typeof closing === 'number') parts.push(pick('closing', closing))
  } else parts.push(phrase('interimClosing'))
  const text = parts.filter(Boolean).map((p) => fill(p, values, lang)).join('\n\n')
  // Z5: a final reference starts from the last interim one; the categories graded differently are named for HR.
  let changes: string[] = []
  if (final && r.basedOn) {
    const interim = await ctx.db.collection('references').get(r.basedOn)
    const before = new Map(((interim?.used ?? []) as string[]).map((k) => k.split('.')).filter((p) => p.length >= 3).map((p) => [p[1] as string, Number(p[2])]))
    changes = CATEGORIES.filter((c) => c !== 'closing' && typeof a.grades[c] === 'number' && before.has(c) && before.get(c) !== a.grades[c])
  }
  return { text, used, missing, changes }
}

export const draftReference = defineAction(
  app,
  {
    title: 'Draft a reference',
    description:
      'Drafts the text of a reference from the text modules (O23) in its language: type and length of the work, the tasks, for a qualified one the modules for the manager’s grades, the closing. Answers the text, the categories still without a grade and, for a final reference, the categories graded differently from the last interim one (Z5). A draft by the manager waits for HR’s check (Z1). The manager drafting it and HR (references).',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }) },
    output: { text: f.text({ required: true }), missing: f.json({ required: true }), changes: f.json({ required: true }), interim: f.text() },
  },
  async (input, ctx) => {
    const r = await requireRef(ctx, input.id)
    await requireDraft(ctx, r)
    const out = await compose(ctx, r)
    await drafting(ctx, r, { draft: out.text, used: out.used, draftBy: isPerson(ctx) ? ctx.user.id : null, reviewed: await isHr(ctx) })
    const interim = r.basedOn ? await ctx.db.collection('references').get(r.basedOn) : null
    return { text: out.text, missing: out.missing, changes: out.changes, interim: interim?.finalText ?? null }
  },
)

export const saveDraft = defineAction(
  app,
  {
    title: 'Change the draft of a reference',
    description: 'Saves HR’s or the manager’s own wording of a reference. A change by the manager waits for HR’s check before the reference is final (Z1: true and benevolent). The manager drafting it and HR (references).',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), text: f.text({ required: true, maxLength: 20000 }) },
    output: { id: f.string({ required: true }), reviewed: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const r = await requireRef(ctx, input.id)
    await requireDraft(ctx, r)
    if (!input.text.trim()) throw invalid('text: the reference’s text')
    const reviewed = await isHr(ctx)
    return { id: (await drafting(ctx, r, { draft: input.text.trim(), draftBy: isPerson(ctx) ? ctx.user.id : null, reviewed })).id, reviewed }
  },
)

export const finalizeReference = defineAction(
  app,
  {
    title: 'Make a reference final',
    description: 'HR checks the draft and makes it the final text (Z1); the manager can no longer change it. Refused without a draft or a signer. HR (references) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await requireRef(ctx, input.id)
    if (r.state !== 'drafting') throw conflict('Only a reference being drafted becomes final')
    const issues = [...(r.draft?.trim() ? [] : ['draft']), ...(r.signer ? [] : ['signer'])]
    if (issues.length) throw invalid('The reference is not ready', issues)
    return { id: (await ctx.db.collection('references').transition(r.id, 'finalize', { expectedVersion: r.version, data: { finalText: r.draft, reviewed: true } as never })).id }
  },
)

export const reopenReference = defineAction(
  app,
  {
    title: 'Back to drafting',
    description: 'Opens a final reference again for drafting, before it is issued. HR (references) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await requireRef(ctx, input.id)
    if (r.state !== 'final') throw conflict('Only a final reference goes back to drafting')
    return { id: (await ctx.db.collection('references').transition(r.id, 'reopen', { expectedVersion: r.version })).id }
  },
)

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The reference to print (Z4, O25): the legal entity's name as letterhead, the title, the text, place and date of issue, the signer and their position. */
export function referenceHtml(r: Pick<RefRec, 'kind' | 'template' | 'language' | 'finalText' | 'signerTitle' | 'values'>, signer: string, on: string): string {
  const lang = (r.language ?? 'de') as TextLanguage
  const title = phraseOf(PACK, r.template === 'trainee' ? 'titleTrainee' : r.kind === 'interim' ? 'titleInterim' : 'titleFinal', lang)
  const entity = ((r.values ?? {}) as Values).legalEntity ?? ''
  const day = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${on}T00:00:00Z`))
  const paragraphs = (r.finalText ?? '').split(/\n{2,}/).map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`).join('')
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
body{font-family:Georgia,'Times New Roman',serif;font-size:11pt;color:#111;line-height:1.45}
.head{font-family:Helvetica,Arial,sans-serif;font-size:10pt;color:#444;border-bottom:0.5pt solid #999;padding-bottom:6pt;margin-bottom:28pt}
h1{font-size:15pt;margin:0 0 18pt;text-align:center}
p{margin:0 0 9pt;text-align:justify}
.sign{margin-top:28pt}
.line{margin-top:44pt;border-top:0.5pt solid #111;width:60%;padding-top:3pt;font-size:10pt}
</style></head><body><div class="head">${escape(entity)}</div><h1>${escape(title)}</h1>${paragraphs}<div class="sign">${escape(day)}</div><div class="line">${escape(signer)}${r.signerTitle ? `<br>${escape(r.signerTitle)}` : ''}</div></body></html>`
}

export const printReference = defineAction(
  app,
  {
    title: 'Print a reference',
    description: 'Draws a final reference as a PDF to print on paper and sign by hand (O25): the legal entity’s name as letterhead, the date of issue (a correction keeps the original date, Z7), the signer and their position (Z4). A reference is never sent for e-signing. HR (references) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), on: f.date({ description: 'The date of issue; today when empty.' }) },
    output: { job: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await requireRef(ctx, input.id)
    if (r.state !== 'final') throw conflict('Only a final reference is printed')
    const signer = r.signer ? ((await ctx.people.get(r.signer))?.name ?? '') : ''
    const on = input.on ?? r.issuedOn ?? (await todayOfEmployment(ctx, await workOf(ctx, r.employment)))
    const job = await ctx.files.renderPdf({ html: referenceHtml(r, signer, on), page: { size: 'A4', margin: '25mm' }, name: `${r.name ?? 'Reference'}`.slice(0, 150), into: { collection: 'references', field: 'pdf' }, trigger: 'referencePrinted', data: { reference: r.id, on } })
    return { job: job.id }
  },
)

export const referencePrinted = defineTrigger(app, { on: { files: true }, as: 'actor', description: 'Keeps the PDF of a reference to print' }, async (event, ctx) => {
  if (event.kind !== 'files' || event.status !== 'done' || !event.file) return
  const { reference, on } = (event.data ?? {}) as { reference?: string; on?: string }
  const r = reference ? await ctx.db.collection('references').get(reference) : null
  if (!r || r.state !== 'final') return
  await ctx.db.collection('references').update(r.id, { pdf: event.file as never, issuedOn: on ?? r.issuedOn ?? null }, { expectedVersion: r.version })
})

export const issueReference = defineAction(
  app,
  {
    title: 'Issue a reference',
    description:
      'Records a final reference as issued (O25): the scan of the paper signed by hand, the date it carries and how and when it reached the person. The scan is filed in the personnel file under "reference" through HR Core (OD31); the person then reads the text; the draft and the manager’s assessment are deleted (O20). HR (references) only, as HR of the person in HR Core.',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 80 }),
      scan: f.file({ required: true, accept: ['application/pdf', 'image/png', 'image/jpeg'] }),
      issuedOn: f.date({ required: true }),
      deliveredOn: f.date({ required: true }),
      delivery: f.enum(DELIVERY, { required: true }),
    },
    output: { id: f.string({ required: true }), filed: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await requireRef(ctx, input.id)
    if (r.state !== 'final') throw conflict('Only a final reference is issued')
    if (input.deliveredOn < input.issuedOn) throw invalid('deliveredOn: not before issuedOn')
    const rows = ctx.db.collection('references')
    const withScan = await rows.update(r.id, { scan: input.scan as never }, { expectedVersion: r.version })
    const document = await quietly(() => ctx.files.grant({ collection: 'references', id: r.id, field: 'scan' }), null)
    const lang = (r.language ?? 'de') as TextLanguage
    const title = phraseOf(PACK, r.kind === 'interim' ? 'titleInterim' : 'titleFinal', lang)
    const res = document ? await quietly(() => formats(ctx).call('employee@1', 'file', { employee: r.employee, document, category: 'reference', title, date: input.issuedOn, notify: true }), null) : null
    const filed = res?.status === 'ok' && typeof res.result.id === 'string' ? res.result.id : null
    const issued = await rows.transition(withScan.id, 'issue', {
      expectedVersion: withScan.version,
      data: { issuedOn: input.issuedOn, deliveredOn: input.deliveredOn, delivery: input.delivery, filed, readers: r.person ? [r.person] : [], assessment: null, draft: null } as never,
    })
    return { id: issued.id, filed: Boolean(filed) }
  },
)

export const cancelReference = defineAction(
  app,
  {
    title: 'Cancel a reference',
    description: 'Cancels a reference that is not issued, with a reason, e.g. the person withdrew the request or the exit was withdrawn. HR (references) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), reason: f.text({ required: true, maxLength: 2000 }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await requireRef(ctx, input.id)
    if (r.state === 'issued' || r.state === 'cancelled') throw conflict('The reference is issued or cancelled')
    if (!input.reason.trim()) throw invalid('reason: why it is cancelled')
    return { id: (await ctx.db.collection('references').transition(r.id, 'cancel', { expectedVersion: r.version, data: { reason: input.reason.trim() } as never })).id }
  },
)

export const correctReference = defineAction(
  app,
  {
    title: 'Correct an issued reference',
    description:
      'Starts the correction of an issued reference (Z7): a new reference with the issued text as its draft, which keeps the original date of issue; the old one stays in the history. The person asks for it, or HR starts it; HR is told. HR (references) and the person.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), why: f.text({ maxLength: 2000, description: 'What is to be corrected.' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const r = await requireRef(ctx, input.id)
    const hr = await isHr(ctx)
    if (!hr && !(isPerson(ctx) && r.person === ctx.user.id)) throw forbidden('Only HR (references) and the person ask for a correction')
    if (r.state !== 'issued') throw conflict('Only an issued reference is corrected')
    const [open] = (await listAll(ctx, 'references', { correctionOf: r.id })).filter((x) => x.state !== 'issued' && x.state !== 'cancelled')
    if (open) return { id: open.id }
    const made = await ctx.db.collection('references').insert({
      employee: r.employee,
      employment: r.employment,
      person: r.person ?? null,
      name: r.name ?? null,
      legalEntity: r.legalEntity ?? null,
      kind: r.kind,
      type: r.type ?? 'qualified',
      template: r.template ?? 'employee',
      language: r.language ?? 'de',
      manager: r.manager ?? null,
      signer: r.signer ?? null,
      signerTitle: r.signerTitle ?? null,
      values: r.values ?? {},
      leads: Boolean(r.leads),
      duties: r.duties ?? null,
      used: r.used ?? [],
      basedOn: r.basedOn ?? null,
      state: 'requested',
      correctionOf: r.id,
      why: input.why?.trim() || null,
      // The draft field is HR's and the manager's: the issued text is copied into it by the app (onReferenceCreated).
      readers: [],
      reviewed: false,
      requestedBy: ctx.user.id,
      // Z7: the corrected reference keeps the date of the original.
      issuedOn: r.issuedOn ?? null,
    })
    return { id: made.id }
  },
)

export function referenceView(r: RefRec) {
  return {
    id: r.id,
    name: r.name ?? '',
    employee: r.employee,
    employment: r.employment,
    person: r.person ?? null,
    kind: r.kind,
    type: r.type ?? 'qualified',
    template: r.template ?? 'employee',
    language: r.language ?? 'de',
    state: r.state,
    due: r.due ?? null,
    why: r.why ?? null,
    manager: r.manager ?? null,
    signer: r.signer ?? null,
    signerTitle: r.signerTitle ?? null,
    leads: Boolean(r.leads),
    duties: r.duties ?? null,
    values: r.values ?? {},
    assessment: r.assessment ?? null,
    draft: r.draft ?? null,
    reviewed: Boolean(r.reviewed),
    basedOn: r.basedOn ?? null,
    finalText: r.finalText ?? null,
    pdf: r.pdf ?? null,
    scan: r.scan ?? null,
    issuedOn: r.issuedOn ?? null,
    deliveredOn: r.deliveredOn ?? null,
    delivery: r.delivery ?? null,
    filed: Boolean(r.filed),
    correctionOf: r.correctionOf ?? null,
    suggested: r.callerReference === SUGGESTED,
    reason: r.reason ?? null,
  }
}

export const listReferences = defineAction(
  app,
  {
    title: 'List references',
    description: 'The references the caller may see, newest first: HR (references) every one, a manager those they draft, the person their issued ones. Filter by state. Also the caller’s own employments, so a person, a leaver too, asks for their reference here (OPEN-235).',
    api: true,
    effect: 'read',
    input: { state: f.enum(REFERENCE_STATES) },
    output: {
      items: f.json({ required: true }),
      hr: f.boolean({ required: true }),
      own: f.json({ required: true, description: 'The caller’s own employments HR Core shares, to ask for their interim or final reference: { ref, jobTitle, end }.' }),
    },
  },
  async (input, ctx) => {
    const rows = await listAll(ctx, 'references', input.state ? { state: input.state } : {})
    return { items: rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(referenceView), hr: await isHr(ctx), own: await ownEmployments(ctx) }
  },
)

export const getReference = defineAction(
  app,
  {
    title: 'Open a reference',
    description: 'One reference the caller may see; the assessment and the draft only for HR and the manager drafting it, the person only the issued text.',
    api: true,
    effect: 'read',
    input: { id: f.string({ required: true, maxLength: 80 }) },
    output: { reference: f.json({ required: true }), hr: f.boolean({ required: true }) },
  },
  async (input, ctx) => ({ reference: referenceView(await requireRef(ctx, input.id)), hr: await isHr(ctx) }),
)

export const referencesOf = defineAction(
  app,
  {
    title: 'References of a person',
    description: 'The references of one person of HR Core (employee@1 ref) the caller may see: the tab on HR Core’s person page (ADR 0010).',
    effect: 'read',
    input: { employee: f.string({ required: true, maxLength: 300 }) },
    output: { items: f.json({ required: true }), employments: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const items = (await listAll(ctx, 'references', { employee: input.employee })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(referenceView)
    // The employments HR, or the person for their own interim reference, may ask a reference for (O26).
    const page = await quietly(() => formats(ctx).list('employment@1', { where: { employee: input.employee }, limit: 20 }), { items: [], next: null })
    const hr = await isHr(ctx)
    const own = isPerson(ctx) && (await workOf(ctx, page.items[0]?.ref ?? ''))?.account === ctx.user.id
    const employments = hr || own ? page.items.map((e) => ({ ref: e.ref, jobTitle: typeof e.jobTitle === 'string' ? e.jobTitle : null, exitDate: typeof e.exitDate === 'string' ? e.exitDate : null })) : []
    return { items, employments }
  },
)

export const myAccess = defineAction(
  app,
  { description: 'Whether the caller is HR for references (workspace admins and the role).', effect: 'read', input: {}, output: { hr: f.boolean({ required: true }) } },
  async (_input, ctx) => ({ hr: await isHr(ctx) }),
)

/** A new reference (asked for, suggested or a correction): HR is told, by the app, since the person asking may not read it. */
export const onReferenceCreated = defineTrigger(app, { on: { collection: 'references', event: 'created' }, as: 'app', description: 'Tells HR of a reference asked for' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const r = await ctx.db.collection('references').get(event.recordId)
  if (!r || r.state !== 'requested') return
  // A person cannot see the references HR opened for them, so their ask may open a second one of a kind: the oldest
  // open one stays, the newer one goes before anyone hears of it (R2, OPEN-235).
  if (!r.correctionOf) {
    const open = (await listAll(ctx, 'references', { employment: r.employment, kind: r.kind })).filter((x) => x.state !== 'issued' && x.state !== 'cancelled' && x.state !== 'expired' && !x.correctionOf)
    const oldest = open.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0]
    if (oldest && oldest.id !== r.id) {
      await ctx.db.collection('references').delete(r.id)
      return
    }
  }
  if (r.correctionOf && !r.draft) {
    const original = await ctx.db.collection('references').get(r.correctionOf)
    if (original?.finalText) await ctx.db.collection('references').update(r.id, { draft: original.finalText }, { expectedVersion: r.version })
  }
  await tellHr(ctx, r, r.correctionOf ? 'correctionTitle' : r.callerReference === SUGGESTED ? 'interimSuggestedTitle' : 'requestedTitle', `requested:${r.id}`)
})
