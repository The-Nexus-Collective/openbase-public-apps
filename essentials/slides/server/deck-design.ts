import { xmlText } from './zip'

/** The workspace brand as a deck uses it; every part is optional and falls back to the house style. */
export type DeckBrand = {
  colors?: { primary?: string; secondary?: string; accent?: string; text?: string } | null
  fonts?: { heading?: string; body?: string } | null
  logo?: { bytes: Uint8Array; mediaType: 'image/png' | 'image/jpeg'; width: number; height: number } | null
}

export type LayoutKind = 'title' | 'section' | 'content' | 'columns' | 'statement' | 'quote'

/** Slide layout files in this order; a slide's layout is `slideLayout<index + 1>.xml`. */
export const LAYOUTS: readonly LayoutKind[] = ['title', 'section', 'content', 'columns', 'statement', 'quote']

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
export const SLIDE_W = 12192000
export const SLIDE_H = 6858000
const MARGIN = 685800
const INNER = SLIDE_W - 2 * MARGIN

const HOUSE = { primary: '1F3A5F', secondary: '3E7CB1', accent: 'E8A33D', text: '1C2430' }
const HOUSE_FONTS = { heading: 'Calibri', body: 'Calibri' }

type Rgb = [number, number, number]

function hex(value: string | undefined): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value?.trim() ?? '')
  if (!m) return null
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
  return h.toUpperCase()
}

const rgb = (h: string): Rgb => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
const toHex = (c: Rgb) => c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('').toUpperCase()

