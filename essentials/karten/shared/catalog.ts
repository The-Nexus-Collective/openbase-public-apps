/**
 * What a card can be: formats, styles, tones, compositions and lettering.
 * Taken over from karten.ai; ids are stored in records, so they never change.
 */

export const LOCALES = ['de', 'en', 'pl', 'nb'] as const
export type Locale = (typeof LOCALES)[number]

type Label = { de: string; en: string }

export const CARD_KINDS = ['illustration', 'photo'] as const
export type CardKind = (typeof CARD_KINDS)[number]

export const FORMAT_IDS = [
  'a6_portrait',
  'a6_landscape',
  'din_lang_portrait',
  'din_lang_landscape',
  'maxi_portrait',
  'maxi_landscape',
  'square',
  'square_210',
] as const
export type FormatId = (typeof FORMAT_IDS)[number]

export type CardFormat = { id: FormatId; label: Label; widthMm: number; heightMm: number }

export const FORMATS: Record<FormatId, CardFormat> = {
  a6_portrait: { id: 'a6_portrait', label: { de: 'Postkarte A6 hoch', en: 'Postcard A6 portrait' }, widthMm: 105, heightMm: 148 },
  a6_landscape: { id: 'a6_landscape', label: { de: 'Postkarte A6 quer', en: 'Postcard A6 landscape' }, widthMm: 148, heightMm: 105 },
  din_lang_portrait: { id: 'din_lang_portrait', label: { de: 'DIN lang hoch', en: 'DL portrait' }, widthMm: 105, heightMm: 210 },
  din_lang_landscape: { id: 'din_lang_landscape', label: { de: 'DIN lang quer', en: 'DL landscape' }, widthMm: 210, heightMm: 105 },
  maxi_portrait: { id: 'maxi_portrait', label: { de: 'Maxi-Postkarte hoch', en: 'Maxi postcard portrait' }, widthMm: 125, heightMm: 235 },
  maxi_landscape: { id: 'maxi_landscape', label: { de: 'Maxi-Postkarte quer', en: 'Maxi postcard landscape' }, widthMm: 235, heightMm: 125 },
  square: { id: 'square', label: { de: 'Quadratisch 14,8 cm', en: 'Square 14.8 cm' }, widthMm: 148, heightMm: 148 },
  square_210: { id: 'square_210', label: { de: 'Quadratisch 21 cm', en: 'Square 21 cm' }, widthMm: 210, heightMm: 210 },
}

export const PRINT_DPI = 300

export function printPixels(format: FormatId): { width: number; height: number } {
  const f = FORMATS[format]
  return { width: Math.round((f.widthMm / 25.4) * PRINT_DPI), height: Math.round((f.heightMm / 25.4) * PRINT_DPI) }
}

/** Aspect ratios the image model takes; the card is cut from the nearest one. */
export const IMAGE_ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] as const

export function imageAspect(format: FormatId): string {
  const f = FORMATS[format]
  const want = f.widthMm / f.heightMm
  let best: string = IMAGE_ASPECTS[0]
  let gap = Infinity
  for (const a of IMAGE_ASPECTS) {
    const [w, h] = a.split(':').map(Number) as [number, number]
    const d = Math.abs(Math.log(w / h) - Math.log(want))
    if (d < gap) {
      gap = d
      best = a
    }
  }
  return best
}

export const STYLE_IDS = [
  'playful_illustration',
  'watercolor',
  'sketch',
  'charcoal',
  'colored_pencil',
  'chinese_ink',
  'oil_painting',
  'comic',
  'anime',
  'tattoo',
  'stained_glass',
  'pop_art',
  'art_nouveau',
  'cubism',
  'realism',
] as const
export type StyleId = (typeof STYLE_IDS)[number]

export type Likeness = 'high' | 'medium' | 'low'

/**
 * A style is a recipe of visual properties (medium, marks, palette, edges,
 * finish), never a mood and never an artist's name. `definition` is what the
 * image model reads.
 */
export type CardStyle = { id: StyleId; label: Label; definition: string; likeness: Likeness }

