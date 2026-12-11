import type { FormatsClient } from '@openbase/app-sdk/server'

// The SDK types only the platform's own formats; the GTM contracts this app
// defines are read through this view and every value is narrowed where used.
export type ContractItem = { ref: string; format: string; state: string | null } & Record<string, unknown>

type ContractCall = { status: 'ok'; result: Record<string, unknown> } | { status: 'none' }

export type ContractChangeItem =
  | ({ ref: string; version: number; removed: true } & Record<string, unknown>)
  | (ContractItem & { version?: number; removed?: false })

export type Contracts = {
  get(ref: string): Promise<ContractItem | null>
  list(format: string, query?: { limit?: number; cursor?: string; where?: Record<string, string>; state?: string }): Promise<{ items: ContractItem[]; next: string | null }>
  changes(format: string, query?: { cursor?: string; limit?: number }): Promise<{ items: ContractChangeItem[]; cursor: string; more: boolean }>
  call(format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<ContractCall>
}

export const FORMAT_PAGE_LIMIT = 100

export function contracts(formats: FormatsClient): Contracts {
  return formats as unknown as Contracts
}

export function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Paginates a shared contract collection in gateway-safe batches (<= 100 per page).
 * Never swallows gateway errors so read failures surface clearly to callers.
 */
export async function listAllFormat(
  client: Pick<Contracts, 'list'>,
  format: string,
  opts: { where?: Record<string, string>; state?: string; pageSize?: number; maxPages?: number } = {},
): Promise<ContractItem[]> {
  const limit = Math.min(Math.max(1, Math.trunc(opts.pageSize ?? FORMAT_PAGE_LIMIT)), FORMAT_PAGE_LIMIT)
  const maxPages = Math.max(1, Math.trunc(opts.maxPages ?? 10))
  const all: ContractItem[] = []
  let cursor: string | null = null
  for (let page = 0; page < maxPages; page++) {
    const res = await client.list(format, {
      limit,
      ...(opts.where ? { where: opts.where } : {}),
      ...(opts.state ? { state: opts.state } : {}),
      ...(cursor ? { cursor } : {}),
    })
    all.push(...res.items)
    cursor = res.next
    if (!cursor) break
  }
  return all
}
