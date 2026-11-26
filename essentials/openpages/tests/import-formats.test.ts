import { beforeAll, describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { confluenceParent, confluenceTitle, docxMarkdown, enexNotes, epubMarkdown, htmlToMarkdown, odsSheets, opmlMarkdown, tsvToCsv, xlsxSheets } from '../server/convert-import'
import { planArchive } from '../server/notion'
import { as } from './helpers'

type Entered = { own: string }
type ImportState = { id: string; phase: string; total: number; error: string | null }

const employee = as('employee')

const workbook = (sheets: Record<string, string>, shared: string[]) =>
  zipSync({
    'xl/workbook.xml': strToU8(`<workbook><sheets>${Object.keys(sheets).map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${Object.keys(sheets).map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`),
    'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
    ...Object.fromEntries(Object.values(sheets).map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8(`<worksheet><sheetData>${xml}</sheetData></worksheet>`)])),
  })

const ENEX = `<?xml version="1.0"?><en-export><note><title>Shopping &amp; more</title><content><![CDATA[<en-note><div>Milk</div><div><en-todo checked="true"/>Bread</div></en-note>]]></content></note><note><title>Ideas</title><content><![CDATA[<en-note><b>Big</b> one</en-note>]]></content></note></en-export>`

let own = ''
beforeAll(async () => {
  own = (await employee.action<Entered>('enter', {})).own
})

async function imported(title: string, files: Record<string, Uint8Array>) {
  const zip = zipSync(files)
  const [{ id: parent }, archive] = await Promise.all([
    employee.action<{ id: string }>('createPage', { parent: own, title }),
    employee.files.upload(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), { collection: 'imports', field: 'archive', name: 'export.zip' }),
  ])
  let state = await employee.action<ImportState>('startImport', { parent, archive: archive.id })
  for (let i = 0; i < 30 && state.phase !== 'done' && state.phase !== 'failed'; i++) state = await employee.action<ImportState>('runImport', { import: state.id })
  expect(state).toMatchObject({ phase: 'done', error: null })
  const children = await employee.collection('pages').list({ where: { parent, status: 'active' } })
  return children.map((c) => ({ title: String(c.title), kind: c.kind, body: String(c.body ?? '') }))
}

