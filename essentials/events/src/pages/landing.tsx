import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Canvas, Card, Form, Stack, TextField, Dialog, EmptyState, Page, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import { safeHref } from '../../shared/doc'
import { publicStrings, type Locale } from '../../shared/strings'
import app, { LOCALES } from '../../openbase.app'
import type { LandingModel, ReserveOutcome } from '../../shared/render'
import type { LandingMessage, LandingProps } from '../canvas/landing'
import { fill, useStrings } from '../i18n'

type ReserveAnswer = { status: 'confirmed' | 'waitlisted' | 'declined'; code: string | null; again: boolean; token: string | null }

export function outcomeOf(err: unknown): ReserveOutcome {
  if (err instanceof OpenBaseError) {
    if (err.code === 'full' || err.code === 'closed') return { error: 'full' }
    if (err.status === 429 || err.code === 'limit') return { error: 'limit' }
    if (err.code === 'invalid') {
      const fields = (err.issues ?? []).map((i) => i.split(':')[0]!.replace(/^answers\./, 'q_')).filter(Boolean)
      return { error: err.issues?.some(issue => issue.endsWith(': unavailable option')) ? 'option' : 'invalid', fields }
    }
  }
  return { error: 'generic' }
}

/** The public page of an event: what the designer made, with a working reservation form. */
export function LandingPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const [verified, setVerified] = useState<{ email: string; proof: string }>()
  const access = params.entry ? { entry: params.entry, ...verified } : {}
  const { data, error, refresh } = useReadAction<{ model?: LandingModel; locked?: boolean }>(
    app,
    'page',
    { slug: params.slug, ...access },
    { collections: ['events', 'ticketTypes', 'assets'] },
  )
  const model = data?.model

  if (error)
    return (
      <Page title={t.titles.page}>
        <EmptyState title={t.common.error} icon="calendar" />
      </Page>
    )
  if (data?.locked) return <Invitation slug={params.slug!} entry={params.entry!} failed={!!verified}
    onVerify={(email, proof) => { if (verified?.email === email && verified.proof === proof) void Promise.resolve(refresh()).catch(() => undefined)
      else setVerified({ email, proof }) }} />
  if (!model) return <Page width="full" />
  return (
    <Page documentTitle={model.event.title} width="full">
      <LiveLanding key={model.event.id + (params.entry ?? '')} model={model} refresh={refresh} entry={params.entry} verified={verified} />
    </Page>
  )
}

function Invitation({ slug, entry, failed, onVerify }: { slug: string; entry: string; failed: boolean; onVerify: (email: string, proof: string) => void }) {
  const t = useStrings()
  const s = t.registration
  const { locale, language } = useShellContext()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState(false)
  const send = useAction(app, 'requestRegistrationCode')
  const request = async () => {
    try {
      setError(false)
      const lang = (language ?? locale ?? '').split('-')[0] as Locale
      await send.run({ slug, entry, email: email.trim(), ...(LOCALES.includes(lang) ? { language: lang } : {}) })
      setSent(true)
    } catch { setError(true) }
  }
  return <Page title={s.invite}>
    <Card padding="lg">
      <Form onSubmit={() => sent ? onVerify(email.trim(), code.trim()) : void request()}>
        <Stack gap="md">
          <TextField type="email" label={t.guests.email} value={email} onChange={value => { setEmail(value); setSent(false); setCode('') }} required />
          {sent && <Banner>{s.sent}</Banner>}
          {sent && <TextField label={s.code} value={code} onChange={setCode} required />}
          {error || (sent && failed) ? <Banner tone="warning">{error ? t.common.error : s.invalidCode}</Banner> : null}
          <Button type="submit" variant="primary" loading={send.loading}>{sent ? s.check : s.send}</Button>
          {sent && <Button variant="secondary" disabled={send.loading} onPress={() => void request()}>{s.send}</Button>}
        </Stack>
      </Form>
    </Card>
  </Page>
}
export function PreviewPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const navigate = useNavigate()
  const version = Number(params.version) || undefined
  const { data, error, refresh } = useReadAction<{ model: LandingModel; variants: boolean }>(
    app,
    'preview',
    { event: params.id, ...(version ? { version } : {}) },
    { collections: ['events', 'designs', 'ticketTypes', 'assets'] },
  )
  const model = data?.model
  const back = (
    <Button variant="secondary" icon="arrow-left" onPress={() => navigate(`/events/${params.id}`)}>
      {t.design.backToEditor}
    </Button>
  )

  if (error)
    return (
      <Page title={t.design.previewTitle} actions={back}>
        <EmptyState title={t.common.error} icon="calendar" />
      </Page>
    )
  if (!model) return <Page title={t.design.previewTitle} width="full" actions={back} />
  return (
    <Page title={model.event.title} subtitle={version ? fill(t.design.previewOf, { n: version }) : t.design.previewTitle} width="full" actions={back}>
      {data?.variants || model.doc.form.splitName || model.doc.form.noEmail
        ? <Canvas<LandingProps, LandingMessage> entry="landing" fill bare label={model.event.title} props={{ model, mode: 'edit' }} onMessage={() => undefined} />
        : <LiveLanding key={model.event.id} model={model} refresh={refresh} />}
    </Page>
  )
}