export const STYLES: Record<StyleId, CardStyle> = {
  playful_illustration: {
    id: 'playful_illustration',
    label: { de: 'Verspielte Illustration', en: 'Playful illustration' },
    definition: 'Playful flat illustration: bold rounded shapes, clean vector-like edges, a saturated but harmonious palette, subtle paper grain, friendly proportions.',
    likeness: 'high',
  },
  watercolor: {
    id: 'watercolor',
    label: { de: 'Aquarell', en: 'Watercolor' },
    definition: 'Watercolor painting: loose wet-on-wet washes, visible pigment blooms and granulation, soft edges, generous white paper margins, a delicate ink line for key details.',
    likeness: 'high',
  },
  sketch: {
    id: 'sketch',
    label: { de: 'Bleistiftskizze', en: 'Pencil sketch' },
    definition: 'Graphite pencil sketch on cream paper: confident construction lines left visible, hatching and cross-hatching for shadow, a limited grey range with a few darker accents. Strictly monochrome graphite; ignore any colour suggestions elsewhere in this brief.',
    likeness: 'high',
  },
  charcoal: {
    id: 'charcoal',
    label: { de: 'Kohle', en: 'Charcoal' },
    definition: 'Charcoal drawing on warm grey toned paper: rich velvety blacks, smudged mid-tones, sharp white chalk highlights, expressive rough edges, visible charcoal dust. Strictly black, grey and white chalk, no colour at all.',
    likeness: 'high',
  },
  colored_pencil: {
    id: 'colored_pencil',
    label: { de: 'Buntstift', en: 'Coloured pencil' },
    definition: 'Coloured pencil illustration: layered directional strokes, visible paper tooth, gentle burnished blends, warm natural colours, soft but defined outlines.',
    likeness: 'high',
  },
  chinese_ink: {
    id: 'chinese_ink',
    label: { de: 'Tuschemalerei', en: 'Chinese ink wash' },
    definition: 'Chinese ink-wash painting (shuimo): expressive brushstrokes in black ink with graded grey washes, at most one restrained accent colour, deliberate empty space, rice-paper texture.',
    likeness: 'medium',
  },
  oil_painting: {
    id: 'oil_painting',
    label: { de: 'Ölgemälde', en: 'Oil painting' },
    definition: 'Oil painting on canvas: thick impasto brushwork with every stroke visible, palette-knife ridges catching the light, edges dissolving into neighbouring paint, rich layered colour, warm directional light, canvas weave showing through thin passages.',
    likeness: 'high',
  },
  comic: {
    id: 'comic',
    label: { de: 'Comic', en: 'Comic' },
    definition: 'Comic-book art: bold black ink outlines, halftone dot shading, a dynamic camera angle, a limited pop palette, energetic but tidy composition.',
    likeness: 'medium',
  },
  anime: {
    id: 'anime',
    label: { de: 'Anime / Manga', en: 'Anime / manga' },
    definition: 'Anime-style illustration: clean thin line art, cel shading with two or three flat tone steps, large expressive eyes, glossy hair highlights, a bright pastel-and-saturated palette, soft bloom in the light.',
    likeness: 'medium',
  },
  tattoo: {
    id: 'tattoo',
    label: { de: 'Tattoo-Flash', en: 'Tattoo flash' },
    definition: 'American traditional tattoo flash: heavy uniform black outlines, a limited palette of red, yellow, green and black, flat colour fills with bold shading, classic motifs (banners, roses, stars), slightly weathered paper.',
    likeness: 'medium',
  },
  stained_glass: {
    id: 'stained_glass',
    label: { de: 'Bleiglasfenster', en: 'Stained glass' },
    definition: 'Stained-glass window: shapes separated by thick dark lead lines, jewel-toned translucent glass with subtle streaks, light glowing through, simplified forms, symmetrical framing.',
    likeness: 'low',
  },
  pop_art: {
    id: 'pop_art',
    label: { de: 'Pop-Art', en: 'Pop art' },
    definition: 'Pop art screen print: only four or five flat colours (red, yellow, cyan, black, off-white), no gradients, thick uniform black outlines, large Ben-Day dot patterns, slightly misregistered colour layers.',
    likeness: 'medium',
  },
  art_nouveau: {
    id: 'art_nouveau',
    label: { de: 'Jugendstil', en: 'Art nouveau' },
    definition: 'Art nouveau poster: flowing organic whiplash curves, elegant elongated figures, decorative floral borders, flat muted colours with gold accents, strong contour lines.',
    likeness: 'medium',
  },
  cubism: {
    id: 'cubism',
    label: { de: 'Kubismus', en: 'Cubism' },
    definition: 'Cubist painting: the figure, the objects and the setting alike broken into faceted geometric planes seen from several viewpoints at once, overlapping translucent shapes, a muted palette of ochre, grey, brown and blue, visible brush texture.',
    likeness: 'low',
  },
  realism: {
    id: 'realism',
    label: { de: 'Realistisch', en: 'Realism' },
    definition: 'Photorealistic scene with natural light, lifelike materials and believable depth. Preserve human details and natural proportions.',
    likeness: 'high',
  },
}

