import { packFor, type Country } from './core'
import { dePack } from './de/pack'
import { neutralPack } from './neutral'
import { plPack } from './pl/pack'
import type { TimePack } from './time'

/** The countries with Time rules. A new country is a new pack here, never a change to the core. */
export const PACKS: Readonly<Record<Country, TimePack>> = { DE: dePack, PL: plPack }

/** The pack for an employment's legal entity country; the neutral pack for any other. */
export function timePackFor(country: string | null | undefined): TimePack {
  return packFor(PACKS, neutralPack, country)
}

/** Every flag kind a country pack reads; HR sets only these (T7). */
export const FLAG_KINDS: readonly string[] = [...new Set(Object.values(PACKS).flatMap((p) => p.flags))].sort()
