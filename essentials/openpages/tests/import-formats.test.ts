import { beforeAll, describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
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
  it('[S271] brings in HTML pages, such as a Confluence export, with their links to each other', async () => {
    const inside = await imported('Other formats: Confluence', {
      'Space/Home_1.html': strToU8('<html><head><title>Team : Home</title></head><body><p>See <a href="Guide_2.html">the guide</a>.</p></body></html>'),
      'Space/Guide_2.html': strToU8('<html><head><title>Team : Guide</title></head><body><h2>Steps</h2><p>Do it.</p></body></html>'),
      'Space/index.html': strToU8('<html><head><title>Team</title></head><body><div id="main-content" class="pageSection"><table><tr><th>Key</th><td>TEAM</td></tr></table></div><ul><li><a href="Home_1.html">Home</a></li></ul></body></html>'),
    })
    expect(inside.map((c) => c.title).sort()).toEqual(['Guide', 'Home'])
    expect(inside.find((c) => c.title === 'Home')!.body).toMatch(/See \[\[[a-z0-9-]+\|the guide\]\]\./)
  })

  it('[S271] brings in Evernote notes as pages', async () => {
    const inside = await imported('Other formats: Evernote', { 'notes.enex': strToU8(ENEX) })
    expect(inside.map((c) => c.title).sort()).toEqual(['Ideas', 'Shopping & more'])
    expect(inside.find((c) => c.title === 'Ideas')!.body).toContain('**Big** one')
  })

  it('[S271] brings in an Excel workbook as a database', async () => {
    const excel = await imported('Other formats: Excel', {
      'Prices.xlsx': workbook({ Prices: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>4</v></c></row>' }, ['Name', 'Price', 'Tea']),
    })
    expect(excel.map((c) => [c.title, c.kind])).toEqual([['Prices', 'database']])
  })

  it('[S271] brings in an OpenDocument sheet as a database', async () => {
    const ods = await imported('Other formats: OpenDocument', {
      'Stock.ods': zipSync({ 'content.xml': strToU8('<table:table table:name="Stock"><table:table-row><table:table-cell><text:p>Item</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>Bolt</text:p></table:table-cell></table:table-row></table:table>') }),
    })
    expect(ods.map((c) => [c.title, c.kind])).toEqual([['Stock', 'database']])
  })

  it('[S271] brings in an EPUB book and an OPML outline as pages', async () => {
    const inside = await imported('Other formats: book and outline', {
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
