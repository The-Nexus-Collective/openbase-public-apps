import type { Category, TextLanguage } from '../shared/references'
import de from './de/modules.json'

/** A text module of a pack (O23): its category, grade and language, with the pack's dated version. */
export type PackModule = { category: Category; grade: number; language: TextLanguage; text: string }
/** A fixed sentence of a pack: the introduction, the tasks heading, the interim and simple closings. */
export type Phrase = { key: string; language: TextLanguage; text: string }
export type ModulePack = { country: string; version: string; reviewed: string | null; source: string; modules: PackModule[]; phrases: Phrase[] }

/** The countries with reference modules; References is German only (O12). */
export const PACKS: Readonly<Record<string, ModulePack>> = { DE: de as ModulePack }

/** The pack key of a module, with its version, so an issued reference can be traced to the text it used. */
export const packKey = (pack: Pick<ModulePack, 'country' | 'version'>, m: Pick<PackModule, 'category' | 'grade' | 'language'>) =>
  `${pack.country.toLowerCase()}.${m.category}.${m.grade}.${m.language}@${pack.version}`

/** The pack's fixed sentence in a language, or empty. */
export const phraseOf = (pack: ModulePack, key: string, language: TextLanguage) => pack.phrases.find((p) => p.key === key && p.language === language)?.text ?? ''
