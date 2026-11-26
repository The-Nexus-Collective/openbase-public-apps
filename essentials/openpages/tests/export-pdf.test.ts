import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { printDocument, resolvePath } from '../src/exporting'
import type { Exported } from '../server/exporting'
import { as, settle } from './helpers'

type Made = { id: string }
type PdfExport = { id: string; status: 'rendering' | 'done' | 'failed'; file: FileRef | null; error: string | null }

const employee = as('employee')
const colleague = as('colleague')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const FLOW = 'graph TD\n  Depot --> Gate'

describe('the document a PDF is drawn from', () => {
  const exported: Exported = {
    pages: [
      {
        id: 'p1',
        title: 'Handbook',
        path: 'Handbook.md',
        markdown: `# Handbook\n\nSee [Holidays](Handbook/Holidays.md) and [the site](https://example.com).\n\n![Logo](file:logo-1)\n\n[contract.pdf](file:doc-1)\n\n[Vimeo](https://vimeo.com/76979871 "embed")\n\n$$\n\\frac{1}{3}\n$$\n\n\`\`\`mermaid\n${FLOW}\n\`\`\`\n\n<script>alert(1)</script>`,
      },
      { id: 'p2', title: 'Holidays', path: 'Handbook/Holidays.md', markdown: '# Holidays\n\nBack to [Handbook](../Handbook.md).' },
      { id: 'p3', title: 'Requests', path: 'Handbook/Requests.md', markdown: '# Requests' },
    ],
    tables: [{ path: 'Handbook/Requests.csv', csv: 'Title,Status\r\nMore desks,"open, soon"\r\n"<b>x</b>",' }],
    files: [
      { path: 'Handbook/logo.png', file: 'logo-1', name: 'logo.png' },
      { path: 'Handbook/contract.pdf', file: 'doc-1', name: 'contract.pdf' },
    ],
  }

  it('puts every page on pages of its own, with links between them, its pictures, formulas, diagrams and tables', () => {
    const { html, files } = printDocument(exported, new Map([[FLOW, '<svg id="drawn"></svg>']]))
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain('section+section{break-before:page}')
    expect(html.match(/<section id="page-\d">/g)).toEqual(['<section id="page-1">', '<section id="page-2">', '<section id="page-3">'])
    expect(html).toContain('<a href="#page-2">Holidays</a>')
    expect(html).toContain('<a href="#page-1">Handbook</a>')
    expect(html).toContain('<a href="https://example.com">the site</a>')
    expect(html).toContain('<img src="file:logo-1" alt="Logo">')
    expect(html).toContain('contract.pdf')
    expect(html).not.toContain('file:doc-1')
    expect(html).toContain('<a href="https://vimeo.com/76979871">Vimeo</a>')
    expect(html).not.toContain('<iframe')
    expect(html).toContain('<math')
    expect(html).toContain('<figure class="diagram"><svg id="drawn"></svg></figure>')
    expect(html).not.toContain('<script')
    expect(html).toContain('<table class="database"><thead><tr><th>Title</th><th>Status</th></tr></thead><tbody><tr><td>More desks</td><td>open, soon</td></tr><tr><td>&lt;b&gt;x&lt;/b&gt;</td><td></td></tr></tbody></table>')
    expect(files).toEqual(['logo-1'])
  })

  it('finds the exported page a relative link names', () => {
    expect(resolvePath('Handbook/Holidays.md', '../Handbook.md')).toBe('Handbook.md')
    expect(resolvePath('Handbook.md', 'Handbook/Team%20page.md#x')).toBe('Handbook/Team page.md')
    expect(resolvePath('Handbook.md', '%E0%A4%A')).toBeNull()
  })
})

describe('PDF export', () => {
  let own = ''
  beforeAll(async () => {
    own = (await employee.action<{ own: string }>('enter', {})).own
  })

  const create = async (parent: string, title: string) => (await employee.action<Made>('createPage', { parent, title })).id
  const html = (by: ReturnType<typeof as>, body: string) => by.files.upload(new Blob([body], { type: 'text/html' }), { collection: 'pdfExports', field: 'source', name: 'page.html' })

  async function pdfOf(by: ReturnType<typeof as>, page: string, children: boolean) {
    const exported = await by.action<Exported>('exportPages', { page, children, fileIds: true })
    const doc = printDocument(exported)
    const source = await html(by, doc.html)
    return { exported, doc, started: await by.action<PdfExport>('exportPdf', { page, source, files: doc.files, size: 'Letter', scale: 90 }) }
  }

  it('[S151] makes a PDF of a page with its picture and the pages inside it', async () => {
    const [root, picture] = await Promise.all([create(own, 'Price list'), employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'logo.png' })])
    const [inside] = await Promise.all([create(root, 'Shipping'), employee.action('attachAsset', { page: root, file: picture })])
    await Promise.all([employee.action('editPage', { id: inside, body: 'Free from 50 EUR.' }), employee.action('editPage', { id: root, body: `Prices for 2027.\n\n![Logo](file:${picture.id})` })])

    const { exported, doc, started } = await pdfOf(employee, root, true)
    expect(exported.pages.map((p) => p.title)).toEqual(['Price list', 'Shipping'])
    expect(exported.pages[0]!.markdown).toContain(`![Logo](file:${picture.id})`)
    expect(doc.files).toEqual([picture.id])
    expect(doc.html).toContain('Free from 50 EUR.')
    expect(started.status).not.toBe('failed')
  })

  it('[S151] makes the PDF in the background, for the person to download', async () => {
    const root = await create(own, 'Price list')
    const { started } = await pdfOf(employee, root, true)
    expect(started.status).not.toBe('failed')

    await settle()
    const done = await employee.action<PdfExport>('pdfExport', { id: started.id })
    expect(done).toMatchObject({ id: started.id, status: 'done', error: null, file: { name: 'Price list.pdf', contentType: 'application/pdf' } })
    const bytes = new Uint8Array(await (await employee.files.download(done.file!.id)).arrayBuffer())
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-')
    expect(new TextDecoder().decode(bytes)).toContain('/MediaBox [0 0 612 792]')
  })

  it('[S152] refuses someone else\'s export, a page the person may not read, and files that are not ids', async () => {
    const [page, source] = await Promise.all([create(own, 'Price list'), html(employee, '<p>x</p>')])
    const [{ started }] = await Promise.all([
      pdfOf(employee, page, false),
      expect(pdfOf(colleague, page, false)).rejects.toMatchObject({ status: 404 }),
      expect(employee.action('exportPdf', { page, source, files: ['../etc'], size: 'A4', scale: 100 })).rejects.toMatchObject({ status: 400 }),
      expect(employee.action('exportPdf', { page, source, files: [], size: 'A5', scale: 100 })).rejects.toMatchObject({ status: 400 }),
      expect(employee.action('exportPdf', { page, source, files: [], size: 'A4', scale: 5 })).rejects.toMatchObject({ status: 400 }),
    ])
    await expect(colleague.action('pdfExport', { id: started.id })).rejects.toMatchObject({ status: 404 })
  })
})
