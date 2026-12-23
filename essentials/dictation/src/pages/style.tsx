import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Card, ChoiceCards, notify, Page, Progress, Section, Stack, Switch, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEFAULT_PREFS, DICTATION_STYLES, type DictationPrefs } from '../../shared/dictation'
import { errorText, useT } from '../strings'

const ICONS = { light: 'edit', tidy: 'sparkles', formal: 'briefcase' } as const

export function StylePage() {
  const { t } = useT()
  const stored = useCollection(app, 'prefs', { limit: 1 })
  const savePrefs = useAction(app, 'savePrefs')
  // What was just chosen shows at once; a refusal puts the stored values back.
  const [chosen, setChosen] = useState<Partial<DictationPrefs>>({})
  const prefs: DictationPrefs = { ...DEFAULT_PREFS, ...pick(stored.items[0]), ...chosen }

  async function change(patch: Partial<DictationPrefs>) {
    setChosen((c) => ({ ...c, ...patch }))
    try {
      await savePrefs.run(patch)
    } catch (err) {
      setChosen({})
      void notify({ message: errorText(err, t), tone: 'danger' })
    }
  }

  return (
    <Page title={t('style')} icon="sparkles">
      {stored.loading && !stored.items.length ? (
        <Progress label={t('loading')} />
      ) : (
        <Stack gap="lg">
          <Switch label={t('cleanup')} description={t('cleanupHint')} checked={prefs.cleanup} onChange={(cleanup) => void change({ cleanup })} />
          <ChoiceCards
            label={t('styleLabel')}
            value={prefs.style}
            disabled={!prefs.cleanup}
            options={DICTATION_STYLES.map((style) => ({ value: style, label: t(`style_${style}`), description: t(`style_${style}_hint`), icon: ICONS[style] }))}
            onChange={(value) => {
              const style = DICTATION_STYLES.find((s) => s === value)
              if (style) void change({ style })
            }}
          />
          <Section title={t('example')}>
            <Card padding="md">
              <Stack gap="md">
                <Stack gap="xs">
                  <Text size="sm" tone="muted">
                    {t('youSay')}
                  </Text>
                  <Text>{t('exampleSpoken')}</Text>
                </Stack>
                <Stack gap="xs">
                  <Text size="sm" tone="muted">
                    {t('youGet')}
                  </Text>
                  <Text>{t(prefs.cleanup ? `example_${prefs.style}` : 'example_off')}</Text>
                </Stack>
              </Stack>
            </Card>
          </Section>
        </Stack>
      )}
    </Page>
  )
}

function pick(row: DictationPrefs | undefined): Partial<DictationPrefs> {
  return row ? { cleanup: row.cleanup, style: row.style } : {}
}