describe('bringing in other formats', () => {
  it('turns HTML into Markdown without running or keeping anything active', () => {
    const { title, markdown } = htmlToMarkdown(`<html><head><title>Space : Release Notes</title><script>alert(1)</script><style>p{}</style></head><body><h1>Release</h1><p>Hello <b>world</b> &amp; <a href="javascript:alert(1)">bad</a> <a href="Other_12.html">other</a></p><ul><li>One</li><li>Two<ol><li>Deep</li></ol></li></ul><img src="data:image/png;base64,xx" alt="x"><img src="att/1.png" alt="Logo"><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table><pre>let a = 1 &lt; 2</pre><!-- gone --></body></html>`)
    expect(confluenceTitle(title!)).toBe('Release Notes')
    expect(markdown).toContain('# Release')
    expect(markdown).toContain('Hello **world** & bad [other](Other_12.html)')
    expect(markdown).toContain('- One\n- Two\n  1. Deep')
    expect(markdown).toContain('![Logo](att/1.png)')
    expect(markdown).toContain('| A | B |\n| --- | --- |\n| 1 | x\\|y |')
    expect(markdown).toContain('```\nlet a = 1 < 2\n```')
    expect(markdown).not.toMatch(/alert|gone|data:|p\{\}/)
  })

  it('reads the notes of an Evernote export, the sheets of a workbook, a Word document and tab separated text', () => {
    expect(enexNotes(ENEX)).toEqual([
      { title: 'Shopping & more', html: '<en-note><div>Milk</div><div><en-todo checked="true"/>Bread</div></en-note>' },
      { title: 'Ideas', html: '<en-note><b>Big</b> one</en-note>' },
    ])
    expect(htmlToMarkdown(enexNotes(ENEX)[0]!.html).markdown).toBe('Milk\n\n- [x] Bread')
    const book = workbook({ Prices: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Tea</t></is></c><c r="B2"><v>4.5</v></c><c r="C2" t="b"><v>1</v></c></row>' }, ['Name', 'Hot'])
    expect(xlsxSheets(book, { bytes: 0, input: 0 })).toEqual([{ name: 'Prices', rows: [['Name', '', 'Hot'], ['Tea', '4.5', 'Yes']] }])
    const docx = zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Plan</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Ship </w:t></w:r><w:r><w:t>it</w:t></w:r></w:p></w:body></w:document>') })
    expect(docxMarkdown(docx, { bytes: 0, input: 0 })).toBe('# Plan\n\nShip it')
    expect(tsvToCsv('a\tb\n1\t"x"\n')).toBe('a,b\n1,"""x"""')
  })

  it('[S271] brings in HTML pages, such as a Confluence export, with their links to each other', async () => {
    const inside = await imported('Confluence', {
      'Space/Home_1.html': strToU8('<html><head><title>Team : Home</title></head><body><p>See <a href="Guide_2.html">the guide</a>.</p></body></html>'),
      'Space/Guide_2.html': strToU8('<html><head><title>Team : Guide</title></head><body><h2>Steps</h2><p>Do it.</p></body></html>'),
    })
    expect(inside.map((c) => c.title).sort()).toEqual(['Guide', 'Home'])
    expect(inside.find((c) => c.title === 'Home')!.body).toMatch(/See \[\[[a-z0-9-]+\|the guide\]\]\./)
  })

  it('[S271] brings in Evernote notes as pages', async () => {
    const inside = await imported('Evernote', { 'notes.enex': strToU8(ENEX) })
    expect(inside.map((c) => c.title).sort()).toEqual(['Ideas', 'Shopping & more'])
    expect(inside.find((c) => c.title === 'Ideas')!.body).toContain('**Big** one')
  })

  it('[S271] brings in an Excel workbook as a database', async () => {
    const inside = await imported('Excel', {
      'Prices.xlsx': workbook({ Prices: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>4</v></c></row>' }, ['Name', 'Price', 'Tea']),
    })
    expect(inside).toEqual([expect.objectContaining({ title: 'Prices', kind: 'database' })])
  })

  it('reads an OpenDocument sheet with repeated cells and rows, without counting the empty rows at the end', () => {
    const sheet = `<table:table table:name="Stock"><table:table-row><table:table-cell office:value-type="string"><text:p>Item</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2"/><table:table-cell><text:p>In<text:s/>stock</text:p></table:table-cell></table:table-row><table:table-row table:number-rows-repeated="2"><table:table-cell><text:p>Bolt &amp; nut</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2"/><table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>TRUE</text:p></table:table-cell></table:table-row><table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="1024"/></table:table-row></table:table>`
    const ods = zipSync({ 'content.xml': strToU8(`<office:document-content><office:body><office:spreadsheet>${sheet}</office:spreadsheet></office:body></office:document-content>`) })
    expect(odsSheets(ods, { bytes: 0, input: 0 })).toEqual([{ name: 'Stock', rows: [['Item', '', '', 'In stock'], ['Bolt & nut', '', '', 'Yes'], ['Bolt & nut', '', '', 'Yes']] }])
    const tall = `<table:table table:name="T"><table:table-row table:number-rows-repeated="600"><table:table-cell><text:p>x</text:p></table:table-cell></table:table-row></table:table>`
    expect(() => odsSheets(zipSync({ 'content.xml': strToU8(tall) }), { bytes: 0, input: 0 })).toThrow(/more than/)
  })

  it('turns an OPML outline, such as a WorkFlowy export, into a nested list with notes and done items', () => {
    const opml = `<?xml version="1.0"?><opml version="2.0"><head><title>Plans</title></head><body><outline text="Trip"><outline text="Book &lt;b&gt;train&lt;/b&gt;" _complete="true"/><outline text="Pack" _note="Light"><outline text="Boots"/></outline></outline><outline text="Garden"/></body></opml>`
    expect(opmlMarkdown(opml)).toEqual({ title: 'Plans', markdown: '- Trip\n  - [x] Book **train**\n  - Pack\n    - *Light*\n    - Boots\n- Garden' })
  })

  it('reads the chapters of an EPUB book in reading order', () => {
    const epub = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>'),
      'OEBPS/book.opf': strToU8('<package><metadata><dc:title>Tram Lines</dc:title></metadata><manifest><item id="a" href="text/one.xhtml"/><item id="b" href="text/two.xhtml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>'),
      'OEBPS/text/one.xhtml': strToU8('<html><body><h1>Two</h1><p>Later <script>x()</script>text.</p></body></html>'),
      'OEBPS/text/two.xhtml': strToU8('<html><body><h1>One</h1><p>First text.</p></body></html>'),
    })
    expect(epubMarkdown(epub, { bytes: 0, input: 0 })).toEqual({ title: 'Tram Lines', markdown: '# One\n\nFirst text.\n\n# Two\n\nLater text.' })
  })

  it('puts the pages of a Confluence export into its page tree from their breadcrumbs', async () => {
    const crumbs = (...links: string[]) => `<div id="breadcrumb-section"><ol id="breadcrumbs">${links.map((l) => `<li><a href="${l}">x</a></li>`).join('')}</ol></div>`
    expect(confluenceParent(`<html><body>${crumbs('index.html', 'Parent_1.html')}<p>x</p></body></html>`)).toBe('Parent_1.html')
    expect(confluenceParent('<html><body><p>No crumbs</p></body></html>')).toBeNull()
    const texts = new Map([
      ['T/Guide_2.html', '# Guide'],
      ['T/Steps_3.html', '# Steps'],
      ['T/index.html', '# Team'],
    ])
    const plan = await planArchive(texts, undefined, new Map([['T/Guide_2.html', 'T/index.html'], ['T/Steps_3.html', 'T/Guide_2.html'], ['T/index.html', 'T/Steps_3.html']]))
    const byTitle = new Map(plan.items.map((i) => [i.title, i]))
    expect(byTitle.get('Steps')!.parent).toBe(byTitle.get('Guide')!.key)
    expect(byTitle.get('Guide')!.parent).toBe(byTitle.get('Team')!.key)
    expect(byTitle.get('Team')!.parent).toBeNull()
  })

  it('[S271] brings in an OpenDocument sheet as a database', async () => {
    const inside = await imported('OpenDocument', {
      'Stock.ods': zipSync({ 'content.xml': strToU8('<table:table table:name="Stock"><table:table-row><table:table-cell><text:p>Item</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>Bolt</text:p></table:table-cell></table:table-row></table:table>') }),
    })
    expect(inside).toEqual([expect.objectContaining({ title: 'Stock', kind: 'database' })])
  })

  it('[S271] brings in an EPUB book and an OPML outline as pages', async () => {
    const inside = await imported('More formats', {
      'book.epub': zipSync({
        'META-INF/container.xml': strToU8('<container><rootfile full-path="book.opf"/></container>'),
        'book.opf': strToU8('<package><dc:title>Tram Lines</dc:title><manifest><item id="a" href="one.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>'),
        'one.xhtml': strToU8('<html><body><p>First text.</p></body></html>'),
      }),
      'plans.opml': strToU8('<opml><head><title>Plans</title></head><body><outline text="Trip"/></body></opml>'),
    })
    expect(inside.map((c) => c.title).sort()).toEqual(['Plans', 'Tram Lines'])
    expect(inside.find((c) => c.title === 'Tram Lines')!.body).toContain('First text.')
  })
})
