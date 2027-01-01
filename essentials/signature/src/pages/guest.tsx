import { useEffect, useMemo, useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Canvas, Checkbox, Dialog, EmptyState, Page, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, publicStrings } from '../../shared/strings'
import type { FieldValue, SigningField } from '../../shared/types'
import type { FillMessage, FillProps } from '../canvas/types'

type Guest = {
  document: { title: string; message: string | null; status: string; language: string; expiresAt: string | null; sender: string | null; verifyEmail: boolean }
  signer: { name: string | null; address: string | null; status: 'pending' | 'signed' | 'declined'; viewed: boolean; codeSent: boolean }
  blocked: 'not_open' | 'done' | 'expired' | 'not_your_turn' | null
  signers: Array<{ name: string; status: string; me: boolean }>
  fields: SigningField[]
  pdf: string | null
  name: string
  links: { signed: string | null; certificate: string | null } | null
}

/** The files' addresses work for 15 minutes; a page left open fetches new ones before that. */
const LINK_REFRESH_MS = 10 * 60_000

/** The page a signer opens from their mail, in the workspace or outside: no sign-in, the link is the key. */
export function GuestPage({ params }: { params: Record<string, string> }) {
  const token = params.token!
  const { data, error, refresh } = useReadAction<Guest>(app, 'signing', { token }, { collections: [] })
  const viewed = useAction(app, 'markViewed')
  const sendCode = useAction(app, 'sendCode')
  const sign = useAction(app, 'sign')
  const decline = useAction(app, 'decline')
  const [values, setValues] = useState<{ values: Record<string, FieldValue>; missing: number }>({ values: {}, missing: 1 })
  const [consent, setConsent] = useState(false)
  const [code, setCode] = useState('')
  const [codeState, setCodeState] = useState<'idle' | 'sent' | 'wrong' | 'failed'>('idle')
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const s = publicStrings(data?.document.language)

  const open = !!data && !data.blocked
  useEffect(() => {
    if (open && !data?.signer.viewed) void viewed.run({ token }).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, token])

  const finished = !!data?.links
  useEffect(() => {
    if (!finished) return
    const timer = setInterval(() => void refresh(), LINK_REFRESH_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, token])

  const props = useMemo<FillProps | null>(() => {
    if (!data?.pdf) return null
    return { source: { base64: data.pdf, name: data.name }, fields: data.fields, locale: data.document.language, prefill: { name: data.signer.name ?? '', email: data.signer.address ?? '' }, mode: open ? 'sign' : 'view' }
  }, [data, open])

  if (error) return <Page title={s.page.title}><EmptyState title={s.page.notFound} icon="pen" /></Page>
  if (!data) return <Page title={s.page.title} width="full" />

  const status =
    data.document.status === 'completed' ? s.page.completed
    : data.signer.status === 'signed' ? s.page.signed
    : data.document.status === 'declined' ? s.page.declined
    : data.document.status === 'cancelled' ? s.page.cancelled
    : data.document.status === 'expired' || data.blocked === 'expired' ? s.page.expired
    : data.blocked === 'not_your_turn' ? s.page.waiting
    : null

  const askCode = async () => {
    try {
      await sendCode.run({ token })
      setCodeState('sent')
    } catch (err) {
      setCodeState(err instanceof OpenBaseError && err.code === 'wait' ? 'sent' : 'failed')
    }
  }

  const submit = async () => {
    setFailure(null)
    try {
      await sign.run({ token, values: values.values, consent, ...(data.document.verifyEmail ? { code: code.trim() } : {}) })
      void refresh()
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'wrong_code') setCodeState('wrong')
      else setFailure(err instanceof OpenBaseError ? err.message : s.page.notFound)
    }
  }

  const needsCode = open && data.document.verifyEmail

  const doc = data.document
  return (
    <Page title={doc.title} subtitle={data.document.sender ? fill(s.page.from, { sender: data.document.sender }) : undefined} width="full">
      <Stack gap="sm">
        {status ? <Banner tone={data.document.status === 'completed' || data.signer.status === 'signed' ? 'success' : 'info'}>{status}</Banner> : null}
        {data.links ? (
          <Stack direction="horizontal" gap="sm" wrap>
            {data.links.signed ? <Button icon="download" href={data.links.signed}>{s.page.download}</Button> : null}
            {data.links.certificate ? <Button icon="download" href={data.links.certificate}>{s.page.downloadCertificate}</Button> : null}
          </Stack>
        ) : null}
        {failure ? <Banner tone="danger">{failure}</Banner> : null}
        {open && data.document.message ? <Text tone="muted">{data.document.message}</Text> : null}
        {data.signers.length > 1 ? (
          <Text tone="muted" size="sm">
            {s.page.signers}: {data.signers.map((x) => `${x.name}${x.me ? ` (${s.page.you})` : ''} – ${x.status === 'signed' ? s.page.signedBy : x.status === 'declined' ? s.page.declinedBy : s.page.pending}`).join(' · ')}
          </Text>
        ) : null}
        {needsCode ? (
          <Stack direction="horizontal" gap="sm" align="end" wrap>
            <Text>{fill(s.page.codeHint, { address: data.signer.address ?? '' })}</Text>
            <Button variant="secondary" size="sm" loading={sendCode.loading} onPress={() => void askCode()}>
              {s.page.sendCode}
            </Button>
            <TextField label={s.page.code} value={code} onChange={setCode} size="sm" error={codeState === 'wrong' ? s.page.wrongCode : undefined} description={codeState === 'sent' ? s.page.codeSent : undefined} />
          </Stack>
        ) : null}
        {open ? (
          <Stack direction="horizontal" gap="md" align="center" wrap>
            <Checkbox label={s.page.consent} checked={consent} onChange={setConsent} />
            <Stack direction="horizontal" gap="sm">
              <Button variant="secondary" onPress={() => setDeclining(true)}>
                {s.page.decline}
              </Button>
              <Button variant="primary" icon="pen" disabled={!consent || values.missing > 0 || (needsCode && code.trim().length < 6)} loading={sign.loading} onPress={() => void submit()}>
                {s.page.finish}
              </Button>
            </Stack>
          </Stack>
        ) : null}
      </Stack>
      {props ? <Canvas<FillProps, FillMessage> entry="fill" fill label={doc.title} props={props} onMessage={(m) => setValues({ values: m.values, missing: m.missing })} /> : null}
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
                  .run({ token, reason: reason.trim() || undefined })
                  .then(() => (setDeclining(false), void refresh()))
                  .catch(() => setDeclining(false))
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
