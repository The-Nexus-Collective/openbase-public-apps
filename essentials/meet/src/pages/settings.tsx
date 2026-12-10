import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, notify, Page, Progress, Section, Select, Stack, Switch, Table } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Transcribers } from '../../shared/meet'
import { useT } from '../i18n'
import { errorText, usePrefs, type Prefs } from '../meet'

const SOUND_DAYS = [0, 7, 30, 90, 365] as const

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
          <WorkspaceSection />
        </Stack>
      )}
    </Page>
  )
}

/** Which apps may capture meetings and how long their sound stays; drawn only for workspace admins. */
function WorkspaceSection() {
  const { t } = useT()
  const listed = useReadAction<Transcribers>(app, 'transcribers', {}, { collections: ['transcribers'] })
  const allow = useAction(app, 'allowTranscriber')
  const saveSettings = useAction(app, 'saveCaptureSettings')
  const data = listed.data
  if (!data) return null
  const items = data.items.filter((a) => a.asks || a.allowed)
  const attempt = (run: () => Promise<unknown>) =>
    void run()
      .then(() => listed.refresh())
      .catch((err: unknown) => notify({ message: errorText(err), tone: 'danger' }))
  const dayLabel = (n: number) => (n === 0 ? t('soundNow') : n === 365 ? t('soundYear') : t('soundDaysN', { n }))
  return (
    <Section title={t('meetingAdmin')} description={t('meetingAdminHint')}>
      <Stack gap="lg">
        <Section title={t('transcribers')} description={t('transcribersHint')}>
          {items.length ? (
            <Table
              columns={[
                { key: 'name', label: t('appColumn') },
                { key: 'allowed', label: t('allowed'), type: 'checkbox', width: 'sm', editor: { type: 'checkbox' } },
              ]}
              rows={items.map((a) => ({ id: a.id, name: a.name, allowed: a.allowed }))}
              onCellChange={(c) => {
                if (c.key === 'allowed' && typeof c.value === 'boolean') {
                  const allowed = c.value
                  attempt(() => allow.run({ app: c.rowId, allowed }))
                }
              }}
            />
          ) : (
            <EmptyState icon="grid" title={t('transcribersEmpty')} />
          )}
        </Section>
        <Section title={t('soundDays')} description={t('soundDaysHint')}>
          <Select
            label={t('soundDays')}
            value={String(data.soundDays)}
            options={SOUND_DAYS.map((n) => ({ value: String(n), label: dayLabel(n) }))}
            onChange={(v) => attempt(() => saveSettings.run({ soundDays: Number(v) }))}
          />
        </Section>
      </Stack>
    </Section>
  )
}
