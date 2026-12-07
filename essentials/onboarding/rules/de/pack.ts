import { createValues, type DatedValue } from '../core'
import { packFunctions, PAPER_EVERYWHERE, type Handover, type LegalStep, type OnboardingPack } from '../onboarding'
import table from './values.json'

/**
 * Germany at the start (obligations-de.md OD1–OD17): the legal steps of a
 * German hire with their deadlines as dated values and the conditions that
 * turn them on. Not legal advice; a lawyer reviews it before go-live (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

const HR = [{ role: 'hr' as const }]
const MANAGER = [{ role: 'manager' as const }]
const always = { always: true as const }
const ask = { ask: true as const }

const STEPS: LegalStep[] = [
  { code: 'de.OD1.first', obligation: 'OD1', items: [{ key: 'how', type: 'text' }, { key: 'handedOver', type: 'checkbox', required: true }, { key: 'on', type: 'date', required: true }, { key: 'receipt', type: 'upload', file: 'contract' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD1-first-days', unit: 'days' }, blocks: true, when: always, form: 'text' },
  { code: 'de.OD1.second', obligation: 'OD1', items: [{ key: 'how', type: 'text' }, { key: 'handedOver', type: 'checkbox', required: true }, { key: 'on', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD1-second-days', unit: 'days' }, when: always, form: 'text' },
  { code: 'de.OD1.rest', obligation: 'OD1', items: [{ key: 'how', type: 'text' }, { key: 'handedOver', type: 'checkbox', required: true }, { key: 'on', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD1-rest-months', unit: 'months' }, when: always, form: 'text' },
  { code: 'de.OD2.paper', obligation: 'OD2', items: [{ key: 'signedOnPaper', type: 'checkbox', required: true }, { key: 'scan', type: 'upload', required: true, file: 'contract' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD2-paper-days', unit: 'days' }, blocks: true, when: { fact: 'sector', is: true }, form: 'paper' },
  { code: 'de.OD3.change', obligation: 'OD3', items: [{ key: 'how', type: 'text' }, { key: 'handedOver', type: 'checkbox', required: true }, { key: 'on', type: 'date', required: true }, { key: 'receipt', type: 'upload', file: 'contract' }], responsible: HR, deadline: { anchor: 'hired', offsetKey: 'de.onboarding.OD3-days', unit: 'days' }, when: always, form: 'text', added: 'termsChanged', onceDone: ['de.OD1.first', 'de.OD1.second', 'de.OD1.rest'] },
  { code: 'de.OD4.fixedTerm', obligation: 'OD4', items: [{ key: 'signedOnPaper', type: 'checkbox', required: true }, { key: 'scan', type: 'upload', required: true, file: 'contract' }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD4-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'fixedTerm', is: true }, form: 'paper' },
  { code: 'de.OD5.permit', obligation: 'OD5', items: [{ key: 'checked', type: 'checkbox', required: true }, { key: 'validUntil', type: 'date' }, { key: 'copy', type: 'upload', required: true, file: 'identity' }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD5-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'foreigner', is: true } },
  { code: 'de.OD7.idNotice', obligation: 'OD7', items: [{ key: 'notified', type: 'checkbox', required: true }, { key: 'confirmation', type: 'upload', file: 'correspondence' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD7-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'sector', is: true }, form: 'paper' },
  { code: 'de.OD8.instruction', obligation: 'OD8', items: [{ key: 'on', type: 'date', required: true }, { key: 'topics', type: 'textField', required: true }], responsible: MANAGER, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD8-before-days', unit: 'days', sign: -1 }, blocks: true, when: always, repeat: { step: 'de.OD8.repeat', from: 'on' } },
  { code: 'de.OD8.repeat', obligation: 'OD8', items: [{ key: 'on', type: 'date', required: true }, { key: 'topics', type: 'textField', required: true }], responsible: MANAGER, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD8-repeat-months', unit: 'months' }, when: always, added: 'repeat', repeat: { step: 'de.OD8.repeat', from: 'on' } },
  { code: 'de.OD9.checkups', obligation: 'OD9', items: [{ key: 'on', type: 'date', required: true }, { key: 'reason', type: 'textField', required: true }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD9-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'checkups', is: true } },
  { code: 'de.OD10.minorExam', obligation: 'OD10', items: [{ key: 'certificateOn', type: 'date', required: true }, { key: 'certificate', type: 'upload', file: 'health' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD10-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'minor', is: true } },
  { code: 'de.OD10.followUp', obligation: 'OD10', items: [{ key: 'certificateOn', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD10-followUp-months', unit: 'months' }, when: { fact: 'minor', is: true } },
  { code: 'de.OD11.foodWork', obligation: 'OD11', items: [{ key: 'certificateOn', type: 'date', required: true }, { key: 'instructedOn', type: 'date' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD11-before-days', unit: 'days', sign: -1 }, blocks: true, when: { fact: 'foodWork', is: true }, repeat: { step: 'de.OD11.repeat', from: 'instructedOn' } },
  { code: 'de.OD11.repeat', obligation: 'OD11', items: [{ key: 'instructedOn', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD11-repeat-months', unit: 'months' }, when: always, added: 'repeat', repeat: { step: 'de.OD11.repeat', from: 'instructedOn' } },
  { code: 'de.OD12.confidentiality', obligation: 'OD12', items: [{ key: 'committed', type: 'checkbox', required: true }, { key: 'copy', type: 'upload', file: 'contract' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD12-days', unit: 'days' }, when: ask, form: 'confirm' },
  { code: 'de.OD13.privacy', obligation: 'OD13', items: [{ key: 'handedOver', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD13-days', unit: 'days' }, when: always, form: 'confirm' },
  { code: 'de.OD14.postings', obligation: 'OD14', items: [{ key: 'which', type: 'text' }, { key: 'available', type: 'checkbox', required: true }, { key: 'where', type: 'url' }], responsible: HR, deadline: { anchor: 'firstWork', offsetKey: 'de.onboarding.OD14-days', unit: 'days' }, when: always },
  { code: 'de.OD16.leaveCertificate', obligation: 'OD16', items: [{ key: 'received', type: 'checkbox', required: true }, { key: 'certificate', type: 'upload', file: 'other' }, { key: 'days', type: 'textField' }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD16-days', unit: 'days' }, when: ask },
  { code: 'de.OD17.review', obligation: 'OD17', items: [{ key: 'talkedOn', type: 'date', required: true }, { key: 'note', type: 'textField' }], responsible: MANAGER, deadline: { anchor: 'start', offsetKey: 'de.onboarding.OD17-review-months', unit: 'months' }, when: always },
]

/** Hand-overs to Payroll data (OD6, OD15): the person enters their payroll data there (O4); HR confirms the registrations. */
const HANDOVERS: Handover[] = [
  { code: 'de.payroll.details', obligations: ['OD15'], items: [{ key: 'entered', type: 'detail', required: true }], responsible: [{ role: 'person' }], deadline: { anchor: 'start', offsetKey: 'de.onboarding.handover-details-days', unit: 'days', sign: -1 } },
  { code: 'de.payroll.registrations', obligations: ['OD6', 'OD15'], items: [{ key: 'confirmed', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'start', offsetKey: 'de.onboarding.handover-registrations-days', unit: 'days' } },
]

export const dePack: OnboardingPack = {
  country: 'DE',
  firstDay: '2023-01-01',
  values: VALUES,
  rooms: [],
  flags: [],
  reviewed: null,
  // Onboarding's runs follow HR Core's retention of the person (O20); evidence is filed in HR Core.
  retention: () => null,
  steps: STEPS,
  handovers: HANDOVERS,
  ...packFunctions(values),
  // The employment contract needs no form (§ 611a BGB; its terms in writing are HR Core's statement, OD1); a fixed
  // term (§ 14 (4) TzBfG) and a post-employment non-compete (§ 110 GewO, § 74 HGB) need paper.
  formOf: (document) => (PAPER_EVERYWHERE.includes(document) ? 'paper' : 'simple'),
}
