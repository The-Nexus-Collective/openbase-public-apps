/** Where a document sent to sign from HR Core stands; `filed` once the signed PDF is in the personnel file. */
export const SIGNING_STATES = ['sent', 'completed', 'filed', 'declined', 'cancelled', 'expired', 'ended', 'failed'] as const
export type SigningState = (typeof SIGNING_STATES)[number]

