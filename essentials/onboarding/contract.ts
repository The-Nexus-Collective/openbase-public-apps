import type { ContractDefinition } from '@openbase/app-sdk'
import { KINDS } from './shared/onboarding'

/**
 * `onboarding-step@1`, which Onboarding defines and holds (O21): each step of a person's onboarding as another app
 * of the workspace sees it, e.g. an Equipment app hearing that a laptop step was given or done, a Surveys app the
 * feedback step. One record per step of a run, with who it is given to, its due day and its state; events when it is
 * assigned, falls overdue, is completed or skipped. Never the answers or what a step shows of the person (O5). Only
 * apps HR names read it. A global name: Onboarding is published in the App Store.
 */
export const onboardingStepContract: ContractDefinition = {
  label: { en: 'onboarding steps', de: 'Onboarding-Schritte', nb: 'onboardingsteg', pl: 'kroki onboardingu' },
  fields: {
    employee: { type: 'ref', ref: 'employee@1', required: true },
    employment: { type: 'ref', ref: 'employment@1', required: true },
    key: { type: 'string', required: true },
    step: { type: 'string' },
    kind: { type: 'enum', values: [...KINDS], required: true },
    legal: { type: 'string' },
    due: { type: 'date' },
    people: { type: 'people' },
  },
  actions: {},
  states: { assigned: {}, overdue: {}, done: { final: true }, skipped: { final: true } },
  events: {
    assigned: { when: 'enters assigned' },
    overdue: { when: 'enters overdue' },
    completed: { when: 'enters done' },
    skipped: { when: 'enters skipped' },
    changed: {},
  },
}

export const CONTRACTS = { 'onboarding-step@1': onboardingStepContract }
