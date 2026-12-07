import { NEUTRAL_BASE } from './core'
import { BANK_FIELDS } from './fields'
import { noTimeRecords, type PayrollPack } from './payroll'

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
  personalNeeded: [],
  // Generic master data: an identifier for tax and one for insurance as the country knows them, bank details, children.
  fields: {
    category: [],
    tax: [{ key: 'taxId', kind: 'text', maxLength: 40, self: true }],
    insurance: [{ key: 'insuranceNumber', kind: 'text', maxLength: 40, self: true }],
    bank: BANK_FIELDS,
    family: [{ key: 'children', kind: 'children', self: true }],
  },
  employer: [{ key: 'taxNumber', kind: 'text', maxLength: 40 }],
  minimumWage: () => [],
  suggest: () => ({}),
  questions: () => [],
  monthChecks: () => [],
  timeRecords: noTimeRecords,
  timeRecordsExempt: () => null,
  payBand: () => ({ band: null, findings: [] }),
}
