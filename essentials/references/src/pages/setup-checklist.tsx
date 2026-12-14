import { useAction } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Heading, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, useT } from '../i18n'

type State = 'done' | 'optional' | 'nothing'
type Step = { id: string; title: Key; need: Key; skip: Key; state: State; where: Key | null }

const TONE = { done: 'success', optional: 'neutral', nothing: 'info' } as const

/**
 * What HR sets up in HR References, as HR Time has it (Till, 2026-12-09): nothing is required before the first
 * reference, since the pack fills every section; each step says when it is needed and when to skip it. Shown in
 * Settings until HR marks the setup done; `finishSetup` keeps that for everyone.
 */
export function SetupChecklist({ ownModules, ownSections, scoped }: { ownModules: number; ownSections: number; scoped: boolean | null }) {
  const { t } = useT()
  const finish = useAction(app, 'finishSetup')
  const steps: Step[] = [
    // With several legal entities, HR may be limited to theirs below (OPEN-293).
    { id: 'hr', title: 'setup_hr', need: 'setup_hr_need', skip: 'setup_hr_skip', state: scoped === null ? 'nothing' : scoped ? 'done' : 'optional', where: scoped === null ? null : 'setupBelow' },
    { id: 'signers', title: 'setup_signers', need: 'setup_signers_need', skip: 'setup_signers_skip', state: 'nothing', where: null },
    { id: 'modules', title: 'setup_modules', need: 'setup_modules_need', skip: 'setup_modules_skip', state: ownModules > 0 ? 'done' : 'optional', where: 'setupBelow' },
    { id: 'sections', title: 'setup_sections', need: 'setup_sections_need', skip: 'setup_sections_skip', state: ownSections > 0 ? 'done' : 'optional', where: 'setupBelow' },
  ]
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Heading level={3}>{t('setupTitle')}</Heading>
        <Text>{t('setupIntro')}</Text>
        {steps.map((s, i) => (
          <Stack key={s.id} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={TONE[s.state]}>{t(`setupState_${s.state}` as Key)}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(s.title)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(s.need)}</Text>
              <Text tone="muted" size="sm">{t(s.skip)}</Text>
            </Stack>
            {s.where && <Text tone="muted" size="sm">{t(s.where)}</Text>}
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
