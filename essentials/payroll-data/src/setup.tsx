import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Heading, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { isShown, type FieldDef, type Values } from '../rules/fields'
import type { Key } from '../shared/strings'
import { AddPeopleDialog, usePeopleReady } from './help'
import { attempt, useT } from './i18n'
import type { Entity } from './pages/home'

/** The employer fields a legal entity still lacks: the required ones of its country, as far as they apply. */
export function missingEmployer(entity: Entity, values: Values): FieldDef[] {
  return entity.employerFields.filter((d) => d.required && isShown(entity.employerFields, values, d) && (values[d.key] === undefined || values[d.key] === null || values[d.key] === ''))
}

export type Opens = 'settings' | 'employer' | 'team' | 'export'
export const SETUP_STEPS = ['people', 'entities', 'settings', 'employer', 'export', 'team', 'import', 'connections'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

/**
 * The steps of setting up payroll, in their order, each done or still to do, with the legal entity its place opens for.
 * People in HR Core come first: without them payroll sets everything up and then sees nobody (the first tester of
 * HR Leave, 2026-12-18).
 */
export function setupSteps({
  people,
  entities,
  settingsRows,
  employerOf,
  hasTeams,
  hasMappings,
  hasParts,
  imported,
  connected,
}: {
  people: boolean
  entities: readonly Entity[]
  settingsRows: readonly { legalEntity: string }[]
  employerOf: (e: Entity) => Values
  hasTeams: boolean
  hasMappings: boolean
  hasParts: boolean
  imported: boolean
  connected: boolean
}): { id: SetupStep; done: boolean; entity: string | undefined }[] {
  const withoutSettings = entities.find((e) => !settingsRows.some((r) => r.legalEntity === e.ref))
  const withoutNumbers = entities.find((e) => missingEmployer(e, employerOf(e)).length > 0)
  const first = entities[0]?.ref
  const any = entities.length > 0
  return [
    { id: 'people', done: people, entity: undefined },
    { id: 'entities', done: any && entities.every((e) => e.country), entity: undefined },
    { id: 'settings', done: any && !withoutSettings, entity: withoutSettings?.ref ?? first },
    { id: 'employer', done: any && !withoutNumbers, entity: withoutNumbers?.ref ?? first },
    { id: 'export', done: hasMappings || hasParts, entity: first },
    { id: 'team', done: hasTeams, entity: first },
    { id: 'import', done: imported, entity: undefined },
    { id: 'connections', done: connected, entity: undefined },
  ]
}

const DIALOG: Partial<Record<SetupStep, Opens>> = { settings: 'settings', employer: 'employer', export: 'export', team: 'team' }

/**
 * What a payroll admin sets up, in order, with when each step is needed and when to skip it (Till, 2026-12-09), as in
 * HR Time. Shown on Settings until a payroll admin marks the setup done; `finishSetup` keeps that for everyone.
 */
export function SetupChecklist({
  entities,
  settingsRows,
  employerOf,
  hasTeams,
  onOpen,
}: {
  entities: readonly Entity[]
  settingsRows: readonly { legalEntity: string; exportColumns?: unknown }[]
  employerOf: (e: Entity) => Values
  hasTeams: boolean
  onOpen: (kind: Opens, entity: string) => void
}) {
  const { t } = useT()
  const navigate = useNavigate()
  const finish = useAction(app, 'finishSetup')
  const [where, setWhere] = useState(false)
  const people = usePeopleReady(true)
  const { items: mappings } = useCollection(app, 'mappings', { limit: 1 })
  const { items: runs } = useCollection(app, 'importRuns', { where: { target: 'masterData', state: 'done' }, limit: 1 })
  const { items: connections } = useCollection(app, 'connections', { limit: 1 })
  const c = connections[0]
  const steps = setupSteps({
    people: people === true,
    entities,
    settingsRows,
    employerOf,
    hasTeams,
    hasMappings: mappings.length > 0,
    hasParts: settingsRows.some((r) => Array.isArray(r.exportColumns) && r.exportColumns.length > 0),
    imported: runs.length > 0,
    connected: Boolean(c && [c.apps, c.exitReaders, c.proposers].some((x) => Array.isArray(x) && x.length > 0)),
  })
  const open = (s: (typeof steps)[number]) => {
    if (s.id === 'people') return setWhere(true)
    const dialog = DIALOG[s.id]
    if (dialog && s.entity) return onOpen(dialog, s.entity)
    navigate(s.id === 'import' ? '/import' : s.id === 'connections' ? '/settings/connections' : '/settings/entities')
  }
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
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'stepDone' : 'stepToDo')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(`setup_${s.id}` as Key)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(`setup_${s.id}_need` as Key)}</Text>
              <Text tone="muted" size="sm">{t(`setup_${s.id}_skip` as Key)}</Text>
            </Stack>
            <Button variant="secondary" size="sm" onPress={() => open(s)}>
              {t('openStep')}
            </Button>
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: true }))}>
            {t('setupFinish')}
          </Button>
        </Stack>
      </Stack>
      <AddPeopleDialog open={where} onClose={() => setWhere(false)} />
    </Card>
  )
}
