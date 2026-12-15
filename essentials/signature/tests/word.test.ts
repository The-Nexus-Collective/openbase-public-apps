import { beforeAll, describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { as, client, people, samplePdf, settle, siteSettings } from './helpers'
import { DOCX } from '../shared/types'
import { docxKeys, fillDocx } from '../shared/word'

type Doc = { id: string; status: string; kind: string; converting?: string | null; wordKeys?: string[] | null; source?: { id: string } | null; file: { id: string; name: string } }
type Template = { id: string; title: string; roles: string[]; values: Array<{ key: string; required: boolean }> }

const colleague = as('colleague')

beforeAll(siteSettings)

/** A minimal Word file whose first placeholder Word split over three runs, as it does after an edit. */
function wordFile(): Blob {
  const body =
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>Dear {{</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>employee.</w:t></w:r><w:r><w:t>lastName}},</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t xml:space="preserve">you start on {{employment.startDate}}.</w:t></w:r></w:p>' +
    '</w:body></w:document>'
  const bytes = zipSync({ '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), 'word/document.xml': strToU8(body) })
  return new Blob([bytes], { type: DOCX })
}

async function wordTemplate(): Promise<string> {
  const word = await client.files.upload(wordFile(), { collection: 'documents', field: 'source', name: 'Contract.docx' })
  const { id } = await client.action<{ id: string }>('createDocument', { word, kind: 'template', title: 'Contract from Word', signers: [{ role: 'Employee' }, { role: 'Company' }] })
  await settle()
  await client.action('updateDocument', { document: id, public: true })
  return id
}

describe('Word templates', () => {
  it('[S39] a template from a Word file asks for its placeholders and gets its PDF from the OS', async () => {
    const id = await wordTemplate()
    const doc = (await client.collection('documents').get(id)) as unknown as Doc
    expect(doc).toMatchObject({ kind: 'template', wordKeys: ['employee.lastName', 'employment.startDate'] })
    expect(doc.converting ?? null).toBeNull()
    expect(doc.file.name).toMatch(/\.pdf$/)
    const { templates } = await colleague.action<{ templates: Template[] }>('listTemplates', {})
    expect(templates.find((t) => t.id === id)?.values).toEqual([
      { key: 'employee.lastName', required: true, label: null },
      { key: 'employment.startDate', required: true, label: null },
    ])
  })

  it('[S39] a Word file chosen from the drive makes a template as an upload does (OPEN-312)', async () => {
    const saved = await client.files.save(wordFile(), { folder: null, name: 'Drive contract.docx' })
    const { id } = await client.action<{ id: string }>('createDocument', { drive: saved.id, kind: 'template', signers: [{ role: 'Employee' }] })
    await settle()
    const doc = (await client.collection('documents').get(id)) as unknown as Doc
    expect(doc).toMatchObject({ kind: 'template', title: 'Drive contract', wordKeys: ['employee.lastName', 'employment.startDate'] })
    expect(doc.source?.id).toBeTruthy()
    expect(doc.source?.id).not.toBe(saved.id)
    expect(doc.converting ?? null).toBeNull()
    expect(doc.file.name).toMatch(/\.pdf$/)
  })

  it('[S40] a request from a Word template fills the text and goes out once its PDF is made', async () => {
    const template = await wordTemplate()
    const sent = await colleague.action<{ id: string; status: string }>('sendFromTemplate', {
      template,
      values: { 'employee.lastName': 'Lovelace & Co', 'employment.startDate': '1 March 2027' },
      signers: [{ role: 'Employee', name: 'Ada', address: 'ada@example.com' }, { role: 'Company', person: people.colleague.id }],
      reference: 'employment-1',
    })
    expect(sent.status).toBe('draft')
    await settle()
    const doc = (await colleague.collection('documents').get(sent.id)) as unknown as Doc
    expect(doc.status).toBe('sent')
    const filled = new Uint8Array(await (await colleague.files.download(doc.source!.id)).arrayBuffer())
    // The text as Word shows it: the runs of each paragraph joined, without the XML around them.
    const text = strFromU8(unzipSync(filled)['word/document.xml']!).replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    expect(text).toContain('Dear Lovelace &amp; Co,')
    expect(text).toContain('you start on 1 March 2027.')
    expect(text).not.toContain('{{')
  })

  it('[S41] a Word template is not sent without every placeholder, and a draft is not sent while its PDF is still being made', async () => {
    const template = await wordTemplate()
    await expect(
      colleague.action('sendFromTemplate', { template, values: { 'employee.lastName': 'Lovelace' }, signers: [{ role: 'Employee', name: 'Ada', address: 'ada@example.com' }, { role: 'Company', person: people.colleague.id }] }),
    ).rejects.toMatchObject({ status: 422 })
    const { id } = await colleague.action<{ id: string }>('createFromTemplate', {
      template,
      values: { 'employee.lastName': 'Lovelace', 'employment.startDate': 'today' },
      signers: [{ name: 'Ada', address: 'ada@example.com' }, { person: people.colleague.id }],
    })
    await expect(colleague.action('sendDocument', { document: id })).rejects.toMatchObject({ status: 409 })
    await settle()
    expect(((await colleague.collection('documents').get(id)) as unknown as Doc).converting ?? null).toBeNull()
  })

  it('[S42] the one upload of the create dialog takes a PDF or a Word file, and a PDF lands in the file field', async () => {
    const pdf = await client.files.upload(new Blob([(await samplePdf()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), { collection: 'documents', field: 'source', name: 'Offer.pdf' })
    const fromPdf = await client.action<{ id: string }>('createDocument', { source: pdf, kind: 'document' })
    const doc = (await client.collection('documents').get(fromPdf.id)) as unknown as Doc
    expect(doc).toMatchObject({ kind: 'document', title: 'Offer' })
    expect(doc.source ?? null).toBeNull()
    expect(doc.file.id).not.toBe(pdf.id)
    expect(doc.file.name).toBe('Offer.pdf')

    const word = await client.files.upload(wordFile(), { collection: 'documents', field: 'source', name: 'Letter.docx' })
    const fromWord = await client.action<{ id: string }>('createDocument', { source: word, kind: 'template', signers: [{ role: 'Employee' }] })
    await settle()
    expect((await client.collection('documents').get(fromWord.id)) as unknown as Doc).toMatchObject({ source: { id: word.id }, wordKeys: ['employee.lastName', 'employment.startDate'] })

    await expect(client.action('createDocument', { source: word, word, kind: 'template' })).rejects.toMatchObject({ status: 422 })
  })

  it('[S43] a gender variant picks the form for a woman, a man or everyone else, and a template asks for the gender without needing it', async () => {
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:p><w:r><w:t>Die {{gen</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>der: Mitarbeiterin | Mitarbeiter | Mitarbeitende}} {{employee.lastName}} und {{gender: sie | er}}.</w:t></w:r></w:p>' +
      '</w:body></w:document>'
    const bytes = zipSync({ 'word/document.xml': strToU8(body) })
    const textOf = (b: Uint8Array) => strFromU8(unzipSync(b)['word/document.xml']!).replace(/<[^>]+>/g, '')
    expect(docxKeys(bytes)).toEqual(['employee.lastName', 'employee.gender'])
    expect(textOf(fillDocx(bytes, { 'employee.lastName': 'Lovelace', 'employee.gender': 'female' }))).toBe('Die Mitarbeiterin Lovelace und sie.')
    expect(textOf(fillDocx(bytes, { 'employee.lastName': 'Lovelace', 'employee.gender': 'male' }))).toBe('Die Mitarbeiter Lovelace und er.')
    expect(textOf(fillDocx(bytes, { 'employee.lastName': 'Lovelace', 'employee.gender': 'diverse' }))).toBe('Die Mitarbeitende Lovelace und sie/er.')
    // A sender who may not read the gender sends none: the form for everyone else, nothing about the person.
    expect(textOf(fillDocx(bytes, { 'employee.lastName': 'Lovelace' }))).toBe('Die Mitarbeitende Lovelace und sie/er.')

    const word = await client.files.upload(new Blob([bytes], { type: DOCX }), { collection: 'documents', field: 'source', name: 'Gender.docx' })
    const { id } = await client.action<{ id: string }>('createDocument', { word, kind: 'template', title: 'Gender', signers: [{ role: 'Employee' }] })
    await settle()
    await client.action('updateDocument', { document: id, public: true })
    const { templates } = await colleague.action<{ templates: Template[] }>('listTemplates', {})
    expect(templates.find((t) => t.id === id)?.values).toEqual([
      { key: 'employee.lastName', required: true, label: null },
      { key: 'employee.gender', required: false, label: null },
    ])
  })

  it('[S45] the preview of a Word template is the filled file turned into a PDF, ready once the OS made it', async () => {
    const template = await wordTemplate()
    const made = await colleague.action<{ preview: string; status: string }>('previewFromTemplate', { template, values: { 'employee.lastName': 'Lovelace' } })
    expect(made.status).toBe('converting')
    await settle()
    const ready = await colleague.action<{ preview: string; status: string; file?: unknown }>('previewFromTemplate', { preview: made.preview })
    expect(ready.status).toBe('ready')
    expect(ready.file).toBeTruthy()
    const kept = (await colleague.collection('previews').get(made.preview)) as unknown as { source: { id: string }; file: { name: string } }
    expect(kept.file.name).toMatch(/\.pdf$/)
    const filled = new Uint8Array(await (await colleague.files.download(kept.source.id)).arrayBuffer())
    expect(strFromU8(unzipSync(filled)['word/document.xml']!).replace(/<[^>]+>/g, '')).toContain('Dear Lovelace,')
  })
})
