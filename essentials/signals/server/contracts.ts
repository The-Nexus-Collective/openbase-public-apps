import type { FormatsClient } from '@openbase/app-sdk/server'

// The SDK types only the platform's own formats; the GTM contracts this app
// defines are read through this view and every value is narrowed where used.
export type ContractItem = { ref: string; format: string; state: string | null } & Record<string, unknown>

type ContractCall = { status: 'ok'; result: Record<string, unknown> } | { status: 'none' }

export type Contracts = {
  get(ref: string): Promise<ContractItem | null>
  list(format: string, query?: { limit?: number; cursor?: string; where?: Record<string, string>; state?: string }): Promise<{ items: ContractItem[]; next: string | null }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<ContractCall>
}

export function contracts(formats: FormatsClient): Contracts {
  return formats as unknown as Contracts
}

export function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}
