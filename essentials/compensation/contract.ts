import type { ContractDefinition } from '@openbase/app-sdk'

/**
 * The pay range of a job for job postings (C13), defined and held by HR Compensation: the salary band of a job of
 * HR Core's catalog for a legal entity, a location or everywhere, from a day: minimum and maximum of a year's gross
 * base pay at full time, in one currency. No person's data. Applicants are owed it before the interview in Poland
 * (Art. 18³ᶜᵃ Kodeks pracy) and under Art. 5 of Directive 2023/970. Other apps (Recruiting, a careers page) read
 * it as themselves once HR names them in Compensation's Settings; people with HR (compensation) read it too.
 */
export const payRangeContract: ContractDefinition = {
  label: { en: 'pay ranges', de: 'Gehaltsspannen', nb: 'lønnsspenn', pl: 'widełki płacowe' },
  fields: {
    job: { type: 'ref', ref: 'job@1', required: true },
    legalEntity: { type: 'ref', ref: 'legal-entity@1' },
    location: { type: 'ref', ref: 'location@1' },
    min: { type: 'money', required: true },
    max: { type: 'money', required: true },
    validFrom: { type: 'date', required: true },
  },
  actions: {},
}

export const CONTRACTS = { 'pay-range@1': payRangeContract }
