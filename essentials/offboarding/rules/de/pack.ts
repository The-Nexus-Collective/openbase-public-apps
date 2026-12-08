import { createValues, type DatedValue } from '../core'
import { packFunctions, periodEnd, type ExitDocument, type Handover, type LegalStep, type OffboardingPack, type StopCheck } from '../offboarding'
import table from './values.json'

/**
 * Germany at the end (obligations-de.md OD18–OD35). The stop checks before a
 * dismissal is sent: the works council heard (OD19) and the special
 * protection that needs an authority's consent first (OD20). Not legal
 * advice; a lawyer reviews it before go-live (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

const HR = [{ role: 'hr' as const }]
const MANAGER = [{ role: 'manager' as const }]

/** The legal steps of a German exit (OD18–OD29); OD19 and OD20 are stop checks, OD22 an exit document. */
const STEPS: LegalStep[] = [
  { code: 'de.OD18.claim', obligation: 'OD18', items: [{ key: 'noClaim', type: 'checkbox', required: true }, { key: 'claim', type: 'upload', file: 'correspondence' }], responsible: HR, deadline: { anchor: 'notice', offsetKey: 'de.offboarding.OD18-claim-weeks', unit: 'weeks' }, when: { fact: 'byEmployer', is: true } },
  { code: 'de.OD21.jobSeeking', obligation: 'OD21', items: [{ key: 'toldOn', type: 'date', required: true }], responsible: HR, deadline: { anchor: 'notice', offsetKey: 'de.offboarding.OD21-days', unit: 'days' }, when: { fact: 'byNotice', is: true } },
  { code: 'de.OD27.immigration', obligation: 'OD27', items: [{ key: 'toldOn', type: 'date', required: true }, { key: 'answer', type: 'upload', file: 'correspondence' }], responsible: HR, deadline: { anchor: 'notice', offsetKey: 'de.offboarding.OD27-weeks', unit: 'weeks' }, when: { fact: 'permit', is: true } },
  { code: 'de.OD28.checkups', obligation: 'OD28', items: [{ key: 'copyHandedOver', type: 'checkbox', required: true }, { key: 'entriesDeleted', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'lastWorkingDay', offsetKey: 'de.offboarding.OD28-days', unit: 'days' }, when: { ask: true } },
  { code: 'de.OD29.property', obligation: 'OD29', items: [{ key: 'returned', type: 'checkbox', required: true }, { key: 'items', type: 'textField' }, { key: 'damage', type: 'textField' }, { key: 'papersReturned', type: 'checkbox', required: true }], responsible: MANAGER, deadline: { anchor: 'lastWorkingDay', offsetKey: 'de.offboarding.OD29-days', unit: 'days' }, when: { always: true } },
]

/** Hand-over to Payroll data (OD24–OD26): the deregistration, the BEA and the tax certificate are payroll's; HR confirms them. */
const HANDOVERS: Handover[] = [
  { code: 'de.payroll.deregistration', obligations: ['OD24', 'OD25', 'OD26'], items: [{ key: 'confirmed', type: 'checkbox', required: true }], responsible: HR, deadline: { anchor: 'exit', offsetKey: 'de.offboarding.handover-deregistration-weeks', unit: 'weeks' } },
]

/**
 * OD22, § 6 (2) BUrlG: at the end the employer certifies the leave granted or paid in lieu in the current year, so
 * the next employer does not grant it again. Leave computes the figures (`de.LD3.granted`, `de.LD3.taken`).
 */
const LEAVE_CERTIFICATE: ExitDocument = {
  kind: 'de.leaveCertificate',
  obligation: 'OD22',
  category: 'other',
  fields: [
    { key: 'employer', type: 'text', source: { from: 'entity', key: 'name' } },
    { key: 'person', type: 'text', source: { from: 'employee', key: 'name' } },
    { key: 'birthDate', type: 'date', source: { from: 'hr' } },
    { key: 'from', type: 'date', source: { from: 'employment', key: 'startDate' } },
    { key: 'to', type: 'date', source: { from: 'employment', key: 'exitDate' } },
    { key: 'year', type: 'number', source: { from: 'leave', key: 'year' }, required: true },
    { key: 'granted', type: 'number', source: { from: 'leave', key: 'de.LD3.granted', unit: true }, required: true },
    { key: 'taken', type: 'number', source: { from: 'leave', key: 'de.LD3.taken', unit: true }, required: true },
    { key: 'inLieu', type: 'number', source: { from: 'leave', key: 'inLieu', unit: true } },
  ],
  texts: ['intro'],
}

export const dePack: OffboardingPack = {
  country: 'DE',
  firstDay: '2023-01-01',
  values: VALUES,
  rooms: [],
  flags: [],
  reviewed: null,
  // Offboarding's runs follow HR Core's retention of the person (O20); evidence is filed in HR Core.
  retention: () => null,
  stopChecks({ facts, hearing, consents, on }) {
    if (!facts.byEmployer) return []
    const out: StopCheck[] = []
    // § 102 (1) BetrVG: a dismissal without hearing the works council is void. It may go once the council answered
    // for good or its period passed (§ 102 (2)); an objection travels with the notice (§ 102 (4)).
    if (facts.worksCouncil === null) out.push({ code: 'de.OD19.worksCouncil', obligation: 'OD19', state: 'unknown', needs: 'worksCouncilUnknown' })
    else if (facts.worksCouncil) {
      if (!hearing) out.push({ code: 'de.OD19.worksCouncil', obligation: 'OD19', state: 'open', needs: 'hearWorksCouncil' })
      else {
        const until = periodEnd(values, hearing.kind === 'extraordinary' ? 'de.offboarding.OD19-extraordinary-days' : 'de.offboarding.OD19-ordinary-weeks', hearing.heardOn)
        const answered = hearing.answer !== 'none' && !!hearing.answerOn
        const ok = answered || on > until
        out.push({ code: 'de.OD19.worksCouncil', obligation: 'OD19', state: ok ? 'ok' : 'open', until, ...(hearing.answer === 'objection' ? { needs: 'attachObjection' } : ok ? {} : { needs: 'waitWorksCouncil' }) })
      }
    }
    // § 168 SGB IX, § 17 (2) MuSchG, § 18 (1) BEEG: notice only after the authority's prior consent.
    const protection = [
      ['severeDisability', 'de.OD20.severeDisability', facts.severeDisability],
      ['maternity', 'de.OD20.maternity', facts.maternity],
      ['parentalLeave', 'de.OD20.parentalLeave', facts.parentalLeave],
    ] as const
    for (const [kind, code, fact] of protection) {
      if (fact === false) continue
      if (fact === null) out.push({ code, obligation: 'OD20', state: 'unknown', needs: `${kind}Unknown` })
      else out.push({ code, obligation: 'OD20', state: consents[kind] && consents[kind] <= on ? 'ok' : 'open', needs: `${kind}Consent`, consent: kind })
    }
    return out
  },
  claimEnd: (deliveredOn) => periodEnd(values, 'de.offboarding.OD18-claim-weeks', deliveredOn),
  representation: 'worksCouncil',
  // § 623 BGB: the written form of a dismissal excludes the electronic form (§ 126a BGB), qualified or not.
  dismissalForms: ['paper'],
  documents: [LEAVE_CERTIFICATE],
  computed: () => ({}),
  steps: STEPS,
  handovers: HANDOVERS,
  // § 622 BGB: HR Core's exit dialog shows the earliest end for German employments.
  noticePeriod: () => null,
  // § 623 BGB (dismissal, termination agreement), § 109 GewO with O25 (reference on paper while qualified signatures
  // are postponed), § 110 GewO with § 74 HGB (post-employment non-compete): paper; the rest may be signed simply.
  formOf: (document) => (['dismissal', 'terminationAgreement', 'reference', 'nonCompete'].includes(document) ? 'paper' : 'simple'),
  ...packFunctions(values),
}
