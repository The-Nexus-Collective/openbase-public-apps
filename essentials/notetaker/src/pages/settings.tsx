import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, notify, Page, Progress, Section, Select, Stack, TextField } from '@openbase/app-sdk/ui'
import app, { MODES } from '../../openbase.app'
import type { Mode, Settings, SettingsView, ShareLimit } from '../../shared/notes'
import { useT } from '../i18n'
import { MeetAccessWarning, useMeetAccessCheck } from '../meet-access'
import { attempt } from '../notes'

const LIMITS: ShareLimit[] = ['host', 'participants', 'workspace']

/** The workspace's Notetaker settings; members read them, workspace admins change them. */
export function SettingsPage() {
  const { t } = useT()
  const res = useReadAction<SettingsView>(app, 'settings', {}, { collections: ['settings'] })
  const saveSettings = useAction(app, 'saveSettings')
  const data = res.data
  useMeetAccessCheck(data?.mode, data?.access)
  const [instruction, setInstruction] = useState('')
  // By value: a refresh that brings the same instruction must not take away what is being typed.
  const saved = data?.instruction
  useEffect(() => {
    if (saved !== undefined) setInstruction(saved)
  }, [saved])
  if (!data)
    return (
      <Page title={t('settings')} icon="settings">
        <Progress label={t('loading')} />
      </Page>
    )
  const save = async (patch: Partial<Settings>) => {
    const done = await attempt(() => saveSettings.run({ mode: data.mode, limit: data.limit, instruction: data.instruction, ...patch }))
    if (done !== undefined) void notify({ message: t('saved') })
  }
  const disabled = !data.isAdmin
  const denied = data.mode !== 'off' && data.access === 'denied'
  return (
    <Page title={t('settings')} icon="settings">
      <Stack gap="lg">
        {disabled ? <Banner tone="info">{t('adminOnly')}</Banner> : null}
        {denied ? <MeetAccessWarning /> : null}
        <Section title={t('modeTitle')} description={denied || data.access === 'allowed' ? undefined : t('modeHint')}>
          <Select label={t('modeTitle')} value={data.mode} disabled={disabled} options={MODES.map((m) => ({ value: m, label: t(`mode_${m}`) }))} onChange={(v) => void save({ mode: v as Mode })} />
        </Section>
        <Section title={t('limitTitle')} description={t('limitHint')}>
          <Select label={t('limitTitle')} value={data.limit} disabled={disabled} options={LIMITS.map((l) => ({ value: l, label: t(`limit_${l}`) }))} onChange={(v) => void save({ limit: v as ShareLimit })} />
        </Section>
        <Section title={t('instructionTitle')} description={t('instructionHint')}>
          <Stack gap="sm">
            <TextField label={t('instructionTitle')} multiline value={instruction} disabled={disabled} onChange={setInstruction} />
            {!disabled && instruction !== data.instruction ? (
              <Stack direction="horizontal">
                <Button variant="primary" onPress={() => void save({ instruction: instruction.trim() })}>
                  {t('save')}
                </Button>
              </Stack>
            ) : null}
          </Stack>
        </Section>
      </Stack>
    </Page>
  )
}
