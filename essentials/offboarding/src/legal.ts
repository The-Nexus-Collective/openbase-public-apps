import type { Key } from '../shared/strings'

/** A legal step's country, from its code (`de.OD29.property` → `DE`); the code itself is never shown. */
export const legalCountry = (code: string) => code.slice(0, 2).toUpperCase()

/** The legal basis of a legal step or stop check in words, e.g. "§ 4 KSchG": the string key for its code. */
export const legalBasis = (code: string) => `basis_${code.replace(/[.-]/g, '_')}` as Key
