import { rowsFor, valuesFor } from '../rules/registry'

/**
 * The smallest group of one sex a figure may show for a legal entity's country on a day, one number for every figure
 * Compensation shows (answers, the gap report, analyses, checks): Germany's six of § 12(3) EntgTranspG, the only number
 * a law names, else the EU pack's default of five (the Directive names none). Not legal advice.
 */
export function minimumGroup(country: string | null, day: string): number {
  const key = country === 'DE' ? 'de.pay.request.minOtherSex' : 'eu.pay.request.minGroup'
  const covered = rowsFor(country).some((r) => r.key === key && r.validFrom <= day && (r.validUntil === null || day <= r.validUntil))
  return covered ? valuesFor(country).get<number>(key, day) : 5
}
