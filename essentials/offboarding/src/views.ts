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
  values: Record<string, string | null>
  own: boolean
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
  exit: string | null
  lastWorkingDay: string | null
  noticeOn: string | null
  state: 'open' | 'closed' | 'cancelled' | 'expired'
  total: number
  finished: number
  late: number
  supervisor: string | null
  released: boolean
  withdrawn: boolean
  hearing: { heardOn: string; kind: 'ordinary' | 'extraordinary'; answer: 'none' | 'agreed' | 'concerns' | 'objection'; answerOn: string | null } | null
  consents: Partial<Record<'severeDisability' | 'maternity' | 'parentalLeave', string>> | null
  dismissal: { sentOn: string; form?: 'paper' | 'qualified'; deliveredOn: string | null; how: string; claimEnd: string | null; reasons: Record<string, string> } | null
  values: Record<string, string | null>
  reason: string | null
  /** What HR changed that the law cares about, with the reason (HR only). */
  history: RunEvent[]
  closedAt: string | null
  /** The time zone the person's days count in, as the server counts them. */
  zone: string
}

export type RunDetail = { run: RunView; steps: StepView[]; blocking: string[]; legal: string[]; dismissalReady: boolean }

export const STATUS_TONE = { late: 'danger', onTime: 'neutral', skipped: 'neutral', done: 'success' } as const

/** A stop check as `stopChecks` answers it (OD19, OD20). */
export type StopCheckView = { code: string; obligation: string; state: 'ok' | 'open' | 'unknown'; until?: string; needs?: string; consent?: string }
