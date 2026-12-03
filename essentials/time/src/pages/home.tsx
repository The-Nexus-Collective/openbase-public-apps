import { EmptyState, Page } from '@openbase/app-sdk/ui'
import { useT } from '../i18n'

export function HomePage() {
  const { t } = useT()
  return (
    <Page title={t('myTime')} icon="clock">
      <EmptyState icon="clock" title={t('comingTitle')} description={t('comingHint')} />
    </Page>
  )
}