export const TONE_IDS = ['warm', 'funny', 'heartfelt', 'nostalgic', 'adventurous', 'elegant', 'cheeky'] as const
export type ToneId = (typeof TONE_IDS)[number]

/** The emotional register, independent of the style; never a visual instruction. */
export const TONES: Record<ToneId, { label: Label; definition: string }> = {
  warm: { label: { de: 'Herzlich', en: 'Warm' }, definition: 'Warm and affectionate: gentle, cosy, reassuring; the recipient should feel loved.' },
  funny: { label: { de: 'Lustig', en: 'Funny' }, definition: 'Funny but affectionate: a visual joke or playful exaggeration that never mocks the recipient.' },
  heartfelt: { label: { de: 'Gefühlvoll', en: 'Heartfelt' }, definition: 'Heartfelt and sincere: calm, meaningful, emotional rather than jokey.' },
  nostalgic: { label: { de: 'Nostalgisch', en: 'Nostalgic' }, definition: 'Nostalgic: a fond look back, golden-hour light, keepsakes and familiar places, softened colours.' },
  adventurous: { label: { de: 'Abenteuerlich', en: 'Adventurous' }, definition: 'Adventurous and upbeat: a sense of journey and momentum, wide vistas, bright confident colours.' },
  elegant: { label: { de: 'Elegant', en: 'Elegant' }, definition: 'Elegant and understated: restrained composition, generous empty space, refined palette.' },
  cheeky: { label: { de: 'Frech', en: 'Cheeky' }, definition: 'Cheeky: bolder humour with a knowing wink, playful mischief, still affectionate and never cruel.' },
}

export const COMPOSITION_IDS = ['minimal', 'balanced', 'full'] as const
export type CompositionId = (typeof COMPOSITION_IDS)[number]

export const COMPOSITIONS: Record<CompositionId, { label: Label; definition: string }> = {
  minimal: {
    label: { de: 'Schlicht', en: 'Minimal' },
    definition: 'One or two essential subjects in a small central motif, with generous negative space. Omit decorative clutter and secondary scenery while preserving the requested idea.',
  },
  balanced: {
    label: { de: 'Ausgewogen', en: 'Balanced' },
    definition: 'A clear focal subject with a few supporting details and generous breathing room around the group. Keep the background restrained.',
  },
  full: {
    label: { de: 'Detailreich', en: 'Full scene' },
    definition: 'A rich, coherent scene filling most of the card, with the setting and supporting details extending toward its edges.',
  },
}

export const FONT_IDS = [
  'serif',
  'sans',
  'handwriting',
  'pacifico',
  'dancing_script',
  'lobster',
  'playfair_display',
  'fredoka',
  'bebas_neue',
  'abril_fatface',
  'special_elite',
] as const
export type FontId = (typeof FONT_IDS)[number]

/** `weight` is the face the card draws; `bold` the one a bold layer asks for, when the family has it. */
export const FONTS: Record<FontId, { label: string; family: string; fallback: string; weight: number; bold: number }> = {
  serif: { label: 'Fraunces', family: 'Fraunces Variable', fallback: 'Georgia, serif', weight: 500, bold: 700 },
  sans: { label: 'Inter', family: 'Inter Variable', fallback: 'Arial, sans-serif', weight: 500, bold: 700 },
  handwriting: { label: 'Caveat', family: 'Caveat', fallback: 'cursive', weight: 400, bold: 700 },
  pacifico: { label: 'Pacifico', family: 'Pacifico', fallback: 'cursive', weight: 400, bold: 400 },
  dancing_script: { label: 'Dancing Script', family: 'Dancing Script', fallback: 'cursive', weight: 400, bold: 700 },
  lobster: { label: 'Lobster', family: 'Lobster', fallback: 'cursive', weight: 400, bold: 400 },
  playfair_display: { label: 'Playfair Display', family: 'Playfair Display', fallback: 'Georgia, serif', weight: 400, bold: 700 },
  fredoka: { label: 'Fredoka', family: 'Fredoka', fallback: 'Arial, sans-serif', weight: 400, bold: 700 },
  bebas_neue: { label: 'Bebas Neue', family: 'Bebas Neue', fallback: 'Impact, sans-serif', weight: 400, bold: 400 },
  abril_fatface: { label: 'Abril Fatface', family: 'Abril Fatface', fallback: 'Georgia, serif', weight: 400, bold: 400 },
  special_elite: { label: 'Special Elite', family: 'Special Elite', fallback: 'Courier New, monospace', weight: 400, bold: 400 },
}

