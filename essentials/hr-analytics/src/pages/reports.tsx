import { useCollection } from '@openbase/app-sdk/react'
import { EmptyState, Page, Section, Skeleton, Table, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { TEMPLATE_KEYS, TEMPLATES } from '../../shared/reports'
import { useOptions } from '../filters'
import { useT, type Key } from '../i18n'

/** Saved reports and templates, each one table: a row opens the report. */
export function ReportsPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { items, loading } = useCollection(app, 'reports', { limit: 200 })
  const saved = [...items].sort((a, b) => a.name.localeCompare(b.name, locale))
  const open = (id: string) => navigate(`/report/${id}`)
  const options = useOptions()
  if (options?.onlySelf) {
    return (
      <Page title={t('reports')}>
        <EmptyState icon="chart" title={t('nothingToSee')} description={t('onlySelfHint')} />
      </Page>
    )
  }
  return (
    <Page title={t('reports')} subtitle={t('reportsHint')}>
      <Section title={t('saved')} description={t('savedHint')}>
        {loading && !items.length ? (
          <Skeleton lines={3} />
        ) : saved.length === 0 ? (
          <EmptyState icon="chart" title={t('noSaved')} description={t('noSavedHint')} />
        ) : (
          <Table
            columns={[
              { key: 'name', label: t('reportName') },
              { key: 'kind', label: t('reportKind') },
              { key: 'owner', label: t('madeBy'), type: 'person' },
              { key: 'sharedWith', label: t('sharedWith'), type: 'people' },
            ]}
            rows={saved.map((r) => ({ id: r.id, name: r.name, kind: t(`kind_${r.kind}` as Key), owner: r.owner, sharedWith: r.sharedWith ?? [] }))}
            rowPath="/report/{id}"
            onRowPress={open}
          />
        )}
      </Section>
      <Section title={t('templates')} description={t('templatesHint')}>
        <Table
          columns={[
            { key: 'name', label: t('reportName') },
            { key: 'shows', label: t('templateShows'), wrap: true },
            { key: 'kind', label: t('reportKind') },
          ]}
          rows={TEMPLATE_KEYS.map((key) => ({ id: key, name: t(`tpl_${key}` as Key), shows: t(`tplHint_${key}` as Key), kind: t(`kind_${TEMPLATES[key].kind}` as Key) }))}
          rowPath="/report/{id}"
          onRowPress={open}
        />
      </Section>
    </Page>
  )
}
