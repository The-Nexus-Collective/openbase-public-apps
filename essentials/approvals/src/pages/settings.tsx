import { useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { SetupChecklist, useChecklistHidden, type SetupStep } from '../help'
import { useAdmin, useT } from '../i18n'
import { PoliciesSection } from './policies'
import { AppsSection, RolesSection } from './roles'

const AREAS = ['policies', 'roles', 'apps'] as const
type Area = (typeof AREAS)[number]
const isArea = (v: string | undefined): v is Area => (AREAS as readonly string[]).includes(v ?? '')

/** What approval admins set up, in order; read from what is already set, so a step shows done once it is. */
function useSetupSteps(admin: boolean): SetupStep[] {
  const apps = useReadAction<{ items: { allowed: boolean }[] }>(app, 'callingApps', admin ? {} : null, { collections: ['connections', 'policies'] }).data?.items ?? []
  const roles = useCollection(app, 'roles', { limit: 1 })
  const policies = useCollection(app, 'policies', { limit: 1 })
  return [
    { id: 'apps', title: 'setup_apps', why: 'setup_apps_why', done: apps.some((a) => a.allowed), optional: false, path: '/settings/apps' },
    { id: 'roles', title: 'setup_roles', why: 'setup_roles_why', done: roles.items.length > 0, optional: true, path: '/settings/roles' },
    { id: 'policies', title: 'setup_policies', why: 'setup_policies_why', done: policies.items.length > 0, optional: true, path: '/settings/policies' },
  ]
}

/** Approval admins: the app's own settings first (policies, roles), the apps that may ask last. */
export function SettingsPage({ params }: { params?: Record<string, string> }) {
  const { t } = useT()
  const { admin, loading } = useAdmin()
  const navigate = useNavigate()
  const steps = useSetupSteps(admin)
  const checklist = useChecklistHidden()
  if (loading) return <Page title={t('settings')} icon="settings" />
  if (!admin) return <Page title={t('settings')} icon="settings"><EmptyState icon="lock" title={t('adminsOnly')} description={t('adminsOnlyHint')} /></Page>
  const area: Area = isArea(params?.area) ? params.area : 'policies'
  const open = steps.some((s) => !s.done)
  return (
    <Page
      title={t('settings')}
      icon="settings"
      width="wide"
      views={AREAS.map((a) => ({ value: a, label: t(a) }))}
      view={area}
      onViewChange={(v) => navigate(`/settings/${v}`)}
      actions={
        checklist.ready && checklist.hidden && open ? (
          <Button variant="ghost" icon="list" onPress={() => void checklist.setHidden(false)}>
            {t('setupShow')}
          </Button>
        ) : undefined
      }
    >
      {checklist.ready && !checklist.hidden && open && <SetupChecklist steps={steps} onOpen={navigate} onHide={() => void checklist.setHidden(true)} />}
      {area === 'policies' && <PoliciesSection />}
      {area === 'roles' && <RolesSection />}
      {area === 'apps' && <AppsSection />}
    </Page>
  )
}
