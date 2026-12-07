// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.

/** A calendar day, `YYYY-MM-DD`. */
export type Day = string

/** One text in several languages, keyed by locale (`en`, `de`, `pl`, `nb`). The person's language is read first, then English. */
export type Texts = Partial<Record<string, string>>

/**
 * The kinds every app of the engine has. An app adds its own (Onboarding: the
 * welcome and the guest invite; Offboarding: exit documents and a reference)
 * and handles them itself; the engine treats an unknown kind as general.
 */
export const ENGINE_KINDS = ['general', 'mail', 'sign', 'legal'] as const
export type EngineKind = (typeof ENGINE_KINDS)[number]

/**
 * What a general step asks for (checklist §2.1). `detail` opens HR Core's own
 * form or a self-service proposal and is done once the contract field is
 * filled or the person confirms (O4): the engine never writes another app's data.
 */
export const ITEM_TYPES = ['text', 'document', 'checkbox', 'textField', 'url', 'upload', 'date', 'choice', 'detail'] as const
export type ItemType = (typeof ITEM_TYPES)[number]

export type Item = {
  /** Stable within the step, so answers survive a template change. */
  key: string
  type: ItemType
  label: Texts
  /** For `text`: the information itself, in the app's Markdown. */
  body?: Texts
  required?: boolean
  multiline?: boolean
  /** For `choice`: the options' keys and labels. */
  options?: { key: string; label: Texts }[]
  /** For `document`: the app's file to open; for `detail`: what it opens, as the app names it. */
  target?: string
}

/** Answers of a step's items, by item key. A file is its id, a checkbox true or false, a date a Day. */
export type Answers = Record<string, string | boolean | null>

/**
 * Who a step is given to (§4). Relative roles resolve when a run starts and again
 * when HR Core says a manager changed. `extra` names a role the app adds (Onboarding's
 * buddy and mentor, O6). `team` names a team@1 ref, `group` one of the app's groups,
 * `named` one person.
 */
export const RELATIVE_ROLES = ['person', 'manager', 'dottedLineManager', 'hr'] as const
export type RelativeRole = (typeof RELATIVE_ROLES)[number]
export type Responsible =
  | { role: RelativeRole }
  | { role: 'extra'; name: string }
  | { role: 'team'; ref: string }
  | { role: 'group'; ref: string }
  | { role: 'named'; ref: string }

/**
 * When a step is due (§5): an offset from an anchor the app names (Onboarding:
 * `start`, `firstWork`, `hired`; Offboarding: `exit`, `lastWorkingDay`, `notice`),
 * or a fixed day. Working days skip weekends and the holidays the app passes.
 */
export const DEADLINE_UNITS = ['days', 'weeks', 'months', 'workingDays'] as const
export type DeadlineUnit = (typeof DEADLINE_UNITS)[number]
export type Deadline = { anchor: string; offset: number; unit: DeadlineUnit } | { fixed: Day }

/** How a mail step is sent (§3). */
export const MAIL_MODES = ['manual', 'onDue', 'afterSteps'] as const
export type MailMode = (typeof MAIL_MODES)[number]
/** `from`: the mailbox it is sent from, one of `ctx.mail.senders()`; its signature is the mailbox's. Without it the sender's own mailbox, or the app's shared one. */
export type Mail = { mode: MailMode; subject: Texts; body: Texts; to: Responsible[]; from?: string | null }

/** Items whose answers a later mail may name as `{{<step key>.<item key>}}`, e.g. a laptop's serial number in a mail to IT. */
export const ANSWER_ITEM_TYPES = ['textField', 'url', 'date', 'choice'] as const

/** A step of the app's library (§1.2): used by many templates, each with its own responsible people and deadline. */
export type LibraryStep = {
  id: string
  kind: string
  name: Texts
  items: Item[]
  mail?: Mail
  /** A country pack's legal step (O10): its code, e.g. `OD8`. */
  legal?: string
  archived?: boolean
}

/** A step inside a template. */
export type TemplateStep = {
  /** Stable within the template: a run's copied step keeps it, so a change can find it again (O9). */
  key: string
  step: string
  responsible: Responsible[]
  deadline: Deadline
  /** Steps whose completion this one waits for, e.g. a mail sent "when previous steps are completed". */
  after?: string[]
  /** "Ready to start" (Onboarding) or "Dismissal sent" (Offboarding) waits for it (country-rule-packs: blocking steps). */
  blocks?: boolean
}

/** Facts a template rule matches on (O7). The country is the legal entity's. */
export type RunFacts = { legalEntity?: string | null; country?: string | null; relationship?: string | null; location?: string | null; team?: string | null }
export type TemplateRule = RunFacts

/** Reminders per template (O14): days before the deadline, then every n days while overdue. */
export type Reminders = { lead: number; every: number }
export const DEFAULT_REMINDERS: Reminders = { lead: 7, every: 7 }

export type Template = {
  id: string
  name: Texts
  /** Lower first; the first template with a matching rule wins (O7). */
  position: number
  rules: TemplateRule[]
  steps: TemplateStep[]
  reminders?: Reminders
  archived?: boolean
  /** The template record's version, raised by every saved change; a run remembers the one it copied (O9). */
  revision: number
}

export type Group = { id: string; name: Texts; members: string[] }

/** What a run holds of one step: a copy, so later template changes reach it only when HR applies them (O9). */
export const STEP_STATES = ['open', 'done', 'skipped'] as const
export type StepState = (typeof STEP_STATES)[number]

export type RunStep = {
  key: string
  step: string
  kind: string
  name: Texts
  items: Item[]
  mail?: Mail
  legal?: string
  responsible: Responsible[]
  deadline: Deadline
  after?: string[]
  blocks?: boolean
  /** The day it is due, from the deadline and the run's anchors; null while an anchor is unknown. */
  due: Day | null
  state: StepState
  answers?: Answers
  /** Why a legal step was skipped or a run closed with it open (O10). */
  reason?: string | null
}

/** How a step looks today (§5): late, on time, skipped or done. */
export const STEP_STATUSES = ['late', 'onTime', 'skipped', 'done'] as const
export type StepStatus = (typeof STEP_STATUSES)[number]

/** A finding of the setup check (§1.1), shown in the reader's language by its code. */
export type Problem = { code: string; template?: string; step?: string; item?: string; locale?: string; data?: Record<string, string | number> }
