import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, create, draft, email, guestSigns, people, settle, siteSettings, tokenOf } from './helpers'
import type { Placement } from '../shared/types'

type Read = {
  document: { id: string; title: string; status: string; kind: string; owner: string; message: string | null; expiresAt: string | null; reference: string | null }
  signers: Array<{ id: string; role: string | null; name: string; address: string | null; person: string | null }>
  fields: Array<{ id: string; signer: string | null; type: string; value: string | null; key: string | null; required: boolean }>
}
type Template = { id: string; title: string; order: string; roles: string[]; values: Array<{ key: string; required: boolean; label: string | null }> }
type Progress = { status: string; signerCount: number | null; signedCount: number | null; waitingFor: string[] | null; reference: string | null }

const colleague = as('colleague')
const employee = as('employee')

beforeAll(siteSettings)

const value = (key: string, required: boolean, y: number): Placement => ({ signer: null, type: 'value', page: 1, x: 0.1, y, w: 0.4, h: 0.03, required, key, label: key === 'employee.firstName' ? 'First name' : null })

/** A template signed by an employee, then the company, with a required first name and an optional start date. */
async function template(opts: { public?: boolean; viewers?: string[]; title?: string } = {}) {
  const id = await create(client, { kind: 'template', title: opts.title ?? 'Employment contract' })
  const { signers } = await client.action<{ signers: Array<{ id: string; role: string }> }>('setSigners', { document: id, signers: [{ role: 'Employee' }, { role: 'Company' }] })
  const fields: Placement[] = [
    ...signers.map((s, i): Placement => ({ signer: s.id, type: 'signature', page: 2, x: 0.1 + i * 0.45, y: 0.8, w: 0.3, h: 0.07, required: true })),
    value('employee.firstName', true, 0.2),
    value('employee.firstName', false, 0.6),
    value('employment.startDate', false, 0.3),
  ]
  await client.action('saveFields', { document: id, fields })
  await client.action('updateDocument', { document: id, public: opts.public ?? true, ...(opts.viewers ? { viewers: opts.viewers } : {}) })
  return id
}

const read = (id: string, by = client) => by.action<Read>('readDocument', { document: id })
const progress = async (id: string, by = client) => (await by.collection('documents').get(id)) as unknown as Progress
const drafts = async (by = colleague) => (await by.action<{ items: unknown[] }>('listDocuments', { view: 'drafts' })).items.length

describe('value fields', () => {
  it('[S32] a document from a template gets the given text in its value fields and leaves out optional ones without text', async () => {
    const id = await template()
    const t = await read(id)
    expect(t.fields.filter((x) => x.type === 'value').map((x) => [x.key, x.required])).toEqual(
      expect.arrayContaining([
        ['employee.firstName', true],
        ['employment.startDate', false],
      ]),
    )
    const made = await colleague.action<{ id: string }>('createFromTemplate', { template: id, signers: [{ name: 'Ada', address: email() }, { person: people.colleague.id }], values: { 'employee.firstName': ' Ada ' } })
    const doc = await read(made.id, colleague)
    expect(doc.fields.some((x) => x.type === 'value')).toBe(false)
    const filled = doc.fields.filter((x) => x.type === 'label' && x.key === 'employee.firstName')
    expect(filled).toHaveLength(2)
    expect(filled.every((x) => x.value === 'Ada' && x.signer === null)).toBe(true)
    expect(doc.fields.some((x) => x.key === 'employment.startDate')).toBe(false)
  })

  it('[S32] a document saved as a template asks for its values again', async () => {
    const id = await template()
    const made = await client.action<{ id: string }>('createFromTemplate', { template: id, signers: [{ name: 'Ada', address: email() }, { person: people.colleague.id }], values: { 'employee.firstName': 'Ada' } })
    const { id: again } = await client.action<{ id: string }>('saveAsTemplate', { document: made.id, title: 'Contract again' })
    const t = await read(again)
    const values = t.fields.filter((x) => x.type === 'value')
    expect(values.map((x) => x.key)).toEqual(['employee.firstName', 'employee.firstName'])
    expect(values.every((x) => x.value === null)).toBe(true)
  })

  it('[S33] value fields belong on templates, with a dotted key', async () => {
    const { id } = await draft([{ name: 'Ada', address: email() }])
    await expect(client.action('saveFields', { document: id, fields: [value('employee.firstName', true, 0.2)] })).rejects.toMatchObject({ status: 422 })
    const t = await create(client, { kind: 'template', title: 'Form' })
    await expect(client.action('saveFields', { document: t, fields: [value('employee first name', true, 0.2)] })).rejects.toMatchObject({ status: 422 })
    await expect(client.action('saveFields', { document: t, fields: [{ ...value('x', true, 0.2), key: null }] })).rejects.toMatchObject({ status: 422 })
    await expect(client.action('saveFields', { document: t, fields: [value('employee.firstName', true, 0.2)] })).resolves.toMatchObject({ saved: 1 })
  })

  it('[S33] a document is not started without a required text, or with a key the template lacks, and no draft is left', async () => {
    const id = await template()
    const before = await drafts()
    const signers = [{ name: 'Ada', address: email() }, { person: people.colleague.id }]
    await expect(colleague.action('createFromTemplate', { template: id, signers, values: {} })).rejects.toMatchObject({ status: 422, issues: ['employee.firstName'] })
    await expect(colleague.action('createFromTemplate', { template: id, signers, values: { 'employee.firstName': 'Ada', 'employee.lastName': 'Lovelace' } })).rejects.toMatchObject({ status: 422, issues: ['employee.lastName'] })
    await expect(colleague.action('createFromTemplate', { template: id, signers: [{ name: 'Ada', address: 'not an address' }, { person: people.colleague.id }], values: { 'employee.firstName': 'Ada' } })).rejects.toMatchObject({ status: 422 })
    expect(await drafts()).toBe(before)
  })
})

