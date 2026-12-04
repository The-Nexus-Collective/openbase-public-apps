import { packFor, type Country } from './core'
import { dePack } from './de/pack'
import { neutralPack } from './neutral'
import type { PayrollPack } from './payroll'
import { plPack } from './pl/pack'

/** The countries with payroll rules. A new country is a new pack here, never a change to the core. */
export const PACKS: Readonly<Record<Country, PayrollPack>> = { DE: dePack, PL: plPack }

/** The pack for an employment's legal entity country; the neutral pack for any other. */
export function payrollPackFor(country: string | null | undefined): PayrollPack {
  return packFor(PACKS, neutralPack, country)
}

/** Every finding code of every pack: each has a string in every language. */
export const RULE_CODES: readonly string[] = [...new Set(Object.values(PACKS).flatMap((p) => p.rules))].sort()

/** Every payroll category of every pack: each has a string in every language. */
export const CATEGORY_KEYS: readonly string[] = Object.values(PACKS).flatMap((p) => p.categories.map((c) => c.key))
