import type { FileRef } from '@openbase/app-sdk'
import type { FieldType, FieldValue, SigningField } from '../../shared/types'

/** Where the canvas gets the PDF: a file it may read, or its bytes for guests, who read no files. */
export type PdfSource = { file: FileRef } | { base64: string; name: string }

export type EditorSigner = { id: string; label: string }

export type EditorField = {
  key: string
  id?: string
  signer: string | null
  type: FieldType
  page: number
  x: number
  y: number
  w: number
  h: number
  required: boolean
  label: string | null
  options: string | null
  value: string | null
  /** What fills a value field of a template, e.g. `employee.firstName`. */
  valueKey: string | null
}

/** `template`: value fields may be placed, which documents started from it fill. */
export type PrepareProps = { source: PdfSource; signers: EditorSigner[]; fields: EditorField[]; saving: boolean; savedAt: number; template: boolean }
export type PrepareMessage = { type: 'save'; fields: EditorField[] } | { type: 'dirty'; dirty: boolean }

export type Download = { name: string; base64: string; label: string }

export type FillProps = {
  source: PdfSource
  fields: SigningField[]
  /** Language of the texts, the document's for guests. */
  locale: string
  /** Fills a name field before the signer types it. */
  prefill: { name: string; email: string }
  /** `view` shows the PDF only, e.g. once it is signed. */
  mode: 'sign' | 'view'
  downloads: Download[]
}
export type FillMessage = { type: 'values'; values: Record<string, FieldValue>; missing: number }

/** Distinct colours per signer, in signing order. */
export const SIGNER_COLORS = ['#7c3aed', '#0891b2', '#ea580c', '#16a34a', '#db2777', '#2563eb', '#ca8a04', '#dc2626']
export const colorOf = (index: number) => SIGNER_COLORS[index % SIGNER_COLORS.length]!