describe('signature-request@1', () => {
  it('[S34] lists the templates the person may use, with roles and value keys', async () => {
    const offered = await template({ title: 'Offered' })
    const shared = await template({ public: false, viewers: [people.colleague.id], title: 'Shared' })
    const kept = await template({ public: false, title: 'Kept' })
    const mine = (await colleague.action<{ templates: Template[] }>('listTemplates')).templates
    const ids = mine.map((t) => t.id)
    expect(ids).toEqual(expect.arrayContaining([offered, shared]))
    expect(ids).not.toContain(kept)
    expect(mine.find((t) => t.id === offered)).toMatchObject({
      title: 'Offered',
      order: 'sequential',
      roles: ['Employee', 'Company'],
      values: [
        { key: 'employee.firstName', required: true, label: 'First name' },
        { key: 'employment.startDate', required: false, label: null },
      ],
    })
    const theirs = (await employee.action<{ templates: Template[] }>('listTemplates')).templates.map((t) => t.id)
    expect(theirs).toContain(offered)
    expect(theirs).not.toContain(shared)
    expect(theirs).not.toContain(kept)
  })

  it('[S35] sends a document from a template with values in one call, as the person', async () => {
    const id = await template()
    const until = new Date(Date.now() + 10 * 86_400_000).toISOString()
    const reference = 'employment@1:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002'
    const company = email()
    const sent = await colleague.action<{ id: string; status: string }>('sendFromTemplate', {
      template: id,
      values: { 'employee.firstName': 'Ada', 'employment.startDate': '2027-01-01' },
      signers: [
        { role: 'Company', name: 'Acme GmbH', address: company },
        { role: 'employee', name: 'Ada Lovelace', address: email() },
      ],
      title: 'Employment contract Ada',
      message: 'Please sign.',
      level: 'simple',
      expiresAt: until,
      reference,
    })
    expect(sent.status).toBe('sent')
    await settle()
    const doc = await read(sent.id, colleague)
    expect(doc.document).toMatchObject({ title: 'Employment contract Ada', status: 'sent', kind: 'document', owner: people.colleague.id, message: 'Please sign.', reference })
    expect(Date.parse(doc.document.expiresAt!)).toBe(Date.parse(until))
    expect(doc.signers.map((s) => [s.role, s.name])).toEqual([
      ['Employee', 'Ada Lovelace'],
      ['Company', 'Acme GmbH'],
    ])
    expect(doc.fields.filter((x) => x.type === 'label').map((x) => [x.key, x.value])).toEqual(
      expect.arrayContaining([
        ['employee.firstName', 'Ada'],
        ['employment.startDate', '2027-01-01'],
      ]),
    )
    await expect(read(sent.id, employee)).rejects.toMatchObject({ status: 404 })
  })

  it('[S36] refuses a level it cannot give, a template the person may not use, a missing text and a role without a signer, leaving no draft', async () => {
    const id = await template()
    const kept = await template({ public: false })
    const before = await drafts()
    const signers = [
      { role: 'Employee', name: 'Ada', address: email() },
      { role: 'Company', person: people.colleague.id },
    ]
    const values = { 'employee.firstName': 'Ada' }
    for (const level of ['advanced', 'qualified']) await expect(colleague.action('sendFromTemplate', { template: id, values, signers, level })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('sendFromTemplate', { template: kept, values, signers })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('sendFromTemplate', { template: id, values: {}, signers })).rejects.toMatchObject({ status: 422, issues: ['employee.firstName'] })
    await expect(colleague.action('sendFromTemplate', { template: id, values, signers: signers.slice(0, 1) })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('sendFromTemplate', { template: id, values, signers: [signers[0], { ...signers[1], role: 'Witness' }] })).rejects.toMatchObject({ status: 422 })
    expect(await drafts()).toBe(before)
  })

  it('[S37] shows how far signing got until it is completed', async () => {
    const id = await template()
    const reference = 'ref-s30'
    const sent = await colleague.action<{ id: string }>('sendFromTemplate', {
      template: id,
      values: { 'employee.firstName': 'Ada' },
      signers: [
        { role: 'Employee', name: 'Ada', address: email() },
        { role: 'Company', name: 'Acme', address: email() },
      ],
      reference,
    })
    await settle()
    const [before, { signers }] = await Promise.all([progress(sent.id, colleague), read(sent.id, colleague)])
    expect(before).toMatchObject({ status: 'sent', signerCount: 2, signedCount: 0, waitingFor: ['Employee'], reference })
    const [first, second] = await Promise.all(signers.map((s) => tokenOf(sent.id, s.id, colleague)))
    await guestSigns(first!)
    expect(await progress(sent.id, colleague)).toMatchObject({ status: 'sent', signerCount: 2, signedCount: 1, waitingFor: ['Company'] })
    await guestSigns(second!)
    expect(await progress(sent.id, colleague)).toMatchObject({ status: 'completed', signerCount: 2, signedCount: 2, waitingFor: [] })
  })

  it('[S38] only the owner withdraws a request, once', async () => {
    const id = await template()
    const sent = await colleague.action<{ id: string }>('sendFromTemplate', {
      template: id,
      values: { 'employee.firstName': 'Ada' },
      signers: [
        { role: 'Employee', name: 'Ada', address: email() },
        { role: 'Company', name: 'Acme', address: email() },
      ],
    })
    await settle()
    await expect(employee.action('cancelRequest', { request: sent.id })).rejects.toMatchObject({ status: 404 })
    const done = await colleague.action<{ id: string; status: string }>('cancelRequest', { request: sent.id, reason: 'Wrong start date' })
    expect(done).toMatchObject({ id: sent.id, status: 'cancelled' })
    await settle()
    expect(await progress(sent.id, colleague)).toMatchObject({ status: 'cancelled', waitingFor: [] })
    await expect(colleague.action('cancelRequest', { request: sent.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S44] a preview shows the template filled with the values, only to who asked for it, and nothing is sent', async () => {
    const id = await template()
    const before = await drafts()
    const made = await colleague.action<{ preview: string; status: string; file?: unknown }>('previewFromTemplate', { template: id, values: { 'employee.firstName': 'Ada' } })
    expect(made.status).toBe('ready')
    expect(made.file).toBeTruthy()
    // A missing required value stays empty in a preview instead of refusing it.
    expect((await colleague.action<{ status: string }>('previewFromTemplate', { template: id, values: {} })).status).toBe('ready')
    await expect(colleague.action('previewFromTemplate', { template: id, values: { 'contract.unknown': 'x' } })).rejects.toMatchObject({ status: 422 })
    const kept = (await colleague.collection('previews').get(made.preview)) as unknown as { owner: string; file: { id: string; name: string } }
    expect(kept).toMatchObject({ owner: people.colleague.id })
    expect(kept.file.name).toMatch(/\.pdf$/)
    expect((await colleague.action<{ status: string }>('previewFromTemplate', { preview: made.preview })).status).toBe('ready')
    await expect(employee.action('previewFromTemplate', { preview: made.preview })).rejects.toMatchObject({ status: 404 })
    expect(await employee.collection('previews').get(made.preview)).toBeNull()
    expect(await drafts()).toBe(before)
  })
})
