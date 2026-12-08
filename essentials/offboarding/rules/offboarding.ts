import type { Deadline, ItemType, Responsible } from '../engine/types'
import type { Day, PackBase, Values } from './core'
import { addDays, addMonths } from './core'

/**
 * What Offboarding knows when HR checks a dismissal before it is sent (OD19,
 * OD20). Narrow yes/no facts only (O18), read in HR's own call and never
 * stored: `null` means not known, and HR then states why the dismissal may go.
 */
export type DismissalFacts = {
  /** The employer gives notice (DE `exitType` dismissal). Other exits (resignation, agreement, end of term) need no stop check. */
  byEmployer: boolean
  /** employment@1.contractKind: indefinite, fixed-term or trial (Poland's union consultation applies to indefinite contracts). */
  contractKind?: string | null
  /** The legal entity has a works council (legal-entity@1, O18). */
  worksCouncil: boolean | null
  /** The person counts as severely disabled on the day (HR Core's `severeDisability`, never the degree). */
  severeDisability: boolean | null
  /** Protected by maternity law on the day (Leave): a pregnancy HR recorded, the maternity period and the time after it. */
  maternity: boolean | null
  /** Protected by parental leave on the day (Leave). */
  parentalLeave: boolean | null
  /** The last day of each protection, where Leave knows it. */
  maternityUntil?: Day | null
  parentalLeaveUntil?: Day | null
}

/** What HR recorded on the run: the works council's hearing and the authorities' consents. */
export type Hearing = { heardOn: Day; kind: 'ordinary' | 'extraordinary'; answer: 'none' | 'agreed' | 'concerns' | 'objection'; answerOn: Day | null }
export type Consents = Partial<Record<'severeDisability' | 'maternity' | 'parentalLeave', Day>>

/**
 * One stop check (country-rule-packs: blocking steps): `ok` lets the dismissal
 * go, `open` holds it until HR records what the law asks, `unknown` holds it
 * until HR states why it may go anyway. `until` is the day a waiting period
 * ends; `needs` names what HR records, as a string key of the app.
 */
export type StopCheck = {
  code: string
  obligation: string
  state: 'ok' | 'open' | 'unknown'
  until?: Day
  needs?: string
  /** What HR records as a day to let it go (a consent kind's label key, `consent_<consent>`); none where nothing can. */
  consent?: string
}

/** How a dismissal may be signed where the law asks for writing: by hand on paper, or with a qualified electronic signature. */
export const DISMISSAL_FORMS = ['paper', 'qualified'] as const
export type DismissalForm = (typeof DISMISSAL_FORMS)[number]

/** HR Core's system categories of the personnel file (`employee@1` `file`). */
export const FILE_CATEGORIES = ['contract', 'reference', 'payroll', 'identity', 'qualification', 'health', 'correspondence', 'other'] as const
export type FileCategory = (typeof FILE_CATEGORIES)[number]

/**
 * Where a field of an exit document takes its value from: HR Core's person, employment or legal entity, the
 * working time, Leave's exit figures (a figure key of `absence-payroll@1` `exit`), Payroll data's last month
 * (`payroll-exit@1` `exit`: garnishments, unpaid dues, children's names), a value the pack computes, or HR, who
 * fills what no app holds (a shortened notice) before it is issued. HR corrects any of them.
 */
export type FieldSource =
  | { from: 'employee'; key: 'name' | 'firstName' | 'lastName' }
  | { from: 'employment'; key: 'startDate' | 'exitDate' | 'jobTitle' | 'exitMode' | 'exitLegalBasis' | 'exitType' }
  | { from: 'entity'; key: 'name' }
  | { from: 'workingTime'; key: 'fte' }
  | { from: 'leave'; key: string; unit?: boolean }
  | { from: 'computed'; key: string }
  /** Pay at the exit: Payroll data's closed exit month, else HR Core's base pay and components on the last day, read as the HR person. */
  | { from: 'pay' }
  /** What Payroll data holds about the exit month (`payroll-exit@1` `exit`), read as the HR person. */
  | { from: 'payroll'; key: 'garnishments' | 'unpaidDues' | 'children' }
  | { from: 'hr' }

export type DocumentField = {
  key: string
  type: 'text' | 'number' | 'date'
  source: FieldSource
  /** HR must fill it before the document is issued. */
  required?: boolean
  /** Only for a reader with Leave's sick details; left out otherwise (sickness figures, OP24). */
  health?: boolean
  /** Multi-line text (a list of children, a garnishment). */
  multiline?: boolean
  /** Shown only when the person asked for it (OP24: pay on request): the apps' value is a suggestion HR takes over. */
  onRequest?: boolean
}

