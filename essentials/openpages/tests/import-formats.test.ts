import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { confluenceTitle, docxMarkdown, enexNotes, htmlToMarkdown, tsvToCsv, xlsxSheets } from '../server/convert-import'
import { as } from './helpers'

type Entered = { own: string }
type ImportState = { id: string; phase: string; total: number; error: string | null }
type Read = { markdown: string; children: { id: string; title: string }[] }

const employee = as('employee')

const workbook = (sheets: Record<string, string>, shared: string[]) =>
  zipSync({
    'xl/workbook.xml': strToU8(`<workbook><sheets>${Object.keys(sheets).map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${Object.keys(sheets).map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`),
    'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
    ...Object.fromEntries(Object.values(sheets).map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8(`<worksheet><sheetData>${xml}</sheetData></worksheet>`)])),
  })

const ENEX = `<?xml version="1.0"?><en-export><note><title>Shopping &amp; more</title><content><![CDATA[<en-note><div>Milk</div><div><en-todo checked="true"/>Bread</div></en-note>]]></content></note><note><title>Ideas</title><content><![CDATA[<en-note><b>Big</b> one</en-note>]]></content></note></en-export>`

async function imported(title: string, files: Record<string, Uint8Array>) {
  const { own } = await employee.action<Entered>('enter', {})
  const parent = (await employee.action<{ id: string }>('createPage', { parent: own, title })).id
  const zip = zipSync(files)
  const archive = await employee.files.upload(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), { collection: 'imports', field: 'archive', name: 'export.zip' })
  let state = await employee.action<ImportState>('startImport', { parent, archive: archive.id })
  for (let i = 0; i < 30 && state.phase !== 'done' && state.phase !== 'failed'; i++) state = await employee.action<ImportState>('runImport', { import: state.id })
  expect(state).toMatchObject({ phase: 'done', error: null })
  return (await employee.action<Read>('readPage', { page: parent })).children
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
    const home = await employee.action<Read>('readPage', { page: inside.find((c) => c.title === 'Home')!.id })
    expect(home.markdown).toMatch(/See \[\[[a-z0-9-]+\|the guide\]\]\./)
  })

  it('[S271] brings in Evernote notes as pages and an Excel workbook as a database', async () => {
    const inside = await imported('Evernote', {
      'notes.enex': strToU8(ENEX),
      'Prices.xlsx': workbook({ Prices: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>4</v></c></row>' }, ['Name', 'Price', 'Tea']),
    })
    expect(inside.map((c) => c.title).sort()).toEqual(['Ideas', 'Prices', 'Shopping & more'])
    expect((await employee.action<Read>('readPage', { page: inside.find((c) => c.title === 'Ideas')!.id })).markdown).toContain('**Big** one')
  })
})
