import '@fontsource-variable/fraunces'
import '@fontsource-variable/inter'
import '@fontsource/caveat/400.css'
import '@fontsource/caveat/700.css'
import '@fontsource/pacifico/400.css'
import '@fontsource/dancing-script/400.css'
import '@fontsource/dancing-script/700.css'
import '@fontsource/lobster/400.css'
import '@fontsource/playfair-display/400.css'
import '@fontsource/playfair-display/700.css'
import '@fontsource/fredoka/400.css'
import '@fontsource/fredoka/700.css'
import '@fontsource/bebas-neue/400.css'
import '@fontsource/abril-fatface/400.css'
import '@fontsource/special-elite/400.css'
import { FONT_IDS, FONTS, type FontId } from '../../shared/catalog'

export const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'

export function fontSpec(id: FontId, px: number, bold = false): string {
  const f = FONTS[id]
  return `${bold ? f.bold : f.weight} ${Math.max(1, px)}px "${f.family}", ${f.fallback}`
}

let loading: Promise<void> | null = null

/** Every face the card can draw, loaded once so a canvas never paints with a fallback. */
export function loadFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve()
  loading ??= Promise.all(FONT_IDS.flatMap((id) => [fontSpec(id, 32), fontSpec(id, 32, true)].map((spec) => document.fonts.load(spec).catch(() => [])))).then(() => undefined)
  return loading
}
