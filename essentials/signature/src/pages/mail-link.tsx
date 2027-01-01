import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Page, Stack, Text, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { publicStrings } from '../../shared/strings'

type Outcome = 'sent' | 'waiting' | 'expired' | 'signed' | 'over' | 'failed'

const OUTCOMES: Record<string, Outcome> = { not_your_turn: 'waiting', expired: 'expired', done: 'signed', not_open: 'over', not_found: 'over' }

/** What a member sees who is not signed in and opens the address of their page in the app, as earlier mails carried it. */
export function MailLink({ signer }: { signer: string }) {
  const { locale } = useShellContext()
  const s = publicStrings(locale)
  const mail = useAction(app, 'mailLink')
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const ask = async () => {
    try {
      await mail.run({ signer })
      setOutcome('sent')
    } catch (err) {
      setOutcome((err instanceof OpenBaseError && OUTCOMES[err.code]) || 'failed')
    }
  }
  const said = outcome && { sent: s.page.mailLinkSent, waiting: s.page.waiting, expired: s.page.expired, signed: s.page.signed, over: s.page.mailLinkOver, failed: s.page.mailLinkFailed }[outcome]
  return (
    <Page title={s.page.title}>
      <Stack gap="md">
        {said ? <Banner tone={outcome === 'sent' ? 'success' : outcome === 'failed' ? 'danger' : 'info'}>{said}</Banner> : <Text>{s.page.mailLinkHint}</Text>}
        {!outcome || outcome === 'failed' ? (
          <Stack direction="horizontal">
            <Button variant="primary" icon="mail" loading={mail.loading} onPress={() => void ask()}>
              {s.page.mailLink}
            </Button>
          </Stack>
        ) : null}
      </Stack>
    </Page>
  )
}
