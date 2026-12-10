import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, notify, Page, Progress, Section, Select, Stack, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Mode, Settings, ShareLimit } from '../../shared/notes'
import { useT } from '../i18n'
import { attempt } from '../notes'

const MODES: Mode[] = ['off', 'optIn', 'always']
const LIMITS: ShareLimit[] = ['host', 'participants', 'workspace']

/** The workspace's Notetaker settings; members read them, workspace admins change them. */
export function SettingsPage() {
  const { t } = useT()
  const res = useReadAction<Settings & { isAdmin: boolean }>(app, 'settings', {}, { collections: ['settings'] })
  const saveSettings = useAction(app, 'saveSettings')
  const data = res.data
  const [instruction, setInstruction] = useState('')
  useEffect(() => {
    if (data) setInstruction(data.instruction)
  }, [data])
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
  return (
    <Page title={t('settings')} icon="settings">
      <Stack gap="lg">
        {disabled ? <Banner tone="info">{t('adminOnly')}</Banner> : null}
        <Section title={t('modeTitle')} description={t('modeHint')}>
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