function LiveLanding({ model, refresh, entry, verified }: { entry?: string; verified?: { email: string; proof: string }; model: LandingModel; refresh: () => Promise<unknown> | void }) {
  const { user, language, locale } = useShellContext()
  const navigate = useNavigate()
  const [token, setToken] = useState<string | null>(null)
  const [link, setLink] = useState<{ href: string; locale: string } | null>(null)
  const strings = publicStrings(link?.locale ?? model.event.language)
  const reserve = useAction<ReserveAnswer>(app, 'reserve')
  const resendLink = useAction(app, 'resendLink')
  const [outcome, setOutcome] = useState<LandingProps['outcome']>(null)
  const [resend, setResend] = useState<LandingProps['resend']>(null)

  const onMessage = async (m: LandingMessage) => {
    const n = (outcome?.n ?? 0) + 1
    if (m.type === 'manage' && token) navigate('/r/' + encodeURIComponent(token))
    if (m.type === 'external' && typeof m.href === 'string') {
      const href = safeHref(m.href)
      if (href && !href.startsWith('#') && typeof m.locale === 'string') setLink({ href, locale: m.locale })
    }
    if (m.type === 'reserve') {
      try {
        const r = await reserve.run({ event: model.event.id, ...m.input, ...(entry && { entry }), ...(verified && { proof: verified.proof }) })
        setToken(!r.again && r.status !== 'declined' ? r.token : null)
        setOutcome({
          n,
          value: r.again ? { status: r.status, code: '', email: m.input.email ?? '', again: true } : { status: r.status, code: r.code ?? '', email: m.input.email ?? '' },
        })
        void Promise.resolve(refresh()).catch(() => undefined)
      } catch (err) {
        if (verified && err instanceof OpenBaseError && err.issues?.includes('email: verification required')) {
          await Promise.resolve(refresh()).catch(() => undefined)
        }
        setOutcome({ n, value: outcomeOf(err) })
      }
    } else if (m.type === 'resend') {
      const k = (resend?.n ?? 0) + 1
      try {
        await resendLink.run({ event: model.event.id, email: m.email })
        setResend({ n: k, ok: true })
      } catch {
        setResend({ n: k, ok: false })
      }
    }
  }

  return (
    <>
      <Canvas<LandingProps, LandingMessage>
        entry="landing"
        fill
        bare
        label={model.event.title}
        props={{ model, verifiedEmail: verified?.email, canManage: !!token, mode: 'live', accountLocale: user && user.role !== 'visitor' ? (language ?? locale) : undefined, outcome, resend }}
        onMessage={onMessage}
      />
      {link && (
        <Dialog
          open
          title={strings.openLink}
          description={link.href}
          onClose={() => setLink(null)}
          actions={
            <Button variant="primary" icon="external" href={link.href} onPress={() => setLink(null)}>
              {strings.proceed}
            </Button>
          }
        />
      )}
    </>
  )
}
