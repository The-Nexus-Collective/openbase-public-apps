import type { ContractDefinition } from '@openbase/app-sdk'
import { REFERENCE_KINDS } from './shared/references'

/**
 * `reference@1`, which References defines and holds (O27): another app asks for a job reference for an employment,
 * final at an exit or interim without one, and hears when it is issued or cancelled. Offboarding's reference step
 * calls it when References is installed, and shows a text field otherwise. Never the assessment or the text: the
 * issued reference is filed in HR Core's personnel file. A global name: the HR suite is published in the App Store.
 */
export const referenceContract: ContractDefinition = {
  label: { en: 'job references', de: 'Arbeitszeugnisse', nb: 'attester', pl: 'opinie o pracy' },
  fields: {
    employee: { type: 'ref', ref: 'employee@1', required: true },
    employment: { type: 'ref', ref: 'employment@1', required: true },
    kind: { type: 'enum', values: [...REFERENCE_KINDS], required: true },
    due: { type: 'date' },
    issuedOn: { type: 'date' },
  },
  actions: {
    request: {
      description:
        'Asks for a job reference for an employment: `final` at its end, `interim` while it runs, by `due`. `reference` is the caller’s own id, to match the events. An employment with an open request of the same kind gets that one. Answers the reference. HR of References, and the person for their own interim reference, in a call they make.',
      input: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          kind: { type: 'string', enum: [...REFERENCE_KINDS] },
          due: { type: 'string', format: 'date' },
          reference: { type: 'string', maxLength: 200 },
        },
        required: ['employment', 'kind'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'reference@1' } }, required: ['id'] },
    },
  },
  states: { open: {}, issued: { final: true }, cancelled: { final: true } },
  events: {
    issued: { when: 'enters issued' },
    cancelled: { when: 'enters cancelled' },
  },
}

export const CONTRACTS = { 'reference@1': referenceContract }
