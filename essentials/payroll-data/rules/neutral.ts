import { NEUTRAL_BASE } from './core'
import type { PayrollPack } from './payroll'

/**
 * Payroll data for a legal entity in a country without a pack, or without a
 * country: generic master data, the month close and the CSV export (P2). No
 * minimum wage, no bands, no categories; HR sees that no country rules are
 * active, and nothing is deleted until HR sets a period.
 */
export const neutralPack: PayrollPack = {
  ...NEUTRAL_BASE,
  rules: [],
  categories: [],
  minimumWage: () => [],
  payBand: () => ({ band: null, findings: [] }),
}
