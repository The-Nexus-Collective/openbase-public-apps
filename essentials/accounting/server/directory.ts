import type { OpenbaseContracts } from '../openbase.contracts'
import { clean, fail, type Ctx } from './policy'

type Contract = keyof OpenbaseContracts
type Shared = OpenbaseContracts[Contract]['record']
type Directory = {
  list(key: Contract, query: { limit: number }): Promise<{ items: Shared[] }>
  get(ref: string): Promise<(Shared & { format: Contract }) | null>
}
export const directory = (ctx: Ctx) => ctx.formats as unknown as Directory

export async function partyName(ctx: Ctx, partner?: string | null, manual?: string | null) {
  const linked = partner ? await directory(ctx).get(partner) : null
  if (partner != null && (!linked || linked.format !== 'organization@1' || linked.ref !== partner))
    return fail(ctx, 'invalid')
  const name = clean((linked ? linked.name : manual) ?? '')
  if (!name || name.length > 160) return fail(ctx, 'invalid')
  return name
}

export function documentKey(partner: string | null | undefined, party: string, number: string) {
  return JSON.stringify(partner ? ['organization', partner, number] : [party.toLowerCase(), number])
}
