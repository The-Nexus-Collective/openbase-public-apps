import { choiceKey, fits, packKey, PACKS, type ModulePack } from '../rules/pack'
import { CHOICE_SECTIONS, isGraded, ONE_PICK, SECTIONS, type Category, type ChoiceSection, type TextLanguage } from '../shared/references'

const PACK = PACKS.DE as ModulePack

type Kind = 'final' | 'interim'
type Template = 'employee' | 'trainee' | 'internship'
export type Values = Record<string, string | null>

/**
 * The manager's input (O24, OPEN-268): a grade and a note per category, the tasks and responsibilities, achievements
 * and projects, and a free comment. HR and the manager drafting only; deleted at issue (O20).
 */
export type Assessment = {
  grades: Partial<Record<Category, number | null>>
  notes: Partial<Record<Category, string>>
  tasks?: string | null
  achievements?: string | null
  comment?: string | null
}

/** The modules HR picked per section: `pack:<id>` or `own:<record id>`. A section not in it takes the default. */
export type Choices = Record<string, string[]>

/** HR's own module as the app keeps it. A module from before OPEN-268 has a `category` instead of a `section`. */
export type OwnModule = { id: string; version: number; section?: string | null; category?: string | null; grade?: number | null; language: string; text: string; legalEntity?: string | null; archived?: boolean | null }
export type OwnSection = { id: string; version: number; name: string; after: string; legalEntity?: string | null; archived?: boolean | null }

/** What a reference brings to its text. */
export type Draftable = {
  kind: Kind
  type?: 'simple' | 'qualified' | null
  template?: Template | null
  language?: TextLanguage | null
  legalEntity?: string | null
  leads?: boolean | null
  duties?: string | null
  achievements?: string | null
  why?: string | null
  leavingWished?: boolean | null
  choices?: unknown
  assessment?: unknown
  values?: unknown
}

/** A module a section offers, its text filled in for the reference. */
export type Option = { id: string; text: string; own: boolean; default: boolean }

/** One section of a reference as HR builds it. */
export type Planned = {
  key: string
  /** HR's own section's name; null for the reference's own sections. */
  name: string | null
  graded: boolean
  /** Whether the section belongs in this reference: an assessment only in a qualified one, the reason for leaving only as the person wishes. */
  applies: boolean
  options: Option[]
  /** The modules the text uses: HR's picks, or the default while HR picked none. */
  picked: string[]
  /** Whether HR picked the modules (also none) instead of taking the default. */
  chosen: boolean
  grade: number | null
  text: string
}

/** The section of an own module; a module from before OPEN-268 is in the section of its category. */
export const sectionOf = (m: Pick<OwnModule, 'section' | 'category'>): string => m.section || m.category || ''

/** HR's own records for a reference's legal entity: one for that legal entity first, then those for every legal entity. */
function forEntity<T extends { legalEntity?: string | null; archived?: boolean | null }>(rows: T[], legalEntity: string | null): T[] {
  return rows.filter((m) => !m.archived && (!m.legalEntity || m.legalEntity === legalEntity)).sort((a, b) => Number(Boolean(b.legalEntity)) - Number(Boolean(a.legalEntity)))
}

