import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt, useAdmin, useT } from '../i18n'
import { SetupChecklist, useSetupDone } from '../setup'
import { PoliciesSection } from './policies'
import { AppsSection, RolesSection } from './roles'

const AREAS = ['policies', 'roles', 'apps'] as const
type Area = (typeof AREAS)[number]
const isArea = (v: string | undefined): v is Area => (AREAS as readonly string[]).includes(v ?? '')

/** Approval admins: the app's own settings first (policies, roles), the apps that may ask last. */
export function SettingsPage({ params }: { params?: Record<string, string> }) {
  const { t } = useT()
  const { admin, loading } = useAdmin()
  const navigate = useNavigate()
  const listed = useReadAction<{ items: { allowed: boolean }[]; peopleReadable?: boolean }>(app, 'callingApps', admin ? {} : null, { collections: ['connections', 'policies'] })
  const setup = useSetupDone()
  const finish = useAction(app, 'finishSetup')
  if (loading) return <Page title={t('settings')} icon="settings" />
  if (!admin) return <Page title={t('settings')} icon="settings"><EmptyState icon="lock" title={t('adminsOnly')} description={t('adminsOnlyHint')} /></Page>
  const area: Area = isArea(params?.area) ? params.area : 'policies'
  return (
    <Page
      title={t('settings')}
      subtitle={t('settingsHint')}
      icon="settings"
      width="wide"
      views={AREAS.map((a) => ({ value: a, label: t(a) }))}
      view={area}
      onViewChange={(v) => navigate(`/settings/${v}`)}
      actions={
        setup.ready && setup.done ? (
          <Button variant="ghost" icon="list" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: false }))}>
            {t('setupShow')}
          </Button>
        ) : undefined
      }
    >
      {setup.ready && !setup.done && listed.data && <SetupChecklist allowed={listed.data.items.some((a) => a.allowed)} peopleReadable={Boolean(listed.data.peopleReadable)} />}
      {area === 'policies' && <PoliciesSection />}
      {area === 'roles' && <RolesSection />}
      {area === 'apps' && <AppsSection />}
    </Page>
  )
}
