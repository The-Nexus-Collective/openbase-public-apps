import { xmlText, zip, type ZipEntry } from './zip'

export const PPTX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

export type SlideDraft = { title: string; subtitle?: string; points: { text: string; level: number }[]; notes?: string }

/**
 * Slides from an outline: `# Title` starts a slide, `- point` (indented by
 * two spaces per level) and plain lines are its points, `> text` its speaker
 * notes. Text before the first heading belongs to the title slide.
 */
export function slidesFromOutline(outline: string): { intro: string[]; slides: SlideDraft[] } {
  const intro: string[] = []
  const slides: SlideDraft[] = []
  for (const raw of outline.replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) continue
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(raw)
    if (heading) {
      slides.push({ title: heading[1]!.trim(), points: [] })
      continue
    }
    const note = /^\s*>\s?(.*)$/.exec(raw)
    const point = /^(\s*)(?:[-*•]|\d+[.)])\s+(.*)$/.exec(raw)
    const slide = slides[slides.length - 1]
    if (!slide) {
      intro.push((note?.[1] ?? point?.[2] ?? raw).trim())
    } else if (note) {
      slide.notes = slide.notes ? `${slide.notes}\n${note[1]!.trim()}` : note[1]!.trim()
    } else if (point) {
      slide.points.push({ text: point[2]!.trim(), level: Math.min(4, Math.floor(point[1]!.replace(/\t/g, '  ').length / 2)) })
    } else {
      slide.points.push({ text: raw.trim(), level: 0 })
    }
  }
  return { intro, slides }
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const W = 12192000
const H = 6858000

