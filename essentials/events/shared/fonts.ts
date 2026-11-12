export const FONTS = {
  inter: { label: 'Inter', stack: "'Inter Variable', Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
  manrope: { label: 'Manrope', stack: "'Manrope Variable', Manrope, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif" },
  'space-grotesk': { label: 'Space Grotesk', stack: "'Space Grotesk Variable', 'Space Grotesk', ui-sans-serif, system-ui, sans-serif" },
  'dm-sans': { label: 'DM Sans', stack: "'DM Sans Variable', 'DM Sans', ui-sans-serif, system-ui, -apple-system, sans-serif" },
  bricolage: { label: 'Bricolage Grotesque', stack: "'Bricolage Grotesque Variable', 'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif" },
  fraunces: { label: 'Fraunces', stack: "'Fraunces Variable', Fraunces, ui-serif, Georgia, 'Times New Roman', serif" },
  playfair: { label: 'Playfair Display', stack: "'Playfair Display Variable', 'Playfair Display', ui-serif, Georgia, serif" },
  system: { label: 'System', stack: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" },
  serif: { label: 'Classic serif', stack: "ui-serif, Georgia, Cambria, 'Times New Roman', serif" },
  mono: { label: 'Monospace', stack: "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace" },
} as const

export type FontId = keyof typeof FONTS
export const FONT_IDS = Object.keys(FONTS) as FontId[]

function channel(hex: string, i: number): number {
  return parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
}

/** WCAG relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const [r, g, b] = [0, 1, 2].map((i) => {
    const c = channel(hex, i)
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

