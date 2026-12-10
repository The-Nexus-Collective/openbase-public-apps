import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Dialog, Heading, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Key } from '../shared/strings'
import { attempt, useT } from './i18n'

export const SETUP_STEPS = ['apps', 'people', 'roles', 'policies'] as const
export type SetupStepId = (typeof SETUP_STEPS)[number]

/** The steps of setting Approvals up, in their order, each done or still to do. */
export function setupSteps(state: { allowed: boolean; peopleReadable: boolean; roles: boolean; policies: boolean }): { id: SetupStepId; done: boolean }[] {
  return [
    { id: 'apps', done: state.allowed },
    { id: 'people', done: state.peopleReadable },
    { id: 'roles', done: state.roles },
    { id: 'policies', done: state.policies },
  ]
}

const PLACE: Record<Exclude<SetupStepId, 'people'>, string> = { apps: '/settings/apps', roles: '/settings/roles', policies: '/settings/policies' }

/**
 * What an approval admin sets up, in order, with when each step is needed and when to skip it (Till, 2026-12-09), as
 * in HR Time. Shown on Settings until an approval admin marks the setup done; `finishSetup` keeps that for everyone.
 */
export function SetupChecklist({ allowed, peopleReadable }: { allowed: boolean; peopleReadable: boolean }) {
  const { t } = useT()
  const navigate = useNavigate()
  const finish = useAction(app, 'finishSetup')
  const roles = useCollection(app, 'roles', { limit: 1 })
  const policies = useCollection(app, 'policies', { limit: 1 })
  const [where, setWhere] = useState(false)
  const steps = setupSteps({ allowed, peopleReadable, roles: roles.items.length > 0, policies: policies.items.length > 0 })
  const count = steps.filter((s) => s.done).length
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Stack direction="horizontal" align="center" justify="between" wrap>
          <Heading level={3}>{t('setupTitle')}</Heading>
          <Text tone="muted">{t('setupProgress', { done: String(count), total: String(steps.length) })}</Text>
        </Stack>
        <Text>{t('setupIntro')}</Text>
        {steps.map((s, i) => (
          <Stack key={s.id} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'setupDone' : 'setupToDo')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(`setup_${s.id}` as Key)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(`setup_${s.id}_need` as Key)}</Text>
              <Text tone="muted" size="sm">{t(`setup_${s.id}_skip` as Key)}</Text>
            </Stack>
            <Button variant="secondary" size="sm" onPress={() => (s.id === 'people' ? setWhere(true) : navigate(PLACE[s.id]))}>
              {t('setupOpen')}
            </Button>
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: true }))}>
            {t('setupFinish')}
          </Button>
        </Stack>
      </Stack>
      <Dialog
        open={where}
        title={t('setup_people')}
        description={t('setup_people_where')}
        onClose={() => setWhere(false)}
        actions={
          <Button variant="secondary" onPress={() => setWhere(false)}>
            {t('close')}
          </Button>
        }
      />
    </Card>
  )
}

/** Whether an approval admin marked the setup done, and the button that shows the checklist again. */
export function useSetupDone(): { done: boolean; ready: boolean } {
  const rows = useCollection(app, 'setup', { limit: 1 })
  return { done: Boolean(rows.items[0]?.doneAt), ready: !rows.loading }
}