export const FRONT_FONTS = FONT_IDS.filter((f) => f !== 'special_elite')

export const ELEMENT_KINDS = ['text', 'emoji'] as const
export type ElementKind = (typeof ELEMENT_KINDS)[number]

export const EMOJIS = ['❤️', '🌸', '☀️', '✨', '🎉', '🎂', '🥂', '🍀', '🌈', '😊', '🎁', '🐾', '🎄', '⭐', '🌻', '🕯️'] as const

export const ALIGNS = ['left', 'center', 'right'] as const
export type Align = (typeof ALIGNS)[number]

/** Lettering colours that read on most artwork; any hex colour works too. */
export const LETTERING_COLORS = ['#283d35', '#fffaf0', '#b94f35', '#202020', '#f5c542', '#2f4f9e'] as const

export const ELEMENT_LIMITS = { layers: 9, text: 120, minSize: 0.025, maxSize: 0.2 } as const

export const EDGE_IDS = ['none', 'sm', 'lg'] as const
export type EdgeId = (typeof EDGE_IDS)[number]
/** Corner radius as a share of the card's shorter side; presentation only, the print file stays square-cornered. */
export const EDGE_RADIUS: Record<EdgeId, number> = { none: 0, sm: 0.025, lg: 0.07 }

export const BACK_LAYOUTS = ['clean', 'lined', 'postcard'] as const
export type BackLayout = (typeof BACK_LAYOUTS)[number]

export const BACK_FONTS = ['handwriting', 'dancing_script', 'special_elite', 'sans', 'serif'] as const
export type BackFont = (typeof BACK_FONTS)[number]

export const INKS = ['blue', 'black', 'graphite'] as const
export type Ink = (typeof INKS)[number]
export const INK_COLORS: Record<Ink, string> = { blue: '#1f3f8f', black: '#1d1d1f', graphite: '#55595f' }

export const BACK_PLACEMENTS = ['top', 'center', 'bottom'] as const
export type BackPlacement = (typeof BACK_PLACEMENTS)[number]

export const BACK_SIZES = ['xs', 'small', 'medium', 'large'] as const
export type BackSize = (typeof BACK_SIZES)[number]
/** Body text height in mm on the printed card. */
export const BACK_SIZE_MM: Record<BackSize, number> = { xs: 3.4, small: 4.4, medium: 5.4, large: 6.6 }

export const PAPER_COLORS = ['#fffdf6', '#ffffff', '#f6efe1', '#f3f0ea', '#fbf3ea'] as const

export const PHOTO_LIMITS = { photos: 8, maxSizeMb: 20, minZoom: 1, maxZoom: 3 } as const
export const FRAME_SHAPES = ['rect', 'circle', 'heart'] as const
export type FrameShape = (typeof FRAME_SHAPES)[number]
export const PHOTO_BACKGROUNDS = ['paper', 'illustrated'] as const
export type PhotoBackground = (typeof PHOTO_BACKGROUNDS)[number]

/** A frame on a portrait card, as shares of its width and height; rotation in degrees, radius as a share of the frame. */
export type Frame = { x: number; y: number; w: number; h: number; rotation: number; radius: number }
const frame = (x: number, y: number, w: number, h: number, rotation = 0, radius = 0): Frame => ({ x, y, w, h, rotation, radius })
const grid = (cols: number, rows: number, radius = 0): Frame[] =>
  Array.from({ length: cols * rows }, (_, i) =>
    frame(0.07 + ((i % cols) * 0.88) / cols, 0.07 + (Math.floor(i / cols) * 0.88) / rows, 0.88 / cols - 0.02, 0.88 / rows - 0.02, 0, radius),
  )

