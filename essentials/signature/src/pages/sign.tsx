import { useEffect, useMemo, useState } from 'react'
import { OpenBaseError, type FileRef } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Canvas, Checkbox, Dialog, EmptyState, Page, Stack, Text, TextField, notify, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, publicStrings } from '../../shared/strings'
import type { FieldValue, SigningField } from '../../shared/types'
import { useStrings } from '../i18n'
import { problem } from '../model'
import type { FillMessage, FillProps } from '../canvas/types'
import { MailLink } from './mail-link'

type Task = {
  document: { id: string; title: string; status: string; message: string | null; file: FileRef; signed: FileRef | null; language: string; expiresAt: string | null; sender: string | null }
  signer: { id: string; status: 'pending' | 'signed' | 'declined'; waiting: boolean; signedAt: string | null }
  blocked: 'not_open' | 'done' | 'expired' | 'not_your_turn' | null
  fields: SigningField[]
  prefill: { name: string }
}

/** A member signs in the app: the PDF with their fields, consent and the button to sign. Not signed in, they get their personal link by mail instead. */
export function SignPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const { locale } = useShellContext()
  const s = publicStrings(locale)
  const navigate = useNavigate()
  const signer = params.signer!
  const { data, error, refresh } = useReadAction<Task>(app, 'signingTask', { signer }, { collections: ['signers', 'documents'] })
  const viewed = useAction(app, 'markViewed')
  const sign = useAction(app, 'signAsMember')
  const decline = useAction(app, 'declineAsMember')
  const [values, setValues] = useState<{ values: Record<string, FieldValue>; missing: number }>({ values: {}, missing: 1 })
  const [consent, setConsent] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')

  const open = data && !data.blocked && !data.signer.waiting
  useEffect(() => {
    if (open) void viewed.run({ signer }).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, signer])

  const props = useMemo<FillProps | null>(
    () =>
      data
        ? {
            source: { file: data.document.signed ?? data.document.file },
            fields: data.fields,
            locale,
            prefill: { name: data.prefill.name, email: '' },
            mode: open ? 'sign' : 'view',
          }
        : null,
    [data, locale, open],
  )

  if (error instanceof OpenBaseError && error.status === 401) return <MailLink signer={signer} />
  if (error) return <Page title={t.titles.sign}><EmptyState title={s.page.notFound} icon="pen" /></Page>
  if (!data || !props) return <Page title={t.titles.sign} width="full" />

  const status =
    data.signer.waiting ? s.page.signing
    : data.signer.status === 'signed' ? s.page.signed
    : data.blocked === 'not_your_turn' ? s.page.waiting
    : data.blocked === 'expired' ? s.page.expired
    : data.document.status === 'completed' ? s.page.completed
    : data.document.status === 'declined' ? s.page.declined
    : data.document.status === 'cancelled' ? s.page.cancelled
    : data.document.status === 'expired' ? s.page.expired
    : null

  const submit = async () => {
    try {
      await sign.run({ signer, values: values.values })
      void refresh()
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  const doc = data.document
  return (
    <Page
      title={doc.title}
      subtitle={data.document.sender ? fill(s.page.from, { sender: data.document.sender }) : undefined}
      width="full"
      actions={
        <Button variant="secondary" icon="document" onPress={() => navigate(`/documents/${data.document.id}`)}>
          {t.titles.document}
        </Button>
      }
    >
      <Stack gap="sm">
        {status ? <Banner tone={data.signer.status === 'signed' || data.document.status === 'completed' ? 'success' : 'info'}>{status}</Banner> : null}
        {open && data.document.message ? <Text tone="muted">{data.document.message}</Text> : null}
        {open ? (
          <Stack direction="horizontal" gap="md" align="center" wrap>
            <Checkbox label={s.page.consent} checked={consent} onChange={setConsent} />
            <Stack direction="horizontal" gap="sm">
              <Button variant="secondary" onPress={() => setDeclining(true)}>
                {s.page.decline}
              </Button>
              <Button variant="primary" icon="pen" disabled={!consent || values.missing > 0} loading={sign.loading} onPress={() => void submit()}>
                {s.page.finish}
              </Button>
            </Stack>
          </Stack>
        ) : null}
      </Stack>
      <Canvas<FillProps, FillMessage> entry="fill" fill label={doc.title} files={[props.source && 'file' in props.source ? props.source.file : data.document.file]} props={props} onMessage={(m) => setValues({ values: m.values, missing: m.missing })} />
      <Dialog
        open={declining}
        title={s.page.declineTitle}
        description={s.page.declineHint}
        size="sm"
        onClose={() => setDeclining(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setDeclining(false)}>
              {s.page.keep}
            </Button>
            <Button
              variant="danger"
              loading={decline.loading}
              onPress={() =>
                void decline
                  .run({ signer, reason: reason.trim() || undefined })
                  .then(() => (setDeclining(false), void refresh()))
                  .catch((err: unknown) => void notify(problem(err, t.common.error)))
              }
            >
              {s.page.decline}
            </Button>
          </>
        }
      >
        <TextField label={s.page.reason} value={reason} onChange={setReason} multiline />
      </Dialog>
    </Page>
  )
}
