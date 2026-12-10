import { useAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Disclosure, Divider, Heading, notify, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { CoachCard } from '../shared/coach'
import { categoryText, gapText, useCoachT, type CoachT } from './i18n'
import type { CoachRun } from './use-coach'

type Props = {
  coach: CoachRun
  /** In a narrow panel only the current card and the button fit. */
  compact?: boolean
}

export function CoachPanel({ coach, compact }: Props) {
  const { t } = useCoachT()
  const live = coach.live
  const captionsOn = coach.call?.captions.on === true
  const hearing = coach.captions === 'listening'
  const paused = !coach.call || !hearing || !captionsOn || !coach.writing
  const state = !live ? t('starting') : paused ? t('paused') : coach.thinking ? t('thinking') : t('listening')
  const current = live?.current ?? null

  async function press(run: () => Promise<boolean>) {
    if (!(await run().catch(() => false))) void notify({ message: t('refused'), tone: 'warning' })
  }

  async function stop() {
    try {
      await coach.stop()
      void notify({ message: t('stopped') })
    } catch {
      void notify({ message: t('error'), tone: 'danger' })
    }
  }

  return (
    <Stack gap="md">
      <Stack direction="horizontal" justify="between" align="center">
        <Stack direction="horizontal" gap="sm" align="center">
          <Heading level={3}>{t('coach')}</Heading>
          <Badge tone={paused ? 'warning' : coach.thinking ? 'info' : 'success'}>{state}</Badge>
        </Stack>
        <Button size="sm" variant="ghost" icon="square" onPress={() => void stop()}>
          {t('stop')}
        </Button>
      </Stack>

      {!coach.writing && coach.session ? (
        <Banner tone="info" title={t('otherWindow')}>
          <Button size="sm" variant="secondary" onPress={() => void coach.takeOver().catch(() => notify({ message: t('error'), tone: 'danger' }))}>
            {t('coachHere')}
          </Button>
        </Banner>
      ) : !coach.call ? (
        <Banner tone="info">{t('callAway')}</Banner>
      ) : !hearing ? (
        <Banner tone="warning" title={coach.captions === 'stopped' ? t('stoppedByYou') : coach.captions === 'refused' ? t('refused') : t('notHearing')}>
          <Button size="sm" variant="secondary" icon="mic" onPress={() => void press(coach.resume)}>
            {t('resume')}
          </Button>
        </Banner>
      ) : !captionsOn ? (
        <Banner tone="warning" title={t('captionsOff')}>
          <Button size="sm" variant="secondary" onPress={() => void press(coach.captionsOn)}>
            {t('captionsOn')}
          </Button>
        </Banner>
      ) : coach.otherSilent ? (
        <Banner tone="warning">{t('silentOther')}</Banner>
      ) : null}

      {current ? (
        <CurrentCard card={current} t={t} />
      ) : (
        <Card padding="md">
          <Text tone="muted">{coach.quiet ? t('quiet') : t('listeningText')}</Text>
        </Card>
      )}

      <Button variant="primary" icon="sparkles" loading={coach.thinking} disabled={paused} onPress={coach.ask}>
        {t('nextQuestion')}
      </Button>

      {!compact && live && live.earlier.length > 0 ? (
        <Stack gap="sm">
          <Text size="sm" weight="medium" tone="muted">
            {t('earlier')}
          </Text>
          {live.earlier.map((c) => (
            <EarlierCard key={c.id} card={c} t={t} />
          ))}
        </Stack>
      ) : null}

      {!compact && live && (live.gaps.length > 0 || live.warnings.length > 0) ? (
        <>
          <Divider />
          <Disclosure title={t('knows')}>
            <Stack gap="xs">
              {live.warnings.map((w, i) => (
                <Text key={`w${i}`} size="sm" tone="warning">
                  {t('conflict', { topic: w.topic, brief: w.brief, approved: w.approved })}
                </Text>
              ))}
              {live.gaps.map((g) => (
                <Text key={g} size="sm" tone="muted">
                  {gapText(t, g)}
                </Text>
              ))}
            </Stack>
          </Disclosure>
        </>
      ) : null}
    </Stack>
  )
}

function CurrentCard({ card, t }: { card: CoachCard; t: CoachT }) {
  return (
    <Card padding="md">
      <Stack gap="sm">
        <Stack direction="horizontal" justify="between" align="center">
          <Badge tone="info">{categoryText(t, card.category)}</Badge>
        </Stack>
        <Text weight="semibold">{card.title}</Text>
        <Text size="lg">{card.say}</Text>
        <Disclosure title={t('why')}>
          <Stack gap="xs">
            <Text size="sm">{card.reason}</Text>
            {card.evidence.length ? (
              <Text size="xs" tone="muted" weight="medium">
                {t('basedOn')}
              </Text>
            ) : null}
            {card.evidence.map((e) => (
              <Text key={e.seq} size="xs" tone="muted">
                {`${e.side === 'self' ? t('you') : e.name}: ${e.text}`}
              </Text>
            ))}
          </Stack>
        </Disclosure>
        <Feedback card={card} t={t} />
      </Stack>
    </Card>
  )
}

function EarlierCard({ card, t }: { card: CoachCard; t: CoachT }) {
  return (
    <Card padding="sm">
      <Stack gap="xs">
        <Text size="sm" weight="medium" truncate>
          {card.title}
        </Text>
        <Text size="sm" tone="muted">
          {card.say}
        </Text>
        <Feedback card={card} t={t} />
      </Stack>
    </Card>
  )
}

function Feedback({ card, t }: { card: CoachCard; t: CoachT }) {
  const feedback = useAction(app, 'coachFeedback')
  const give = (value: 'helpful' | 'not_relevant') =>
    void feedback.run({ card: card.id, feedback: card.feedback === value ? null : value }).catch(() => notify({ message: t('error'), tone: 'danger' }))
  return (
    <Stack direction="horizontal" gap="xs">
      <Button size="sm" variant={card.feedback === 'helpful' ? 'secondary' : 'ghost'} icon="check" onPress={() => give('helpful')}>
        {t('helpful')}
      </Button>
      <Button size="sm" variant={card.feedback === 'not_relevant' ? 'secondary' : 'ghost'} icon="x" onPress={() => give('not_relevant')}>
        {t('notRelevant')}
      </Button>
    </Stack>
  )
}
