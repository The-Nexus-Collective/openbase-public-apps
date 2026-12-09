/**
 * The value of a Select's "all", "any" or "by the rules" option. The SDK's Select shows an empty value as its
 * placeholder ("Choose…") even when an option has it, so such an option gets a value of its own (OPEN-267, finding 7).
 */
export const ANY = '*'

/** A Select's value as the app keeps it: `null` for the "any" option. */
export const picked = (value: string): string | null => (value === ANY || value === '' ? null : value)
