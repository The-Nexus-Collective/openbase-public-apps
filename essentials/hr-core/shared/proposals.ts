/** How a person changes data about themself: at once, as a proposal someone approves, or not at all (HR does it). */
export const SELF_MODES = ['direct', 'approval', 'hr'] as const
export type SelfMode = (typeof SELF_MODES)[number]

/** What a proposal changes: the person's contact, their personal details, an employment's working time, or (by HR) an employment's org values. */
export const PROPOSAL_AREAS = ['contact', 'personalDetails', 'workingTime', 'org'] as const
export type ProposalArea = (typeof PROPOSAL_AREAS)[number]

/** The areas a person changes about themself; `org` is HR's. */
export const SELF_AREAS = ['contact', 'personalDetails', 'workingTime'] as const
export type SelfArea = (typeof SELF_AREAS)[number]

/** Why a proposal took the way it did, when not through an approval. */
export const PROPOSAL_REASONS = ['direct', 'noApprovals', 'noAccount'] as const
export type ProposalReason = (typeof PROPOSAL_REASONS)[number]

export const PROPOSAL_STATES = ['inApproval', 'applied', 'declined', 'withdrawn', 'failed'] as const
export type ProposalState = (typeof PROPOSAL_STATES)[number]

/** What a person changes of their own contact; the work email and the account stay HR's. */
export const CONTACT_FIELDS = ['displayName', 'workPhone'] as const

/** Personal details whose values never leave HR Core in a request: approvers see that they change, not to what. */
export const HEALTH_FIELDS = ['disabilityDegree', 'disabilityEqualStatus', 'disabilityValidUntil', 'disabilitySince', 'disabilityClassPl'] as const

/** The national identifier never leaves HR Core in a request either: approvers see that it changes. */
export const IDENTIFIER_FIELDS = ['nationalIdType', 'nationalId'] as const

/** Without a setting: contact and personal details at once, working time with approval (Till, 2026-12-01). */
export const DEFAULT_MODES: Record<SelfArea, SelfMode> = { contact: 'direct', personalDetails: 'direct', workingTime: 'approval' }

/** The setting of each area on a legal entity. */
export const MODE_FIELDS: Record<SelfArea, 'selfContact' | 'selfDetails' | 'selfWorkingTime'> = { contact: 'selfContact', personalDetails: 'selfDetails', workingTime: 'selfWorkingTime' }

const STRICTNESS: Record<SelfMode, number> = { direct: 0, approval: 1, hr: 2 }

/** A person employed by several legal entities follows the strictest of their settings. */
export function strictest(modes: readonly SelfMode[], fallback: SelfMode): SelfMode {
  return modes.length ? modes.reduce((a, b) => (STRICTNESS[b] > STRICTNESS[a] ? b : a)) : fallback
}

/** The kind HR Core asks Approvals for, which picks the workspace's policy for HR Core. */
export const APPROVAL_KINDS: Record<ProposalArea, string> = { contact: 'contact', personalDetails: 'personal-details', workingTime: 'working-time', org: 'org-change' }
