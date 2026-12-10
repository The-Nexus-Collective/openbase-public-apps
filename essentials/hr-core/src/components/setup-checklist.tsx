import { useAction, useCollection, useCustomFields } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Heading, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { needOf, skipOf, type Area } from '../help'
import { attempt } from '../hr'
import { useT, type Key } from '../i18n'

type Step = { area: Area; title: Key; done: boolean; path?: string; where?: Key }

const filled = (list: readonly unknown[] | null | undefined) => Array.isArray(list) && list.length > 0

/**
 * What HR sets up in HR Core, in order, each with when it is needed and when to skip it (Till, 2026-12-09; R43), as
 * HR Time's checklist: shown on Settings until HR marks the setup done, which `finishSetup` keeps for all of HR. Every
 * step HR Core holds opens its part with "Open", a part of the settings on a page of its own (`/settings/:part`).
 */
export function SetupChecklist() {
  const { t } = useT()
  const navigate = useNavigate()
  const finish = useAction(app, 'finishSetup')
  const first = { limit: 1 } as const
  const entities = useCollection(app, 'legalEntities', first)
  const locations = useCollection(app, 'locations', first)
  const teams = useCollection(app, 'teams', first)
  const jobTitles = useCollection(app, 'jobTitles', first)
  const jobLevels = useCollection(app, 'jobLevels', first)
  const templates = useCollection(app, 'workingTimeTemplates', first)
  const days = useCollection(app, 'companyDays', first)
  const hrTeams = useCollection(app, 'hrTeams', first)
  const people = useCollection(app, 'employees', first)
  const grants = useCollection(app, 'readerGrants', first)
  const fields = [useCustomFields(app, 'employees').fields, useCustomFields(app, 'employments').fields, useCustomFields(app, 'personalDetails').fields]
  const grant = grants.items[0]
  const steps: Step[] = [
    { area: 'legalEntities', title: 'legalEntities', done: filled(entities.items), path: '/organisation/legal-entities' },
    { area: 'locations', title: 'locations', done: filled(locations.items), path: '/organisation/locations' },
    { area: 'teams', title: 'teams', done: filled(teams.items), path: '/organisation/teams' },
    { area: 'jobTitles', title: 'jobTitles', done: filled(jobTitles.items), path: '/settings/job-titles' },
    { area: 'jobCatalog', title: 'jobCatalog', done: filled(jobLevels.items), path: '/settings/job-catalog' },
    { area: 'templates', title: 'templates', done: filled(templates.items), path: '/settings/templates' },
    { area: 'companyDays', title: 'companyDays', done: filled(days.items), path: '/settings/company-days' },
    { area: 'hrTeams', title: 'hrTeams', done: filled(hrTeams.items), path: '/settings/hr-teams' },
    // Own fields are a workspace admin's, in the shell's Manage; an app cannot open that page, so the step names it.
    { area: 'fields', title: 'setupFields', done: fields.some(filled), where: 'setupInManage' },
    { area: 'people', title: 'setupPeople', done: filled(people.items), path: '/import' },
    { area: 'appAccess', title: 'appAccess', done: Boolean(grant && [grant.apps, grant.payApps, grant.healthApps].some(filled)), path: '/settings/app-access' },
  ]
  const count = steps.filter((s) => s.done).length
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Stack direction="horizontal" align="center" justify="between" wrap>
          <Heading level={3}>{t('setupTitle')}</Heading>
          <Text tone="muted">{t('setupCount', { done: count, total: steps.length })}</Text>
        </Stack>
        <Text>{t('setupIntro')}</Text>
        {steps.map((s, i) => (
          <Stack key={s.area} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'setupDone' : 'setupOpenState')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(s.title)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">
                {t(needOf(s.area))}
              </Text>
              <Text tone="muted" size="sm">
                {t(skipOf(s.area))}
              </Text>
            </Stack>
            {s.path ? (
              <Button variant="secondary" size="sm" onPress={() => navigate(s.path!)}>
                {t('setupGo')}
              </Button>
            ) : (
              <Text tone="muted" size="sm">
                {t(s.where!)}
              </Text>
            )}
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(() => finish.run({ done: true }))}>
            {t('setupFinish')}
          </Button>
        </Stack>
      </Stack>
    </Card>
  )
}
