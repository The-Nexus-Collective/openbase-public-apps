import { NEUTRAL_BASE } from './core'
import type { LeavePack } from './leave'

/**
 * Leave for a legal entity in a country without a pack, or without a country: days as the unit, no statutory
 * grants or types, no expiry, reductions, sickness duties or year checks. The yearly days are HR Core's
 * contractual days with the company's policy; the days left at exit are the only exit figure. Nothing of any
 * country's law applies, and HR sees that no country rules are active.
 */
export const neutralPack: LeavePack = {
  ...NEUTRAL_BASE,
  types: [],
  rules: [],
  unit: () => ({ unit: 'days', halfDays: true }),
  entitlement: () => [],
  reductions: () => [],
  afterYear: () => ({ expiresOn: null, overdueFrom: null, notices: [], deadlines: [] }),
  sickness: () => ({ reportBy: null, certificateFrom: null, certificate: 'paper', counters: [], findings: [] }),
  yearChecks: () => [],
  exitFigures: ({ left }) => ({ inLieu: Math.max(0, left), figures: {} }),
}
