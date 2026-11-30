import { Banner, Button, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import { codeText, useT } from './i18n'

/** What keeps OpenTrends from listening, in words, on every screen. */
export function Missing({ codes }: { codes: readonly string[] }) {
  const { t } = useT()
  const navigate = useNavigate()
  const texts = codes.map((c) => codeText(t, 'missing_', c)).filter((x): x is string => !!x)
  if (!texts.length) return null
  const needsSettings = codes.some((c) => c.startsWith('youtube') || c.startsWith('apify'))
  return (
    <Banner tone="warning" title={t('missingTitle')}>
      <Stack gap="xs">
        {texts.map((text) => (
          <Text key={text}>{text}</Text>
        ))}
        {needsSettings ? (
          <Button variant="secondary" size="sm" onPress={() => navigate('/settings')}>
            {t('settings')}
          </Button>
        ) : null}
      </Stack>
    </Banner>
  )
}

/** Run notes kept on a run, as words. */
export function RunNotes({ note }: { note: string | null | undefined }) {
  const { t } = useT()
  const texts = (note ?? '')
    .split('\n')
    .map((c) => codeText(t, 'note_', c.trim()))
    .filter((x): x is string => !!x)
  if (!texts.length) return null
  return (
    <Banner tone="info">
      <Stack gap="xs">
        {texts.map((text) => (
          <Text key={text} size="sm">
            {text}
          </Text>
        ))}
      </Stack>
    </Banner>
  )
}
