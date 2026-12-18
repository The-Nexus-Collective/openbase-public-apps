import type { Money } from '@openbase/app-sdk'
import type { CategoryBasis } from '../shared/categories'
import type { Scores, Weights } from '../shared/pay'

export type Job = { ref: string; name: string; family: string | null; track: string | null; level: string | null; levelRank: number | null; grade: string | null }
export type Place = { ref: string; name: string; legalEntity?: string | null; currency?: string | null; isDefault?: boolean }
export type BandView = { id: string; job: string; jobName: string | null; legalEntity: string | null; location: string | null; min: Money; mid: Money; midGiven: boolean; max: Money; validFrom: string; note: string | null }
export type BandData = { today: string; own?: string[]; jobs: Job[]; legalEntities: Place[]; locations: Place[]; teams?: { ref: string; name: string }[]; bands: BandView[] }

export type Standing = 'below' | 'within' | 'above' | 'noJob' | 'noBand' | 'noPay' | 'otherCurrency'
export type PositionView = {
  employment: string
  employee: string
  name: string
  job: string | null
  jobName: string | null
  jobTitle: string | null
  grade: string | null
  legalEntity: string | null
  location: string | null
  hourly: boolean
  pay: Money | null
  band: BandView | null
  position: number | null
  compaRatio: number | null
  standing: Standing
}
export type Positions = { day: string; people: boolean; positions: PositionView[] }

export type EvaluationView = { id: string; scores: Scores | null; total: number | null; category: string | null; evaluatedOn: string | null; note: string | null }
export type CategoryView = { id: string; name: string; legalEntity?: string | null; basis: CategoryBasis; description?: string | null; agreedWith?: string | null; agreedOn?: string | null; confirmedOn?: string | null; jobs: string[] }
export type EvaluationData = {
  today: string
  weights: Weights
  categoryWidth: number
  weightsSet: boolean
  legalEntities: Place[]
  jobs: (Job & { evaluation: EvaluationView | null })[]
  categories: CategoryView[]
}
export type Suggestions = { byScore: { from: number; to: number; jobs: { job: string; name: string; total: number }[] }[]; byGrade: { grade: string | null; jobs: { job: string; name: string }[] }[] }

/** A level as one line: track, level and grade, e.g. Specialist · Senior · G7. */
export const levelLabel = (j: Pick<Job, 'track' | 'level' | 'grade'>): string => [j.track, j.level, j.grade].filter(Boolean).join(' · ')

/** The tone a standing is drawn in: inside the band is good, outside asks for a look, no position is neutral. */
export const STANDING_TONES = { within: 'success', below: 'warning', above: 'info', noJob: 'neutral', noBand: 'neutral', noPay: 'neutral', otherCurrency: 'neutral' } as const
