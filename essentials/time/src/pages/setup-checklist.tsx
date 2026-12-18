import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Heading, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { usePeopleReady, Where } from '../help'
import { attempt, useT } from '../i18n'

type Step = { id: string; title: Key; need: Key; skip: Key; done: boolean; onOpen: () => void }

/**
 * What HR sets up in HR Time, in order, with when each step is needed and when to skip it (Till, 2026-12-09). Shown on
 * Settings until HR marks the setup done; `finishSetup` keeps that for everyone. People in HR Core come first: without
 * them HR sets everything up and then sees nobody (the first tester of HR Leave, 2026-12-18). That step is done in HR
 * Core, which no link reaches, so its button says where instead of going there.
 */
export function SetupChecklist({ entities, configured, onEntity }: { entities: { ref: string }[]; configured: Set<string>; onEntity: (ref: string) => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const finish = useAction(app, 'finishSetup')
  const people = usePeopleReady(true)
  const [where, setWhere] = useState(false)
  const opening = useCollection(app, 'account', { where: { kind: 'opening' }, limit: 1 })
  const policies = useCollection(app, 'policies', { limit: 1 })
  const flags = useCollection(app, 'flags', { limit: 1 })
  const scopes = useCollection(app, 'hrScopes', { limit: 50 })
  const connections = useCollection(app, 'connections', { limit: 1 })
  const linked = connections.items[0]
  const unset = entities.find((e) => !configured.has(e.ref))
  const step = (id: string, done: boolean, onOpen: () => void): Step => ({ id, title: `setup_${id}` as Key, need: `setup_${id}_need` as Key, skip: `setup_${id}_skip` as Key, done, onOpen })
  const steps: Step[] = [
    step('people', people === true, () => setWhere(true)),
    step('entities', entities.length > 0 && !unset, () => (unset ? onEntity(unset.ref) : navigate('/settings/entities'))),
    step('balances', opening.items.length > 0, () => navigate('/account')),
    step('policies', policies.items.length > 0, () => navigate('/policies')),
    step('flags', flags.items.length > 0, () => navigate('/flags')),
    // HR for some legal entities only exists with several (HR Leave does the same).
    ...(entities.length > 1 ? [step('scopes', scopes.items.some((s) => Array.isArray(s.legalEntities) && s.legalEntities.length > 0), () => navigate('/settings/hr'))] : []),
    step('connections', Boolean(linked && [linked.apps, linked.monthReaders, linked.settingsReaders].some((a) => Array.isArray(a) && a.length > 0)), () => navigate('/settings/connections')),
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
          <Stack key={s.id} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'setupDone' : 'setupToDo')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(s.title)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(s.need)}</Text>
              <Text tone="muted" size="sm">{t(s.skip)}</Text>
            </Stack>
            <Button variant="secondary" size="sm" onPress={s.onOpen}>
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
      <Where title="setup_people" text={where ? 'setup_people_where' : null} onClose={() => setWhere(false)} />
    </Card>
  )
}
