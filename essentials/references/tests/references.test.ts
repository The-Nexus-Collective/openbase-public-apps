import { describe, expect, it } from 'vitest'
import { as, get, hr, hrCore, people, settle, type Ref } from './helpers'

const GOOD = { expertise: 2, wayOfWorking: 2, results: 2, conduct: 1, closing: 2 }

async function drafted(exit: string | null = '2027-03-31') {
  const core = await hrCore([{ exit }])
  const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: exit ? 'final' : 'interim', due: '2027-04-07' })
  return { core, id }
}

describe('references (§18, O23–O27)', () => {
  it('[S1] HR asks for a final reference once per employment; the person asks for their own interim one, and a final one only once the end is recorded; others are refused; HR is told', async () => {
    const running = await hrCore([{ exit: null }])
    await expect(as('employee').action('requestReference', { employment: running.refs[0]!, kind: 'final' })).rejects.toMatchObject({ status: 403 })
    const core = await hrCore([{ exit: '2027-03-31' }])
    const first = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    expect((await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })).id).toBe(first.id)
    await expect(as('colleague').action('requestReference', { employment: core.refs[0]!, kind: 'interim' })).rejects.toMatchObject({ status: 403 })
    const own = await as('employee').action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'interim', why: 'A new manager' })
    expect(await get(own.id)).toMatchObject({ kind: 'interim', state: 'requested', manager: people.manager.id })
    expect(await get(first.id)).toMatchObject({ kind: 'final', state: 'requested' })
    await settle()
    const titles = (await as('admin').notifications.list()).items.map((n) => (n as { title: string }).title)
    expect(titles.some((x) => x.includes('Erik Example'))).toBe(true)
  })

  it('[S2] the manager grades; a grade below satisfactory needs its reason; a colleague may not assess, nor read the assessment', async () => {
    const { id } = await drafted()
    await expect(as('colleague').action('saveAssessment', { id, grades: GOOD })).rejects.toMatchObject({ status: 404 })
    await expect(as('manager').action('saveAssessment', { id, grades: { ...GOOD, results: 4 } })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('notes.results')] })
    await expect(as('manager').action('saveAssessment', { id, grades: { expertise: 7 } })).rejects.toMatchObject({ status: 400 })
    await as('manager').action('saveAssessment', { id, grades: { ...GOOD, results: 4 }, notes: { results: 'Two releases slipped' } })
    expect(await get(id, 'manager')).toMatchObject({ state: 'drafting', assessment: { grades: { results: 4 }, notes: { results: 'Two releases slipped' } } })
    await expect(as('colleague').action('getReference', { id })).rejects.toMatchObject({ status: 404 })
    await expect(as('employee').action('getReference', { id })).rejects.toMatchObject({ status: 404 })
  })

  it('[S3] the draft comes from the modules for the grades, in German or English, with the type and length of the work and the tasks', async () => {
    const { id } = await drafted()
    await hr.action('updateReference', { id, signer: people.manager.id, signerTitle: 'Head of Engineering' })
    await as('manager').action('saveAssessment', { id, grades: GOOD })
    const de = await as('manager').action<{ text: string; missing: string[] }>('draftReference', { id })
    expect(de.missing).toEqual([])
    expect(de.text).toContain('Erik Example war vom 1. Februar 2020 bis zum 31. März 2027 bei Acme GmbH als Software Engineer beschäftigt.')
    expect(de.text).toContain('Building and running the billing service.')
    expect(de.text).toContain('Wir waren mit den Leistungen stets voll zufrieden.')
    expect(de.text).toContain('stets vorbildlich')
    expect(de.text).toContain('danken für die gute Zusammenarbeit')
    expect(await get(id)).toMatchObject({ reviewed: false })
    await hr.action('updateReference', { id, language: 'en' })
    const en = await hr.action<{ text: string }>('draftReference', { id })
    expect(en.text).toContain('Erik Example was employed by Acme GmbH as Software Engineer from February 1, 2020 to March 31, 2027.')
    await hr.action('updateReference', { id, type: 'simple' })
    const simple = await hr.action<{ text: string }>('draftReference', { id })
    expect(simple.text).not.toContain('satisfied')
    expect(simple.text).toContain('We wish Erik Example all the best for the future.')
  })

  it('[S4] a manager’s wording waits for HR; only HR makes it final, with a signer; then the manager can no longer change it', async () => {
    const { id } = await drafted()
    await as('manager').action('saveAssessment', { id, grades: GOOD })
    await as('manager').action('draftReference', { id })
    expect(await as('manager').action('saveDraft', { id, text: 'Erik Example was great.' })).toMatchObject({ reviewed: false })
    await expect(as('manager').action('finalizeReference', { id })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('finalizeReference', { id })).rejects.toMatchObject({ status: 400, issues: ['signer'] })
    await hr.action('updateReference', { id, signer: people.admin.id, signerTitle: 'HR' })
    await hr.action('finalizeReference', { id })
    expect(await get(id)).toMatchObject({ state: 'final', finalText: 'Erik Example was great.', reviewed: true })
    await expect(as('manager').action('saveDraft', { id, text: 'x' })).rejects.toMatchObject({ status: 409 })
    await hr.action('reopenReference', { id })
    expect(await get(id)).toMatchObject({ state: 'drafting' })
  })

  it('[S5] HR prints the final reference and records it issued with the signed scan: it is filed under reference, the person reads the text, and the draft and the assessment are gone', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }], { file: { result: { id: 'hr-core-reference' } } })
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    await hr.action('updateReference', { id, signer: people.manager.id })
    await hr.action('saveAssessment', { id, grades: GOOD })
    await hr.action('draftReference', { id })
    await hr.action('finalizeReference', { id })
    await expect(as('manager').action('printReference', { id })).rejects.toMatchObject({ status: 403 })
    await hr.action('printReference', { id, on: '2027-03-31' })
    await settle()
    expect((await get(id)).pdf).toBeTruthy()
    const scan = await hr.files.upload(new Blob(['%PDF-1.4 signed'], { type: 'application/pdf' }), { collection: 'references', field: 'scan', name: 'signed.pdf' })
    await expect(hr.action('issueReference', { id, scan, issuedOn: '2027-03-31', deliveredOn: '2027-03-30', delivery: 'handedOver' })).rejects.toMatchObject({ status: 400 })
    expect(await hr.action('issueReference', { id, scan, issuedOn: '2027-03-31', deliveredOn: '2027-03-31', delivery: 'handedOver' })).toMatchObject({ filed: true })
    expect(await get(id)).toMatchObject({ state: 'issued', issuedOn: '2027-03-31', filed: true, assessment: null, draft: null })
    expect(JSON.stringify(await core.employees.calls())).toContain('"category":"reference"')
    const own = await get(id, 'employee')
    expect(own.finalText).toContain('Erik Example')
    expect(own.assessment).toBeNull()
  })

  it('[S6] a correction starts from the issued text and keeps its date; the person may ask for it; a cancelled reference keeps its reason', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }], { file: { result: { id: 'hr-core-reference-2' } } })
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    await hr.action('updateReference', { id, signer: people.manager.id })
    await hr.action('saveDraft', { id, text: 'Erik Example worked here.' })
    await hr.action('finalizeReference', { id })
    const scan = await hr.files.upload(new Blob(['%PDF-1.4 signed'], { type: 'application/pdf' }), { collection: 'references', field: 'scan', name: 'signed.pdf' })
    await hr.action('issueReference', { id, scan, issuedOn: '2027-03-31', deliveredOn: '2027-04-01', delivery: 'post' })
    await expect(as('colleague').action('correctReference', { id })).rejects.toMatchObject({ status: 404 })
    const fix = await as('employee').action<{ id: string }>('correctReference', { id, why: 'The job title is wrong' })
    await settle()
    expect(await get(fix.id)).toMatchObject({ correctionOf: id, issuedOn: '2027-03-31', draft: 'Erik Example worked here.', state: 'requested' })
    await expect(as('manager').action('cancelReference', { id: fix.id, reason: 'x' })).rejects.toMatchObject({ status: 403 })
    await hr.action('cancelReference', { id: fix.id, reason: 'Corrected by hand' })
    expect(await get(fix.id)).toMatchObject({ state: 'cancelled' })
  })

  it('[S7] HR’s own module wins over the pack’s; only HR sees and keeps modules', async () => {
    const { id } = await drafted()
    await expect(as('manager').action('listModules', {})).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').action('saveModule', { category: 'conduct', grade: 1, language: 'de', text: 'x' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveModule', { category: 'conduct', grade: 1, language: 'de', text: '{{salary}} ist hoch' })).rejects.toMatchObject({ status: 400 })
    const mod = await hr.action<{ id: string }>('saveModule', { category: 'conduct', grade: 1, language: 'de', text: '{{name}} war bei allen sehr geschätzt.' })
    const list = await hr.action<{ pack: unknown[]; own: { id: string }[]; reviewed: boolean }>('listModules', {})
    expect(list.pack.length).toBe(60)
    expect(list.reviewed).toBe(false)
    await hr.action('saveAssessment', { id, grades: GOOD })
    expect((await hr.action<{ text: string }>('draftReference', { id })).text).toContain('Erik Example war bei allen sehr geschätzt.')
    await hr.action('archiveModule', { id: mod.id, archived: true })
    expect((await hr.action<{ text: string }>('draftReference', { id })).text).toContain('stets vorbildlich')
  })

  it('[S8] a new manager makes References suggest an interim reference to HR', async () => {
    const core = await hrCore([{ exit: null }])
    await core.employments.raise('changed', core.refs[0]!)
    await settle()
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const moved = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, manager: core.colleague }] })
    await moved.raise('changed', moved.refs[0]!)
    await settle()
    type Listed = { items: (Ref & { employment: string })[] }
    const listed: Listed = await hr.action('listReferences', {})
    const [suggested] = listed.items.filter((r) => r.employment === moved.refs[0] && r.suggested)
    expect(suggested).toMatchObject({ kind: 'interim', state: 'requested', manager: people.colleague.id })
    // What References remembers of managers is the app's alone.
    expect(await hr.collection('managers').list({ limit: 5 })).toEqual([])
  })

  it('[S9] when HR Core erases the person, their references go, issued ones too', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }], { file: { result: { id: 'hr-core-reference-3' } } })
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    await hr.action('updateReference', { id, signer: people.manager.id })
    await hr.action('saveDraft', { id, text: 'Erik Example worked here.' })
    await hr.action('finalizeReference', { id })
    const scan = await hr.files.upload(new Blob(['%PDF-1.4 signed'], { type: 'application/pdf' }), { collection: 'references', field: 'scan', name: 'signed.pdf' })
    await hr.action('issueReference', { id, scan, issuedOn: '2027-03-31', deliveredOn: '2027-03-31', delivery: 'handedOver' })
    const other = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'interim' })
    await core.employees.raise('erased', core.person)
    await settle()
    expect(await hr.collection('references').get(id)).toBeNull()
    expect(await hr.collection('references').get(other.id)).toBeNull()
  })

  it('[S10] the person-page tab shows HR the person’s references and their employments to ask for one', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }, { exit: null }])
    await hr.action('requestReference', { employment: core.refs[0]!, kind: 'final' })
    const tab = await hr.action<{ items: Ref[]; employments: { ref: string; exitDate: string | null }[] }>('referencesOf', { employee: core.person })
    expect(tab.items.length).toBeGreaterThan(0)
    expect(tab.employments.map((e) => e.ref).sort()).toEqual([...core.refs].sort())
    expect((await as('colleague').action<{ items: Ref[]; employments: unknown[] }>('referencesOf', { employee: core.person })).employments).toEqual([])
    expect(await hr.action('myAccess', {})).toEqual({ hr: true })
    expect(await as('manager').action('myAccess', {})).toEqual({ hr: false })
  })

  it('[S11] before it is issued only HR and the manager drafting see a reference; the lifecycle moves only for those allowed, also through the data API', async () => {
    const { id } = await drafted()
    // The person may write only through the actions that let them ask; they neither read nor move it.
    for (const [persona, status] of [['colleague', 403], ['employee', 403]] as const) {
      expect(await as(persona).collection('references').list({ where: { id }, limit: 1 })).toEqual([])
      await expect(as(persona).collection('references').transition(id, 'start')).rejects.toMatchObject({ status })
    }
    await as('manager').collection('references').transition(id, 'start')
    await hr.action('updateReference', { id, signer: people.admin.id })
    await hr.action('saveDraft', { id, text: 'Erik Example worked here.' })
    await expect(as('manager').collection('references').transition(id, 'finalize')).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').collection('references').transition(id, 'cancel', { data: { reason: 'x' } })).rejects.toMatchObject({ status: 403 })
    await hr.action('finalizeReference', { id })
    await expect(as('manager').collection('references').transition(id, 'reopen')).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').collection('references').transition(id, 'issue')).rejects.toMatchObject({ status: 403 })
    await expect(hr.collection('references').transition(id, 'expire')).rejects.toMatchObject({ status: 403 })
    expect(await get(id, 'manager')).toMatchObject({ state: 'final' })
  })

  it('[S12] [S13] HR picks the signer from the reporting line, nearest first, with their job titles; nobody else sees whom it suggests', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }], {}, true)
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    const { items } = await hr.action<{ items: { person: string; name: string; title: string | null }[] }>('signerChoices', { id })
    expect(items.map((i) => [i.person, i.title])).toEqual([
      [people.manager.id, 'Head of Engineering'],
      [people.colleague.id, 'Managing Director'],
    ])
    await hr.action('updateReference', { id, signer: people.manager.id })
    expect(await get(id)).toMatchObject({ signer: people.manager.id, signerTitle: 'Head of Engineering' })
    await hr.action('updateReference', { id, signer: people.colleague.id, signerTitle: 'Geschäftsführerin' })
    expect(await get(id)).toMatchObject({ signer: people.colleague.id, signerTitle: 'Geschäftsführerin' })
    await hr.action('updateReference', { id, signer: people.admin.id })
    expect(await get(id)).toMatchObject({ signer: people.admin.id, signerTitle: null })
    for (const persona of ['manager', 'colleague'] as const) await expect(as(persona).action('signerChoices', { id })).rejects.toMatchObject({ status: 403 })
  })

  it('[S14] a leaver asks for their final reference in References itself; one HR opened already stays the only one', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }])
    const listed = await as('employee').action<{ own: { ref: string; end: string | null }[] }>('listReferences', {})
    expect(listed.own).toEqual(expect.arrayContaining([expect.objectContaining({ ref: core.refs[0], end: '2027-03-31' })]))
    expect((await as('colleague').action<{ own: { ref: string }[] }>('listReferences', {})).own.map((e) => e.ref)).not.toContain(core.refs[0])
    // HR Offboarding's reference step asked first; the leaver's own ask joins it.
    const fromExit = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    await as('employee').action('requestReference', { employment: core.refs[0]!, kind: 'final' })
    await settle()
    const finals = (await hr.collection('references').list({ where: { employment: core.refs[0]!, kind: 'final' }, limit: 10 })).filter((r) => r.state === 'requested')
    expect(finals.map((r) => r.id)).toEqual([fromExit.id])
    // Without HR's ask the leaver's own opens it, and HR is told.
    const alone = await hrCore([{ exit: '2027-04-30' }])
    await as('employee').action('requestReference', { employment: alone.refs[0]!, kind: 'final' })
    await settle()
    expect(await hr.collection('references').list({ where: { employment: alone.refs[0]!, kind: 'final' }, limit: 10 })).toHaveLength(1)
  })
})
