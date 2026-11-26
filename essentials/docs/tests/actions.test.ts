import { describe, expect, it } from 'vitest'
import { as, client, newDocument, texts, type Listed, type Read, type Saved } from './helpers'

describe('Word documents in the drive', () => {
  it('[S1] creates a document from Markdown that lists and reads back in order', async () => {
    const member = as('member')
    const made = await member.action<Saved & { name: string }>('createDocument', {
      title: 'Projektplan',
      content: '# Ziele\nWir **wachsen** im *Norden*.\n\n- Vertrieb\n- Service',
    })
    expect(made).toMatchObject({ status: 'saved', name: 'Projektplan.docx', version: 1 })

    const listed = await member.action<Listed>('listDocuments', { query: 'projektplan' })
    expect(listed.documents.map((d) => d.id)).toContain(made.file)

    const read = await member.action<Read>('readDocument', { file: made.file })
    expect(read).toMatchObject({ name: 'Projektplan.docx', writable: true, total: 5 })
    expect(texts(read)).toEqual(['Projektplan', 'Ziele', 'Wir wachsen im Norden.', 'Vertrieb', 'Service'])
    expect(read.paragraphs[1]).toMatchObject({ heading: 1 })
    expect(read.paragraphs[3]?.list).toBe('•')
  })

  it('[S2] keeps a document nobody shared out of sight for a colleague', async () => {
    const doc = await newDocument('Vertraulich.')
    const colleague = as('colleague')
    const listed = await colleague.action<Listed>('listDocuments', {})
    expect(listed.documents.map((d) => d.id)).not.toContain(doc.file)
    await expect(colleague.action('readDocument', { file: doc.file })).rejects.toMatchObject({ status: 404 })
  })

  it('[S3] refuses every change by a colleague nobody shared the document with', async () => {
    const doc = await newDocument('Bleibt so.')
    const colleague = as('colleague')
    await expect(colleague.action('replaceInDocument', { file: doc.file, search: 'Bleibt', replace: 'Wird' })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('insertIntoDocument', { file: doc.file, text: 'Neu' })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('renameDocument', { file: doc.file, name: 'Meins' })).rejects.toMatchObject({ status: 404 })
    const read = await client.action<Read>('readDocument', { file: doc.file })
    expect(read.version).toBe(1)
    expect(texts(read)).toContain('Bleibt so.')
  })

  it('[S4] lets the assistant replace text as a tracked change', async () => {
    const doc = await newDocument('Umsatz Q3 steigt.\n\nIm Q3 neue Kunden.')
    const assistant = as('admin', 'agent')
    const changed = await assistant.action<Saved & { replaced: number }>('replaceInDocument', { file: doc.file, search: 'Q3', replace: 'Q4', all: true })
    expect(changed).toMatchObject({ status: 'saved', replaced: 2, version: 2 })

    const accepted = await client.action<Read>('readDocument', { file: doc.file })
    expect(texts(accepted).slice(1)).toEqual(['Umsatz Q4 steigt.', 'Im Q4 neue Kunden.'])
    const original = await client.action<Read>('readDocument', { file: doc.file, original: true })
    expect(texts(original).slice(1)).toEqual(['Umsatz Q3 steigt.', 'Im Q3 neue Kunden.'])
  })

  it('[S5] inserts a heading and a paragraph after the title', async () => {
    const doc = await newDocument('Erster Absatz.')
    const inserted = await client.action<Saved & { inserted: number; first: number }>('insertIntoDocument', {
      file: doc.file,
      text: '## Hintergrund\nWarum wir das tun.',
      after: 1,
      tracked: false,
    })
    expect(inserted).toMatchObject({ status: 'saved', inserted: 2, first: 2 })
    const read = await client.action<Read>('readDocument', { file: doc.file, original: true })
    expect(texts(read).slice(1)).toEqual(['Hintergrund', 'Warum wir das tun.', 'Erster Absatz.'])
    expect(read.paragraphs[1]).toMatchObject({ heading: 2 })
  })

  it('[S6] refuses a change based on an older version', async () => {
    const doc = await newDocument('Preis 100 Euro.')
    const first = await client.action<Read>('readDocument', { file: doc.file })
    expect(first.version).toBe(1)
    await client.action('replaceInDocument', { file: doc.file, search: '100', replace: '120', version: 1 })
    await expect(client.action('replaceInDocument', { file: doc.file, search: 'Preis', replace: 'Kosten', version: 1 })).rejects.toMatchObject({ status: 409 })
    const now = await client.action<Read>('readDocument', { file: doc.file })
    expect(now.version).toBe(2)
  })

  it('[S7] refuses to replace text the document does not contain', async () => {
    const doc = await newDocument('Laufzeit zwölf Monate.')
    await expect(client.action('replaceInDocument', { file: doc.file, search: 'Kündigungsfrist', replace: 'x' })).rejects.toMatchObject({ status: 400 })
    const read = await client.action<Read>('readDocument', { file: doc.file })
    expect(read.version).toBe(1)
  })

  it('[S8] renames a document in the drive', async () => {
    const doc = await newDocument('Angebot.')
    const renamed = await client.action<{ status: string; name: string }>('renameDocument', { file: doc.file, name: 'Angebot Müller' })
    expect(renamed).toMatchObject({ status: 'saved', name: 'Angebot Müller.docx' })
    const read = await client.action<Read>('readDocument', { file: doc.file })
    expect(read).toMatchObject({ name: 'Angebot Müller.docx', writable: true })
    const listed = await client.action<Listed>('listDocuments', { query: 'müller' })
    expect(listed.documents.map((d) => d.name)).toContain('Angebot Müller.docx')
  })

  it('refuses an action that names no document, or two', async () => {
    await expect(client.action('readDocument', {})).rejects.toMatchObject({ status: 400 })
    const doc = await newDocument('Zwei.')
    await expect(client.action('readDocument', { file: doc.file, document: 'another-grant' })).rejects.toMatchObject({ status: 400, code: 'invalid_input' })
  })
})
