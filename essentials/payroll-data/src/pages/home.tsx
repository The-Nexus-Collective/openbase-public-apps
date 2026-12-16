import type { LegalEntity } from '../../shared/hr'
import { useRoles, type RulesState } from '../i18n'
import type { FieldDef } from '../../rules/fields'
import { MePage } from './me'
import { ExportsPage } from './exports'

export type Entity = LegalEntity & { timeZone: string; rules: RulesState; asOf: string | null; categories: string[]; employerFields: FieldDef[]; locations: { ref: string; name: string }[] }

/**
 * The start page is everyone's own payroll data, as My leave and My time are in the other HR apps. The tax advisor or
 * accounting office has none here and works on the files (P10).
 */
export function HomePage() {
  const { payroll, advisorOf, loading } = useRoles()
  if (!loading && !payroll && advisorOf.length) return <ExportsPage />
  return <MePage />
}
