import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

type Step = { id: string; key: string; state: string; answers: Record<string, unknown> }
const TEMPLATE = '7b0c1d6e-2f3a-4b5c-8d9e-0f1a2b3c4d5e'
const items = (what: string) => [
  { key: 'template', type: 'document', label: all('Agreement'), target: TEMPLATE },
  { key: 'documentType', type: 'document', label: all('Agreement'), target: what },
]

/** A run with one document-to-sign step of `what` for a hire in `country`. */
async function signRun(what: string, country: 'DE' | 'PL' = 'DE') {
  const core = await hrCore([{ start: day(20), country }])
  const step = (await hr.action<{ id: string }>('saveStep', { kind: 'sign', name: all(unique('Agreement')), items: items(what) })).id
  const t = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('With signing')), steps: [{ key: 'sign', step, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -5, unit: 'days' } }] })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: t.id })
  const signStep = (await hr.action<{ steps: Step[] }>('getRun', { run })).steps.find((s) => s.key === 'sign')!
  return { core, run, step: signStep }
}

describe('a document to sign (O11)', () => {
  it('[S77] HR sends a confidentiality agreement to sign; the new hire signs first; signed, it is filed and the step is done; a declined one is forgotten and HR told', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const sig = await fakeHolder('signature-request@1', { records: [{ title: 'Agreement' }, { title: 'Second try' }] })
    const [first, second] = sig.refs as [string, string]
    const records = [{ id: first.split(':').pop(), title: 'Agreement' }, { id: second.split(':').pop(), title: 'Second try' }]
    const templates = { templates: [{ id: TEMPLATE, title: 'Agreement', roles: ['Employee', 'HR'], values: [{ key: 'employee.name', required: true }] }] }
    await fakeHolder('signature-request@1', { records, answers: { templates: { result: templates }, request: { result: { id: first } } } })
    expect(await hr.action('signTemplates', {})).toMatchObject({ available: true, templates: [{ id: TEMPLATE }] })
    const { core, step } = await signRun('confidentiality')
    const filing = await fakeHolder('employee@1', { records: core.employeeRecords, answers: { file: { result: { id: 'hr-core-signed' } } } })
    await expect(as('colleague').action('sendForSigning', { step: step.id })).rejects.toMatchObject({ status: 404 })
    expect(await hr.action('sendForSigning', { step: step.id })).toEqual({ request: first })
    const sent = (await sig.calls()).find((c) => c.action === 'request')
    expect(sent?.input).toMatchObject({ template: TEMPLATE, values: { 'employee.name': 'New0 Hire' }, signers: [{ role: 'Employee', person: expect.any(String) }, { role: 'HR' }], reference: step.id })
    await expect(hr.action('sendForSigning', { step: step.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('completeStep', { step: step.id })).rejects.toMatchObject({ status: 409 })
    await sig.raise('declined', first)
    await settle()
    const after = await hr.collection('steps').get(step.id)
    expect(after).toMatchObject({ state: 'open' })
    expect(after?.answers).not.toHaveProperty('signing')
    expect((await as('admin').notifications.list()).items.some((n) => /not signed/.test((n as { title: string }).title))).toBe(true)
    await fakeHolder('signature-request@1', { records, answers: { templates: { result: templates }, request: { result: { id: second } } } })
    expect(await hr.action('sendForSigning', { step: step.id })).toEqual({ request: second })
    await sig.raise('completed', second)
    await settle()
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ state: 'done' })
    expect(JSON.stringify(await filing.calls())).not.toContain('error')
  })

  it('[S78] a fixed term and a non-compete are never sent for e-signing, nor a step without its kind of document; the contract may be signed simply in Germany, never in Poland', async () => {
    for (const what of ['fixedTermContract', 'nonCompete']) {
      await expect(hr.action('saveStep', { kind: 'sign', name: all(unique('Letter')), items: items(what) })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('never sent for e-signing')] })
    }
    await expect(hr.action('saveStep', { kind: 'sign', name: all(unique('Letter')), items: [items('policy')[0]] })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('documentType')] })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const sig = await fakeHolder('signature-request@1', { records: [{ title: 'Contract' }] })
    const templates = { templates: [{ id: TEMPLATE, title: 'Contract', roles: ['Employee', 'HR'], values: [] }] }
    await fakeHolder('signature-request@1', { records: [{ id: sig.refs[0]!.split(':').pop(), title: 'Contract' }], answers: { templates: { result: templates }, request: { result: { id: sig.refs[0]! } } } })
    const pl = await signRun('contract', 'PL')
    await expect(hr.action('sendForSigning', { step: pl.step.id })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('paper') })
    const de = await signRun('contract', 'DE')
    expect(await hr.action('sendForSigning', { step: de.step.id })).toEqual({ request: sig.refs[0] })
    await settle()
  })

  it('[S88] with a signing app, the German and Polish packs bring a document the new hire signs before the start: HR picks its template, which stays when the pack is seeded again; HR sends it, the new hire signs and never sends it; a fixed-term contract is never e-signed (OPEN-245)', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const sig = await fakeHolder('signature-request@1', { records: [{ title: 'Contract' }] })
    const templates = { templates: [{ id: TEMPLATE, title: 'Contract', roles: ['Employee', 'HR'], values: [] }] }
    await fakeHolder('signature-request@1', { records: [{ id: sig.refs[0]!.split(':').pop(), title: 'Contract' }], answers: { templates: { result: templates }, request: { result: { id: sig.refs[0]! } } } })
    await hr.action('seedCountryPack', { country: 'DE' })
    await hr.action('seedCountryPack', { country: 'PL' })
    const library = await hr.collection('library').list({ limit: 500 })
    const de = library.find((s) => s.seed === 'de.sign.contract')!
    const pl = library.find((s) => s.seed === 'pl.sign.confirmations')!
    expect(de).toMatchObject({ kind: 'sign', country: 'DE' })
    expect(de.items).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'documentType', target: 'contract' })]))
    // In Poland the contract stays on paper (OP1); the new hire signs the confirmations.
    expect(pl.items).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'documentType', target: 'confirmation' })]))
    await hr.action('saveStep', { id: de.id, kind: 'sign', name: de.name, items: items('contract') })
    await hr.action('seedCountryPack', { country: 'DE' })
    expect((await hr.collection('library').get(de.id))?.items).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'template', target: TEMPLATE })]))
    const core = await hrCore([{ start: day(20), country: 'DE' }, { start: day(20), country: 'DE', contractEndDate: day(200) }])
    const t = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('Contract to sign')), steps: [{ key: 'sign', step: de.id, responsible: [{ role: 'hr' }, { role: 'person' }], deadline: { anchor: 'start', offset: -7, unit: 'days' } }] })
    const open = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: t.id })
    const step = (await hr.action<{ steps: Step[] }>('getRun', { run: open.run })).steps.find((s) => s.key === 'sign')!
    expect(await as('employee').action('getStep', { step: step.id })).toMatchObject({ step: { signer: true } })
    expect(await hr.action('getStep', { step: step.id })).toMatchObject({ step: { signer: false } })
    await expect(as('employee').action('sendForSigning', { step: step.id })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('sendForSigning', { step: step.id })).toEqual({ request: sig.refs[0] })
    const fixed = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[1]!, template: t.id })
    expect((await hr.action<{ steps: (Step & { reason: string | null })[] }>('getRun', { run: fixed.run })).steps.find((s) => s.key === 'sign')).toMatchObject({ state: 'skipped', reason: 'paper-form' })
    await settle()
  })
})

