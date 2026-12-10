import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Disclosure, EmptyState, notify, Page, Progress, Section, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { CoachPoint, CoachReportView } from '../../shared/coach'
import { categoryText, statusText, useCoachT, type CoachT } from '../i18n'
import { errorText } from '../errors'
import { DeleteSessionDialog } from './coaching'

type PushResult = { sent: true } | { sent: false; reason: 'no_deal' | 'no_log' | 'no_account' }

export function CoachReportPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useCoachT()
  const navigate = useNavigate()
  const session = params.session ?? ''
  const report = useReadAction<CoachReportView>(app, 'coachReport', { session }, { collections: ['coachReports', 'coachSessions', 'coachCards'] })
  const push = useAction<PushResult>(app, 'coachPush')
  const remove = useAction(app, 'deleteCoachSession')
  const [sending, setSending] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const r = report.data
  if (report.error && !r)
    return (
      <Page title={t('report')} icon="sparkles">
        <EmptyState icon="sparkles" title={t('error')} description={errorText(report.error, t('error'))} />
      </Page>
    )
  if (!r)
    return (
      <Page title={t('report')} icon="sparkles">
        <Progress label={t('starting')} />
      </Page>
    )

  const date = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  const ready = r.status === 'reported'

  async function send(kind: 'next_step' | 'fact', index: number) {
    setSending(`${kind}:${index}`)
    try {
      const res = await push.run({ session, kind, index })
      if (res.sent) void notify({ message: t('sent') })
      else void notify({ message: res.reason === 'no_log' ? t('noLog') : t('noDealLinked'), tone: 'warning' })
    } catch (err) {
      void notify({ message: errorText(err, t('error')), tone: 'danger' })
    } finally {
      setSending(null)
    }
  }

  async function drop() {
    setConfirmDelete(false)
    try {
      await remove.run({ session })
      void notify({ message: t('deleted') })
      navigate('/', { replace: true })
    } catch (err) {
      void notify({ message: errorText(err, t('error')), tone: 'danger' })
    }
  }

  const subtitle = [date(r.startedAt), r.deal?.title ?? r.account?.title, r.source === 'transcript' ? t('fromNotetaker') : r.source === 'captions' ? t('fromCaptions') : null].filter(Boolean).join(' · ')

  return (
    <Page
      title={r.title}
      subtitle={subtitle}
      icon="sparkles"
      breadcrumbs={[{ label: t('coaching'), path: '/' }, { label: r.title }]}
      actions={
        <Button variant="ghost" icon="trash" label={t('deleteSession')} onPress={() => setConfirmDelete(true)} />
      }
    >
      <Stack gap="lg">
        {!ready ? (
          r.status === 'failed' ? (
            <Banner tone="danger" title={t('reportFailed')} />
          ) : (
            <Banner tone="info" title={statusText(t, r.status)}>
              {t('reportWaiting')}
            </Banner>
          )
        ) : (
          <>
            <Section title={t('summary')}>
              <Text>{r.summary}</Text>
            </Section>
            <Points title={t('strengths')} points={r.strengths} t={t} />
            <Points title={t('missed')} points={r.missed} t={t} />
            {r.mustAsk.length ? (
              <Section title={t('mustAskCoverage')}>
                <Stack gap="sm">
                  {r.mustAsk.map((q, i) => (
                    <Stack key={i} direction="horizontal" gap="sm" align="center">
                      <Badge tone={q.asked ? 'success' : 'warning'}>{q.asked ? t('asked') : t('notAsked')}</Badge>
                      <Text>{q.question}</Text>
                    </Stack>
                  ))}
                </Stack>
              </Section>
            ) : null}
            <Points title={t('nextTime')} points={r.nextTime} t={t} />
            <Points title={t('openQuestions')} points={r.openQuestions} t={t} />

            {r.nextSteps.length ? (
              <Section title={t('nextSteps')} description={!r.deal ? t('noDealLinked') : !r.canLog ? t('noLog') : undefined}>
                <Stack gap="sm">
                  {r.nextSteps.map((s) => (
                    <Card key={s.index} padding="sm">
                      <Stack direction="horizontal" justify="between" align="center" gap="md">
                        <Stack gap="xs">
                          <Text>{s.text}</Text>
                          {s.due ? (
                            <Text size="sm" tone="muted">
                              {t('due', { date: day(s.due) })}
                            </Text>
                          ) : null}
                        </Stack>
                        {s.sent ? (
                          <Badge tone="success">{t('sent')}</Badge>
                        ) : r.deal && r.canLog ? (
                          <Button size="sm" variant="secondary" icon="send" loading={sending === `next_step:${s.index}`} onPress={() => void send('next_step', s.index)}>
                            {t('sendToDeal')}
                          </Button>
                        ) : null}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              </Section>
            ) : null}

            {r.facts.length ? (
              <Section title={t('agreedFacts')}>
                <Stack gap="sm">
                  {r.facts.map((f) => (
                    <Card key={f.index} padding="sm">
                      <Stack direction="horizontal" justify="between" align="center" gap="md">
                        <Text>{f.text}</Text>
                        {f.sent ? (
                          <Badge tone="success">{t('sent')}</Badge>
                        ) : r.account ? (
                          <Button size="sm" variant="secondary" icon="add" loading={sending === `fact:${f.index}`} onPress={() => void send('fact', f.index)}>
                            {t('addToAccount')}
                          </Button>
                        ) : null}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              </Section>
            ) : null}
          </>
        )}

        {r.cards.length ? (
          <Section title={t('cardsInCall')}>
            <Stack gap="sm">
              {r.cards.map((c) => (
                <Card key={c.id} padding="sm">
                  <Stack gap="xs">
                    <Stack direction="horizontal" gap="sm" align="center">
                      <Badge tone="info">{categoryText(t, c.category)}</Badge>
                      {c.feedback ? <Badge tone={c.feedback === 'helpful' ? 'success' : 'neutral'}>{c.feedback === 'helpful' ? t('helpful') : t('notRelevant')}</Badge> : null}
                    </Stack>
                    <Text weight="medium">{c.title}</Text>
                    <Text size="sm" tone="muted">
                      {c.say}
                    </Text>
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        ) : null}
      </Stack>
      {confirmDelete ? <DeleteSessionDialog onConfirm={() => void drop()} onClose={() => setConfirmDelete(false)} /> : null}
    </Page>
  )
}

function Points({ title, points, t }: { title: string; points: CoachPoint[]; t: CoachT }) {
  if (!points.length) return null
  return (
    <Section title={title}>
      <Stack gap="sm">
        {points.map((p, i) => (
          <Stack key={i} gap="xs">
            <Text>{p.text}</Text>
            {p.evidence.length ? (
              <Disclosure title={t('basedOn')} variant="group">
                <Stack gap="xs">
                  {p.evidence.map((e) => (
                    <Text key={e.seq} size="sm" tone="muted">
                      {`${e.side === 'self' ? t('you') : e.name}: ${e.text}`}
                    </Text>
                  ))}
                </Stack>
              </Disclosure>
            ) : null}
          </Stack>
        ))}
      </Stack>
    </Section>
  )
}
