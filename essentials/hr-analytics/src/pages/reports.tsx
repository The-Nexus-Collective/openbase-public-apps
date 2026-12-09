import { useCollection, useMe } from '@openbase/app-sdk/react'
import { EmptyState, List, ListItem, Page, Section, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { TEMPLATE_KEYS, TEMPLATES, type ReportKind } from '../../shared/reports'
import { useT, type Key } from '../i18n'

export const KIND_ICONS: Record<ReportKind, string> = { snapshot: 'users', trend: 'chart', changes: 'list', birthdays: 'gift', gender: 'grid' }

export function ReportsPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id ?? null
  const { items, loading } = useCollection(app, 'reports', { limit: 200 })
  const saved = [...items].sort((a, b) => a.name.localeCompare(b.name, locale))
  return (
    <Page title={t('reports')} subtitle={t('reportsHint')}>
      <Section title={t('saved')} description={t('savedHint')}>
        {!loading && saved.length === 0 ? (
          <EmptyState icon="chart" title={t('noSaved')} description={t('noSavedHint')} />
        ) : (
          <List>
            {saved.map((r) => (
              <ListItem
                key={r.id}
                title={r.name}
                subtitle={t(`kind_${r.kind}` as Key)}
                icon={KIND_ICONS[r.kind]}
                {...(r.owner !== me ? { person: r.owner, meta: t('sharedByOther') } : {})}
                path={`/report/${r.id}`}
                onPress={() => navigate(`/report/${r.id}`)}
              />
            ))}
          </List>
        )}
      </Section>
      <Section title={t('templates')} description={t('templatesHint')}>
        <List>
          {TEMPLATE_KEYS.map((key) => (
            <ListItem
              key={key}
              title={t(`tpl_${key}` as Key)}
              subtitle={t(`tplHint_${key}` as Key)}
              icon={KIND_ICONS[TEMPLATES[key].kind]}
              path={`/report/${key}`}
              onPress={() => navigate(`/report/${key}`)}
            />
          ))}
        </List>
      </Section>
    </Page>
  )
}
