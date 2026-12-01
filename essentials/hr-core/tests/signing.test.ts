import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, day, hire, hr, people, settle, unique } from './helpers'

type Template = { id: string; title: string; roles: string[]; values: { key: string; required: boolean; value: string | null }[] }
type Templates = { available: boolean; templates: Template[] }
type Signing = { id: string; state: string; request?: string | null; document?: string | null; note?: string | null; title: string }
type Call = { action: string; input: Record<string, unknown> }
type File = { categories: { id: string; system: string | null }[]; documents: { id: string; category: string; sha256: string }[] }

const TEMPLATE = '5e1f0000-0000-4000-8000-0000000000c1'
const REQUEST = '5e1f0000-0000-4000-8000-0000000000d1'
const colleague = as('colleague')

const template = {
  id: TEMPLATE,
  title: 'Arbeitsvertrag DE',
  language: 'de',
  order: 'sequential',
  roles: ['Mitarbeiter:in', 'Firma'],
  values: [
    { key: 'employee.firstName', required: true },
    { key: 'employment.startDate', required: true },
    { key: 'personalDetails.privateCity', required: false },
    { key: 'contract.noticeWeeks', required: true },
  ],
}

/** The signing app as a fake holder: its templates, a request it answers, and the request's record once it ended. */
async function signingApp(record?: Record<string, unknown>) {
  return fakeHolder('signature-request@1', {
    records: record ? [{ id: REQUEST, title: 'Arbeitsvertrag', ...record }] : [],
    answers: { templates: { result: { templates: [template] } }, request: { result: { id: REQUEST } }, cancel: { result: { id: REQUEST } } },
  })
}

async function contractCategory(employee: string): Promise<string> {
  const file = await hr.action<File>('personnelFile', { employee })
  return file.categories.find((c) => c.system === 'contract')!.id
}

describe('sending documents to sign', () => {
  it('[S150] without a signing app HR is told there is none, and nothing is sent', async () => {
    const made = await hire({ firstName: 'Nora', lastName: unique('Ohne'), startDate: day(20) })
    expect(await hr.action<Templates>('signingTemplates', { employment: made.id })).toEqual({ available: false, templates: [] })
  })

  it('[S151] HR sees the templates it may use with the values HR Core fills in, in the template’s language', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Paula', lastName: unique('Vertrag'), startDate: '2027-03-01' })
    await hr.action('savePersonalDetails', { employee: made.employee, privateCity: 'Leipzig' })
    const listed = await hr.action<Templates>('signingTemplates', { employment: made.id })
    expect(listed.available).toBe(true)
    const values = Object.fromEntries(listed.templates[0]!.values.map((v) => [v.key, v.value]))
    expect(values).toMatchObject({ 'employee.firstName': 'Paula', 'employment.startDate': '1. März 2027', 'personalDetails.privateCity': 'Leipzig', 'contract.noticeWeeks': null })
  })

  it('[S152] HR sends a template to sign with the missing values and a signer per role; the request carries HR Core’s values', async () => {
    const fake = await signingApp()
    const made = await hire({ firstName: 'Ida', lastName: unique('Senden'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const signers = [{ role: 'Mitarbeiter:in', name: 'Ida Senden', address: 'ida@example.com' }, { role: 'Firma', person: people.admin.id }]
    await expect(hr.action('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers })).rejects.toMatchObject({ status: 400 })
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers, values: { 'contract.noticeWeeks': '4' } })
    expect(sent).toMatchObject({ state: 'sent', title: 'Arbeitsvertrag' })
    expect(sent.request).toBeTruthy()
    const call = ((await fake.calls()) as Call[]).find((c) => c.action === 'request')
    expect(call?.input).toMatchObject({ template: TEMPLATE, reference: sent.id, signers, values: { 'employee.firstName': 'Ida', 'contract.noticeWeeks': '4' } })
  })

  it('[S153] a completed request whose signed PDF does not reach HR Core stays completed, so HR files it by hand; nothing half is filed', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Lena', lastName: unique('Signiert'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Lena', address: 'lena@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    const done = await signingApp({ reference: sent.id, completedAt: new Date().toISOString() })
    await done.raise('completed', done.refs[0]!)
    await settle()
    expect(await hr.collection('signings').get(sent.id)).toMatchObject({ state: 'completed' })
    const file = await hr.action<File>('personnelFile', { employee: made.employee })
    expect(file.documents).toEqual([])
  })

  it('[S154] a request that ended without signature shows so, with the reason, and nothing is filed', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Ole', lastName: unique('Abgelehnt'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Ole', address: 'ole@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    await signingApp({ reference: sent.id, endedAt: new Date().toISOString(), reason: 'Falsches Startdatum' })
    const [shown] = (await hr.action<{ signings: Signing[] }>('personSignings', { employee: made.employee })).signings
    expect(shown).toMatchObject({ id: sent.id, state: 'ended', note: 'Falsches Startdatum' })
    expect((await hr.action<File>('personnelFile', { employee: made.employee })).documents).toEqual([])
  })

  it('[S155] someone who is not HR of the person sends nothing and sees no templates, and nobody but the sender withdraws a request', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Kai', lastName: unique('Fremd'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    await expect(colleague.action('signingTemplates', { employment: made.id })).rejects.toBeTruthy()
    await expect(colleague.action('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'X', signers: [{ role: 'Firma', person: people.colleague.id }] })).rejects.toBeTruthy()
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Kai', address: 'kai@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    await expect(colleague.action('cancelSigning', { signing: sent.id })).rejects.toBeTruthy()
    expect(await colleague.collection('signings').get(sent.id)).toBeNull()
    expect(await hr.action<Signing>('cancelSigning', { signing: sent.id, reason: 'Neuer Entwurf' })).toMatchObject({ state: 'cancelled' })
  })

  it('[S156] HR of the person reads what was sent to sign for them, among the person’s signings', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Mara', lastName: unique('Lesen'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Mara', address: 'mara@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    expect(await hr.collection('signings').get(sent.id)).toMatchObject({ title: 'Arbeitsvertrag' })
    expect((await hr.action<{ signings: Signing[] }>('personSignings', { employee: made.employee })).signings.map((s) => s.id)).toEqual([sent.id])
  })
})
