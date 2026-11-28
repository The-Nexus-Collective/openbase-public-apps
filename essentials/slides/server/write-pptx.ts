import { fonts, LAYOUTS, layoutsXml, masterXml, palette, plainLevel, SLIDE_H, SLIDE_W, spTree, themeXml, type DeckBrand, type LayoutKind } from './deck-design'
import { xmlText, zip, type ZipEntry } from './zip'

export type { DeckBrand } from './deck-design'

export const PPTX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

type Point = { text: string; level: number }

/** `layout` is the one a `[tag]` after the heading asked for, if any; `columns` the points of a `[columns]` slide, split at a `---` line. */
export type SlideDraft = { title: string; layout?: Exclude<LayoutKind, 'title'>; points: Point[]; columns?: [Point[], Point[]]; notes?: string }

const TAGS: Record<string, Exclude<LayoutKind, 'title'>> = { section: 'section', content: 'content', columns: 'columns', statement: 'statement', quote: 'quote' }

/**
 * Slides from an outline: `# Title` starts a slide, `- point` (indented by
 * two spaces per level) and plain lines are its points, `> text` its speaker
 * notes. A tag after the heading picks the layout: `[section]`, `[columns]`
 * (a `---` line splits the two columns), `[statement]` (the first point big,
 * the rest under it), `[quote]` (the first point is the quote, the rest who
 * said it). Text before the first heading belongs to the title slide.
 */
export function slidesFromOutline(outline: string): { intro: string[]; slides: SlideDraft[] } {
  const intro: string[] = []
  const slides: SlideDraft[] = []
  const split = new Map<SlideDraft, number>()
  for (const raw of outline.replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) continue
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(raw)
    if (heading) {
      const tagged = /^(.*?)\s*\[([a-z]+)\]\s*$/i.exec(heading[1]!)
      const layout = tagged ? TAGS[tagged[2]!.toLowerCase()] : undefined
      const title = (layout ? tagged![1]! : heading[1]!).trim()
      slides.push({ title: title || heading[1]!.trim(), ...(layout ? { layout } : {}), points: [] })
      continue
    }
    const slide = slides[slides.length - 1]
    if (slide && /^\s*-{3,}\s*$/.test(raw)) {
      if (!split.has(slide)) split.set(slide, slide.points.length)
      continue
    }
    const note = /^\s*>\s?(.*)$/.exec(raw)
    const point = /^(\s*)(?:[-*•]|\d+[.)])\s+(.*)$/.exec(raw)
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
  for (const slide of slides) {
    if (slide.layout !== 'columns') continue
    const at = split.get(slide) ?? halfway(slide.points)
    slide.columns = [slide.points.slice(0, at), slide.points.slice(at)]
  }
  return { intro, slides }
}

/** Where two columns without a `---` divide: after the top-level point closest to the middle. */
function halfway(points: Point[]): number {
  const tops = points.flatMap((p, i) => (p.level === 0 ? [i] : []))
  if (tops.length < 2) return Math.ceil(points.length / 2)
  return tops[Math.ceil(tops.length / 2)]!
}

/** The layout a slide gets: its tag, or a section divider for a heading with nothing under it. */
export function layoutOf(slide: SlideDraft): Exclude<LayoutKind, 'title'> {
  return slide.layout ?? (slide.points.length ? 'content' : 'section')
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const rels = (items: [string, string, string][]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`

/** A slide's placeholder: it inherits place and look from its layout. */
function placeholder(id: number, name: string, ph: string, body: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xmlText(name)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr>` +
    `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`
  )
}

const para = (text: string, level = 0) => `<a:p>${level ? `<a:pPr lvl="${level}"/>` : ''}${text ? `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xmlText(text)}</a:t></a:r>` : ''}<a:endParaRPr lang="en-US" dirty="0"/></a:p>`
const paras = (points: Point[]) => points.map((p) => para(p.text, p.level)).join('')

const slideXml = (shapes: string) => `${XML}<p:sld ${NS}><p:cSld>${spTree(shapes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`

function titleSlide(title: string, subtitle: string[]): string {
  return slideXml(
    placeholder(2, 'Title 1', '<p:ph type="ctrTitle"/>', para(title)) +
      (subtitle.length ? placeholder(3, 'Subtitle 2', '<p:ph type="subTitle" idx="1"/>', subtitle.map((s) => para(s)).join('')) : ''),
  )
}

/** A statement or a quote: the first point at the big level, everything after it as the line under it. */
const leadAndRest = (points: Point[]) => (points.length ? para(points[0]!.text) + points.slice(1).map((p) => para(p.text, 1)).join('') : '')

