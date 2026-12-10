import { useState } from 'react'
import { Banner, Button, Checkbox, Dialog, notify, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import { CALL_LANGUAGES, type CallLanguage, type CoachSetup } from '../shared/coach'
import { callLanguageName, useCoachT } from './i18n'
import { CoachRefused, type StartInput } from './use-coach'

const NONE = '-'

type Props = {
  setup: CoachSetup
  /** Nobody from outside the workspace is in the call. */
  roleplay: boolean
  onStart: (input: StartInput) => Promise<unknown>
  onClose: () => void
}

export function CoachStartDialog({ setup, roleplay, onStart, onClose }: Props) {
  const { t, locale } = useCoachT()
  const [brief, setBrief] = useState(setup.briefs.length === 1 ? setup.briefs[0]!.id : NONE)
  const [goal, setGoal] = useState('')
  const [deal, setDeal] = useState(NONE)
  const [account, setAccount] = useState(NONE)
  const [callLanguage, setCallLanguage] = useState<CallLanguage>(setup.callLanguage)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)

  async function start() {
    setBusy(true)
    try {
      await onStart({
        brief: brief === NONE ? null : brief,
        goal: goal.trim(),
        deal: deal === NONE ? null : deal,
        account: account === NONE ? null : account,
        callLanguage,
        roleplay,
      })
      onClose()
    } catch (err) {
      void notify(err instanceof CoachRefused ? { message: t('refused'), tone: 'warning' } : { message: t('error'), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const none = { value: NONE, label: t('none') }

  return (
    <Dialog
      open
      size="md"
      title={t('startTitle')}
      description={t('startText')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" icon="sparkles" disabled={!consent || busy} loading={busy} onPress={() => void start()}>
            {busy ? t('starting') : t('startCoach')}
          </Button>
        </Stack>
      }
    >
      <Stack gap="md">
        {roleplay ? <Banner tone="info">{t('roleplayNote')}</Banner> : null}
        <Stack gap="xs">
          <Select label={t('brief')} value={brief} options={[{ value: NONE, label: t('noBrief') }, ...setup.briefs.map((b) => ({ value: b.id, label: b.title }))]} onChange={setBrief} />
          <Text size="xs" tone="muted">
            {t('briefHint')}
          </Text>
        </Stack>
        <TextField label={t('goal')} placeholder={t('goalPlaceholder')} value={goal} multiline onChange={setGoal} />
        {setup.deals.length ? (
          <Select
            label={t('deal')}
            value={deal}
            searchable={setup.deals.length > 8}
            options={[none, ...setup.deals.map((d) => ({ value: d.ref, label: d.title, ...(d.subtitle ? { description: d.subtitle } : {}) }))]}
            onChange={setDeal}
          />
        ) : null}
        {setup.accounts.length && deal === NONE ? (
          <Select
            label={t('account')}
            value={account}
            searchable={setup.accounts.length > 8}
            options={[none, ...setup.accounts.map((a) => ({ value: a.ref, label: a.title, ...(a.subtitle ? { description: a.subtitle } : {}) }))]}
            onChange={setAccount}
          />
        ) : null}
        <Stack gap="xs">
          <Select
            label={t('callLanguage')}
            value={callLanguage}
            options={CALL_LANGUAGES.map((l) => ({ value: l, label: callLanguageName(l, locale) }))}
            onChange={(v) => setCallLanguage(v as CallLanguage)}
          />
          <Text size="xs" tone="muted">
            {t('callLanguageHint')}
          </Text>
        </Stack>
        <Checkbox label={t('consent')} checked={consent} onChange={setConsent} />
      </Stack>
    </Dialog>
  )
}
