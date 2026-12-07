import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, EmptyState, Page, Stack, Table, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { LegalEntity } from '../../shared/hr'
import { categoryKey } from '../../shared/strings'
import { RULES_TEXT, useRoles, useT, type RulesState } from '../i18n'
import type { FieldDef } from '../../rules/fields'
import { MePage } from './me'
import { ExportsPage } from './exports'

export type Entity = LegalEntity & { timeZone: string; rules: RulesState; categories: string[]; employerFields: FieldDef[]; locations: { ref: string; name: string }[] }

/** Until a lawyer reviewed a country's rules, HR sees that they are not reviewed (CP1). */
export function ReviewBanner({ entities }: { entities: Entity[] }) {
  const { t } = useT()
  const open = entities.filter((e) => e.rules === 'not-reviewed')
  if (!open.length) return null
  return (
    <Banner tone="warning" title={t('notReviewedTitle')}>
      {t('notReviewedHint', { countries: [...new Set(open.map((e) => e.country ?? ''))].sort().join(', ') })}
    </Banner>
  )
}

export function HomePage() {
  const { t } = useT()
  const { payroll, advisorOf, loading } = useRoles()
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  const entities = listed.data?.items ?? []
  // The tax advisor or accounting office works on the files; everyone else sees their own payroll data here (P10).
  if (!loading && !payroll && advisorOf.length) return <ExportsPage />
  if (!loading && !payroll) return <MePage />
  return (
    <Page title={t('appName')} subtitle={t('homeHint')} icon="banknote">
      <Stack gap="md">
        <ReviewBanner entities={entities} />
        {entities.length ? (
          <Table
            columns={[
              { key: 'name', label: t('legalEntity') },
              { key: 'country', label: t('country'), width: 'sm' },
              { key: 'rules', label: t('rules') },
              { key: 'categories', label: t('categories') },
            ]}
            rows={entities.map((e) => ({
              id: e.ref,
              name: e.name,
              country: e.country ?? t('noCountry'),
              rules: t(RULES_TEXT[e.rules]),
              categories: e.categories.map((c) => t(categoryKey(c))).join(', ') || '—',
            }))}
          />
        ) : (
          <EmptyState icon="building" title={t('noEntities')} description={t('noEntitiesHint')} />
        )}
        <Text tone="muted">{t('neverComputed')}</Text>
      </Stack>
    </Page>
  )
}
