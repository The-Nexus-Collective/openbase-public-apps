import { NEUTRAL_BASE } from './core'
import type { OffboardingPack } from './offboarding'

/** A legal entity in a country without a pack: no stop checks; HR sees that no country rules apply. */
export const neutralPack: OffboardingPack = {
  ...NEUTRAL_BASE,
  stopChecks: () => [],
  claimEnd: () => null,
  documents: [],
  computed: () => ({}),
  steps: [],
  handovers: [],
  noticePeriod: () => null,
  deadlineOf: () => ({ anchor: 'exit', offset: 0, unit: 'days' }),
  applies: () => false,
}
