import { NEUTRAL_BASE } from './core'
import type { OnboardingPack } from './onboarding'

/** A legal entity in a country without a pack: no legal steps; HR sees that no country rules apply. */
export const neutralPack: OnboardingPack = {
  ...NEUTRAL_BASE,
  steps: [],
  handovers: [],
  deadlineOf: () => ({ anchor: 'start', offset: 0, unit: 'days' }),
  applies: () => false,
}