export const PHOTO_LAYOUT_IDS = ['single', 'spotlight', 'keepsake', 'pair', 'duet', 'windows', 'trio', 'story', 'triptych', 'four', 'collage', 'feature', 'five', 'six', 'eight'] as const
export type PhotoLayoutId = (typeof PHOTO_LAYOUT_IDS)[number]

export const PHOTO_LAYOUTS: Record<PhotoLayoutId, { label: Label; frames: Frame[] }> = {
  single: { label: { de: 'Klassisch', en: 'Classic' }, frames: [frame(0.08, 0.16, 0.84, 0.68)] },
  spotlight: { label: { de: 'Rampenlicht', en: 'Spotlight' }, frames: [frame(0.14, 0.14, 0.72, 0.56, 0, 0.12)] },
  keepsake: { label: { de: 'Erinnerungsstück', en: 'Keepsake' }, frames: [frame(0.18, 0.19, 0.64, 0.58, -8, 0.03)] },
  pair: { label: { de: 'Paar', en: 'Pair' }, frames: [frame(0.07, 0.07, 0.86, 0.42), frame(0.07, 0.51, 0.86, 0.42)] },
  duet: { label: { de: 'Doppelporträt', en: 'Duet' }, frames: [frame(0.09, 0.12, 0.66, 0.45, -7, 0.06), frame(0.25, 0.47, 0.66, 0.43, 7, 0.06)] },
  windows: { label: { de: 'Fenster', en: 'Windows' }, frames: [frame(0.07, 0.2, 0.41, 0.6, 0, 0.2), frame(0.52, 0.2, 0.41, 0.6, 0, 0.2)] },
  trio: { label: { de: 'Trio', en: 'Trio' }, frames: [frame(0.07, 0.07, 0.86, 0.53), frame(0.07, 0.63, 0.415, 0.3), frame(0.515, 0.63, 0.415, 0.3)] },
  story: { label: { de: 'Geschichte', en: 'Story' }, frames: [frame(0.13, 0.06, 0.74, 0.28, -4, 0.04), frame(0.13, 0.36, 0.74, 0.28, 4, 0.04), frame(0.13, 0.66, 0.74, 0.28, -4, 0.04)] },
  triptych: { label: { de: 'Triptychon', en: 'Triptych' }, frames: [frame(0.07, 0.15, 0.27, 0.7), frame(0.365, 0.15, 0.27, 0.7), frame(0.66, 0.15, 0.27, 0.7)] },
  four: { label: { de: 'Vier', en: 'Four' }, frames: grid(2, 2) },
  collage: { label: { de: 'Collage', en: 'Collage' }, frames: [frame(0.09, 0.07, 0.4, 0.4, -6, 0.08), frame(0.51, 0.1, 0.4, 0.4, 6, 0.08), frame(0.09, 0.53, 0.4, 0.4, 5, 0.08), frame(0.51, 0.52, 0.4, 0.4, -5, 0.08)] },
  feature: { label: { de: 'Hauptbild', en: 'Feature' }, frames: [frame(0.07, 0.07, 0.86, 0.56, 0, 0.06), ...[0, 1, 2].map((i) => frame(0.07 + i * 0.295, 0.66, 0.27, 0.27, 0, 0.06))] },
  five: { label: { de: 'Fünf', en: 'Five' }, frames: [frame(0.07, 0.07, 0.86, 0.42), ...grid(2, 2).map((s) => ({ ...s, y: 0.52 + (s.y - 0.07) * 0.48, h: s.h * 0.48 }))] },
  six: { label: { de: 'Sechs', en: 'Six' }, frames: grid(2, 3) },
  eight: { label: { de: 'Acht', en: 'Eight' }, frames: grid(2, 4, 0.12) },
}

/** The frames of a layout on a card; landscape cards reflow them across the long side. */
export function layoutFrames(id: PhotoLayoutId, landscape: boolean): Frame[] {
  return PHOTO_LAYOUTS[id].frames.map((s) => (landscape ? { ...s, x: s.y, y: s.x, w: s.h, h: s.w } : { ...s }))
}

