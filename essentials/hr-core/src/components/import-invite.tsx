import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, List, ListItem, Progress, Section, Select, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt } from '../hr'
import { useT, type Key, type Language } from '../i18n'

type Status = 'invited' | 'pending' | 'member' | 'has_account' | 'no_email' | 'left' | 'not_hr' | 'failed' | 'later'
type Result = { employee: string; status: Status; name: string }
type Step = { results: Result[]; total: number; next: number | null; notChosen: boolean; limited: boolean }
type Outcome = { results: Result[]; total: number; notChosen: boolean; limited: boolean }

const LANGUAGES: readonly Language[] = ['en', 'de', 'pl', 'nb']

const ORDER: readonly Status[] = ['invited', 'pending', 'member', 'has_account', 'no_email', 'later', 'left', 'not_hr', 'failed']
const COUNT: Record<Status, Key> = {
  invited: 'inviteCountInvited',
  pending: 'inviteCountPending',
  member: 'inviteCountMember',
  has_account: 'inviteCountHasAccount',
  no_email: 'inviteCountNoEmail',
  later: 'inviteCountLater',
  left: 'inviteCountLeft',
  not_hr: 'inviteCountNotHr',
  failed: 'inviteCountFailed',
}
const LABEL: Record<Status, Key> = {
  invited: 'importInviteInvited',
  pending: 'importInvitePending',
  member: 'importInviteMember',
  has_account: 'importInviteHasAccount',
  no_email: 'importInviteNoEmail',
  later: 'importInviteLater',
  left: 'importInviteLeft',
  not_hr: 'importInviteNotHr',
  failed: 'importInviteFailed',
}

/**
 * "Invite these people" under a finished import of people (ADR 0014, ADR
 * 0063): the import invites nobody; here HR invites everyone the run created
 * or matched, in the language HR picks, 50 per call until all are asked or
 * the day's invitations are used up, and sees what became of each person.
 */
export function ImportInvite({ run }: { run: string }) {
  const { t, lang } = useT()
  const navigate = useNavigate()
  const invite = useAction<Step>(app, 'inviteImported')
  const [open, setOpen] = useState(false)
  const [language, setLanguage] = useState<Language>(lang)
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  async function send() {
    const results: Result[] = []
    const last: { step?: Step } = {}
    setBusy({ done: 0, total: 0 })
    await attempt(async () => {
      let from: number | null = 0
      while (from !== null) {
        const step: Step = await invite.run({ run, language, from })
        results.push(...step.results)
        last.step = step
        setBusy({ done: step.next ?? step.total, total: step.total })
        if (step.notChosen || step.limited) break
        from = step.next
      }
    })
    setBusy(null)
    if (last.step) setOutcome({ results, total: last.step.total, notChosen: last.step.notChosen, limited: last.step.limited })
  }

  const close = () => {
    setOpen(false)
    setOutcome(null)
  }
  const count = (s: Status) => outcome?.results.filter((r) => r.status === s).length ?? 0
  const shown = outcome ? [...outcome.results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)) : []

  return (
    <Section
      title={t('importInvite')}
      description={t('importInviteHint')}
      actions={<Button variant="primary" icon="mail" onPress={() => { setLanguage(lang); setOutcome(null); setOpen(true) }}>{t('importInvite')}</Button>}
    >
      <Dialog
        open={open}
        title={t('importInvite')}
        description={outcome ? undefined : t('importInviteDialogHint')}
        onClose={busy ? () => undefined : close}
        actions={
          outcome ? (
            <Button variant="primary" onPress={close}>{t('done')}</Button>
          ) : (
            <>
              <Button onPress={close} disabled={Boolean(busy)}>{t('cancel')}</Button>
              <Button variant="primary" onPress={() => void send()} loading={Boolean(busy)}>{t('bulkInviteSend')}</Button>
            </>
          )
        }
      >
        {outcome ? (
          <Stack gap="md">
            {outcome.notChosen ? <Banner tone="warning">{t('inviteNotChosen')}</Banner> : null}
            {outcome.limited ? <Banner tone="warning" title={t('importInviteLimited')}>{t('importInviteLimitedHint')}</Banner> : null}
            {!outcome.total ? <Text tone="muted">{t('importInviteNobody')}</Text> : null}
            <Stack gap="xs">
              {ORDER.filter((s) => count(s)).map((s) => (
                <Text key={s} tone={s === 'invited' ? undefined : s === 'failed' || s === 'later' ? 'warning' : 'muted'}>{t(COUNT[s], { n: count(s) })}</Text>
              ))}
            </Stack>
            {count('no_email') ? <Text tone="muted">{t('importInviteCodeSheet')}</Text> : null}
            {shown.length ? (
              <List>
                {shown.map((r) => (
                  <ListItem
                    key={r.employee}
                    title={r.name || '—'}
                    meta={t(LABEL[r.status])}
                    {...(r.status === 'no_email' ? { subtitle: t('importInviteOpenPerson'), onPress: () => navigate(`/people/${r.employee}`) } : {})}
                  />
                ))}
              </List>
            ) : null}
          </Stack>
        ) : busy ? (
          <Progress value={busy.done} max={busy.total || 1} label={t('importInviteSending', { done: busy.done, total: busy.total })} />
        ) : (
          <Select label={t('inviteLanguage')} value={language} options={LANGUAGES.map((l) => ({ value: l, label: t(`language_${l}`) }))} onChange={(v) => setLanguage(v as Language)} />
        )}
      </Dialog>
    </Section>
  )
}