function luminance(h: string): number {
  const [r, g, b] = rgb(h).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** `a` moved towards `b` by `t` (0 = a, 1 = b). */
const mix = (a: string, b: string, t: number) => toHex(rgb(a).map((v, i) => v + (rgb(b)[i]! - v) * t) as Rgb)

const distinct = (a: string, b: string) => rgb(a).reduce((sum, v, i) => sum + Math.abs(v - rgb(b)[i]!), 0) > 60

/**
 * The deck's colours. Slides stay on white for legibility; brand colours
 * that would not read on white (or that a crawl got wrong, such as a white
 * "primary") fall back to the next usable one, then to the house style.
 */
export function palette(brand?: DeckBrand | null) {
  const c = brand?.colors ?? {}
  const text = [hex(c.text)].find((h) => h && contrast(h, 'FFFFFF') >= 7) ?? HOUSE.text
  const usable = (h: string | null): h is string => !!h && contrast(h, 'FFFFFF') >= 2.2
  const primary = [hex(c.primary), hex(c.secondary), hex(c.accent)].find(usable) ?? HOUSE.primary
  const accent = [hex(c.accent), hex(c.secondary)].find((h): h is string => !!h && distinct(h, primary) && contrast(h, 'FFFFFF') >= 1.6) ?? (distinct(HOUSE.accent, primary) ? HOUSE.accent : HOUSE.secondary)
  const secondary = [hex(c.secondary)].find((h): h is string => usable(h) && distinct(h, primary)) ?? mix(primary, 'FFFFFF', 0.35)
  const heading = contrast(primary, 'FFFFFF') >= 3 ? primary : text
  const onPrimary = contrast('FFFFFF', primary) >= 3 ? 'FFFFFF' : text
  return {
    text,
    primary,
    secondary,
    accent,
    heading,
    onPrimary,
    accentOnPrimary: contrast(accent, primary) >= 1.8 ? accent : onPrimary,
    tint: mix(primary, 'FFFFFF', 0.93),
    muted: mix(text, 'FFFFFF', 0.42),
  }
}

export type Palette = ReturnType<typeof palette>

const fontName = (name: string | undefined, fallback: string) => {
  const clean = (name ?? '').replace(/["']/g, '').split(',')[0]!.trim()
  return clean && clean.length <= 60 ? clean : fallback
}

export function fonts(brand?: DeckBrand | null) {
  return { heading: fontName(brand?.fonts?.heading, HOUSE_FONTS.heading), body: fontName(brand?.fonts?.body ?? brand?.fonts?.heading, HOUSE_FONTS.body) }
}

const srgb = (h: string) => `<a:srgbClr val="${h}"/>`
const fill = (h: string) => `<a:solidFill>${srgb(h)}</a:solidFill>`

export function themeXml(p: Palette, f: { heading: string; body: string }): string {
  const slot = (name: string, h: string) => `<a:${name}>${srgb(h)}</a:${name}>`
  return (
    `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="OpenBase.one"><a:themeElements>` +
    `<a:clrScheme name="Brand">${slot('dk1', p.text)}${slot('lt1', 'FFFFFF')}${slot('dk2', p.heading)}${slot('lt2', p.tint)}` +
    `${slot('accent1', p.primary)}${slot('accent2', p.accent)}${slot('accent3', p.secondary)}${slot('accent4', p.muted)}` +
    `${slot('accent5', mix(p.primary, 'FFFFFF', 0.55))}${slot('accent6', mix(p.accent, p.text, 0.35))}${slot('hlink', p.primary)}${slot('folHlink', p.secondary)}</a:clrScheme>` +
    `<a:fontScheme name="Brand"><a:majorFont><a:latin typeface="${xmlText(f.heading)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="${xmlText(f.body)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
    '<a:fmtScheme name="OpenBase.one"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
    '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
    '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'
  )
}

const xfrm = (x: number, y: number, cx: number, cy: number) => `<a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm>`

export const spTree = (shapes: string) =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`

const EMPTY = '<a:p><a:endParaRPr lang="en-US"/></a:p>'

/** A placeholder of a master or layout: where it sits, how its text is anchored, and its own text levels. */
function ph(id: number, name: string, tag: string, at: [number, number, number, number], body: { anchor?: 't' | 'ctr' | 'b'; levels?: string } = {}): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${tag}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${xfrm(...at)}</p:spPr><p:txBody><a:bodyPr${body.anchor ? ` anchor="${body.anchor}"` : ''}><a:normAutofit/></a:bodyPr><a:lstStyle>${body.levels ?? ''}</a:lstStyle>${EMPTY}</p:txBody></p:sp>`
  )
}

/** A text level of a layout's placeholder; `bullet` false drops the master's bullet and indent. */
function lvl(n: number, o: { size: number; color?: string; bold?: boolean; italic?: boolean; caps?: boolean; align?: 'l' | 'ctr'; bullet?: boolean; before?: number }): string {
  const indent = o.bullet === false ? ' marL="0" indent="0"' : ''
  return (
    `<a:lvl${n}pPr${indent}${o.align ? ` algn="${o.align}"` : ''}>${o.before !== undefined ? `<a:spcBef><a:spcPts val="${o.before}"/></a:spcBef>` : ''}${o.bullet === false ? '<a:buNone/>' : ''}` +
    `<a:defRPr sz="${o.size}"${o.bold ? ' b="1"' : ''}${o.italic ? ' i="1"' : ''}${o.caps ? ' cap="all" spc="200"' : ''}>${o.color ? fill(o.color) : ''}</a:defRPr></a:lvl${n}pPr>`
  )
}

function rect(id: number, name: string, at: [number, number, number, number], color: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr>` +
    `<p:spPr>${xfrm(...at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill(color)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`
  )
}

function glyph(id: number, text: string, at: [number, number, number, number], size: number, color: string, font: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Quote mark"/><p:cNvSpPr txBox="1"/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${xfrm(...at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
    `<p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${size}" b="1">${fill(color)}<a:latin typeface="${xmlText(font)}"/></a:rPr><a:t>${xmlText(text)}</a:t></a:r></a:p></p:txBody></p:sp>`
  )
}

/** The logo, `height` EMU tall and at most `maxWidth` wide, placed by `place` from its final width. */
function logo(brand: DeckBrand | null | undefined, id: number, height: number, maxWidth: number, place: (w: number, h: number) => [number, number]): string {
  const l = brand?.logo
  if (!l || l.width <= 0 || l.height <= 0) return ''
  let h = height
  let w = (l.width / l.height) * h
  if (w > maxWidth) {
    h = (h * maxWidth) / w
    w = maxWidth
  }
  const [x, y] = place(w, h)
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Logo"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr userDrawn="1"/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
  )
}

const bodyLevel = (n: number, size: number) =>
  `<a:lvl${n}pPr marL="${285750 + (n - 1) * 400050}" indent="-285750" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">` +
  `<a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="${n === 1 ? 1200 : 600}"/></a:spcBef>` +
  '<a:buClr><a:schemeClr val="accent2"/></a:buClr><a:buFont typeface="Arial" panose="020B0604020202020204" pitchFamily="34" charset="0"/><a:buChar char="•"/>' +
  `<a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`

export const plainLevel = (size: number) =>
  `<a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>`

const TITLE_AT: [number, number, number, number] = [MARGIN, 457200, INNER, 960120]
const BAR_Y = 1463040
const BODY_Y = 1737360
const BODY_H = SLIDE_H - BODY_Y - 822960

export function masterXml(): string {
  return (
    `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>` +
    spTree(ph(2, 'Title Placeholder 1', '<p:ph type="title"/>', TITLE_AT, { anchor: 'b' }) + ph(3, 'Text Placeholder 2', '<p:ph type="body" idx="1"/>', [MARGIN, BODY_Y, INNER, BODY_H])) +
    '</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    `<p:sldLayoutIdLst>${LAYOUTS.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldLayoutIdLst>` +
    '<p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>' +
    '<a:defRPr sz="3200" b="1" kern="1200"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>' +
    `<p:bodyStyle>${bodyLevel(1, 2200)}${bodyLevel(2, 1900)}${bodyLevel(3, 1700)}${bodyLevel(4, 1600)}${bodyLevel(5, 1600)}</p:bodyStyle>` +
    `<p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>${plainLevel(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`
  )
}

function layoutXml(kind: LayoutKind, name: string, shapes: string, background?: string): string {
  const type = { title: 'title', section: 'secHead', content: 'obj', columns: 'twoObj', statement: 'titleOnly', quote: 'titleOnly' }[kind]
  const bg = background ? `<p:bg><p:bgPr>${fill(background)}<a:effectLst/></p:bgPr></p:bg>` : ''
  return `${XML}<p:sldLayout ${NS} type="${type}" preserve="1"><p:cSld name="${name}">${bg}${spTree(shapes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
}

/** Logo bottom right of the white layouts, small. */
const footerLogo = (brand: DeckBrand | null | undefined, id: number) =>
  logo(brand, id, 320040, 1645920, (w, h) => [SLIDE_W - MARGIN - w, SLIDE_H - 365760 - h])

/** Every layout's XML, in the order of {@link LAYOUTS}. */
export function layoutsXml(p: Palette, f: { heading: string }, brand?: DeckBrand | null): string[] {
  const panelX = 7955280
  const bar = (id: number, y: number, color = p.accent) => rect(id, 'Accent', [MARGIN, y, 731520, 64008], color)
  const byKind: Record<LayoutKind, string> = {
    title: layoutXml(
      'title',
      'Title Slide',
      rect(4, 'Panel', [panelX, 0, SLIDE_W - panelX, SLIDE_H], p.primary) +
        rect(5, 'Panel accent', [panelX, SLIDE_H - 1371600, 118872, 1371600], p.accent) +
        ph(2, 'Title 1', '<p:ph type="ctrTitle"/>', [MARGIN, 1828800, panelX - MARGIN - 548640, 2377440], {
          anchor: 'b',
          levels: lvl(1, { size: 4400, color: p.text, align: 'l' }),
        }) +
        bar(6, 4343400) +
        ph(3, 'Subtitle 2', '<p:ph type="subTitle" idx="1"/>', [MARGIN, 4572000, panelX - MARGIN - 548640, 1463040], {
          levels: lvl(1, { size: 2000, color: p.muted, bullet: false, align: 'l' }) + lvl(2, { size: 1600, color: p.muted, bullet: false, align: 'l' }),
        }) +
        logo(brand, 7, 548640, 2560320, () => [MARGIN, 594360]),
    ),
    section: layoutXml(
      'section',
      'Section Header',
      ph(2, 'Title 1', '<p:ph type="title"/>', [MARGIN, 2011680, INNER, 1645920], { anchor: 'b', levels: lvl(1, { size: 4400, color: p.onPrimary }) }) +
        bar(4, 3840480, p.accentOnPrimary) +
        ph(3, 'Text 2', '<p:ph type="body" idx="1"/>', [MARGIN, 4069080, INNER, 1554480], {
          levels: lvl(1, { size: 2000, color: p.onPrimary, bullet: false, before: 600 }) + lvl(2, { size: 1800, color: p.onPrimary, bullet: false, before: 300 }),
        }),
      p.primary,
    ),
    content: layoutXml(
      'content',
      'Title and Content',
      ph(2, 'Title 1', '<p:ph type="title"/>', TITLE_AT, { anchor: 'b' }) + bar(4, BAR_Y) + ph(3, 'Content 2', '<p:ph idx="1"/>', [MARGIN, BODY_Y, INNER, BODY_H]) + footerLogo(brand, 5),
    ),
    columns: layoutXml(
      'columns',
      'Two Content',
      ph(2, 'Title 1', '<p:ph type="title"/>', TITLE_AT, { anchor: 'b' }) +
        bar(5, BAR_Y) +
        ph(3, 'Content 2', '<p:ph sz="half" idx="1"/>', [MARGIN, BODY_Y, (INNER - 457200) / 2, BODY_H]) +
        ph(4, 'Content 3', '<p:ph sz="half" idx="2"/>', [MARGIN + (INNER + 457200) / 2, BODY_Y, (INNER - 457200) / 2, BODY_H]) +
        footerLogo(brand, 6),
    ),
    statement: layoutXml(
      'statement',
      'Statement',
      rect(4, 'Edge', [0, 0, 118872, SLIDE_H], p.primary) +
        ph(2, 'Title 1', '<p:ph type="title"/>', [MARGIN, 1188720, INNER, 548640], { anchor: 'b', levels: lvl(1, { size: 1600, color: p.heading, caps: true }) }) +
        ph(3, 'Text 2', '<p:ph type="body" idx="1"/>', [MARGIN, 1920240, INNER, 3657600], {
          levels: lvl(1, { size: 5400, color: p.heading, bold: true, bullet: false, before: 0 }) + lvl(2, { size: 2200, color: p.muted, bullet: false, before: 1800 }),
        }) +
        footerLogo(brand, 5),
      p.tint,
    ),
    quote: layoutXml(
      'quote',
      'Quote',
      glyph(4, '“', [MARGIN, 914400, 1371600, 1554480], 16600, p.accent, f.heading) +
        ph(2, 'Title 1', '<p:ph type="title"/>', [MARGIN, 457200, INNER, 457200], { anchor: 'b', levels: lvl(1, { size: 1400, color: p.muted, caps: true }) }) +
        ph(3, 'Text 2', '<p:ph type="body" idx="1"/>', [MARGIN + 1371600, 1828800, INNER - 1371600, 3840480], {
          anchor: 'ctr',
          levels: lvl(1, { size: 3200, color: p.text, italic: true, bullet: false, before: 0 }) + lvl(2, { size: 1800, color: p.muted, bullet: false, before: 1800 }),
        }) +
        footerLogo(brand, 5),
    ),
  }
  return LAYOUTS.map((kind) => byKind[kind])
}
