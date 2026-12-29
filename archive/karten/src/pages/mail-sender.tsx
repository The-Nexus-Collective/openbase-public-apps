import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Grid, notify, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { errorText } from '../data'
import { useFormat, useStrings } from '../i18n'

export type Sender = { id: string; name: string; addresses: string[]; primary: string }

export function useSenders() {
  const senders = useReadAction<{ accounts: Sender[]; checkedAt: string | null }>(app, 'mailSenders', {}, { collections: ['senders'] })
  return { accounts: senders.data?.accounts ?? [], checkedAt: senders.data?.checkedAt ?? null, loading: senders.loading }
}

export function senderLine(name: string, account: Sender | undefined, from: string | null | undefined): string {
  return account ? `${name || account.name} <${from || account.primary}>` : ''
}

/** Which shared mailbox of the app a mail leaves from, with a way to look again after an admin changed them. */
export function SenderPicker({
  accounts,
  checkedAt,
  loading,
  account,
  from,
  onChange,
}: {
  accounts: Sender[]
  checkedAt: string | null
  loading: boolean
  account: Sender | undefined
  from: string | null | undefined
  onChange: (account: string, from: string) => void
}) {
  const t = useStrings()
  const fmt = useFormat()
  const check = useAction(app, 'checkMailSenders')
  const recheck = (
    <Button
      variant="ghost"
      size="sm"
      icon="refresh-cw"
      loading={check.loading}
      onPress={() =>
        void check
          .run({})
          .then(() => void notify(t.mailSender.checking))
          .catch((err: unknown) => void notify(errorText(t, err)))
      }
    >
      {t.mailSender.check}
    </Button>
  )
  if (loading) return null
  if (!accounts.length) {
    return (
      <Banner tone="warning" title={t.mailSender.none}>
        <Stack gap="sm">
          <Text size="sm">{t.mailSender.howTo}</Text>
          {recheck}
        </Stack>
      </Banner>
    )
  }
  return (
    <Stack gap="xs">
      <Grid columns={2} phoneColumns={1} gap="sm">
        <Select label={t.campaigns.mailbox} value={account?.id ?? ''} options={accounts.map((a) => ({ value: a.id, label: a.name }))} onChange={(v) => onChange(v, accounts.find((a) => a.id === v)?.primary ?? '')} />
        <Select label={t.campaigns.fromAddress} value={from || account?.primary || ''} options={(account?.addresses ?? []).map((a) => ({ value: a, label: a }))} onChange={(v) => onChange(account?.id ?? '', v)} />
      </Grid>
      <Stack direction="horizontal" gap="sm" align="center">
        {checkedAt ? <Text size="sm" tone="muted">{`${t.mailSender.checkedAt} ${fmt.dateTime(checkedAt)}`}</Text> : null}
        {recheck}
      </Stack>
    </Stack>
  )
}
