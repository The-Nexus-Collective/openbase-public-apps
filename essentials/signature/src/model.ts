import type { FileRef } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk'
import type { FieldType } from '../shared/types'
import type { UiStrings } from './strings'

export type DocStatus = 'draft' | 'sent' | 'completed' | 'declined' | 'cancelled' | 'expired'
export type View = 'toSign' | 'all' | 'drafts' | 'sent' | 'completed' | 'ended' | 'templates'

export type Summary = {
  id: string
  title: string
  kind: 'document' | 'template'
  status: DocStatus
  owner: string
  updatedAt: string
  sentAt: string | null
  completedAt: string | null
  expiresAt: string | null
  signed: number
  signers: number
  myTurn: string | null
}

export type SignerRow = {
  id: string
  position: number
  name: string
  address: string | null
  person: string | null
  role: string | null
  status: 'pending' | 'signed' | 'declined'
  current: boolean
  viewedAt: string | null
  signedAt: string | null
  reason: string | null
  mailState: keyof UiStrings['mailState'] | null
  fields: number
}

export type FieldRow = { id: string; signer: string | null; type: FieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; options: string | null; value: string | null; key: string | null; filled: boolean }

export type DocumentView = {
  document: Summary & {
    message: string | null
    order: 'sequential' | 'parallel'
    language: string
    verifyEmail: boolean
    remindEvery: number
    expiresIn: number | null
    reason: string | null
    sha256: string | null
    file: FileRef
    signedFile: FileRef | null
    certificate: FileRef | null
    viewers: string[]
    public: boolean
    reference: string | null
    subject: string | null
    mine: boolean
    converting: boolean
    wordKeys: string[] | null
  }
  signers: SignerRow[]
  fields: FieldRow[]
  activity: Array<{ at: string; kind: string; name: string | null; address: string | null; actor: string | null; detail: string | null }>
}

export const DOC_COLLECTIONS = ['documents', 'signers', 'fields', 'activities'] as const

export type SubjectRequestRow = {
  id: string
  title: string
  state: DocStatus
  status: DocStatus
  signerCount: number
  signedCount: number
  sentAt: string | null
  completedAt: string | null
  expiresAt: string | null
  owner: string
  createdAt: string
  updatedAt: string
  myTurn: string | null
}

export type SubjectRequestsPage = {
  items: SubjectRequestRow[]
  next: string | null
}

export function statusTone(status: DocStatus): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
  if (status === 'completed') return 'success'
  if (status === 'sent') return 'info'
  if (status === 'declined' || status === 'expired') return 'danger'
  if (status === 'cancelled') return 'warning'
  return 'neutral'
}

/** The message of a refused call, for a notice. */
export function problem(err: unknown, fallback: string): string {
  if (err instanceof OpenBaseError) {
    const issues = (err.issues ?? []).slice(0, 3).join('; ')
    return [err.message, issues].filter(Boolean).join(': ') || fallback
  }
  return fallback
}