const rels = (items: [string, string, string][]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`

const xfrm = (x: number, y: number, cx: number, cy: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`

/** A placeholder shape; `at` places it (masters and layouts), otherwise it inherits its place. */
function placeholder(id: number, name: string, ph: string, body: string, at?: [number, number, number, number]): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xmlText(name)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${at ? xfrm(...at) : ''}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`
  )
}

const para = (text: string, level = 0) => `<a:p>${level ? `<a:pPr lvl="${level}"/>` : ''}${text ? `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xmlText(text)}</a:t></a:r>` : ''}<a:endParaRPr lang="en-US" dirty="0"/></a:p>`
const EMPTY = '<a:p><a:endParaRPr lang="en-US"/></a:p>'

const spTree = (shapes: string) =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`

const level = (n: number, size: number, bullet: boolean) =>
  `<a:lvl${n}pPr marL="${bullet ? 228600 + (n - 1) * 457200 : 0}" indent="${bullet ? -228600 : 0}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">` +
  `<a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="${bullet ? 1000 : 0}"/></a:spcBef>` +
  (bullet ? '<a:buFont typeface="Arial" panose="020B0604020202020204" pitchFamily="34" charset="0"/><a:buChar char="•"/>' : '<a:buNone/>') +
  `<a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`

const THEME =
  `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="OpenBase.one"><a:themeElements>` +
  '<a:clrScheme name="OpenBase.one"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
  '<a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="F97316"/></a:accent2>' +
  '<a:accent3><a:srgbClr val="16A34A"/></a:accent3><a:accent4><a:srgbClr val="9333EA"/></a:accent4><a:accent5><a:srgbClr val="0891B2"/></a:accent5><a:accent6><a:srgbClr val="DC2626"/></a:accent6>' +
  '<a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>' +
  '<a:fontScheme name="OpenBase.one"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
  '<a:fmtScheme name="OpenBase.one"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
  '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
  '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
  '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
  '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'

const TITLE_AT: [number, number, number, number] = [838200, 365125, 10515600, 1325563]
const BODY_AT: [number, number, number, number] = [838200, 1825625, 10515600, 4351338]

const MASTER =
  `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>` +
  spTree(placeholder(2, 'Title Placeholder 1', '<p:ph type="title"/>', EMPTY, TITLE_AT) + placeholder(3, 'Text Placeholder 2', '<p:ph type="body" idx="1"/>', EMPTY, BODY_AT)) +
  '</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
  '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst>' +
  '<p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>' +
  '<a:defRPr sz="4000" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>' +
  `<p:bodyStyle>${level(1, 2600, true)}${level(2, 2200, true)}${level(3, 2000, true)}${level(4, 1800, true)}${level(5, 1800, true)}</p:bodyStyle>` +
  `<p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>${level(1, 1800, false)}</p:otherStyle></p:txStyles></p:sldMaster>`

const LAYOUT_TITLE =
  `${XML}<p:sldLayout ${NS} type="title" preserve="1"><p:cSld name="Title Slide">` +
  spTree(
    placeholder(2, 'Title 1', '<p:ph type="ctrTitle"/>', EMPTY, [1524000, 1122363, 9144000, 2387600]).replace('<a:bodyPr/>', '<a:bodyPr anchor="b"/>').replace('<a:lstStyle/>', '<a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="6000"/></a:lvl1pPr></a:lstStyle>') +
      placeholder(3, 'Subtitle 2', '<p:ph type="subTitle" idx="1"/>', EMPTY, [1524000, 3602038, 9144000, 1655762]).replace(
        '<a:lstStyle/>',
        '<a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="2400"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle>',
      ),
  ) +
  '</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'

const LAYOUT_CONTENT =
  `${XML}<p:sldLayout ${NS} type="obj" preserve="1"><p:cSld name="Title and Content">` +
  spTree(placeholder(2, 'Title 1', '<p:ph type="title"/>', EMPTY) + placeholder(3, 'Content Placeholder 2', '<p:ph idx="1"/>', EMPTY)) +
  '</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'

function titleSlide(title: string, subtitle: string[]): string {
  return (
    `${XML}<p:sld ${NS}><p:cSld>` +
    spTree(
      placeholder(2, 'Title 1', '<p:ph type="ctrTitle"/>', para(title)) +
        (subtitle.length ? placeholder(3, 'Subtitle 2', '<p:ph type="subTitle" idx="1"/>', subtitle.map((s) => para(s)).join('')) : ''),
    ) +
    '</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
  )
}

function contentSlide(slide: SlideDraft): string {
  return (
    `${XML}<p:sld ${NS}><p:cSld>` +
    spTree(
      placeholder(2, 'Title 1', '<p:ph type="title"/>', para(slide.title)) +
        (slide.points.length ? placeholder(3, 'Content Placeholder 2', '<p:ph idx="1"/>', slide.points.map((p) => para(p.text, p.level)).join('')) : ''),
    ) +
    '</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
  )
}

/** A 16:9 presentation: a title slide, then one title-and-content slide per outline heading. */
export function writePptx(opts: { title: string; subtitle?: string; outline?: string; created?: Date }): { bytes: Uint8Array; notes: (string | undefined)[] } {
  const { intro, slides } = slidesFromOutline(opts.outline ?? '')
  const subtitle = [...(opts.subtitle?.trim() ? [opts.subtitle.trim()] : []), ...intro]
  const bodies = [titleSlide(opts.title, subtitle), ...slides.map(contentSlide)]
  const created = (opts.created ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const n = bodies.length
  const slideEntries: ZipEntry[] = bodies.flatMap((body, i) => [
    { name: `ppt/slides/slide${i + 1}.xml`, data: body },
    { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels([['rId1', 'slideLayout', `../slideLayouts/slideLayout${i === 0 ? 1 : 2}.xml`]]) },
  ])
  const types =
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>' +
    '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>' +
    '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>' +
    Array.from({ length: n }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'
  const presentation =
    `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
    `<p:sldIdLst>${Array.from({ length: n }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join('')}</p:sldIdLst>` +
    `<p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="${H}" cy="9144000"/>` +
    `<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>${level(1, 1800, false)}</p:defaultTextStyle></p:presentation>`
  const bytes = zip([
    { name: '[Content_Types].xml', data: types },
    {
      name: '_rels/.rels',
      data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    },
    { name: 'ppt/presentation.xml', data: presentation },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: rels([
        ['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'],
        ['rId2', 'theme', 'theme/theme1.xml'],
        ['rId3', 'presProps', 'presProps.xml'],
        ['rId4', 'viewProps', 'viewProps.xml'],
        ['rId5', 'tableStyles', 'tableStyles.xml'],
        ...Array.from({ length: n }, (_, i): [string, string, string] => [`rId${10 + i}`, 'slide', `slides/slide${i + 1}.xml`]),
      ]),
    },
    { name: 'ppt/presProps.xml', data: `${XML}<p:presentationPr ${NS}/>` },
    { name: 'ppt/viewProps.xml', data: `${XML}<p:viewPr ${NS}><p:normalViewPr/><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>` },
    { name: 'ppt/tableStyles.xml', data: `${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>` },
    { name: 'ppt/theme/theme1.xml', data: THEME },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: MASTER },
    {
      name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: rels([
        ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
        ['rId2', 'slideLayout', '../slideLayouts/slideLayout2.xml'],
        ['rId3', 'theme', '../theme/theme1.xml'],
      ]),
    },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: LAYOUT_TITLE },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    { name: 'ppt/slideLayouts/slideLayout2.xml', data: LAYOUT_CONTENT },
    { name: 'ppt/slideLayouts/_rels/slideLayout2.xml.rels', data: rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    ...slideEntries,
    {
      name: 'docProps/core.xml',
      data: `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(opts.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${created}</dcterms:modified></cp:coreProperties>`,
    },
    {
      name: 'docProps/app.xml',
      data: `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>OpenBase.one Slides</Application><Slides>${n}</Slides></Properties>`,
    },
  ])
  return { bytes, notes: [undefined, ...slides.map((s) => s.notes)] }
}