/**
 * An exit document the app draws (O12): its fields in order, where it is filed in the personnel file and, in
 * Poland, the part. Titles, labels and fixed texts are strings of the app (`doc_<kind>…`), in every language.
 */
export type ExitDocument = { kind: string; obligation: string; category: FileCategory; part?: 'a' | 'b' | 'c' | 'd' | 'e'; fields: readonly DocumentField[]; texts: readonly string[] }

/**
 * What Offboarding knows about an exit when its run starts, for the conditions of legal steps. `null` means not
 * known: the step is kept and HR decides (skips it with a reason, O10). Narrow yes/no facts only (O18).
 */
export type ExitFacts = {
  exit: Day
  /** The employer gives notice. */
  byEmployer: boolean
  /** The employment ends by a notice of either side (not an agreement, the end of a term or death). */
  byNotice: boolean
  contractKind: string | null
  relationship: string | null
  /** Needs a work or residence permit (HR Core's `workPermit`, never its kind). */
  permit: boolean | null
}

export const FACT_KEYS = ['byEmployer', 'byNotice', 'permit'] as const
export type FactKey = (typeof FACT_KEYS)[number]

/** When a legal step applies: always, when a fact is true (or false), or `ask`: no fact tells it; HR decides per person. */
export type Condition = { always: true } | { ask: true } | { fact: FactKey; is: boolean }

/**
 * One legal step of a pack (O10): a library step with its code, items, who is responsible, a deadline whose
 * offset is a dated value, and the condition that turns it on. Names and item labels are strings of the app
 * (`legal_<code>`, `legal_<code>_<item>`), in every language.
 */
export type LegalStep = {
  /** `<country>.<obligation>.<name>`, e.g. `de.OD21.jobSeeking`. */
  code: string
  obligation: string
  items: readonly { key: string; type: ItemType; required?: boolean; file?: FileCategory }[]
  responsible: readonly Responsible[]
  /** The offset is the dated value `offsetKey` on the run's exit; a step no law sets (a common step) names its `offset` itself. */
  deadline: { anchor: 'exit' | 'lastWorkingDay' | 'notice'; offsetKey?: string; offset?: number; unit: 'days' | 'weeks' | 'months' | 'workingDays'; sign?: 1 | -1 }
  blocks?: boolean
  when: Condition
  /** Written form needs paper and a wet signature (O11). */
  form?: 'paper' | 'text'
}

/** A step a pack adds that is no legal duty of Offboarding itself: hand-overs to Payroll data. Not required in templates. */
export type Handover = Omit<LegalStep, 'obligation' | 'when' | 'form'> & { obligations: readonly string[]; /** A step kind of the app other than general, e.g. `reference`. */ kind?: 'reference' }

/** What a document to sign is (O11): the pack's form rule says whether simple e-signing may carry it. */
export const SIGN_DOCUMENTS = ['dismissal', 'terminationAgreement', 'reference', 'nonCompete', 'handover', 'confirmation', 'other'] as const
export type SignDocument = (typeof SIGN_DOCUMENTS)[number]

/**
 * The form a document needs (country-rule-packs: form rules): `paper`, printed and signed by hand; `text`, text
 * form with a receipt request; `simple`, a simple electronic signature is enough. Qualified signatures are
 * postponed (Till, 2026-12-01), so nothing needs `qualified` here yet.
 */
export type Form = 'paper' | 'text' | 'simple'

/** A notice period and the day it ends (Poland, OP20). */
export type NoticePeriod = { n: number; unit: 'workingDays' | 'weeks' | 'months'; end: Day }

export type OffboardingPack = PackBase & {
  steps: readonly LegalStep[]
  handovers: readonly Handover[]
  /** The step's deadline with the offset valid on `on`. */
  deadlineOf(step: Pick<LegalStep, 'deadline'>, on: Day): Deadline
  /** Whether a step applies to an exit: true, false, or null when a fact is not known. */
  applies(step: LegalStep, facts: ExitFacts): boolean | null
  /**
   * The notice period and its end for a notice received on `on` (OP20): null where the pack sets none (Germany's
   * § 622 BGB is HR Core's exit dialog) or a fact is missing. `served` is the start of the counted service.
   */
  noticePeriod(input: { contractKind: string | null; served: Day; trialEnd: Day | null; on: Day }): NoticePeriod | null
  /** The form a document needs in this country (O11); only `simple` may go to e-signing. */
  formOf(document: SignDocument): Form
  /** The exit documents of the country (DE leave certificate; PL work certificate and retention notice). */
  documents: readonly ExitDocument[]
  /** Values a document computes on the day it is drawn, e.g. the end of the retention period (OP26); empty where none. */
  computed(input: { start: Day; exit: Day; filedReported: boolean | null }): Record<string, Day | number | null>
  /** The stop checks of a dismissal on `on` (OD19, OD20): empty when the employer gives no notice. */
  stopChecks(input: { facts: DismissalFacts; hearing: Hearing | null; consents: Consents; on: Day }): StopCheck[]
  /** The last day the person may sue after receiving the written notice (OD18, § 4 KSchG); null where the pack sets none. */
  claimEnd(deliveredOn: Day): Day | null
  /** Who the employer hears before a dismissal: the works council (DE), the company union (PL, art. 38 KP), or nobody the pack knows. */
  representation: 'worksCouncil' | 'union' | null
  /** The signatures that meet the written form of a dismissal: paper only (§ 623 BGB), or also a qualified one (art. 78¹ KC). */
  dismissalForms: readonly DismissalForm[]
}

