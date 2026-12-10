import { useState } from 'react'
import { Banner, Button, Progress, Stack, Text, type SurfaceObject } from '@openbase/app-sdk/ui'
import { CoachPanel } from './panel'
import { CoachStartDialog } from './start-dialog'
import { useCoachT } from './i18n'
import { useCoach } from './use-coach'

/**
 * Coach's view beside a call in OpenMeet (`record:meeting@1`). Only the person looking at it
 * sees it; it hears the call's captions only after they press Start.
 */
export function CallCoach({ object }: { object: SurfaceObject }) {
  const { t } = useCoachT()
  const coach = useCoach(object.ref ?? null)
  const [open, setOpen] = useState(false)

  if (!coach.setup) return <Progress label={t('starting')} />
  if (coach.setup.off) return <Text tone="muted">{t('coachOff')}</Text>
  if (coach.session) return <CoachPanel coach={coach} />

  const call = coach.call
  // Nobody from outside the workspace: the coach treats the other members as the customer, for practice.
  const roleplay = !!call && !call.participants.some((p) => p.kind !== 'member')

  return (
    <Stack gap="md">
      <Text size="sm" tone="muted">
        {t('coachMeText')}
      </Text>
      {call ? (
        <Stack direction="horizontal">
          <Button variant="primary" icon="sparkles" onPress={() => setOpen(true)}>
            {t('coachMe')}
          </Button>
        </Stack>
      ) : (
        <Banner tone="neutral">{t('joinFirst')}</Banner>
      )}
      {open && call ? <CoachStartDialog setup={coach.setup} roleplay={roleplay} onStart={coach.start} onClose={() => setOpen(false)} /> : null}
    </Stack>
  )
}