export const INSPIRATION_ROLES = ['person', 'clothing', 'place', 'object', 'style'] as const
export type InspirationRole = (typeof INSPIRATION_ROLES)[number]
export const INSPIRATION_LIMITS = { count: 4, maxSizeMb: 5, note: 300 } as const

/** Quick changes to the overall look; the person's words go to the model, so they stay in their language. */
export const LOOK_CHIPS: Record<'warmer' | 'calmer' | 'contrast' | 'playful' | 'elegant', Label> = {
  warmer: { de: 'Wärmere Farben', en: 'Warmer colours' },
  calmer: { de: 'Ruhiger', en: 'Calmer' },
  contrast: { de: 'Mehr Kontrast', en: 'More contrast' },
  playful: { de: 'Verspielter', en: 'More playful' },
  elegant: { de: 'Eleganter', en: 'More elegant' },
}

export const AREA_LIMITS = { minBrush: 0.01, maxBrush: 0.12, defaultBrush: 0.045 } as const

export const SCENES = ['paper', 'night', 'sage', 'blush', 'ocean', 'white'] as const
export type SceneId = (typeof SCENES)[number]
export const SCENE_COLORS: Record<SceneId, { background: string; light: boolean; label: Label }> = {
  paper: { background: '#f3ede2', light: false, label: { de: 'Warmes Papier', en: 'Warm paper' } },
  night: { background: '#1f2433', light: true, label: { de: 'Nachtblau', en: 'Midnight' } },
  sage: { background: '#dfe6da', light: false, label: { de: 'Salbei', en: 'Sage' } },
  blush: { background: '#f4e1dc', light: false, label: { de: 'Rosé', en: 'Blush' } },
  ocean: { background: '#d9e6ee', light: false, label: { de: 'Meer', en: 'Ocean' } },
  white: { background: '#fafafa', light: false, label: { de: 'Weiß', en: 'White' } },
}
export const PAGE_SHADOWS = ['soft', 'deep', 'glow'] as const
export type PageShadow = (typeof PAGE_SHADOWS)[number]

export const SEAL_COLORS = ['#b85338', '#8c2f39', '#2f5d50', '#2f4f9e', '#c79a2e', '#3d3d3d'] as const

export const OCCASION_KINDS = ['birthday', 'anniversary', 'holiday', 'other'] as const
export type OccasionKind = (typeof OCCASION_KINDS)[number]

export const SEND_STATES = ['draft', 'scheduled', 'sending', 'sent', 'suppressed', 'failed', 'cancelled'] as const
export type SendState = (typeof SEND_STATES)[number]

export const CAMPAIGN_STATES = ['draft', 'released', 'sending', 'paused', 'done', 'stopped'] as const
export type CampaignState = (typeof CAMPAIGN_STATES)[number]

/** Placeholders every campaign message can use; contacts can add their own fields in capitals. */
export const BUILTIN_FIELDS = ['FIRST_NAME', 'LAST_NAME', 'EMAIL', 'COMPANY_NAME', 'PERSONAL_LINE'] as const
export const FIELD_KEY = /^[A-Z][A-Z0-9_]{0,39}$/
export const BATCH_SIZES = [10, 25, 50] as const
export const BATCH_INTERVALS = [5, 15, 30, 60] as const

export const CAMPAIGN_LIMITS = { recipients: 1000, contacts: 5000, importBytes: 1_000_000, fields: 20, availabilityDays: 180, subject: 160, body: 6000, button: 60 } as const

export const LIMITS = {
  title: 120,
  description: 2000,
  instruction: 800,
  backMessage: 2300,
  signature: 120,
  name: 120,
  address: 500,
  interests: 1000,
  password: { min: 8, max: 128 },
} as const

export const COLOR = /^#[0-9a-fA-F]{6}$/

/** `{FIELD}` placeholders filled from `values`; a missing value takes its fallback, else nothing. */
export function fillTemplate(template: string, values: Record<string, string | null | undefined>, fallbacks: Record<string, string> = {}): string {
  return template.replace(/\{([A-Z][A-Z0-9_]{0,39})\}/g, (_, key: string) => {
    const v = values[key]?.trim()
    return v ? v : (fallbacks[key] ?? '')
  })
}

export function placeholdersIn(template: string): string[] {
  return [...new Set([...template.matchAll(/\{([A-Z][A-Z0-9_]{0,39})\}/g)].map((m) => m[1]!))]
}
