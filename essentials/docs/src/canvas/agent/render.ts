import { createFontProvider } from '@betteroffice/fonts'
import { buildResidentRegionLayoutRequest, computeLayout, getLayoutKernelInputs } from '@betteroffice/docx/editor'
import { createRustMeasureSource, type ResidentFontRequirement } from '@betteroffice/docx/layout'
import { buildRustDisplayList, drawDisplayPage, GlyphCache } from '@betteroffice/docx/layout/render'
import { DocumentToolError, type DocumentRenderer } from './betteroffice/types'

const MAX_PIXELS = 16_000_000
const MAX_IMAGE_BYTES = 16 * 1024 * 1024

/**
 * A page as PNG, laid out and drawn by the document engine the editor uses,
 * with the bundled fonts: BetterOffice's Node renderer, on a browser canvas.
 */
export const renderDocxPage: DocumentRenderer = async (session, pageNumber) => {
  const document = session.materializeDocx()
  if (!document) throw new DocumentToolError('UNSUPPORTED', 'Rendering requires a session opened from DOCX bytes.')
  const source = createRustMeasureSource({ engine: session, bundled: createFontProvider() })
  const request = buildResidentRegionLayoutRequest(document, 0, {})
  const requirements = JSON.parse(session.layoutFontRequirementsJson(JSON.stringify(request))) as ResidentFontRequirement[]
  await source.prepareFontRequirements(requirements)
  const measurement = source.measurementConfigForRequirements(requirements)
  if (!measurement) throw new DocumentToolError('FONT_UNAVAILABLE', 'Required fonts could not be loaded.')
  const { layout, notesConverged } = computeLayout({ document, pageGap: 0, session, renderEnv: {}, measurement })
  const kernel = getLayoutKernelInputs(layout)!
  const display = await buildRustDisplayList({ ...kernel, layout, fontChains: measurement.fontChains }, session)
  const page = display.pages[pageNumber - 1]
  if (!page) throw new DocumentToolError('PAGE_OUT_OF_RANGE', `Choose a page from 1 to ${display.pages.length}.`, { pageCount: display.pages.length })
  const width = Math.ceil(page.width)
  const height = Math.ceil(page.height)
  if (!(width > 0 && height > 0) || width * height > MAX_PIXELS) throw new DocumentToolError('PAGE_TOO_LARGE', 'Page exceeds the 16 megapixel render limit.')
  const warnings = new Set<string>(['Preview uses BetterOffice layout and bundled substitute fonts.'])
  if (!notesConverged) warnings.add('Footnote pagination did not converge.')
  const primitives = [
    ...page.primitives,
    ...(page.header?.primitives ?? []),
    ...(page.footer?.primitives ?? []),
    ...(page.noteAreas ?? []).flatMap((area) => [...(area.separatorPrimitives ?? []), ...(area.primitives ?? [])]),
  ]
  if (primitives.some((primitive) => primitive.kind === 'glyphRun' && primitive.glyphs.some((glyph) => glyph.id === 0))) {
    warnings.add('Some characters have no glyph in the available fonts. Their preview may show replacement boxes.')
  }
  const media = document.package.media
  const bySource = new Map([...(media?.values() ?? [])].map((file) => [file.dataUrl, file]))
  const images = new Map<string, CanvasImageSource | null>()
  let decoded = 0
  const glyphCache = new GlyphCache({ provider: (font, glyph) => session.outlineGlyphJson(font, glyph), createPath: () => new Path2D() })
  const canvas = new OffscreenCanvas(width, height)
  await drawDisplayPage(canvas.getContext('2d') as unknown as CanvasRenderingContext2D, { ...page, background: page.background ?? '#ffffff' }, {
    glyphCache,
    resolveImage: async (id) => {
      if (images.has(id)) return images.get(id) ?? null
      const relationship = document.package.relationships?.get(id)
      const target = relationship?.target.replace(/^\//, '').replace(/^\.\//, '')
      const file = bySource.get(id) ?? media?.get(id) ?? (target ? (media?.get(target) ?? media?.get(`word/${target}`)) : undefined)
      let image: ImageBitmap | null = null
      try {
        if (!file) throw new Error('Image unavailable in the embedded document media.')
        if (file.data.byteLength > MAX_IMAGE_BYTES) throw new Error('An embedded image exceeds the preview image limits.')
        image = await createImageBitmap(new Blob([file.data]))
        decoded += image.width * image.height
        if (decoded > 4 * MAX_PIXELS) {
          image.close()
          image = null
          throw new Error('An embedded image exceeds the preview image limits.')
        }
      } catch (error) {
        warnings.add(error instanceof Error ? error.message : 'An embedded image could not be decoded.')
      }
      images.set(id, image)
      return image
    },
  })
  const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  return { png, page: pageNumber, pageCount: display.pages.length, width, height, warnings: [...warnings] }
}
