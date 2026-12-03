import { EmptyState, Page } from '@openbase/app-sdk/ui'
import { useT } from '../i18n'

export function OverviewPage() {
  const { t } = useT()
  return (
    <Page title={t('appName')} icon="calendar">
      <EmptyState icon="calendar" title={t('comingTitle')} description={t('comingHint')} />
    </Page>
  )
}
