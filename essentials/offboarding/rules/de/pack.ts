import { createValues, type DatedValue } from '../core'
import { periodEnd, type OffboardingPack, type StopCheck } from '../offboarding'
import table from './values.json'

/**
 * Germany at the end (obligations-de.md OD18–OD35). The stop checks before a
 * dismissal is sent: the works council heard (OD19) and the special
 * protection that needs an authority's consent first (OD20). Not legal
 * advice; a lawyer reviews it before go-live (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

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
      else out.push({ code, obligation: 'OD20', state: consents[kind] && consents[kind] <= on ? 'ok' : 'open', needs: `${kind}Consent` })
    }
    return out
  },
  claimEnd: (deliveredOn) => periodEnd(values, 'de.offboarding.OD18-claim-weeks', deliveredOn),
}
