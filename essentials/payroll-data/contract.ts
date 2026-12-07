import type { ContractDefinition } from '@openbase/app-sdk'
import { AREAS } from './rules/fields'
import { TIME_RECORDS_REASONS } from './rules/payroll'

/**
 * `payroll-facts@1`, which Payroll data defines and holds: narrow answers
 * other apps of the HR suite need from payroll master data, never the data
 * itself (P3, P5, P6). Leave asks whether someone is statutorily insured
 * (who gets an eAU) and how many children under an age they have; Time asks
 * whether MiLoG records are required. A record is only that a dated area of
 * payroll data exists for an employment, never its values. Apps call as
 * themselves only where a payroll admin allowed them. A global name: the HR
 * suite is published in the App Store.
 */

const date = { type: 'string', format: 'date' } as const
const employment = { type: 'string', ref: 'employment@1' } as const

export const payrollFactsContract: ContractDefinition = {
  label: { en: 'payroll facts', de: 'Lohnfakten', nb: 'lønnsfakta', pl: 'fakty płacowe' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    area: { type: 'enum', values: [...AREAS], required: true },
    validFrom: { type: 'date', required: true },
  },
  actions: {
    insurance: {
      description:
        'How the person of an employment is health insured on a day (today when `on` is empty): `statutory`, `private` or `other`, or `unknown` when Payroll data does not know (no entry, or a country that keeps no insurance kind). In Germany only the statutorily insured get an eAU (§ 109 SGB IV); the others hand in paper (P6). Never the insurer or any number.',
      apps: true,
      input: { type: 'object', properties: { employment, on: date }, required: ['employment'] },
      output: { type: 'object', properties: { kind: { type: 'string', enum: ['statutory', 'private', 'other', 'unknown'] } }, required: ['kind'] },
    },
    children: {
      description:
        'How many children of the person of an employment are younger than `ageUnder` years on a day, and whether the person is a single parent, as the person or HR entered them in Payroll data (P5). `known` is false when Payroll data holds no family data for the employment: the caller then keeps its own figure. Never names or birth dates.',
      apps: true,
      input: { type: 'object', properties: { employment, on: date, ageUnder: { type: 'number', minimum: 1, maximum: 30 } }, required: ['employment', 'ageUnder'] },
      output: { type: 'object', properties: { known: { type: 'boolean' }, count: { type: 'number' }, singleParent: { type: 'boolean' } }, required: ['known', 'count', 'singleParent'] },
    },
    minimumWageRecords: {
      description:
        'Whether the employer must record the start, end and length of daily working time of an employment on a day (§ 17 (1) MiLoG), and why (`reason`): `mini-job` or `short-term` from its payroll category (§ 8 (1) SGB IV), `sector` when the legal entity is in a sector of § 2a SchwarzArbG; `above-threshold` or `above-threshold-year` when the MiLoDokV pay exception lifts that duty (§ 1 (1) MiLoDokV: regular monthly pay above the threshold, or above the lower one for the last twelve full months); `none` otherwise. `known` is false when neither category nor sector tells: the caller then keeps its own setting. Never the pay.',
      apps: true,
      input: { type: 'object', properties: { employment, on: date }, required: ['employment'] },
      // `reason` came after the first release; callers that read only `required` are unchanged.
      output: { type: 'object', properties: { known: { type: 'boolean' }, required: { type: 'boolean' }, reason: { type: 'string', enum: [...TIME_RECORDS_REASONS] } }, required: ['known', 'required'] },
    },
  },
}

export const CONTRACTS = { 'payroll-facts@1': payrollFactsContract }
