/**
 * Where a person's Openbase account stands, as HR Core's list shows it
 * (§12.2): not invited yet, invited (the invitation is open), or joined (the
 * account is linked). A guest invited before the start is not known to HR
 * Core until "Turn into employee" (O3).
 */
export const ACCOUNT_STATUSES = ['none', 'invited', 'joined'] as const
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

export function accountStatusOf(p: { account?: string | null; accountInvite?: string | null }): AccountStatus {
  if (p.account) return 'joined'
  return p.accountInvite ? 'invited' : 'none'
}
