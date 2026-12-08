import type { Deadline, ItemType, Responsible } from '../engine/types'
import type { Day, PackBase, Values } from './core'

/**
 * What Onboarding knows about a hire when its run starts, for the conditions
 * of legal steps. `null` means not known: the step is kept and HR decides
 * (skips it with a reason, O10). Narrow yes/no facts only (O18): never a birth
 * date, a nationality or a health detail.
 */
export type HireFacts = {
  start: Day
  relationship: string | null
  /** employment@1.contractEndDate is set. */
  fixedTerm: boolean
  /** Under 18 on the agreed start (HR Core's ageBands). */
  minor: boolean | null
  /** Needs a work permit or right to work check (a non-EU or non-Polish national). */
  foreigner: boolean | null
  /** The legal entity is in a § 2a SchwarzArbG sector (DE). */
  sector: boolean | null
  /** The job is food work (§ 42 IfSG) or needs a sanitary-epidemiological certificate (PL). */
  foodWork: boolean | null
  /** The legal entity uses monitoring or sobriety checks (PL art. 22² ff. KP). */
  monitoring: boolean | null
  /** The person manages others (PL first periodic BHP training within 6 months). */
  leads: boolean | null
  /** A fixed term beyond the pack's limits on fixed-term contracts with the same employer (PL art. 25¹ KP), from HR Core's `fixedTerms`. */
  beyondFixedTermLimits: boolean | null
  /** The job has occupational check-ups (DE ArbMedVV), from HR Core's job title list. */
  checkups: boolean | null
}

export const FACT_KEYS = ['fixedTerm', 'minor', 'foreigner', 'sector', 'foodWork', 'monitoring', 'leads', 'beyondFixedTermLimits', 'checkups'] as const

/**
 * What a step shows besides yes-or-no facts, from HR Core: the job's check-up occasions (OD9), what new hires are told
 * about monitoring (OP9), which statutory postings apply and where they hang (OD14). Never about the person.
 */
/** Where a working-time value comes from, as Time says it (`time-settings@1`): the law, Time's default, or a setting and its agreement. */
export type TimeBasis = { basis: string; reference: string | null }
/** The legal entity's night time and settlement period on the start day, as Time counts with them; null when Time does not share them. */
export type WorkingTime = { nightWindow: ({ from: string; to: string } & TimeBasis) | null; period: ({ months: number; from: string; to: string } & TimeBasis) | null }
export type HireDetails = { checkups: string[]; monitoringTerms: string | null; postings: string[] | null; postingsUrl: string | null; time: WorkingTime | null }

/** Germany's statutory postings (OD14). */
export const POSTINGS = ['agg', 'arbzg', 'muschg', 'jarbschg'] as const
export type FactKey = (typeof FACT_KEYS)[number]

/**
 * When a legal step applies: always, for some relationships, or when a fact is true (or false). `ask`: no fact
 * tells it (a job's check-ups, a confidentiality role); HR decides per person and skips with a reason.
 */
export type Condition = { always: true } | { ask: true } | { fact: FactKey; is: boolean } | { relationship: readonly string[] }

/**
 * One legal step of a pack (O10): a library step with its code, items, who is
 * responsible, a deadline whose offset is a dated value, whether it blocks
 * "Ready to start", and the form the law asks for. Names and item labels are
 * strings of the app (`legal_<code>`, `legal_<code>_<item>`), in every language.
 */
export type LegalStep = {
  /** `<country>.<obligation>.<name>`, e.g. `de.OD8.instruction`. */
  code: string
  obligation: string
  /** `file`: the personnel file category an upload goes into (HR Core's system categories); `part`: the part of a Polish file when not the category's default. */
  items: readonly { key: string; type: ItemType; required?: boolean; file?: FileCategory; part?: FilePart }[]
  responsible: readonly Responsible[]
  /** The offset is the dated value `offsetKey` on the run's start, in `unit`. */
  deadline: { anchor: 'start' | 'firstWork' | 'hired'; offsetKey: string; unit: 'days' | 'weeks' | 'months' | 'workingDays'; sign?: 1 | -1 }
  blocks?: boolean
  when: Condition
  /** Written form needs paper and a wet signature, text form a receipt, `confirm` a read confirmation (O11). */
  form?: 'paper' | 'text' | 'confirm'
  /**
   * Not in templates: the app adds the step to the person's runs when it is due. `repeat`: the step named by
   * another step's `repeat` falls due again; its offset is the interval.
   */
  added?: 'repeat'
  /** The `repeat` step that falls due again once this one is done, counted from the date item `from` (else the day it was done). */
  repeat?: { step: string; from?: string }
}

