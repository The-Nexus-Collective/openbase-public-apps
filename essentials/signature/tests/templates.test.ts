import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, create, draft, email, guestSigns, people, samplePdf, send, settle, siteSettings, tokenOf, upload } from './helpers'

type Read = {
  document: { id: string; title: string; status: string; kind: string; order: string }
  signers: Array<{ id: string; name: string; address: string | null; person: string | null; role: string | null }>
  fields: Array<{ signer: string | null; type: string }>
  activity: Array<{ kind: string; address: string | null }>
}

const colleague = as('colleague')
const employee = as('employee')

beforeAll(siteSettings)

describe('templates', () => {
  it('[S19] a template offered to everyone becomes a document with the signers named for its roles', async () => {
    const id = await create(client, { kind: 'template', title: 'NDA' })
    const { signers } = await client.action<{ signers: Array<{ id: string; role: string }> }>('setSigners', { document: id, signers: [{ role: 'Company' }, { role: 'Customer' }] })
    await client.action('saveFields', { document: id, fields: signers.map((s, i) => ({ signer: s.id, type: 'signature', page: 1, x: 0.1 + i * 0.4, y: 0.8, w: 0.3, h: 0.08, required: true })) })
    await client.action('updateDocument', { document: id, public: true, order: 'parallel' })
    await expect(client.action('sendDocument', { document: id })).rejects.toMatchObject({ status: 409 })

    const templates = await colleague.action<{ items: Array<{ id: string }> }>('listDocuments', { view: 'templates' })
    expect(templates.items.some((t) => t.id === id)).toBe(true)
    await expect(colleague.action('createFromTemplate', { template: id, signers: [{ person: people.colleague.id }] })).rejects.toMatchObject({ status: 422 })
    const made = await colleague.action<{ id: string }>('createFromTemplate', { template: id, title: 'NDA Acme', signers: [{ person: people.colleague.id }, { name: 'Ada', address: email() }] })
    const doc = await colleague.action<Read>('readDocument', { document: made.id })
    expect(doc.document).toMatchObject({ title: 'NDA Acme', status: 'draft', kind: 'document', order: 'parallel' })
    expect(doc.signers.map((s) => s.role)).toEqual(['Company', 'Customer'])
    expect(doc.fields).toHaveLength(2)
    await send(made.id, colleague)

    // Templates not offered to everyone stay with their owner.
    await client.action('updateDocument', { document: id, public: false })
    await expect(employee.action('createFromTemplate', { template: id, signers: [{ person: people.employee.id }, { name: 'Ada', address: email() }] })).rejects.toMatchObject({ status: 404 })
  })

  it('[S20] a document is saved as a template with its fields, its signers turned into roles', async () => {
    const { id } = await draft([{ name: 'Ada', address: email() }, { person: people.colleague.id }])
    const { id: template } = await client.action<{ id: string }>('saveAsTemplate', { document: id, title: 'Order form' })
    const t = await client.action<Read>('readDocument', { document: template })
    expect(t.document).toMatchObject({ kind: 'template', title: 'Order form' })
    expect(t.signers.every((s) => s.role && !s.address && !s.person)).toBe(true)
    expect(t.fields).toHaveLength(2)
  })
})

describe('finished documents', () => {
  it('[S21] the signed PDF can be forwarded by mail, saved to the drive and checked there', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    await expect(client.action('forwardDocument', { document: id, address: email() })).rejects.toMatchObject({ status: 409 })
    await guestSigns(await tokenOf(id, signers[0]!.id))
    const to = email()
    await client.action('forwardDocument', { document: id, address: to })
    await settle()
    const doc = await client.action<Read>('readDocument', { document: id })
    expect(doc.activity.find((a) => a.kind === 'forwarded')?.address).toBe(to)
    expect(doc.activity.map((a) => a.kind)).not.toContain('mail_failed')

    const saved = await client.action<{ status: string; file: string }>('saveToDrive', { document: id, file: 'signed' })
    expect(saved.status).toBe('saved')
    const checked = await client.action<{ verdict: string }>('verifyPdf', { drive: saved.file })
    expect(checked.verdict).toBe('valid')
    const cert = await client.action<{ status: string }>('saveToDrive', { document: id, file: 'certificate' })
    expect(cert.status).toBe('saved')

    // A signed PDF from the drive can start a new document; it keeps its signature until signed again.
    const again = await client.action<{ id: string }>('createDocument', { drive: saved.file })
    expect(again.id).toBeTruthy()
    const plain = await client.action<{ verdict: string }>('verifyPdf', { drive: await upload(client, await samplePdf(1)) })
    expect(plain.verdict).toBe('unsigned')
  })

  it('[S22] what the app sends from and its certificate are shown in the settings; only admins have the mailboxes checked again', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    await guestSigns(await tokenOf(id, signers[0]!.id))
    const s = await client.action<{ certificate: { fingerprint: string; der: string } | null; checkedAt: string | null }>('settings')
    expect(s.certificate?.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(s.checkedAt).toBeTruthy()
    await client.action('checkMail')
    await settle()
    expect((await client.action<{ checkedAt: string | null }>('settings')).checkedAt).toBeTruthy()
    await expect(employee.action('checkMail')).rejects.toMatchObject({ status: 403 })
    const [key] = await employee.collection('keys').list({})
    expect(key?.fingerprint).toBe(s.certificate?.fingerprint)
    expect(key?.privateKey ?? null).toBeNull()
  })
})
