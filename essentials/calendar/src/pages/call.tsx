import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, Meeting, Page, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { errorText, whenText } from '../cal'
import { useT } from '../i18n'

type CallInfo = { id: string; title: string; start: string | null; end: string | null; moderator: boolean; live: boolean; participants: number }

export function CallPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const info = useReadAction<CallInfo>(app, 'call', { id: params.id ?? '' }, { collections: ['calls'] })
  const [ended, setEnded] = useState(false)
  const back = () => navigate('/')

  if (info.error && !info.data)
    return (
      <Page title={t('meeting')}>
        <EmptyState icon="video-off" title={t('notFound')} description={t('notFoundText')} />
        <Button variant="secondary" icon="arrow-left" onPress={back}>
          {t('backToCalendar')}
        </Button>
      </Page>
    )
  const c = info.data
  const when = c?.start && c.end ? whenText({ start: c.start, end: c.end, allDay: false }, locale) : undefined

  return (
    <Page width="full" title={c?.title || t('meeting')} {...(when ? { subtitle: when } : {})} icon="video">
      {ended ? (
        <Stack gap="md" align="center">
          <EmptyState icon="video-off" title={t('meetingEnded')} />
          <Stack direction="horizontal" gap="sm">
            <Button variant="secondary" onPress={() => setEnded(false)}>
              {t('joinVideo')}
            </Button>
            <Button variant="primary" onPress={back}>
              {t('backToCalendar')}
            </Button>
          </Stack>
        </Stack>
      ) : c ? (
        <Meeting collection="calls" record={c.id} title={c.title} fill onLeft={() => setEnded(true)} onEnded={() => setEnded(true)} />
      ) : (
        <Text tone="muted">{t('loading')}</Text>
      )}
    </Page>
  )
}

export function JoinPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const join = useAction<{ id: string | null }>(app, 'join')
  const [error, setError] = useState<string | null>(null)
  const calendar = params.calendar ?? ''
  const uid = params.uid ?? ''

  useEffect(() => {
    let stopped = false
    let tries = 0
    const attempt = async () => {
      try {
        const r = await join.run({ calendar, uid })
        if (stopped) return
        if (r.id) return navigate(`/call/${r.id}`, { replace: true })
        if (++tries > 20) return setError(t('notFoundText'))
        setTimeout(() => void attempt(), 1000)
      } catch (err) {
        if (!stopped) setError(errorText(err))
      }
    }
    void attempt()
    return () => {
      stopped = true
    }
  }, [calendar, uid]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Page title={t('meeting')} icon="video">
      {error ? (
        <>
          <EmptyState icon="video-off" title={t('notFound')} description={error} />
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/')}>
            {t('backToCalendar')}
          </Button>
        </>
      ) : (
        <Text tone="muted">{t('loading')}</Text>
      )}
    </Page>
  )
}
