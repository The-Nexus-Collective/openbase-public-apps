import { NEUTRAL_BASE } from './core'
import { PAPER_EVERYWHERE, type OffboardingPack } from './offboarding'

/** A legal entity in a country without a pack: no stop checks; HR sees that no country rules apply. */
export const neutralPack: OffboardingPack = {
  ...NEUTRAL_BASE,
  stopChecks: () => [],
  claimEnd: () => null,
  representation: null,
  dismissalForms: ['paper'],
  documents: [],
  computed: () => ({}),
  steps: [],
  handovers: [],
  noticePeriod: () => null,
  formOf: (document) => (PAPER_EVERYWHERE.includes(document) ? 'paper' : 'simple'),
  deadlineOf: () => ({ anchor: 'exit', offset: 0, unit: 'days' }),
  applies: () => false,
}
