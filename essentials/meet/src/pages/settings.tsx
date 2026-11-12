import { notify, Page, Progress, Section, Select, Stack, Switch } from '@openbase/app-sdk/ui'
import { useT } from '../i18n'
import { errorText, usePrefs, type Prefs } from '../meet'

export function SettingsPage() {
  const { t } = useT()
  const { prefs, save, ready } = usePrefs()
  const set = (patch: Partial<Prefs>) => void save(patch).catch((err: unknown) => notify({ message: errorText(err), tone: 'danger' }))
  return (
    <Page title={t('settings')} icon="settings">
      {!ready ? (
        <Progress label={t('loading')} />
      ) : (
        <Stack gap="lg">
          <Section title={t('joinDefaults')}>
            <Stack gap="md">
              <Switch label={t('cameraOn')} checked={prefs.camera} onChange={(on) => set({ camera: on })} />
              <Switch label={t('microphoneOn')} checked={prefs.microphone} onChange={(on) => set({ microphone: on })} />
              <Switch label={t('skipPreview')} description={t('skipPreviewHint')} checked={prefs.skipPreview} onChange={(on) => set({ skipPreview: on })} />
            </Stack>
          </Section>
          <Section title={t('layout')}>
            <Select
              label={t('layout')}
              value={prefs.layout}
              options={[
                { value: 'grid', label: t('layoutGrid') },
                { value: 'speaker', label: t('layoutSpeaker') },
              ]}
              onChange={(v) => set({ layout: v === 'speaker' ? 'speaker' : 'grid' })}
            />
          </Section>
        </Stack>
      )}
    </Page>
  )
}