export function fill(text: string, values: Values, lang: TextLanguage): string {
  return text.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_m, k: string) => {
    const v = values[k]
    if (!v) return ''
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${v}T00:00:00Z`)) : v
  })
}

export function assessmentOf(raw: unknown): Assessment {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Partial<Assessment>
  return { grades: a.grades ?? {}, notes: a.notes ?? {}, tasks: a.tasks ?? null, achievements: a.achievements ?? null, comment: a.comment ?? null }
}

export function choicesOf(raw: unknown): Choices {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).filter((x): x is string => typeof x === 'string')]))
}

/**
 * The sections of a reference in order with the modules each offers and uses, and its text (OPEN-268): the opening,
 * the tasks, the graded assessment (Z2), special achievements, the reason for leaving only as the person wishes (an
 * interim reference's occasion), the closing formula, which the person has no claim to (Z3); HR's own sections after
 * the section they follow. Only the assessment goes by grade; the other sections use what HR picked, or the pack's
 * default while HR picked nothing. An assessment from before OPEN-268 that graded the closing drafts the closing it
 * used to, until HR picks one.
 */
export function plan(r: Draftable, own: OwnModule[], ownSections: OwnSection[]) {
  const lang = (r.language ?? 'de') as TextLanguage
  const kind = r.kind
  const template = (r.template ?? 'employee') as Template
  const qualified = r.type !== 'simple'
  const values: Values = { ...((r.values ?? {}) as Values), why: r.why?.trim() || null }
  const a = assessmentOf(r.assessment)
  const choices = choicesOf(r.choices)
  const legalEntity = r.legalEntity ?? null
  const mine = forEntity(own, legalEntity).filter((m) => m.language === lang)
  const sections = forEntity(ownSections, legalEntity)
  const used: string[] = []
  const missing: string[] = []
  const out: Planned[] = []
  const filled = (t: string) => fill(t, values, lang)

  const graded = (key: string): Planned => {
    const applies = qualified && (key !== 'leadership' || Boolean(r.leads))
    const g = a.grades[key as Category]
    const grade = typeof g === 'number' ? g : null
    let text = ''
    if (applies && grade !== null) {
      const ownOne = mine.find((m) => sectionOf(m) === key && m.grade === grade)
      const packOne = PACK.modules.find((m) => m.category === key && m.grade === grade && m.language === lang && fits(m, kind, template))
      if (ownOne) {
        used.push(`own:${ownOne.id}@${ownOne.version}`)
        text = ownOne.text
      } else if (packOne) {
        used.push(packKey(PACK, packOne))
        text = packOne.text
      }
    } else if (applies) missing.push(key)
    return { key, name: null, graded: true, applies, options: [], picked: [], chosen: false, grade, text: filled(text) }
  }

  const legacyClosing = (): string[] => {
    const g = a.grades.closing
    if (typeof g !== 'number' || kind !== 'final') return []
    const ownOne = mine.find((m) => sectionOf(m) === 'closing' && m.grade === g)
    if (ownOne) return [`own:${ownOne.id}`]
    const id = PACK.legacyClosing[String(g)]
    return id ? [`pack:${id}`] : []
  }

  const defaults = (key: ChoiceSection, options: Option[]): string[] => {
    const first = options.find((o) => o.default)?.id
    switch (key) {
      case 'opening':
        return first ? [first] : []
      case 'tasks':
        return r.duties?.trim() && first ? [first] : []
      case 'achievements':
        return r.achievements?.trim() && first ? [first] : []
      case 'reason':
        return kind === 'interim' && values.why && first ? [first] : []
      case 'closing': {
        if (kind === 'interim') return first ? [first] : []
        const legacy = legacyClosing()
        if (legacy.length) return legacy
        return qualified ? [] : [`pack:${PACK.simpleClosing}`]
      }
    }
  }

  const choice = (key: ChoiceSection): Planned => {
    const packOptions = PACK.choices.filter((c) => c.section === key && c.language === lang && fits(c, kind, template))
    const options: Option[] = [
      ...packOptions.map((c) => ({ id: `pack:${c.id}`, text: filled(c.text), own: false, default: Boolean(c.default) })),
      ...mine.filter((m) => sectionOf(m) === key).map((m) => ({ id: `own:${m.id}`, text: filled(m.text), own: true, default: false })),
    ]
    const chosen = Array.isArray(choices[key])
    const known = (chosen ? (choices[key] as string[]) : defaults(key, options)).filter((id) => options.some((o) => o.id === id))
    // The opening takes one module, the one picked last; picks saved before OPEN-293 may name two (ONE_PICK).
    const picked = ONE_PICK.includes(key) ? known.slice(-1) : known
    const applies = key === 'achievements' ? qualified : key === 'reason' && kind === 'final' ? Boolean(r.leavingWished) : true
    const body = key === 'tasks' ? r.duties?.trim() : key === 'achievements' ? r.achievements?.trim() : null
    const lead = picked.map((id) => options.find((o) => o.id === id)?.text ?? '').filter(Boolean).join(' ')
    let text = ''
    if (applies && (key === 'tasks' || key === 'achievements')) text = body ? [lead, body].filter(Boolean).join('\n') : ''
    else if (applies) text = lead
    if (text) for (const id of picked) used.push(keyOf(id, key, lang, mine))
    return { key, name: null, graded: false, applies, options, picked, chosen, grade: null, text }
  }

  const ownSection = (s: OwnSection): Planned => {
    const options: Option[] = mine.filter((m) => sectionOf(m) === s.id).map((m) => ({ id: `own:${m.id}`, text: filled(m.text), own: true, default: false }))
    const picked = (choices[s.id] ?? []).filter((id) => options.some((o) => o.id === id))
    const text = picked.map((id) => options.find((o) => o.id === id)?.text ?? '').join(' ')
    for (const id of picked) used.push(keyOf(id, s.id, lang, mine))
    return { key: s.id, name: s.name, graded: false, applies: true, options, picked, chosen: s.id in choices, grade: null, text }
  }

  for (const key of SECTIONS) {
    out.push(isGraded(key) ? graded(key) : choice(key as ChoiceSection))
    for (const s of sections.filter((x) => x.after === key)) out.push(ownSection(s))
  }
  const text = out.map((s) => s.text).filter(Boolean).join('\n\n')
  return { sections: out, text, used, missing }
}

function keyOf(id: string, section: string, lang: TextLanguage, mine: OwnModule[]): string {
  if (id.startsWith('own:')) {
    const m = mine.find((x) => `own:${x.id}` === id)
    return `own:${m?.id ?? id.slice(4)}@${m?.version ?? 0}`
  }
  return choiceKey(PACK, { section: section as ChoiceSection, id: id.slice(5), language: lang })
}

/** Whether a section key names one of the reference's sections HR picks modules in, or looks like HR's own section's id. */
export const isChoiceKey = (key: string) => (CHOICE_SECTIONS as readonly string[]).includes(key) || /^[A-Za-z0-9-]{8,80}$/.test(key)
