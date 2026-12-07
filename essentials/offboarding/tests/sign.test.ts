import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

type Step = { id: string; key: string; state: string; answers: Record<string, unknown> }
const TEMPLATE = '7b0c1d6e-2f3a-4b5c-8d9e-0f1a2b3c4d5e'

describe('a document to sign (O11)', () => {
  it('[S43] HR sends a hand-over protocol to sign once the run is shown to the person; signed, it is filed and the step is done; a declined one is forgotten and HR told', async () => {
    const core = await hrCore([{ exit: day(30) }])
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const filing = await fakeHolder('employee@1', { records: core.employeeRecords, answers: { file: { result: { id: 'hr-core-signed' } } } })
    const sig = await fakeHolder('signature-request@1', { records: [{ title: 'Hand-over protocol' }, { title: 'Second try' }] })
    const [first, second] = sig.refs as [string, string]
    const templates = { templates: [{ id: TEMPLATE, title: 'Hand-over protocol', roles: ['Employee', 'HR'], values: [{ key: 'employee.name', required: true }] }] }
    await fakeHolder('signature-request@1', { records: [{ id: first.split(':').pop(), title: 'Hand-over protocol' }, { id: second.split(':').pop(), title: 'Second try' }], answers: { templates: { result: templates }, request: { result: { id: first } } } })
    expect(await hr.action('signTemplates', {})).toMatchObject({ available: true, templates: [{ id: TEMPLATE }] })
    const protocol = (await hr.action<{ id: string }>('saveStep', { kind: 'sign', name: all(unique('Hand-over protocol')), items: [{ key: 'template', type: 'document', label: all('Hand-over protocol'), target: TEMPLATE }, { key: 'documentType', type: 'document', label: all('Hand-over protocol'), target: 'handover' }] })).id
    const t = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('Exit with protocol')), steps: [{ key: 'protocol', step: protocol, responsible: [{ role: 'hr' }], deadline: { anchor: 'lastWorkingDay', offset: 0, unit: 'days' } }] })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.id })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const step = (await hr.action<{ steps: Step[] }>('getRun', { run: run!.id })).steps.find((s) => s.key === 'protocol')!
    await expect(hr.action('sendForSigning', { step: step.id })).rejects.toMatchObject({ status: 409 })
    await hr.action('releaseRun', { run: run!.id })
    await expect(as('colleague').action('sendForSigning', { step: step.id })).rejects.toMatchObject({ status: 404 })
    expect(await hr.action('sendForSigning', { step: step.id })).toEqual({ request: first })
    await expect(hr.action('sendForSigning', { step: step.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('completeStep', { step: step.id })).rejects.toMatchObject({ status: 409 })
    await sig.raise('declined', first)
    await settle()
    const after = await hr.collection('steps').get(step.id)
    expect(after).toMatchObject({ state: 'open' })
    expect(after?.answers).not.toHaveProperty('signing')
    expect((await as('admin').notifications.list()).items.some((n) => /not signed/.test((n as { title: string }).title))).toBe(true)
    await fakeHolder('signature-request@1', { records: [{ id: first.split(':').pop(), title: 'Hand-over protocol' }, { id: second.split(':').pop(), title: 'Second try' }], answers: { templates: { result: templates }, request: { result: { id: second } } } })
    expect(await hr.action('sendForSigning', { step: step.id })).toEqual({ request: second })
    await sig.raise('completed', second)
    await settle()
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ state: 'done' })
    expect(JSON.stringify(await filing.calls())).not.toContain('error')
  })

  it('[S46] a dismissal and a reference are never sent for e-signing: the form rule refuses them, and a step without its kind of document too', async () => {
    const item = (target: string) => [{ key: 'template', type: 'document', label: all('Letter'), target: TEMPLATE }, { key: 'documentType', type: 'document', label: all('Letter'), target }]
    for (const what of ['dismissal', 'reference', 'terminationAgreement', 'nonCompete']) {
      await expect(hr.action('saveStep', { kind: 'sign', name: all(unique('Letter')), items: item(what) })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('never sent for e-signing')] })
    }
    await expect(hr.action('saveStep', { kind: 'sign', name: all(unique('Letter')), items: [item('handover')[0]] })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('documentType')] })
    expect(await hr.action('saveStep', { kind: 'sign', name: all(unique('Letter')), items: item('confirmation') })).toMatchObject({ id: expect.any(String) })
  })
})
