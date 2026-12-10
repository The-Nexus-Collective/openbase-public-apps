import { Banner } from '@openbase/app-sdk/ui'
import type { LegalEntity } from '../../shared/hr'
import { countryName, useRoles, useT, type RulesState } from '../i18n'
import type { FieldDef } from '../../rules/fields'
import { MePage } from './me'
import { ExportsPage } from './exports'

export type Entity = LegalEntity & { timeZone: string; rules: RulesState; categories: string[]; employerFields: FieldDef[]; locations: { ref: string; name: string }[] }

/** Until a lawyer reviewed a country's rules, HR sees that they are not reviewed (CP1); the page's own "Country rules" button opens them. */
export function ReviewBanner({ entities }: { entities: Entity[] }) {
  const { t, locale } = useT()
  const open = entities.filter((e) => e.rules === 'not-reviewed')
  if (!open.length) return null
  return (
    <Banner tone="warning" title={t('notReviewedTitle')}>
      {t('notReviewedHint', { countries: [...new Set(open.flatMap((e) => (e.country ? [countryName(e.country, locale)] : [])))].sort((a, b) => a.localeCompare(b, locale)).join(', ') })}
    </Banner>
  )
}

/**
 * The start page is everyone's own payroll data, as My leave and My time are in the other HR apps. The tax advisor or
 * accounting office has none here and works on the files (P10).
 */
export function HomePage() {
  const { payroll, advisorOf, loading } = useRoles()
  if (!loading && !payroll && advisorOf.length) return <ExportsPage />
  return <MePage />
}
