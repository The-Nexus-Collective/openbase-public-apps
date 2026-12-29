import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { confluencePage, confluenceParent, confluenceSpaceIndex, confluenceTitle, docxMarkdown, enexNotes, epubMarkdown, htmlToMarkdown, importsAsText, odsSheets, opmlMarkdown, tsvToCsv, xlsxSheets } from '../server/convert-import'
import { markdownOfFile, planArchive, resolve } from '../server/notion'
import { fromMarkdown } from '../shared/blocks/markdown'
import { PART_LIMITS, zipParts } from '../shared/zip-parts'
import { ARCHIVE_LIMITS, entriesOf, inflate } from '../server/archive'

const workbook = (sheets: Record<string, string>, shared: string[]) =>
  zipSync({
    'xl/workbook.xml': strToU8(`<workbook><sheets>${Object.keys(sheets).map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${Object.keys(sheets).map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`),
    'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
    ...Object.fromEntries(Object.values(sheets).map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8(`<worksheet><sheetData>${xml}</sheetData></worksheet>`)])),
  })

const ENEX = `<?xml version="1.0"?><en-export><note><title>Shopping &amp; more</title><content><![CDATA[<en-note><div>Milk</div><div><en-todo checked="true"/>Bread</div></en-note>]]></content></note><note><title>Ideas</title><content><![CDATA[<en-note><b>Big</b> one</en-note>]]></content></note></en-export>`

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
  it('keeps only the content of a Confluence page and turns its macros into blocks', () => {
    const page = `<!DOCTYPE html><html><head><title>Customer Relations : Onboarding</title></head><body><div id="page"><div id="main" class="aui-page-panel"><div id="main-header">
<div id="breadcrumb-section"><ol id="breadcrumbs"><li class="first"><span><a href="index.html">Customer Relations</a></span></li><li><span><a href="Processes_7.html">Processes</a></span></li></ol></div>
<h1 id="title-heading" class="pagetitle"><span id="title-text">Customer Relations : Onboarding</span></h1></div>
<div id="content" class="view"><div class="page-metadata">Created by <span class='author'> Jonas B</span>, last modified on Oct 16, 2026</div>
<div id="main-content" class="wiki-content group">
<div class="confluence-information-macro confluence-information-macro-warning"><span class="aui-icon aui-icon-small aui-iconfont-error confluence-information-macro-icon"></span><div class="confluence-information-macro-body"><p>Check with legal first.</p></div></div>
<p>Owner: <a class="confluence-userlink user-mention" href="https://example.atlassian.net/wiki/people/1">Dariusz S</a> <span class="status-macro aui-lozenge aui-lozenge-success">DONE</span> <img class="emoticon emoticon-tick" src="images/icons/emoticons/check.svg" data-emoji-fallback="✅" alt="(tick)"></p>
<ul class="inline-task-list" data-inline-tasks-content-id="1"><li class="checked" data-inline-task-id="1">Create company</li><li data-inline-task-id="2">Send welcome mail</li></ul>
<p><span class="jira-issue conf-macro output-block"><a href="https://example.atlassian.net/browse/MR-123" class="jira-issue-key"><img class="icon" src="https://example.atlassian.net/issuetype.png" />MR-123</a> - <span class="summary">Onboard ACME</span> <span class="aui-lozenge aui-lozenge-current">In Progress</span></span></p>
<div class="expand-container"><div class="expand-control"><span class="expand-control-icon icon">&nbsp;</span><span class="expand-control-text">More</span></div><div class="expand-content"><p>Hidden text.</p></div></div>
<p><span class="confluence-embedded-file-wrapper"><img class="confluence-embedded-image" src="attachments/7/8.png"></span></p>
<div class="code panel pdl"><div class="codeContent panelContent pdl"><pre class="syntaxhighlighter-pre" data-syntaxhighlighter-params="brush: bash; gutter: false">curl -X POST https://api</pre></div></div>
<p>See <a href="Contract_9.html">Contract</a>.</p>
</div>
<div class="pageSection group"><div class="pageSectionHeader"><h2 id="attachments" class="pageSectionTitle">Attachments:</h2></div><div class="greybox" align="left"><img src="images/icons/bullet_blue.gif" height="8" width="8" alt=""/><a href="attachments/7/8.png">screen.png</a> (image/png)<br/><img src="images/icons/bullet_blue.gif" height="8" width="8" alt=""/><a href="attachments/7/9.pdf">contract.pdf</a> (application/pdf)<br/></div></div>
</div></div>
<div id="footer" role="contentinfo"><section class="footer-body"><p>Document generated by Confluence on Dec 10, 2026 10:00</p><div id="footer-logo"><a href="http://www.atlassian.com/">Atlassian</a></div></section></div></div></body></html>`
    const markdown = markdownOfFile('CR/Onboarding_1.html', strToU8(page), { bytes: 0, input: 0 })
    expect(markdown).toBe(
      [
        '# Onboarding',
        '',
        '*Created by Jonas B, last modified on Oct 16, 2026*',
        '',
        '> ⚠️ Check with legal first.',
        '',
        'Owner: Dariusz S **DONE** ✅',
        '',
        '- [x] Create company',
        '- [ ] Send welcome mail',
        '',
        '[MR-123](https://example.atlassian.net/browse/MR-123) - Onboard ACME **In Progress**',
        '',
        '<details>',
        '<summary>More</summary>',
        '',
        'Hidden text.',
        '',
        '</details>',
        '',
        '![](attachments/7/8.png)',
        '',
        '```bash',
        'curl -X POST https://api',
        '```',
        '',
        'See [Contract](Contract_9.html).',
        '',
        '## Attachments',
        '',
        '- [screen.png](attachments/7/8.png)',
        '- [contract.pdf](attachments/7/9.pdf)',
      ].join('\n'),
    )
  })

  it('reads HTML that is not a Confluence page as before', () => {
    const html = '<html><head><title>Plain</title></head><body><div id="nav"><p>Menu</p></div><p>Body <span class="aui-lozenge">x</span></p></body></html>'
    expect(markdownOfFile('plain.html', strToU8(html), { bytes: 0, input: 0 })).toBe('# Plain\n\nMenu\n\nBody x')
  })
  it('keeps list items, bold paragraphs, emoji and pictures of a real Confluence Cloud export apart', () => {
    const { markdown } = htmlToMarkdown(
      confluencePage(
        `<html><head><title>Workflow : Guide</title></head><body><div id="main-content" class="wiki-content group">` +
          `<p>Here's how it works:</p><ol><li><p>Create a page.</p></li><li><p>Select <strong>Insert</strong></p></li></ol><p><strong>To edit the element:</strong></p>` +
          `<ul><li><p>Add a QA task</p></li></ul>` +
          `<h2><img class="emoticon emoticon-blue-star" data-emoji-shortname=":books:" data-emoji-fallback="\\uD83D\\uDCDA" src="https://example.atlassian.net/1f4da.png" alt="(blue star)" /> Relevant data</h2>` +
          `<p><img class="emoticon" data-emoji-shortname=":plus:" data-emoji-fallback=":plus:" src="https://example.atlassian.net/plus.png" alt="(plus)" /><img class="emoticon" data-emoji-shortname=":minus:" data-emoji-fallback=":minus:" src="https://example.atlassian.net/minus.png" alt="(minus)" /></p>` +
          `<p>The homepage gives a snapshot.</p><span class="confluence-embedded-file-wrapper image-center-wrapper"><img class="confluence-embedded-image image-center" src="attachments/7/8.svg"></span>` +
          `</div></body></html>`,
      )!,
    )
    expect(markdown).toContain("Here's how it works:\n\n1. Create a page.\n2. Select **Insert**")
    expect(markdown).toContain('\n\n**To edit the element:**')
    expect(markdown).toContain('- Add a QA task')
    expect(markdown).toContain('## 📚 Relevant data')
    expect(markdown).toContain('➕➖')
    expect(markdown).toContain('The homepage gives a snapshot.\n\n![](attachments/7/8.svg)')
  })

  it('keeps the attachments of a Confluence export as files, not pages or tables', () => {
    expect(importsAsText('CR/attachments/1142947843/1141669894.xlsx')).toBe(false)
    expect(importsAsText('attachments/7/notes.docx')).toBe(false)
    expect(importsAsText('CR/Kunden_72122379.html')).toBe(true)
    expect(importsAsText('Export/attachments/plan.xlsx')).toBe(true)
  })

  it('knows the space overview of a Confluence export, which is no page of its own', () => {
    const index = '<html><body><div id="main-content" class="pageSection"><table class="confluenceTable"><tr><th class="confluenceTh">Key</th><td class="confluenceTd">WF</td></tr></table></div><div class="pageSection"><div class="pageSectionHeader"><h2 class="pageSectionTitle">Available Pages:</h2></div><ul><li><a href="Home_1.html">Home</a></li></ul></div></body></html>'
    expect(confluenceSpaceIndex(index)).toBe(true)
    expect(confluenceSpaceIndex('<html><body><div id="main-content" class="wiki-content group"><p>x</p></div></body></html>')).toBe(false)
    expect(confluenceSpaceIndex('<html><body><p>plain</p></body></html>')).toBe(false)
  })
  it('keeps the paragraphs and lists of a table cell on their own lines and decodes named letters', () => {
    const { markdown } = htmlToMarkdown(
      '<table><tr><td><p><strong>Data Protection Officer (DPO)</strong></p><p>Datenschutzbeauftragter<br/></p></td>' +
        '<td><p>Name: Dennis L&ouml;ffka</p><p>Address: Stra&szlig;e 22</p><ul><li>one</li><li>two</li></ul></td></tr></table>',
    )
    expect(markdown).toBe('| **Data Protection Officer (DPO)**<br>Datenschutzbeauftragter | Name: Dennis Löffka<br>Address: Straße 22<br>• one<br>• two |\n| --- | --- |')
    const [table] = fromMarkdown(markdown).blocks as { content: { rows: { cells: { content: { text: string }[] }[] }[] } }[]
    expect(table!.content.rows[0]!.cells[1]!.content.map((c) => c.text).join('')).toBe('Name: Dennis Löffka\nAddress: Straße 22\n• one\n• two')
    expect(htmlToMarkdown('<p>&Ouml;l, &eacute;t&eacute;, &frac12;, &bogus;</p>').markdown).toBe('Öl, été, ½, &bogus;')
    expect(htmlToMarkdown('<table><tr><td><strong>Telefax: </strong>040 <a href="https://example.com">Site</a></td></tr></table>').markdown).toBe('| **Telefax:** 040 [Site](https://example.com) |\n| --- |')
    expect(htmlToMarkdown('<p><em>Created by </em>Ann and <s>old</s></p>').markdown).toBe('*Created by* Ann and ~~old~~')
    expect(htmlToMarkdown('<p>schon<strong> sinnvoll</strong> <strong>ist</strong>, <b> </b>gut</p>').markdown).toBe('schon **sinnvoll ist**, gut')
  })
  it('keeps a long table cell whole, with the link at its end', () => {
    const { markdown } = htmlToMarkdown(`<table><tr><td>${'word '.repeat(2_000)}<a href="https://example.com/plan">plan</a></td></tr></table>`)
    expect(markdown).toBe(`| ${'word '.repeat(2_000)}[plan](https://example.com/plan) |\n| --- |`)
  })
  it('keeps the text after a table that ends with an empty cell, and every value in its own column', () => {
    const { markdown } = htmlToMarkdown('<table><tr><th>A</th><th /><th>C</th></tr><tr><td>1</td><td /><td>3</td></tr><tr><td>Sum</td><td>4</td><td class="x" /></tr></table><h2>After</h2><p>Text</p>')
    expect(markdown).toBe('| A |  | C |\n| --- | --- | --- |\n| 1 |  | 3 |\n| Sum | 4 |  |\n\n## After\n\nText')
  })
  it('keeps the rows around a table inside a table, with the inner one in its cell', () => {
    const { markdown } = htmlToMarkdown('<table><tr><td>first</td><td>x</td></tr><tr><td><p>in</p><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td /></tr></table><p>out</p></td><td>y</td></tr><tr><td>last</td><td>z</td></tr></table><p>After</p>')
    expect(markdown).toBe('| first | x |\n| --- | --- |\n| in<br>a · b<br>1 ·<br>out | y |\n| last | z |\n\nAfter')
  })
  it('does not indent the lists after an empty list', () => {
    expect(htmlToMarkdown('<ul /><p>Text</p><ul><li>one</li></ul>').markdown).toBe('Text\n\n- one')
  })
  it('cuts an archive too large for one upload into parts the server reads, and leaves out what is too large to bring in', () => {
    const noise = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7919 + seed * 104729) % 251)
    const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = { 'Space/a.html': strToU8('<p>A</p>'), 'Space/b.html': strToU8('<p>B</p>') }
    for (let i = 0; i < 6; i++) files[`Space/attachments/${i}.png`] = [noise(4_000, i), { level: 0 }]
    files['Space/attachments/video.mp4'] = [noise(9_000, 9), { level: 0 }]
    const result = zipParts(zipSync(files), { partBytes: 10_000, entryBytes: 8_000, entries: 3 })!
    expect(result.left).toEqual(['Space/attachments/video.mp4'])
    expect(result.parts.length).toBeGreaterThan(2)
    const seen = new Map<string, Uint8Array>()
    for (const part of result.parts) {
      expect(part.byteLength).toBeLessThanOrEqual(10_000)
      const listed = entriesOf(part)
      expect(listed.entries.length).toBeLessThanOrEqual(3)
      for (const e of listed.entries) seen.set(e.path, inflate(part, e, { bytes: 0, input: 0 }))
    }
    expect([...seen.keys()].sort()).toEqual(Object.keys(files).filter((f) => !f.endsWith('.mp4')).sort())
    expect(seen.get('Space/attachments/3.png')).toEqual(noise(4_000, 3))
    expect(PART_LIMITS.partBytes).toBeLessThanOrEqual(ARCHIVE_LIMITS.packedBytes)
    expect(PART_LIMITS.entryBytes).toBe(ARCHIVE_LIMITS.entryBytes)
    expect(PART_LIMITS.entries).toBe(ARCHIVE_LIMITS.entries)
    expect(zipParts(strToU8('not a zip'), PART_LIMITS)).toBeNull()
  })
  it('finds a resized Confluence picture without its size query and keeps a picture inside a numbered item in that item', () => {
    expect(resolve('Space/Page_1.html', 'attachments/1/2.png?width=736')).toBe('Space/attachments/1/2.png')
    expect(resolve('Space/Page_1.html', 'Other_2.html?x=1#top')).toBe('Space/Other_2.html')
    const { markdown } = htmlToMarkdown('<ol><li><p>Go</p></li><li><p>Select</p><span><img alt="shot" src="attachments/1/2.png?width=736"></span></li><li><p>Choose</p></li></ol>')
    expect(markdown).toBe('1. Go\n2. Select\n\n   ![shot](attachments/1/2.png?width=736)\n3. Choose')
    const blocks = fromMarkdown(markdown).blocks as { type: string; children?: { type: string }[] }[]
    expect(blocks.map((b) => b.type)).toEqual(['numberedListItem', 'numberedListItem', 'numberedListItem'])
    expect(blocks[1]!.children?.map((c) => c.type)).toEqual(['image'])
  })

  it('nests a list under a numbered item at that item’s text, and puts pictures in a row each on its own line', () => {
    const { markdown } = htmlToMarkdown('<ol><li><p>Open</p><ol><li><p>Search</p><ul><li><p>Tap</p><img alt="a" src="a.png"><img alt="b" src="b.png"></li></ul></li><li><p>Settings</p></li></ol></li><li><p>Done</p></li></ol>')
    expect(markdown).toBe('1. Open\n   1. Search\n      - Tap\n\n        ![a](a.png)\n\n        ![b](b.png)\n   2. Settings\n2. Done')
    type Tree = { type: string; children?: Tree[] }
    const shape = (blocks: Tree[]): unknown[] => blocks.map((b) => (b.children?.length ? { [b.type]: shape(b.children) } : b.type))
    expect(shape(fromMarkdown(markdown).blocks as Tree[])).toEqual([{ numberedListItem: [{ numberedListItem: [{ bulletListItem: ['image', 'image'] }] }, 'numberedListItem'] }, 'numberedListItem'])
  })
})
