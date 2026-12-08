import { NEUTRAL_BASE } from './core'
import { NEUTRAL_PAST_START_DAYS, PAPER_EVERYWHERE, type OnboardingPack } from './onboarding'

/** A legal entity in a country without a pack: no legal steps; HR sees that no country rules apply. */
export const neutralPack: OnboardingPack = {
  ...NEUTRAL_BASE,
  steps: [],
  handovers: [],
  deadlineOf: () => ({ anchor: 'start', offset: 0, unit: 'days' }),
  applies: () => false,
  pastStartDays: () => NEUTRAL_PAST_START_DAYS,
  formOf: (document) => (document === 'contract' || PAPER_EVERYWHERE.includes(document) ? 'paper' : 'simple'),
}
