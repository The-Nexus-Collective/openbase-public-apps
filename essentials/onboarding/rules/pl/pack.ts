import { createValues, type DatedValue } from '../core'
import { packFunctions, PAPER_EVERYWHERE, type Handover, type LegalStep, type OnboardingPack } from '../onboarding'
import table from './values.json'

/**
 * Poland at the start (obligations-pl.md OP1–OP18, next to PL1–PL44): what must
 * be done before admission to work blocks "Ready to start": the contract in
 * writing, the medical exam, BHP training, the safety rules, the work
 * regulations, the right to work. Checked against sources, as of its `asOf` date (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

const HR = [{ role: 'hr' as const }]
const MANAGER = [{ role: 'manager' as const }]
const always = { always: true as const }
const foreigner = { fact: 'foreigner' as const, is: true }
const ask = { ask: true as const }

const STEPS: LegalStep[] = [
  { code: 'pl.OP1.contract', obligation: 'OP1', items: [{ key: 'signed', type: 'checkbox', required: true }, { key: 'scan', type: 'upload', required: true, file: 'contract' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP1-before-days', unit: 'days', sign: -1 }, blocks: true, when: always, form: 'paper' },
  { code: 'pl.OP2.oip', obligation: 'OP2', items: [{ key: 'notified', type: 'checkbox', required: true }, { key: 'on', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'pl.onboarding.OP2-oip-workdays', unit: 'workingDays' }, when: { fact: 'beyondFixedTermLimits', is: true } },
  { code: 'pl.OP3.medical', obligation: 'OP3', items: [{ key: 'referral', type: 'checkbox', required: true }, { key: 'certificateOn', type: 'date', required: true }, { key: 'validUntil', type: 'date' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP3-before-days', unit: 'days', sign: -1 }, blocks: true, when: always },
  { code: 'pl.OP4.sanitary', obligation: 'OP4', items: [{ key: 'certificateOn', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP4-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'foodWork', is: true } },
  { code: 'pl.OP5.bhp', obligation: 'OP5', items: [{ key: 'generalOn', type: 'date', required: true }, { key: 'jobOn', type: 'date' }, { key: 'card', type: 'upload', required: true, file: 'qualification', part: 'b' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP5-before-days', unit: 'days', sign: -1 }, blocks: true, when: always },
  { code: 'pl.OP6.safetyRules', obligation: 'OP6', items: [{ key: 'confirmed', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP6-before-days', unit: 'days', sign: -1 }, blocks: true, when: always, form: 'confirm' },
  { code: 'pl.OP7.regulations', obligation: 'OP7', items: [{ key: 'confirmed', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP7-before-days', unit: 'days', sign: -1 }, blocks: true, when: always, form: 'confirm' },
  { code: 'pl.OP8.firstDay', obligation: 'OP8', items: [{ key: 'duties', type: 'checkbox', required: true }, { key: 'equalTreatment', type: 'checkbox', required: true }], responsible: MANAGER, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP8-days', unit: 'days' }, when: always },
  { code: 'pl.OP9.monitoring', obligation: 'OP9', items: [{ key: 'terms', type: 'text' }, { key: 'informed', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP9-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'monitoring', is: true }, form: 'confirm' },
  { code: 'pl.OP10.data', obligation: 'OP10', items: [{ key: 'statement', type: 'detail', required: true }, { key: 'privacy', type: 'checkbox', required: true }], responsible: [{ role: 'person' }, { role: 'hr' }], deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP10-days', unit: 'days' }, when: always },
  { code: 'pl.OP13.rightToWork', obligation: 'OP13', items: [{ key: 'checked', type: 'checkbox', required: true }, { key: 'validUntil', type: 'date' }, { key: 'copy', type: 'upload', required: true, file: 'identity' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP13-before-days', unit: 'days', sign: -1 }, blocks: true, when: foreigner },
  { code: 'pl.OP14.language', obligation: 'OP14', items: [{ key: 'version', type: 'checkbox', required: true }, { key: 'union', type: 'checkbox', required: true }, { key: 'copySent', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP14-before-days', unit: 'days', sign: -1 }, blocks: true, when: foreigner },
  { code: 'pl.OP15.notice', obligation: 'OP15', items: [{ key: 'notified', type: 'checkbox', required: true }, { key: 'on', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'pl.onboarding.OP15-days', unit: 'days' }, when: foreigner },
  { code: 'pl.OP17.conditions', obligation: 'OP17', items: [{ key: 'how', type: 'text' }, { key: 'time', type: 'text' }, { key: 'handedOver', type: 'checkbox', required: true }, { key: 'on', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP17-days', unit: 'days' }, when: always, form: 'text' },
  { code: 'pl.OP17.insurers', obligation: 'OP17', items: [{ key: 'handedOver', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'pl.onboarding.OP17-insurers-days', unit: 'days' }, when: always, form: 'text' },
  { code: 'pl.OP18.periodicLeads', obligation: 'OP18', items: [{ key: 'on', type: 'date', required: true }, { key: 'certificate', type: 'upload', file: 'qualification', part: 'b' }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'pl.onboarding.OP18-leads-months', unit: 'months' }, when: { fact: 'leads', is: true } },
  { code: 'pl.OP35.previousCertificate', obligation: 'OP35', items: [{ key: 'received', type: 'checkbox', required: true }, { key: 'certificate', type: 'upload', file: 'other', part: 'b' }, { key: 'leaveDays', type: 'textField' }, { key: 'onDemandDays', type: 'textField' }, { key: 'childcareDays', type: 'textField' }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'pl.onboarding.OP35-days', unit: 'days' }, when: ask },
  { code: 'pl.OP18.periodic', obligation: 'OP18', items: [{ key: 'on', type: 'date', required: true }, { key: 'certificate', type: 'upload', file: 'qualification', part: 'b' }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'pl.onboarding.OP18-others-months', unit: 'months' }, when: { fact: 'leads', is: false } },
]

/** Hand-overs to Payroll data (OP16): the person enters their data there (O4); HR confirms ZUS, PPK and PIT-2. */
const HANDOVERS: Handover[] = [
  { code: 'pl.sign.confirmations', obligations: [], sign: 'confirmation', items: [{ key: 'template', type: 'document' }, { key: 'documentType', type: 'document' }], responsible: [{ role: 'hr' }, { role: 'person' }], deadline: { anchor: 'start', offsetKey: 'pl.onboarding.sign-days', unit: 'days', sign: -1 } },
  { code: 'pl.payroll.details', obligations: ['OP16'], items: [{ key: 'entered', type: 'detail', required: true }], responsible: [{ role: 'person' }], deadline: { anchor: 'start', offsetKey: 'pl.onboarding.handover-details-days', unit: 'days', sign: -1 } },
  { code: 'pl.payroll.registrations', obligations: ['OP16'], items: [{ key: 'confirmed', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'pl.onboarding.handover-registrations-days', unit: 'days' } },
]

export const plPack: OnboardingPack = {
  country: 'PL',
  firstDay: '2023-01-01',
  values: VALUES,
  rooms: [],
  flags: [],
  asOf: '2026-12-08',
  retention: () => null,
  steps: STEPS,
  handovers: HANDOVERS,
  ...packFunctions(values, 'PL'),
  fixedTermLimits: (on) => ({ contracts: values.get<number>('pl.onboarding.OP2-max-contracts', on), months: values.get<number>('pl.onboarding.OP2-max-months', on) }),
  // Art. 29 § 2 KP: the contract in writing, which simple e-signing never meets (art. 78 KC); art. 101³ KP: a
  // non-compete in writing, else void. Acknowledgements and policies may be signed simply.
  formOf: (document) => (document === 'contract' || PAPER_EVERYWHERE.includes(document) ? 'paper' : 'simple'),
}
