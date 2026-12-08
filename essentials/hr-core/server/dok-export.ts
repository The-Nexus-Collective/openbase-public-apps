import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { COUNTRIES_WITH_PARTS, FILE_PARTS, type SystemCategory } from '../shared/documents'
import { dokXml, kindOf } from '../shared/dok'
import { employerName } from '../shared/statement'
import { fileHasParts, hrFor } from './documents'
import { conflict, forbidden, hrOfPerson, listAll, notFound, requireAnyHr, type Ctx } from './model'
import { personDay } from './zones'

const SELECTION = [...FILE_PARTS, 'records'] as const

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

/** The employer of the Polish file: the legal entity in Poland of the person's latest employment there. */
async function polishEmployment(ctx: Ctx, employee: string) {
  const employments = (await listAll(ctx, 'employments', { employee })).sort((a, b) => b.startDate.localeCompare(a.startDate))
  for (const e of employments) {
    const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
    if (entity?.country && COUNTRIES_WITH_PARTS.includes(entity.country)) return { employment: e, entity }
  }
  return null
}

export const dokExport = defineAction(
  app,
  {
    title: 'Export a Polish file as the regulation says',
    description:
      'The documents of a Polish personnel file, or of the parts asked for (a to e, records for what is outside the parts), for a copy or a move to another system as §§ 13–14 and § 18 ust. 2 of the regulation on employee documentation set it: each with a file name and its XML metadata after the ministry’s specification (aktaPracownicze.xsd 6.0): the file’s id, the export day, the employer, name and PESEL (else the identity document given), the document’s id, date, title and kind. HR of the person with the personal-details right. Refused while a document has no kind, naming it.',
    effect: 'read',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      parts: f.enums(SELECTION, { label: 'Parts', description: 'a to e, records for the documentation outside the parts; empty: all.' }),
      idType: f.string({ maxLength: 60, label: 'Identity document', description: 'Without a PESEL: the kind of identity document, e.g. passport.' }),
      idNumber: f.string({ maxLength: 40, label: 'Its number' }),
    },
    output: { exportedOn: f.date({ required: true }), employer: f.string({ required: true }), documents: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person || !(await hrOfPerson(ctx, scope, person.id))) throw notFound('Person')
    // The metadata name the person's PESEL, which only HR with the personal-details right reads.
    if (!(await hrOfPerson(ctx, scope, person.id, 'personalDetails'))) throw forbidden('Only HR with the personal-details right exports a file with the PESEL')
    if (!(await fileHasParts(ctx, person.id))) throw conflict('Only the file of someone employed in Poland is exported this way')
    const polish = await polishEmployment(ctx, person.id)
    if (!polish) throw conflict('Only the file of someone employed in Poland is exported this way')
    const [details] = await listAll(ctx, 'personalDetails', { employee: person.id })
    const pesel = details?.nationalIdType === 'pesel' && details.nationalId ? details.nationalId : null
    const idType = input.idType?.trim()
    const idNumber = input.idNumber?.trim()
    if (!pesel && !(idType && idNumber)) throw conflict('Enter the person’s PESEL in their personal details, or name an identity document and its number')
    const wanted = new Set<string>(input.parts?.length ? input.parts : SELECTION)
    const categories = new Map((await listAll(ctx, 'documentCategories')).map((c) => [c.id, c]))
    const docs = (await listAll(ctx, 'personnelDocuments', { employee: person.id })).filter((d) => wanted.has(d.part ?? 'records')).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    const exportedOn = await personDay(ctx, person.id)
    const employer = employerName(polish.entity.name, polish.entity.legalForm)
    const file = polish.employment.personnelNumber?.trim() || person.id
    const employee = { firstName: person.firstName, lastName: person.lastName, pesel, idDocument: pesel ? null : { type: idType!, number: idNumber! } }
    const out: { document: string; title: string; kind: string; file: unknown; name: string; xml: string }[] = []
    const missing: string[] = []
    for (const d of docs) {
      const category = categories.get(d.category)
      if (!category || !(await hrFor(ctx, scope, person.id, category))) continue
      const kind = kindOf(d, (category.system ?? null) as SystemCategory | null)
      if (!kind) {
        missing.push(d.title)
        continue
      }
      const name = `${kind}_${d.date}_${d.id.slice(0, 8)}${extensionOf(d.file.name ?? '')}`
      out.push({ document: d.id, title: d.title, kind, file: d.file, name, xml: dokXml({ file, exportedOn, employer, employee, document: { id: d.id, date: d.date, title: d.title, kind } }) })
    }
    if (missing.length) throw conflict(`Say which kind of document these are first: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ' …' : ''}`)
    return { exportedOn, employer, documents: out }
  },
)
