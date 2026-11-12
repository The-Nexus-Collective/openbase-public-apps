import { useEffect, useRef, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, Progress, Stack, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { codeFrom, type Enter } from '../../shared/meet'
import { useT } from '../i18n'
import { errorText } from '../meet'

type View = { kind: 'opening' } | { kind: 'asking' } | { kind: 'waiting' } | { kind: 'declined' } | { kind: 'missing' } | { kind: 'error'; message: string }

const POLL_MS = 1500
const GIVE_UP_AFTER = 12

export function JoinPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const enter = useAction<Enter>(app, 'enter')
  const code = codeFrom(params.code ?? '')
  const [view, setView] = useState<View>({ kind: 'opening' })
  const [round, setRound] = useState(0)
  const ask = useRef(true)

  useEffect(() => {
    if (!code) return setView({ kind: 'error', message: t('invalidCode') })
    let stopped = false
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const attempt = async () => {
      try {
        const r = await enter.run({ code, ask: ask.current })
        ask.current = false
        if (stopped) return
        if (r.state === 'ready') return navigate(`/r/${r.id}`, { replace: true })
        if (r.state === 'declined') return setView({ kind: 'declined' })
        if (r.state === 'waiting') setView({ kind: 'waiting' })
        else if (++tries > GIVE_UP_AFTER) return setView({ kind: 'missing' })
        else setView({ kind: tries > 1 ? 'asking' : 'opening' })
        timer = setTimeout(() => void attempt(), POLL_MS)
      } catch (err) {
        if (!stopped) setView({ kind: 'error', message: errorText(err) })
      }
    }
    void attempt()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [code, round]) // eslint-disable-line react-hooks/exhaustive-deps

  const again = () => {
    ask.current = true
    setView({ kind: 'opening' })
    setRound((n) => n + 1)
  }
  const home = (
    <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/')}>
      {t('backHome')}
    </Button>
  )

  return (
    <Page title={t('meetingTitle')} subtitle={code ?? undefined} icon="video">
      {view.kind === 'opening' || view.kind === 'asking' ? (
        <Progress label={view.kind === 'asking' ? t('asking') : t('joining')} />
      ) : view.kind === 'waiting' ? (
        <EmptyState icon="clock" title={t('waitingTitle')} description={t('waitingText')}>
          <Stack direction="horizontal" justify="center">
            {home}
          </Stack>
        </EmptyState>
      ) : view.kind === 'declined' ? (
        <EmptyState icon="lock" title={t('declinedTitle')} description={t('declinedText')}>
          <Stack direction="horizontal" gap="sm" justify="center">
            {home}
            <Button variant="primary" icon="refresh" onPress={again}>
              {t('askAgain')}
            </Button>
          </Stack>
        </EmptyState>
      ) : (
        <EmptyState icon="video-off" title={t('notFound')} description={view.kind === 'error' ? view.message : t('notFoundText')}>
          <Stack direction="horizontal" justify="center">
            {home}
          </Stack>
        </EmptyState>
      )}
    </Page>
  )
}