/** HR Core's system categories of the personnel file (`employee@1` `file`). */
export const FILE_CATEGORIES = ['contract', 'reference', 'payroll', 'identity', 'qualification', 'health', 'correspondence', 'other'] as const
export type FileCategory = (typeof FILE_CATEGORIES)[number]

/** The parts of a Polish personnel file (art. 94 pkt 9a KP): A recruitment, B the employment, C its end, D penalties, E sobriety checks. */
export const FILE_PARTS = ['a', 'b', 'c', 'd', 'e'] as const
export type FilePart = (typeof FILE_PARTS)[number]

/**
 * A step a pack adds that is no legal duty of Onboarding itself: hand-overs to Payroll data, and the document the new
 * hire signs before the start (`sign`, OPEN-245), sent through the signing app once HR picks its template. Not
 * required in templates.
 */
export type Handover = Omit<LegalStep, 'obligation' | 'when' | 'form'> & { obligations: readonly string[]; sign?: SignDocument }

/** What a document to sign is (O11): the pack's form rule says whether simple e-signing may carry it. */
export const SIGN_DOCUMENTS = ['contract', 'fixedTermContract', 'nonCompete', 'confidentiality', 'policy', 'confirmation', 'other'] as const
export type SignDocument = (typeof SIGN_DOCUMENTS)[number]

/**
 * The form a document needs (country-rule-packs: form rules): `paper`, printed and signed by hand; `text`, text
 * form with a receipt; `simple`, a simple electronic signature is enough. Qualified signatures are postponed
 * (Till, 2026-12-01), so nothing needs `qualified` here yet.
 */
export type Form = 'paper' | 'text' | 'simple'

/**
 * Forms that need a handwritten signature in Germany and Poland alike: a fixed term (§ 14 (4) TzBfG; art. 29 § 2 KP)
 * and a post-employment non-compete (§ 110 GewO with § 74 HGB; art. 101³ KP). A country without a pack keeps every
 * contract on paper too, until a pack says otherwise.
 */
export const PAPER_EVERYWHERE: readonly SignDocument[] = ['fixedTermContract', 'nonCompete']

export type OnboardingPack = PackBase & {
  steps: readonly LegalStep[]
  handovers: readonly Handover[]
  /** The form a document needs in this country (O11); only `simple` may go to e-signing. */
  formOf(document: SignDocument): Form
  /** The step's deadline with the offset valid on `on`. */
  deadlineOf(step: Pick<LegalStep, 'deadline'>, on: Day): Deadline
  /** Whether a step applies to a hire: true, false, or null when a fact is not known. */
  applies(step: LegalStep, facts: HireFacts): boolean | null
  /**
   * How many days the agreed start may lie in the past for the app to start a hire's onboarding on its own (OPEN-246):
   * an older hire is staff taken over, not a new hire, and gets no run and no notice. HR can still start one.
   */
  pastStartDays(on: Day): number
  /** The limits on fixed-term contracts with the same employer valid on `on`, when the country has them. */
  fixedTermLimits?(on: Day): { contracts: number; months: number }
}

/** Without a pack, a hire whose start lies more than this many days in the past starts no run on its own (OPEN-246). */
export const NEUTRAL_PAST_START_DAYS = 30

/** Deadlines and conditions read the same way in every pack. */
export function packFunctions(values: Values, country: string): Pick<OnboardingPack, 'deadlineOf' | 'applies' | 'pastStartDays'> {
  return {
    pastStartDays: (on) => values.get<number>(`${country.toLowerCase()}.onboarding.past-start-days`, on),
    deadlineOf(step, on) {
      const n = values.get<number>(step.deadline.offsetKey, on)
      return { anchor: step.deadline.anchor, offset: (step.deadline.sign ?? 1) * n, unit: step.deadline.unit }
    },
    applies(step, facts) {
      const w = step.when
      if ('always' in w) return true
      if ('ask' in w) return null
      if ('relationship' in w) return facts.relationship === null ? null : w.relationship.includes(facts.relationship)
      const v = facts[w.fact]
      return v === null ? null : v === w.is
    },
  }
}

/** The string keys of a step's name and items. */
export const legalKey = (code: string, item?: string) => `legal_${code.replace(/[.-]/g, '_')}${item ? `_${item}` : ''}`
