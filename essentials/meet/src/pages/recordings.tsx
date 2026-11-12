import { useCollection } from '@openbase/app-sdk/react'
import { Button, Card, EmptyState, FilePreview, FileVersions, Heading, Media, Page, Progress, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useT } from '../i18n'
import { whenText } from '../meet'

export function RecordingsPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const rooms = useCollection(app, 'rooms', { limit: 500 })
  const focus = params.room ?? null
  const items = rooms.items
    .filter((r) => r.recording)
    .sort((a, b) => (b.recordedAt ?? '').localeCompare(a.recordedAt ?? ''))
    .sort((a, b) => Number(b.id === focus) - Number(a.id === focus))

  return (
    <Page title={t('recordings')} icon="play" onRefresh={rooms.refresh}>
      {rooms.loading ? (
        <Progress label={t('loading')} />
      ) : !items.length ? (
        <EmptyState icon="play" title={t('recordingsEmpty')} description={t('recordingsEmptyHint')} />
      ) : (
        <Stack gap="lg">
          {items.map((r) => (
            <Card key={r.id} padding="md" selected={r.id === focus}>
              <Stack gap="sm">
                <Stack direction="horizontal" justify="between" align="center" wrap>
                  <Stack gap="xs">
                    <Heading level={3}>{r.title}</Heading>
                    {r.recordedAt ? (
                      <Text tone="muted" size="sm">
                        {t('recordingFrom', { when: whenText(r.recordedAt, locale, t) })}
                      </Text>
                    ) : null}
                  </Stack>
                  <Button variant="ghost" size="sm" icon="video" onPress={() => navigate(`/r/${r.id}`)}>
                    {t('openMeeting')}
                  </Button>
                </Stack>
                <Media file={r.recording!} label={r.title} />
                <FilePreview collection="rooms" record={r.id} field="recording" file={r.recording!} label={r.title} />
                <FileVersions collection="rooms" record={r.id} field="recording" current={r.recording} label={t('history')} />
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Page>
  )
}
