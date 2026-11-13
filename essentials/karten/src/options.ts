import {
  BACK_FONTS,
  COMPOSITION_IDS,
  COMPOSITIONS,
  FONTS,
  FORMAT_IDS,
  FORMATS,
  FRONT_FONTS,
  PHOTO_LAYOUT_IDS,
  PHOTO_LAYOUTS,
  STYLE_IDS,
  STYLES,
  TONE_IDS,
  TONES,
} from '../shared/catalog'

type Lang = 'de' | 'en'

export const formatOptions = (lang: Lang) => FORMAT_IDS.map((id) => ({ value: id, label: `${FORMATS[id].label[lang]} · ${FORMATS[id].widthMm} × ${FORMATS[id].heightMm} mm` }))
export const formatItems = (lang: Lang) => FORMAT_IDS.map((id) => ({ id, label: FORMATS[id].label[lang], hint: `${FORMATS[id].widthMm} × ${FORMATS[id].heightMm} mm` }))
export const styleItems = (lang: Lang) => STYLE_IDS.map((id) => ({ id, label: STYLES[id].label[lang] }))
export const compositionItems = (lang: Lang) => COMPOSITION_IDS.map((id) => ({ id, label: COMPOSITIONS[id].label[lang] }))
export const layoutItems = (lang: Lang) => PHOTO_LAYOUT_IDS.map((id) => ({ id, label: PHOTO_LAYOUTS[id].label[lang], hint: String(PHOTO_LAYOUTS[id].frames.length) }))
export const toneOptions = (lang: Lang) => TONE_IDS.map((id) => ({ value: id, label: TONES[id].label[lang] }))
export const frontFontOptions = () => FRONT_FONTS.map((id) => ({ value: id, label: FONTS[id].label }))
export const backFontOptions = () => BACK_FONTS.map((id) => ({ value: id, label: FONTS[id].label }))

export const LANGUAGE_OPTIONS = [
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
  { value: 'pl', label: 'Polski' },
  { value: 'nb', label: 'Norsk' },
]
