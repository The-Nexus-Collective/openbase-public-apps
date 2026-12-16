import type { ChoiceSection, Graded, TextLanguage } from '../shared/references'
import de from './de/modules.json'

type Kind = 'final' | 'interim'
type Template = 'employee' | 'trainee' | 'internship'

/**
 * A graded text module of a pack (O23): its assessment section, grade and language, and the kinds it is for. A final
 * reference grades in the past tense, an interim one for a running employment in the present (OPEN-309).
 */
export type PackModule = { category: Graded; grade: number; language: TextLanguage; kinds?: Kind[]; text: string }
/**
 * A module HR picks in a section that does not go by grade (OPEN-268): for some kinds and templates only, and the
 * one used while HR picked none when `default` is set.
 */
export type PackChoice = { section: ChoiceSection; id: string; language: TextLanguage; text: string; kinds?: Kind[]; templates?: Template[]; default?: boolean }
/** A fixed sentence of a pack: the titles printed above the text. */
export type Phrase = { key: string; language: TextLanguage; text: string }
export type ModulePack = {
  country: string
  version: string
  /** The day the modules were last checked against their sources: the "as of" date HR sees with them. */
  asOf: string
  source: string
  modules: PackModule[]
  choices: PackChoice[]
  /** The closing a simple final reference gets while HR picked none (§ 109 (1) GewO: type and length only). */
  simpleClosing: string
  /** The closing an assessment from before OPEN-268 graded, by grade: the closing it drafted then. */
  legacyClosing: Record<string, string>
  phrases: Phrase[]
}

/** The countries with reference modules; References is German only (O12). */
export const PACKS: Readonly<Record<string, ModulePack>> = { DE: de as ModulePack }

/** The pack key of a graded module, with its version, so an issued reference can be traced to the text it used. */
export const packKey = (pack: Pick<ModulePack, 'country' | 'version'>, m: Pick<PackModule, 'category' | 'grade' | 'language' | 'kinds'>) =>
  `${pack.country.toLowerCase()}.${m.category}.${m.grade}${m.kinds && !m.kinds.includes('final') ? '.interim' : ''}.${m.language}@${pack.version}`

/** The pack key of a module HR picks, with its version. */
export const choiceKey = (pack: Pick<ModulePack, 'country' | 'version'>, c: Pick<PackChoice, 'section' | 'id' | 'language'>) =>
  `${pack.country.toLowerCase()}.${c.section}.${c.id}.${c.language}@${pack.version}`

/** Whether a pack module fits a reference of this kind and template. */
export const fits = (c: Pick<PackChoice, 'kinds' | 'templates'>, kind: Kind, template: Template) =>
  (!c.kinds || c.kinds.includes(kind)) && (!c.templates || c.templates.includes(template))

/** The pack's fixed sentence in a language, or empty. */
export const phraseOf = (pack: ModulePack, key: string, language: TextLanguage) => pack.phrases.find((p) => p.key === key && p.language === language)?.text ?? ''
