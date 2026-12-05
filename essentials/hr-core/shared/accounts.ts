/**
 * Where a person's Openbase account stands, as HR Core's list shows it
 * (§12.2): not invited yet, a guest before the start (another app such as
 * Onboarding invited them at their private email and told HR Core), invited
 * (HR Core's invitation to the work email is open), or joined (the account
 * is linked).
 */
export const ACCOUNT_STATUSES = ['none', 'guest', 'invited', 'joined'] as const
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

export function accountStatusOf(p: { account?: string | null; accountInvite?: string | null; accountGuest?: string | null }): AccountStatus {
  if (p.account) return 'joined'
  if (p.accountInvite) return 'invited'
  return p.accountGuest ? 'guest' : 'none'
}
