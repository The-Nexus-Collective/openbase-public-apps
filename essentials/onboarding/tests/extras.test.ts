import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

type StepView = { id: string; key: string; state: string; answers: Record<string, unknown> }
type Detail = { run: { id: string; state: string }; steps: StepView[] }

/** A Dutch hire and a run of the template's steps, all given to the manager unless named. */
async function runOf(steps: { key: string; step: string; role?: string; after?: string[] }[], opts: { answers?: (employment: string) => Record<string, { result: Record<string, unknown> }> } = {}) {
  const core = await hrCore([{ start: day(20), country: 'NL' }])
  if (opts.answers) await fakeHolder('employment@1', { records: core.records, answers: opts.answers(core.refs[0]!) })
  const template = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Extras')),
    position: 0,
    rules: [{ legalEntity: core.nl }],
    steps: steps.map((s) => ({ key: s.key, step: s.step, responsible: [{ role: s.role ?? 'manager' }], deadline: { anchor: 'start', offset: -2, unit: 'days' }, ...(s.after ? { after: s.after } : {}) })),
  })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: template.id })
  await settle()
  const stepOf = async (key: string) => (await hr.action<Detail>('getRun', { run })).steps.find((s) => s.key === key)!
  return { core, run, stepOf }
}

describe('item and mail extras (§2.1, §3)', () => {
  it('[S57] a document for download: HR adds the file to the library step, each new run copies it into its step, and the step’s people open it there', async () => {
    const handbook = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Handbook')), items: [{ key: 'book', type: 'document', label: all('Company handbook') }, { key: 'read', type: 'checkbox', label: all('Read'), required: true }] })).id
    const file = await hr.files.upload(new Blob(['%PDF-1.4 handbook'], { type: 'application/pdf' }), { collection: 'libraryFiles', field: 'file', name: 'handbook.pdf' })
    await expect(as('manager').action('attachLibraryFile', { step: handbook, item: 'book', file })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('attachLibraryFile', { step: handbook, item: 'read', file })).rejects.toMatchObject({ status: 400 })
    await hr.action('attachLibraryFile', { step: handbook, item: 'book', file })
    const { stepOf } = await runOf([{ key: 'book', step: handbook }])
    const step = await stepOf('book')
    const seen = await as('manager').action<{ uploads: { item: string; file: { name: string } | null }[] }>('getStep', { step: step.id })
    expect(seen.uploads).toEqual([expect.objectContaining({ item: 'book', file: expect.objectContaining({ name: 'handbook.pdf' }) })])
    await expect(as('colleague').action('getStep', { step: step.id })).rejects.toMatchObject({ status: 404 })
  })

  it('[S58] a detail item is done once HR Core holds the personal details it names: never their values, asked again on HR Core’s changes', async () => {
    const address = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Address')), items: [{ key: 'address', type: 'detail', label: all('Your address'), required: true, target: 'personal-details:street,postalCode,city' }] })).id
    const { core, stepOf } = await runOf([{ key: 'address', step: address, role: 'person' }], { answers: (employment) => ({ missingPersonalDetails: { result: { employment, missing: ['city'] } } }) })
    expect(await stepOf('address')).toMatchObject({ state: 'open' })
    const holder = await fakeHolder('employment@1', { records: core.records, answers: { missingPersonalDetails: { result: { employment: core.refs[0], missing: [] } } } })
    await holder.raise('changed', core.refs[0]!)
    await settle()
    expect(await stepOf('address')).toMatchObject({ state: 'done', answers: { address: true } })
    const calls = (await holder.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.find((c) => c.action === 'missingPersonalDetails')?.input).toEqual({ employment: core.refs[0], fields: ['street', 'postalCode', 'city'] })
  })

  it('[S59] a mail names the answers of an earlier step, e.g. the laptop’s serial number in the mail to IT, and keeps the mailbox it is sent from', async () => {
    const kit = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Kit')), items: [{ key: 'serial', type: 'textField', label: all('Serial'), required: true }] })).id
    const it = (await hr.action<{ id: string }>('saveStep', { kind: 'mail', name: all(unique('To IT')), mail: { mode: 'afterSteps', subject: all('Laptop {{kit.serial}} for {{firstName}}'), body: all('Serial {{kit.serial}}'), to: [{ role: 'manager' }], from: 'shared-it' } })).id
    expect(((await hr.collection('library').get(it))!.mail as { from?: string }).from).toBe('shared-it')
    const { stepOf } = await runOf([{ key: 'kit', step: kit, role: 'hr' }, { key: 'it', step: it, role: 'hr', after: ['kit'] }])
    await hr.action('completeStep', { step: (await stepOf('kit')).id, answers: { serial: 'SN-4711' } })
    await settle()
    const titles = (await as('manager').notifications.list()).items.map((n) => (n as { title: string }).title)
    expect(titles).toContain('Laptop SN-4711 for New0 (de)')
    expect(await hr.action<{ items: unknown[] }>('mailSenders', {})).toMatchObject({ items: expect.any(Array) })
    await expect(as('manager').action('mailSenders', {})).rejects.toMatchObject({ status: 403 })
  })
})
