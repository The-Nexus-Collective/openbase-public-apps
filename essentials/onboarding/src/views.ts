import type { Item, RunEvent, StepStatus, Texts } from '../engine'

/** A step as `getRun`, `getStep` and `myTasks` answer it. */
export type StepView = {
  id: string
  run: string
  key: string
  kind: string
  name: Texts
  items: Item[]
  answers: Record<string, string | boolean | null>
  mailMode: 'manual' | 'onDue' | 'afterSteps' | null
  legal: string | null
  blocks: boolean
  due: string | null
  state: 'open' | 'done' | 'skipped'
  status: StepStatus
  people: string[]
  teams: string[]
  doneBy: string | null
  doneAt: string | null
  reason: string | null
  waitingFor: string[]
  /** The names of the steps it waits for, in every language. */
  waitingForNames: Texts[]
  values: Record<string, string | null>
  own: boolean
  /** A document to sign and the caller is the new hire, who signs what HR sends (`getStep` only). */
  signer?: boolean
}

/** A run as `listRuns` and `getRun` answer it. */
export type RunView = {
  id: string
  name: string
  person: string | null
  employee: string
  employment: string
  legalEntity: string | null
  country: string | null
  template: string | null
  start: string | null
  state: 'open' | 'closed' | 'cancelled' | 'expired'
  total: number
  finished: number
  late: number
  supervisor: string | null
  buddy: string | null
  mentor: string | null
  guest: boolean
  repeat: boolean
  invitedAt: string | null
  values: Record<string, string | null>
  reason: string | null
  /** What HR changed that the law cares about, with the reason (HR only). */
  history: RunEvent[]
  closedAt: string | null
  /** The time zone the person's days count in, as the server counts them. */
  zone: string
}

export type RunDetail = { run: RunView; steps: StepView[]; blocking: string[]; legal: string[]; readyToStart: boolean }

export const STATUS_TONE = { late: 'danger', onTime: 'neutral', skipped: 'neutral', done: 'success' } as const
