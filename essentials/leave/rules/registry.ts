import { packFor, type Country } from './core'
import { dePack } from './de/pack'
import type { LeavePack } from './leave'
import { neutralPack } from './neutral'
import { plPack } from './pl/pack'

/** The countries with Leave rules. A new country is a new pack here, never a change to the core. */
export const PACKS: Readonly<Record<Country, LeavePack>> = { DE: dePack, PL: plPack }

/** The pack for an employment's legal entity country; the neutral pack for any other. */
export function leavePackFor(country: string | null | undefined): LeavePack {
  return packFor(PACKS, neutralPack, country)
}
