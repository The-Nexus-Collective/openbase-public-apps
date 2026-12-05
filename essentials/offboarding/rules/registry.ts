import { packFor, type Country } from './core'
import { dePack } from './de/pack'
import { neutralPack } from './neutral'
import { COMMON_STEPS, type OffboardingPack } from './offboarding'
import { plPack } from './pl/pack'

/** The countries with offboarding rules. A new country is a new pack here, never a change to the core. */
export const PACKS: Readonly<Record<Country, OffboardingPack>> = { DE: dePack, PL: plPack }

/** Every exit document of every pack: each has its title, labels and texts in every language. */
export const DOCUMENTS = Object.values(PACKS).flatMap((p) => p.documents)

export function offboardingPackFor(country: string | null | undefined): OffboardingPack {
  return packFor(PACKS, neutralPack, country)
}

/** Every legal step of every pack: each has its name and item labels in every language. */
export const LEGAL_STEPS = Object.values(PACKS).flatMap((p) => p.steps)

/** Every hand-over step of every pack, named in every language too. */
export const HANDOVERS = [...Object.values(PACKS).flatMap((p) => p.handovers), ...COMMON_STEPS]
