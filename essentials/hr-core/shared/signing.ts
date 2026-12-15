/** Where a document sent to sign from HR Core stands; `filed` once the signed PDF is in the personnel file. */
export const SIGNING_STATES = ['sent', 'completed', 'filed', 'declined', 'cancelled', 'expired', 'ended', 'failed'] as const
export type SigningState = (typeof SIGNING_STATES)[number]


/**
 * Why a send to sign was refused, as the code of its error and of a bulk send's outcome, so the send dialogs say it in
 * the person's language (OPEN-311). `forbidden`, `not_found` and the signing app's own codes come as they are.
 */
export const SIGN_REFUSALS = ['noSigner', 'templateNoSigner', 'noSigningApp', 'categoryArchived', 'signerUnreachable', 'valuesMissing'] as const
export type SignRefusal = (typeof SIGN_REFUSALS)[number]
