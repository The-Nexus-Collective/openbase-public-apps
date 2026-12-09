import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Heading, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, useT } from '../i18n'

type Step = { id: string; title: Key; need: Key; skip: Key; done: boolean; open: Key; onOpen?: () => void }

/**
 * What HR sets up in HR Time, in order, with when each step is needed and when to skip it (Till, 2026-12-09). Shown on
 * Settings until HR marks the setup done; `finishSetup` keeps that for everyone.
 */
export function SetupChecklist({ entities, configured, onEntity }: { entities: { ref: string }[]; configured: Set<string>; onEntity: (ref: string) => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const finish = useAction(app, 'finishSetup')
  const opening = useCollection(app, 'account', { where: { kind: 'opening' }, limit: 1 })
  const policies = useCollection(app, 'policies', { limit: 1 })
  const flags = useCollection(app, 'flags', { limit: 1 })
  const scopes = useCollection(app, 'hrScopes', { limit: 50 })
  const connections = useCollection(app, 'connections', { limit: 1 })
  const linked = connections.items[0]
  const unset = entities.find((e) => !configured.has(e.ref))
  const steps: Step[] = [
    { id: 'entities', title: 'setup_entities', need: 'setup_entities_need', skip: 'setup_entities_skip', done: entities.length > 0 && !unset, open: unset ? 'setupOpenEntity' : 'setupBelow', ...(unset ? { onOpen: () => onEntity(unset.ref) } : {}) },
    { id: 'balances', title: 'setup_balances', need: 'setup_balances_need', skip: 'setup_balances_skip', done: opening.items.length > 0, open: 'setupOpen', onOpen: () => navigate('/account') },
    { id: 'policies', title: 'setup_policies', need: 'setup_policies_need', skip: 'setup_policies_skip', done: policies.items.length > 0, open: 'setupOpen', onOpen: () => navigate('/policies') },
    { id: 'flags', title: 'setup_flags', need: 'setup_flags_need', skip: 'setup_flags_skip', done: flags.items.length > 0, open: 'setupOpen', onOpen: () => navigate('/flags') },
    { id: 'scopes', title: 'setup_scopes', need: 'setup_scopes_need', skip: 'setup_scopes_skip', done: scopes.items.some((s) => Array.isArray(s.legalEntities) && s.legalEntities.length > 0), open: 'setupBelow' },
    {
      id: 'connections',
      title: 'setup_connections',
      need: 'setup_connections_need',
      skip: 'setup_connections_skip',
      done: Boolean(linked && [linked.apps, linked.monthReaders, linked.settingsReaders].some((a) => Array.isArray(a) && a.length > 0)),
      open: 'setupBelow',
    },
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
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'setupDone' : 'setupOpenState')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(s.title)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(s.need)}</Text>
              <Text tone="muted" size="sm">{t(s.skip)}</Text>
            </Stack>
            {s.onOpen ? (
              <Button variant="secondary" size="sm" onPress={s.onOpen}>
                {t(s.open)}
              </Button>
            ) : (
              <Text tone="muted" size="sm">{t(s.open)}</Text>
            )}
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: true }))}>
            {t('setupFinish')}
          </Button>
        </Stack>
      </Stack>
    </Card>
  )
}
