import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

type Field = { key: string; value: string | number | null; auto: string | number | null; required: boolean; health: boolean; onRequest: boolean }
type Doc = { id: string; kind: string; state: string; language: string; unit: string | null; sickDetails: boolean; fields: Field[]; missing: string[]; filed: boolean; issuedOn: string | null; deliveredOn: string | null }
const value = (d: Doc, key: string) => d.fields.find((f) => f.key === key)?.value

/** A run whose template has the country's document steps, with HR Core, Leave and the working time as fake holders. */
async function withDocuments(country: 'DE' | 'PL', leave: Record<string, unknown>, more: Record<string, unknown> = {}) {
  const core = await hrCore([{ exit: day(20), country, more }])
  const { fakeHolder } = await import('@openbase/app-sdk/testing')
  const filing = await fakeHolder('employee@1', { records: core.employeeRecords, answers: { file: { result: { id: `hr-core-${unique('doc')}` } } } })
  await fakeHolder('absence-payroll@1', { answers: { exit: { result: leave } } })
  await fakeHolder('working-time@1', { records: [{ employment: core.refs[0], validFrom: '2020-01-01', fte: 0.5 }] })
  const steps = (await hr.action<{ steps: Record<string, string> }>('seedDocuments', { country })).steps
  const t = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique(`Exit ${country}`)),
    rules: [{ legalEntity: country === 'DE' ? core.de : core.pl }],
    steps: Object.entries(steps).map(([kind, step], i) => ({ key: kind.replace('.', '-'), step, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: i, unit: 'days' } })),
  })
  // Tests share one environment: the run gets this template by name, not by rule order.
  await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.id })
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  const d = await hr.action<{ steps: { id: string; key: string; state: string }[] }>('getRun', { run: run!.id })
  return { core, run: run!, steps: d.steps, template: t.id, filing }
}

