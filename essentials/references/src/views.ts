import type { FileRef } from '@openbase/app-sdk'
import type { Category } from '../shared/references'

export type ReferenceView = {
  id: string
  name: string
  employee: string
  employment: string
  person: string | null
  kind: 'final' | 'interim'
  type: 'simple' | 'qualified'
  template: 'employee' | 'trainee' | 'internship'
  language: 'de' | 'en'
  state: 'requested' | 'drafting' | 'final' | 'issued' | 'cancelled' | 'expired'
  due: string | null
  why: string | null
  manager: string | null
  signer: string | null
  signerTitle: string | null
  leads: boolean
  duties: string | null
  values: Record<string, string | null>
  assessment: { grades: Partial<Record<Category, number | null>>; notes: Partial<Record<Category, string>> } | null
  draft: string | null
  reviewed: boolean
  basedOn: string | null
  finalText: string | null
  pdf: FileRef | null
  scan: FileRef | null
  issuedOn: string | null
  deliveredOn: string | null
  delivery: string | null
  filed: boolean
  correctionOf: string | null
  suggested: boolean
  reason: string | null
}

export const STATE_TONE = { requested: 'info', drafting: 'warning', final: 'info', issued: 'success', cancelled: 'neutral', expired: 'neutral' } as const
