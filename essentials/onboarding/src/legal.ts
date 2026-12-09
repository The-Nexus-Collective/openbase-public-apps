import type { Key } from '../shared/strings'

/** A legal step's country, from its code (`de.OD8.instruction` → `DE`); the code itself is never shown. */
export const legalCountry = (code: string) => code.slice(0, 2).toUpperCase()

/** The legal basis of a legal step in words, e.g. "§ 2 NachwG": the string key for its code. */
export const legalBasis = (code: string) => `basis_${code.replace(/[.-]/g, '_')}` as Key