describe('exit documents (O12, OD22, OP23–OP26)', () => {
  it('[S33] HR drafts the German leave certificate from Leave’s exit figures, issues it, and it is filed in the personnel file and its step done', async () => {
    await expect(as('employee').action('seedDocuments', { country: 'DE' })).rejects.toMatchObject({ status: 403 })
    const { run, steps, filing } = await withDocuments('DE', { year: 2027, unit: 'days', left: 10, inLieu: 10, figures: { 'de.LD3.granted': 30, 'de.LD3.taken': 20 } })
    const step = steps.find((s) => s.key === 'de-leaveCertificate')!
    await expect(as('manager').action('draftDocument', { step: step.id })).rejects.toMatchObject({ status: 403 })
    const { document } = await hr.action<{ document: Doc }>('draftDocument', { step: step.id })
    expect(document).toMatchObject({ kind: 'de.leaveCertificate', state: 'draft', language: 'de', unit: 'days', missing: [] })
    expect([value(document, 'employer'), value(document, 'person'), value(document, 'year'), value(document, 'granted'), value(document, 'taken'), value(document, 'inLieu')]).toEqual(['Acme GmbH', 'Leaver0 Person', 2027, 30, 20, 10])
    await hr.action('issueDocument', { document: document.id })
    await settle()
    const [issued] = (await hr.action<{ items: Doc[] }>('documentsOf', { run: run.id })).items
    expect(issued).toMatchObject({ state: 'issued', filed: true, issuedOn: day(0) })
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ state: 'done' })
    expect(JSON.stringify(await filing.calls())).toContain('"category":"other"')
  })

  it('[S34] the Polish work certificate waits for what only HR knows, leaves out sickness figures without Leave’s sick details, and goes into part C', async () => {
    const leave = { year: 2027, unit: 'days', left: 2, inLieu: 2, figures: { 'pl.leaveDueDays': 26, 'pl.leaveUsedDays': 24, 'pl.remoteWorkDays': 5, 'pl.sickPayDays': 9 }, sickDetails: false }
    const { steps, filing, core } = await withDocuments('PL', leave, { exitMode: 'notice-by-employee', exitLegalBasis: 'art. 30 § 1 pkt 2 KP' })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    await fakeHolder('compensation@1', { records: [{ employment: core.refs[0], validFrom: '2020-01-01', amount: { amount: '6500.00', currency: 'PLN' }, interval: 'month', paymentsPerYear: 12, reason: 'hire' }] })
    const step = steps.find((s) => s.key === 'pl-workCertificate')!
    const { document } = await hr.action<{ document: Doc }>('draftDocument', { step: step.id })
    expect(document).toMatchObject({ language: 'pl', sickDetails: false, missing: ['employerId', 'birthDate'] })
    expect([value(document, 'fte'), value(document, 'exitMode'), value(document, 'leaveDueDays'), value(document, 'remoteWork'), value(document, 'sickPay')]).toEqual([0.5, 'notice-by-employee', 26, 5, null])
    // Pay goes on the certificate only on request: HR Core's base pay is offered, not filled in.
    const pay = document.fields.find((f) => f.key === 'payOnRequest')!
    expect(pay).toMatchObject({ onRequest: true, value: null })
    expect(String(pay.auto)).toContain('6')
    await expect(hr.action('issueDocument', { document: document.id })).rejects.toMatchObject({ status: 400, issues: ['employerId', 'birthDate'] })
    await expect(hr.action('saveDocument', { document: document.id, fields: { birthDate: 'yesterday' } })).rejects.toMatchObject({ status: 400 })
    const saved = await hr.action<{ document: Doc }>('saveDocument', { document: document.id, fields: { employerId: 'NIP 525-000-00-00', birthDate: '1990-04-02', garnishment: 'Komornik Jan Nowak, Km 123/27, 1 200 PLN', sickPay: 9, payOnRequest: String(pay.auto) } })
    expect(saved.document).toMatchObject({ missing: [] })
    expect(value(saved.document, 'sickPay')).toBe(9)
    expect(value(saved.document, 'payOnRequest')).toBe(pay.auto)
    await hr.action('issueDocument', { document: document.id })
    await settle()
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ state: 'done' })
    expect(JSON.stringify(await filing.calls())).toContain('"part":"c"')
  })

  it('[S35] the retention notice carries the period from the start; a document step is done only by its document; an issued one is not changed and is handed over', async () => {
    const { steps } = await withDocuments('PL', { year: 2027, unit: 'days', left: 0, inLieu: 0, figures: {} }, { startDate: '2020-03-01' })
    const step = steps.find((s) => s.key === 'pl-retentionNotice')!
    await expect(hr.action('completeStep', { step: step.id })).rejects.toMatchObject({ status: 409 })
    const { document } = await hr.action<{ document: Doc }>('draftDocument', { step: step.id })
    const exitYear = Number(day(20).slice(0, 4))
    expect([value(document, 'years'), value(document, 'retainUntil'), value(document, 'collectBy')]).toEqual([10, `${exitYear + 10}-12-31`, `${exitYear + 11}-01-31`])
    await expect(hr.action('recordDelivery', { document: document.id, on: day(0), how: 'handedOver' })).rejects.toMatchObject({ status: 409 })
    await hr.action('issueDocument', { document: document.id })
    await settle()
    await expect(hr.action('saveDocument', { document: document.id, fields: { years: 50 } })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('issueDocument', { document: document.id })).rejects.toMatchObject({ status: 409 })
    await hr.action('recordDelivery', { document: document.id, on: day(0), how: 'authorised' })
    const [issued] = (await hr.action<{ items: Doc[] }>('documentsOf', { step: step.id })).items
    expect(issued).toMatchObject({ state: 'issued', deliveredOn: day(0) })
  })

  it('[S36] only HR reads and changes exit documents; nobody else finds them', async () => {
    const { steps } = await withDocuments('DE', { year: 2027, unit: 'days', left: 0, inLieu: 0, figures: { 'de.LD3.granted': 30, 'de.LD3.taken': 30 } })
    const step = steps.find((s) => s.key === 'de-leaveCertificate')!
    const { document } = await hr.action<{ document: Doc }>('draftDocument', { step: step.id })
    expect((await hr.collection('documents').list({ where: { id: document.id }, limit: 1 }))[0]).toMatchObject({ kind: 'de.leaveCertificate' })
    for (const persona of ['manager', 'employee', 'colleague'] as const) {
      await expect(as(persona).action('documentsOf', { step: step.id })).rejects.toMatchObject({ status: 403 })
      await expect(as(persona).action('saveDocument', { document: document.id, fields: { birthDate: '1990-01-01' } })).rejects.toMatchObject({ status: 403 })
      await expect(as(persona).action('issueDocument', { document: document.id })).rejects.toMatchObject({ status: 403 })
      await expect(as(persona).action('fileExitDocument', { document: document.id })).rejects.toMatchObject({ status: 403 })
      expect(await as(persona).collection('documents').list({ limit: 5 })).toEqual([])
    }
    await expect(hr.action('fileExitDocument', { document: document.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S59] when HR Core and HR Leave give nothing, the draft takes what the run kept at its start and says which app gave nothing', async () => {
    const { run, steps, core } = await withDocuments('DE', { year: 2027, unit: 'days', left: 1, inLieu: 1, figures: {} })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    // HR Core no longer shares the employment, the person or the legal entity; HR Leave refuses its figures.
    await fakeHolder('employment@1', { records: core.records.map((r) => ({ ...r, readable: false })) })
    await fakeHolder('absence-payroll@1', { answers: { exit: { error: { status: 403, message: 'HR for leave only' } } } })
    const step = steps.find((s) => s.key === 'de-leaveCertificate')!
    const { document } = await hr.action<{ document: Doc & { unanswered: string[] } }>('draftDocument', { step: step.id })
    expect([value(document, 'employer'), value(document, 'person'), value(document, 'from'), value(document, 'to')]).toEqual(['Acme GmbH', 'Leaver0 Person', '2020-01-01', day(20)])
    expect(document.unanswered).toEqual(['hrCore', 'leaveNotHr'])
    expect(document.missing).toEqual(['year', 'granted', 'taken'])
    expect(run.values).toMatchObject({ startDate: '2020-01-01' })
  })

  it('[S61] the Polish work certificate takes garnishments, unpaid dues, the children and the closed month’s pay from HR Payroll data; HR still corrects them', async () => {
    const leave = { year: 2027, unit: 'days', left: 0, inLieu: 0, figures: { 'pl.leaveDueDays': 26, 'pl.leaveUsedDays': 26 }, sickDetails: false }
    const { steps, core } = await withDocuments('PL', leave, { exitMode: 'agreement', exitLegalBasis: 'art. 30 § 1 pkt 1 KP' })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    await fakeHolder('compensation@1', { records: [{ employment: core.refs[0], validFrom: '2020-01-01', amount: { amount: '6500.00', currency: 'PLN' }, interval: 'month', paymentsPerYear: 12, reason: 'hire' }] })
    const month = day(20).slice(0, 7)
    const exit = {
      month,
      closed: false,
      payAmount: null,
      payCurrency: null,
      payInterval: null,
      components: [],
      garnishment: true,
      garnishments: 'Komornik Sądowy Jan Nowak, KM 123/26: 1 200,00 zł',
      unpaidDues: 'Nadgodziny za wrzesień, 840,00 zł',
      childrenKnown: true,
      children: [
        { name: 'Kuba Leaver', birthDate: '2016-02-01' },
        { name: null, birthDate: '2019-05-05' },
      ],
    }
    const payroll = await fakeHolder('payroll-exit@1', { answers: { exit: { result: exit } } })
    const step = steps.find((s) => s.key === 'pl-workCertificate')!
    const { document } = await hr.action<{ document: Doc & { unanswered: string[] } }>('draftDocument', { step: step.id })
    expect(JSON.stringify(await payroll.calls())).toContain(core.refs[0]!)
    expect(value(document, 'garnishment')).toBe(exit.garnishments)
    expect(value(document, 'unpaidDues')).toBe(exit.unpaidDues)
    // One child per line, in the certificate's language; a child without a name in Payroll data keeps only the birth date.
    expect(String(value(document, 'children')).split('\n')).toEqual(['Kuba Leaver, ur. 1 lutego 2016', 'Dziecko ur. 5 maja 2019'])
    // The month is open: HR Core's pay is offered and the draft says why.
    expect(document.unanswered).toEqual(['payrollOpen'])
    expect(String(document.fields.find((f) => f.key === 'payOnRequest')!.auto)).toContain('6')

    // Payroll closes the month; the update offers payroll's frozen pay, and HR's correction of the dues stays.
    await hr.action('saveDocument', { document: document.id, fields: { unpaidDues: 'Brak' } })
    await fakeHolder('payroll-exit@1', { answers: { exit: { result: { ...exit, closed: true, payAmount: 7200, payCurrency: 'PLN', payInterval: 'month', components: [{ name: 'Telefon', kind: 'allowance', amount: 100, currency: 'PLN' }] } } } })
    const updated = (await hr.action<{ document: Doc & { unanswered: string[] } }>('draftDocument', { step: step.id })).document
    expect(updated.unanswered).toEqual([])
    const pay = String(updated.fields.find((f) => f.key === 'payOnRequest')!.auto)
    expect(pay).toContain('7200')
    expect(pay).toContain('Telefon')
    expect(value(updated, 'unpaidDues')).toBe('Brak')

    // A garnishment on file with no details noted, and HR without Payroll data's role: the draft says so.
    await fakeHolder('payroll-exit@1', { answers: { exit: { result: { ...exit, garnishments: null } } } })
    expect((await hr.action<{ document: Doc & { unanswered: string[] } }>('draftDocument', { step: step.id })).document.unanswered).toEqual(['payrollOpen', 'payrollGarnishment'])
    await fakeHolder('payroll-exit@1', { answers: { exit: { error: { status: 403, message: 'payroll only' } } } })
    const refused = (await hr.action<{ document: Doc & { unanswered: string[] } }>('draftDocument', { step: step.id })).document
    expect(refused.unanswered).toEqual(['payrollNotHr'])
    expect(value(refused, 'garnishment')).toBeNull()
  })

  it('[S65] HR reads the draft’s content, the figures Leave gave included; nobody else reads the document (OPEN-233, 10.1)', async () => {
    const { run, steps } = await withDocuments('DE', { year: 2027, unit: 'days', left: 0, inLieu: 32.5, figures: { 'de.LD3.granted': 2, 'de.LD3.taken': 0 } })
    const step = steps.find((s) => s.key === 'de-leaveCertificate')!
    await hr.action('draftDocument', { step: step.id })
    const [doc] = (await hr.action<{ items: Doc[] }>('documentsOf', { run: run.id })).items
    expect([value(doc!, 'employer'), value(doc!, 'person'), value(doc!, 'year'), value(doc!, 'granted'), value(doc!, 'taken'), value(doc!, 'inLieu')]).toEqual(['Acme GmbH', 'Leaver0 Person', 2027, 2, 0, 32.5])
    const [stored] = await hr.collection('documents').list({ where: { step: step.id }, limit: 1 })
    expect(stored?.fields).toBeTruthy()
    expect(await as('manager').collection('documents').list({ where: { step: step.id }, limit: 1 })).toEqual([])
    await expect(as('manager').action('documentsOf', { run: run.id })).rejects.toMatchObject({ status: 403 })
  })
})