function bodySlide(slide: SlideDraft): string {
  const title = placeholder(2, 'Title 1', '<p:ph type="title"/>', para(slide.title))
  const kind = layoutOf(slide)
  if (kind === 'columns') {
    const [left, right] = slide.columns ?? [slide.points, []]
    return slideXml(
      title +
        (left.length ? placeholder(3, 'Content 2', '<p:ph sz="half" idx="1"/>', paras(left)) : '') +
        (right.length ? placeholder(4, 'Content 3', '<p:ph sz="half" idx="2"/>', paras(right)) : ''),
    )
  }
  if (!slide.points.length) return slideXml(title)
  if (kind === 'content') return slideXml(title + placeholder(3, 'Content 2', '<p:ph idx="1"/>', paras(slide.points)))
  if (kind === 'section') return slideXml(title + placeholder(3, 'Text 2', '<p:ph type="body" idx="1"/>', slide.points.map((p) => para(p.text, Math.min(1, p.level))).join('')))
  return slideXml(title + placeholder(3, 'Text 2', '<p:ph type="body" idx="1"/>', leadAndRest(slide.points)))
}

const layoutNumber = (kind: LayoutKind) => LAYOUTS.indexOf(kind) + 1

/**
 * A 16:9 presentation in the workspace's look: a title slide, then one slide
 * per outline heading in the layout its tag or content asks for. Colours,
 * fonts and the logo come from `brand`; without one the house style applies.
 * The design sits in the theme and the layouts, so the slides themselves hold
 * only their text and stay editable as any PowerPoint file.
 */
export function writePptx(opts: { title: string; subtitle?: string; outline?: string; created?: Date; brand?: DeckBrand | null }): { bytes: Uint8Array; notes: (string | undefined)[]; layouts: LayoutKind[] } {
  const { intro, slides } = slidesFromOutline(opts.outline ?? '')
  const subtitle = [...(opts.subtitle?.trim() ? [opts.subtitle.trim()] : []), ...intro]
  const bodies = [titleSlide(opts.title, subtitle), ...slides.map(bodySlide)]
  const kinds: LayoutKind[] = ['title', ...slides.map(layoutOf)]
  const created = (opts.created ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const n = bodies.length

  const brand = opts.brand ? { ...opts.brand, logo: opts.brand.logo?.bytes.length ? opts.brand.logo : null } : null
  const p = palette(brand)
  const f = fonts(brand)
  const layouts = layoutsXml(p, f, brand)
  const logoFile = brand?.logo ? `logo.${brand.logo.mediaType === 'image/jpeg' ? 'jpeg' : 'png'}` : null

  const slideEntries: ZipEntry[] = bodies.flatMap((body, i) => [
    { name: `ppt/slides/slide${i + 1}.xml`, data: body },
    { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels([['rId1', 'slideLayout', `../slideLayouts/slideLayout${layoutNumber(kinds[i]!)}.xml`]]) },
  ])
  const layoutEntries: ZipEntry[] = layouts.flatMap((xml, i) => [
    { name: `ppt/slideLayouts/slideLayout${i + 1}.xml`, data: xml },
    {
      name: `ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`,
      data: rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml'], ...(logoFile && xml.includes('rIdLogo') ? [['rIdLogo', 'image', `../media/${logoFile}`] as [string, string, string]] : [])]),
    },
  ])
  const types =
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    (logoFile ? `<Default Extension="${logoFile.split('.')[1]}" ContentType="${brand!.logo!.mediaType}"/>` : '') +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    layouts.map((_, i) => `<Override PartName="/ppt/slideLayouts/slideLayout${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`).join('') +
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
    `<p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="${SLIDE_H}" cy="9144000"/>` +
    `<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>${plainLevel(1800)}</p:defaultTextStyle></p:presentation>`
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
    { name: 'ppt/theme/theme1.xml', data: themeXml(p, f) },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: masterXml() },
    {
      name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: rels([...layouts.map((_, i): [string, string, string] => [`rId${i + 1}`, 'slideLayout', `../slideLayouts/slideLayout${i + 1}.xml`]), [`rId${layouts.length + 1}`, 'theme', '../theme/theme1.xml']]),
    },
    ...layoutEntries,
    ...(logoFile ? [{ name: `ppt/media/${logoFile}`, data: brand!.logo!.bytes }] : []),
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
  return { bytes, notes: [undefined, ...slides.map((s) => s.notes)], layouts: kinds }
}
