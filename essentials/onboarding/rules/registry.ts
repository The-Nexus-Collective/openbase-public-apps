import { packFor, type Country } from './core'
import { dePack } from './de/pack'
import { neutralPack } from './neutral'
import type { OnboardingPack } from './onboarding'
import { plPack } from './pl/pack'

/** The countries with onboarding rules. A new country is a new pack here, never a change to the core. */
export const PACKS: Readonly<Record<Country, OnboardingPack>> = { DE: dePack, PL: plPack }

export function onboardingPackFor(country: string | null | undefined): OnboardingPack {
  return packFor(PACKS, neutralPack, country)
}

/** Every legal step of every pack: each has its name and item labels in every language. */
export const LEGAL_STEPS = Object.values(PACKS).flatMap((p) => p.steps)

/** Every hand-over step of every pack, named in every language too. */
export const HANDOVERS = Object.values(PACKS).flatMap((p) => p.handovers)
