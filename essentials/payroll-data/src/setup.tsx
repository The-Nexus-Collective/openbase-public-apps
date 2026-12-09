import { useEffect, useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Badge, Button, Card, deviceStore, Heading, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { isShown, type FieldDef, type Values } from '../rules/fields'
import type { Key } from '../shared/strings'
import { useT } from './i18n'
import type { Entity } from './pages/home'

/** The employer fields a legal entity still lacks: the required ones of its country, as far as they apply. */
export function missingEmployer(entity: Entity, values: Values): FieldDef[] {
  return entity.employerFields.filter((d) => d.required && isShown(entity.employerFields, values, d) && (values[d.key] === undefined || values[d.key] === null || values[d.key] === ''))
}

type Opens = 'settings' | 'employer' | 'team' | 'export'
type Step = { id: string; done: boolean; optional: boolean; open?: () => void }

/** The steps of setting up payroll, in their order: what is done, what is open, what may be skipped. */
export function setupSteps({
  entities,
  settingsRows,
  employerOf,
  hasTeams,
  hasMappings,
  hasParts,
  imported,
  connected,
}: {
  entities: readonly Entity[]
  settingsRows: readonly { legalEntity: string }[]
  employerOf: (e: Entity) => Values
  hasTeams: boolean
  hasMappings: boolean
  hasParts: boolean
  imported: boolean
  connected: boolean
}): { id: string; done: boolean; optional: boolean; entity: string | undefined }[] {
  const withoutSettings = entities.find((e) => !settingsRows.some((r) => r.legalEntity === e.ref))
  const withoutNumbers = entities.find((e) => missingEmployer(e, employerOf(e)).length > 0)
  const first = entities[0]?.ref
  const any = entities.length > 0
  return [
    { id: 'entities', done: any && entities.every((e) => e.country), optional: false, entity: undefined },
    { id: 'settings', done: any && !withoutSettings, optional: false, entity: withoutSettings?.ref ?? first },
    { id: 'employer', done: any && !withoutNumbers, optional: false, entity: withoutNumbers?.ref ?? first },
    { id: 'export', done: hasMappings || hasParts, optional: true, entity: first },
    { id: 'team', done: hasTeams, optional: true, entity: first },
    { id: 'import', done: imported, optional: true, entity: undefined },
    { id: 'connections', done: connected, optional: true, entity: undefined },
  ]
}

const HIDDEN_KEY = 'payroll-data.setupChecklist'

const OPENS: Record<string, Opens> = { settings: 'settings', employer: 'employer', export: 'export', team: 'team' }

/**
 * What a payroll admin sets up, in order, with what may be skipped. Shown at the top of Settings while a required step
 * is open; each step opens its place. Hiding it is kept on this device, as the other HR apps keep it.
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
  const [hidden, setHidden] = useState(true)
  useEffect(() => {
    void deviceStore.get(HIDDEN_KEY).then((v) => setHidden(v === 'hidden'))
  }, [])
  const { items: mappings } = useCollection(app, 'mappings', { limit: 1 })
  const { items: runs } = useCollection(app, 'importRuns', { where: { target: 'masterData', state: 'done' }, limit: 1 })
  const { items: connections } = useCollection(app, 'connections', { limit: 1 })
  const c = connections[0]
  const steps = setupSteps({
    entities,
    settingsRows,
    employerOf,
    hasTeams,
    hasMappings: mappings.length > 0,
    hasParts: settingsRows.some((r) => Array.isArray(r.exportColumns) && r.exportColumns.length > 0),
    imported: runs.length > 0,
    connected: Boolean(c && [c.apps, c.exitReaders, c.proposers].some((x) => Array.isArray(x) && x.length > 0)),
  })
  const required = steps.filter((s) => !s.optional)
  if (required.every((s) => s.done)) return null
  if (hidden)
    return (
      <Stack direction="horizontal" justify="end">
        <Button
          variant="ghost"
          icon="list"
          onPress={() => {
            setHidden(false)
            void deviceStore.set(HIDDEN_KEY, null)
          }}
        >
          {t('setupShow')}
        </Button>
      </Stack>
    )
  const shown: Step[] = steps.map((s) => ({
    ...s,
    ...(OPENS[s.id] && s.entity ? { open: () => onOpen(OPENS[s.id]!, s.entity!) } : {}),
    ...(s.id === 'import' ? { open: () => navigate('/import') } : {}),
  }))
  return (
    <Card>
      <Stack gap="md">
        <Stack direction="horizontal" justify="between" align="center" wrap>
          <Stack gap="xs">
            <Heading level={2}>{t('setupTitle')}</Heading>
            <Text tone="muted">{t('setupHint', { done: required.filter((s) => s.done).length, all: required.length })}</Text>
          </Stack>
          <Button
            variant="ghost"
            onPress={() => {
              setHidden(true)
              void deviceStore.set(HIDDEN_KEY, 'hidden')
            }}
          >
            {t('setupHide')}
          </Button>
        </Stack>
        {shown.map((s, i) => (
          <Stack key={s.id} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={s.done ? 'success' : s.optional ? 'neutral' : 'warning'}>{t(s.done ? 'stepDone' : s.optional ? 'stepOptional' : 'stepOpen')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(`setup_${s.id}` as Key)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(`setupText_${s.id}` as Key)}</Text>
            </Stack>
            {s.open ? (
              <Button variant="secondary" size="sm" onPress={s.open}>
                {t('openStep')}
              </Button>
            ) : (
              <Text tone="muted" size="sm">{t(s.id === 'entities' ? 'setupInHrCore' : 'setupBelow')}</Text>
            )}
          </Stack>
        ))}
      </Stack>
    </Card>
  )
}
