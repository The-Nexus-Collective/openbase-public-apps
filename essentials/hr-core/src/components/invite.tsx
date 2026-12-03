import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Select, Stack, Text, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt } from '../hr'
import { useT, type Language } from '../i18n'

type Outcome = { results: { employee: string; status: string }[]; notChosen: boolean }

const LANGUAGES: readonly Language[] = ['en', 'de', 'pl', 'nb']

/**
 * Invites the Openbase accounts of the people chosen on the list (ADR 0063):
 * by their work email, in one language; people with an account, without a
 * work email or gone are left out, and HR is told how many of each.
 */
export function InviteDialog({ open, people, onClose, onDone }: { open: boolean; people: readonly string[]; onClose: () => void; onDone: () => void }) {
  const { t, lang } = useT()
  const run = useAction<Outcome>(app, 'inviteAccounts')
  const [language, setLanguage] = useState<Language>(lang)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  useEffect(() => {
    if (open) {
      setLanguage(lang)
      setOutcome(null)
    }
  }, [open])
  const count = (status: string) => outcome?.results.filter((r) => r.status === status).length ?? 0

  async function send() {
    const out: { done?: Outcome } = {}
    const ok = await attempt(async () => {
      out.done = await run.run({ employees: [...people], language })
    })
    if (ok && out.done) {
      setOutcome(out.done)
      if (!out.done.notChosen && count('failed') === 0) void notify({ message: t('inviteSentMany', { n: out.done.results.filter((r) => r.status === 'invited').length }), tone: 'success' })
    }
  }

  return (
    <Dialog
      open={open}
      title={t('bulkInvite')}
      description={t('bulkInviteHint', { n: people.length })}
      onClose={onClose}
      actions={
        outcome ? (
          <Button variant="primary" onPress={onDone}>{t('done')}</Button>
        ) : (
          <>
            <Button onPress={onClose}>{t('cancel')}</Button>
            <Button variant="primary" onPress={() => void send()} loading={run.loading}>{t('bulkInviteSend')}</Button>
          </>
        )
      }
    >
      {outcome ? (
        <Stack gap="sm">
          {outcome.notChosen ? <Text tone="warning">{t('inviteNotChosen')}</Text> : null}
          <Text>{t('inviteCountInvited', { n: count('invited') })}</Text>
          {count('member') ? <Text tone="muted">{t('inviteCountMember', { n: count('member') })}</Text> : null}
          {count('has_account') ? <Text tone="muted">{t('inviteCountHasAccount', { n: count('has_account') })}</Text> : null}
          {count('no_email') ? <Text tone="muted">{t('inviteCountNoEmail', { n: count('no_email') })}</Text> : null}
          {count('left') ? <Text tone="muted">{t('inviteCountLeft', { n: count('left') })}</Text> : null}
          {count('not_hr') ? <Text tone="muted">{t('inviteCountNotHr', { n: count('not_hr') })}</Text> : null}
          {count('failed') && !outcome.notChosen ? <Text tone="warning">{t('inviteCountFailed', { n: count('failed') })}</Text> : null}
        </Stack>
      ) : (
        <Select label={t('inviteLanguage')} value={language} options={LANGUAGES.map((l) => ({ value: l, label: t(`language_${l}`) }))} onChange={(v) => setLanguage(v as Language)} />
      )}
    </Dialog>
  )
}