/** A period from a dated value in days, weeks or months, as the table names it. */
export function periodEnd(values: Values, key: string, from: Day): Day {
  const n = values.get<number>(key, from)
  const unit = values.over(key, { from, to: from })[0]?.unit
  if (unit === 'weeks') return addDays(from, 7 * n)
  if (unit === 'months') return addMonths(from, n)
  return addDays(from, n)
}

/** Deadlines and conditions read the same way in every pack. */
export function packFunctions(values: Values): Pick<OffboardingPack, 'deadlineOf' | 'applies'> {
  return {
    deadlineOf(step, on) {
      const n = step.deadline.offsetKey ? values.get<number>(step.deadline.offsetKey, on) : (step.deadline.offset ?? 0)
      return { anchor: step.deadline.anchor, offset: (step.deadline.sign ?? 1) * n, unit: step.deadline.unit }
    },
    applies(step, facts) {
      const w = step.when
      if ('always' in w) return true
      if ('ask' in w) return null
      const v = facts[w.fact]
      return v === null ? null : v === w.is
    },
  }
}

/** The string keys of a step's name and items. */
export const legalKey = (code: string, item?: string) => `legal_${code.replace(/[.-]/g, '_')}${item ? `_${item}` : ''}`

/**
 * Steps every exit has whatever the country (§15.3): the final meeting, closing accounts in other systems (O17,
 * IT through a group HR names), the exit interview with a note only HR reads (O16), and the leaver's own hand-over
 * of their work and of company property. No law sets their days, so they
 * name a suggested offset HR changes in the template. Added to every country's template, never required.
 */
export const COMMON_STEPS: readonly Handover[] = [
  { code: 'common.finalMeeting', obligations: [], items: [{ key: 'heldOn', type: 'date', required: true }, { key: 'notes', type: 'textField' }], responsible: [{ role: 'manager' }], deadline: { anchor: 'lastWorkingDay', offset: -3, unit: 'workingDays' } },
  { code: 'common.accounts', obligations: [], items: [{ key: 'closed', type: 'checkbox', required: true }, { key: 'systems', type: 'textField' }], responsible: [{ role: 'hr' }], deadline: { anchor: 'lastWorkingDay', offset: 0, unit: 'days' } },
  // O12, O27: asks References for the final reference where it is installed; otherwise, and for a Polish opinia (OP31), its text here.
  { code: 'common.reference', kind: 'reference', obligations: [], items: [{ key: 'text', type: 'textField' }, { key: 'handedOver', type: 'checkbox' }], responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } },
  { code: 'common.exitInterview', obligations: [], items: [{ key: 'heldOn', type: 'date', required: true }, { key: 'note', type: 'textField' }], responsible: [{ role: 'hr' }], deadline: { anchor: 'lastWorkingDay', offset: -5, unit: 'workingDays' } },
  // The leaver's own steps (OPEN-233): their work handed over, and the company property they give back, which the
  // manager confirms in the country's property step (OD29, OP29). Until HR releases the run they go to HR.
  { code: 'common.handOverWork', obligations: [], items: [{ key: 'done', type: 'checkbox', required: true }, { key: 'notes', type: 'textField' }], responsible: [{ role: 'person' }], deadline: { anchor: 'lastWorkingDay', offset: -5, unit: 'workingDays' } },
  { code: 'common.returnProperty', obligations: [], items: [{ key: 'returned', type: 'checkbox', required: true }, { key: 'items', type: 'textField' }], responsible: [{ role: 'person' }], deadline: { anchor: 'lastWorkingDay', offset: 0, unit: 'days' } },
]

/**
 * Forms no country relaxes: a dismissal, a termination agreement, a job reference and a post-employment non-compete
 * need a handwritten signature on paper in Germany and Poland; elsewhere they stay on paper until a pack says
 * otherwise. Everything else may be signed simply.
 */
export const PAPER_EVERYWHERE: readonly SignDocument[] = ['dismissal', 'terminationAgreement', 'reference', 'nonCompete']
