import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { fill, info } from '../server/pdf'
import { as, client, newPdf, type Listed, type Read, type Saved } from './helpers'

const rotations = (r: Read) => r.pages.map((p) => p.rotation)

async function form(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595.28, 841.89])
  const f = doc.getForm()
  f.createTextField('name').addToPage(page, { x: 50, y: 700, width: 200, height: 20 })
  f.createCheckBox('agree').addToPage(page, { x: 50, y: 650, width: 15, height: 15 })
  const country = f.createDropdown('country')
  country.addOptions(['Deutschland', 'Österreich', 'Schweiz'])
  country.addToPage(page, { x: 50, y: 600, width: 200, height: 20 })
  return doc.save()
}

describe('PDFs for the assistant', () => {
  it('[S3] writes a PDF from text that lists and reads back', async () => {
    const member = as('member', 'agent')
    const made = await member.action<Saved & { name: string }>('createPdf', {
      title: 'Angebot',
      content: '# Leistungen\n\nBeratung und Umsetzung.\n\nZahlbar in 30 Tagen.',
    })
    expect(made).toMatchObject({ status: 'saved', name: 'Angebot.pdf', version: 1 })

    const listed = await member.action<Listed>('listPdfs', { query: 'angebot' })
    expect(listed.pdfs.find((p) => p.id === made.file)).toMatchObject({ name: 'Angebot.pdf', version: 1 })

    const read = await member.action<Read>('readPdf', { file: made.file })
    expect(read).toMatchObject({ name: 'Angebot.pdf', version: 1, title: 'Angebot', fields: [] })
    expect(read.pages).toEqual([{ number: 1, width: 595, height: 842, rotation: 0 }])
    expect(['ready', 'pending', 'unavailable', 'failed', 'unsupported']).toContain(read.text.status)
  })

  it('[S4] keeps a PDF nobody shared out of sight and unchanged for a colleague', async () => {
    const pdf = await newPdf(2)
    const colleague = as('colleague')
    const listed = await colleague.action<Listed>('listPdfs', {})
    expect(listed.pdfs.map((p) => p.id)).not.toContain(pdf.file)
    await expect(colleague.action('readPdf', { file: pdf.file })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('rotatePages', { file: pdf.file, pages: [1], degrees: 90 })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('removePages', { file: pdf.file, pages: [1] })).rejects.toMatchObject({ status: 404 })
    const own = await newPdf(1, colleague)
    await expect(colleague.action('mergePdfs', { files: [own.file, pdf.file], title: 'Meins' })).rejects.toMatchObject({ status: 404 })
    await expect(client.action('readPdf', { file: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ status: 404 })
    expect((await client.action<Read>('readPdf', { file: pdf.file })).version).toBe(1)
  })

  it('[S5] turns, removes and reorders pages, each as a new version, and refuses an outdated one', async () => {
    const pdf = await newPdf(3)
    const assistant = as('admin', 'agent')
    expect(await assistant.action('rotatePages', { file: pdf.file, pages: [2], degrees: 90, version: 1 })).toMatchObject({ status: 'saved', version: 2 })
    expect(rotations(await client.action<Read>('readPdf', { file: pdf.file }))).toEqual([0, 90, 0])

    expect(await assistant.action('removePages', { file: pdf.file, pages: [1], version: 2 })).toMatchObject({ status: 'saved', version: 3, removed: 1 })
    expect(await assistant.action('movePages', { file: pdf.file, order: [2, 1] })).toMatchObject({ status: 'saved', version: 4 })
    const now = await client.action<Read>('readPdf', { file: pdf.file })
    expect(now.version).toBe(4)
    expect(rotations(now)).toEqual([0, 90])

    await expect(assistant.action('rotatePages', { file: pdf.file, pages: [1], degrees: 180, version: 1 })).rejects.toMatchObject({ status: 409 })
    expect((await client.action<Read>('readPdf', { file: pdf.file })).version).toBe(4)
  })

  it('[S6] refuses changes that would leave a broken PDF', async () => {
    const pdf = await newPdf(2)
    await expect(client.action('rotatePages', { file: pdf.file, pages: [3], degrees: 90 })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('rotatePages', { file: pdf.file, pages: [1], degrees: 45 })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('removePages', { file: pdf.file, pages: [1, 2] })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('movePages', { file: pdf.file, order: [1, 1] })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('extractPages', { file: pdf.file, pages: [0], title: 'Nichts' })).rejects.toMatchObject({ status: 400 })
    expect((await client.action<Read>('readPdf', { file: pdf.file })).version).toBe(1)
  })

  it('[S7] fills a form by field names and refuses values and fields it does not have', async () => {
    const filled = await fill(await form(), { name: 'Jana Nowak', agree: true, country: 'Österreich' })
    expect(filled.filled.sort()).toEqual(['agree', 'country', 'name'])
    const fields = Object.fromEntries((await info(filled.bytes)).fields.map((f) => [f.name, f]))
    expect(fields.name?.value).toBe('Jana Nowak')
    expect(fields.agree?.value).toBe(true)
    expect(fields.country).toMatchObject({ type: 'dropdown', value: 'Österreich', options: ['Deutschland', 'Österreich', 'Schweiz'] })
    await expect(fill(await form(), { country: 'Polen' })).rejects.toThrow(/Polen/)

    const plain = await newPdf(1)
    expect((await client.action<Read>('readPdf', { file: plain.file })).fields).toEqual([])
    await expect(as('admin', 'agent').action('fillForm', { file: plain.file, values: { name: 'Jana' } })).rejects.toMatchObject({ status: 400 })
    expect((await client.action<Read>('readPdf', { file: plain.file })).version).toBe(1)
  })

  it('[S8] makes new PDFs from pages and from several PDFs and leaves the originals as they are', async () => {
    const first = await newPdf(3)
    const second = await newPdf(2)
    const member = as('admin')
    const part = await member.action<Saved & { name: string }>('extractPages', { file: first.file, pages: [3, 1], title: 'Auszug' })
    expect(part).toMatchObject({ status: 'saved', name: 'Auszug.pdf', version: 1 })
    expect((await member.action<Read>('readPdf', { file: part.file })).pages).toHaveLength(2)

    const all = await member.action<Saved & { name: string }>('mergePdfs', { files: [first.file, second.file], title: 'Alles.pdf' })
    expect(all).toMatchObject({ status: 'saved', name: 'Alles.pdf' })
    expect((await member.action<Read>('readPdf', { file: all.file })).pages).toHaveLength(5)

    for (const original of [first, second]) expect((await member.action<Read>('readPdf', { file: original.file })).version).toBe(1)
    await expect(member.action('mergePdfs', { files: [first.file], title: 'Eins' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S9] renames a PDF in place for its owner and refuses it to a colleague nobody shared it with', async () => {
    const member = as('member')
    const mine = await newPdf(1, member)
    expect(await member.action('renamePdf', { file: mine.file, name: 'Vertrag 2027' })).toMatchObject({ status: 'saved', name: 'Vertrag 2027.pdf' })
    const listed = await member.action<Listed>('listPdfs', { query: 'vertrag 2027' })
    expect(listed.pdfs.find((p) => p.id === mine.file)).toMatchObject({ name: 'Vertrag 2027.pdf', folder: null, place: null })
    expect(listed.pdfs.find((p) => p.id === mine.file)?.createdBy).toBeTruthy()

    const other = await newPdf(1)
    await expect(as('colleague').action('renamePdf', { file: other.file, name: 'Meins' })).rejects.toMatchObject({ status: 404 })
    expect((await client.action<Read>('readPdf', { file: other.file })).name).toBe(other.name)
  })
})
