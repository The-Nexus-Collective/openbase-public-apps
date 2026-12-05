import { packFor, type Country } from './core'
import { dePack } from './de/pack'
import { neutralPack } from './neutral'
import type { OffboardingPack } from './offboarding'

/** The countries with offboarding rules. A new country is a new pack here, never a change to the core. */
export const PACKS: Readonly<Record<Country, OffboardingPack>> = { DE: dePack }

export function offboardingPackFor(country: string | null | undefined): OffboardingPack {
  return packFor(PACKS, neutralPack, country)
}
