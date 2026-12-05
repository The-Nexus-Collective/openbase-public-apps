import { packFor, type Country } from './core'
import { dePack } from './de/pack'
import { neutralPack } from './neutral'
import type { OffboardingPack } from './offboarding'
import { plPack } from './pl/pack'

/** The countries with offboarding rules. A new country is a new pack here, never a change to the core. */
export const PACKS: Readonly<Record<Country, OffboardingPack>> = { DE: dePack, PL: plPack }

/** Every exit document of every pack: each has its title, labels and texts in every language. */
export const DOCUMENTS = Object.values(PACKS).flatMap((p) => p.documents)

export function offboardingPackFor(country: string | null | undefined): OffboardingPack {
  return packFor(PACKS, neutralPack, country)
}
