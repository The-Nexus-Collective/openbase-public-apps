import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Canvas, Dialog, EmptyState, Page, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import { safeHref } from '../../shared/doc'
import { publicStrings } from '../../shared/strings'
import app from '../../openbase.app'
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
      return { error: 'invalid', fields }
    }
  }
  return { error: 'generic' }
}

/** The public page of an event: what the designer made, with a working reservation form. */
export function LandingPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const { data, error, refresh } = useReadAction<{ model: LandingModel }>(
    app,
    'page',
    { slug: params.slug },
    { collections: ['events', 'ticketTypes', 'assets'] },
  )
  const model = data?.model

  if (error)
    return (
      <Page title={t.titles.page}>
        <EmptyState title={t.common.error} icon="calendar" />
      </Page>
    )
  if (!model) return <Page width="full" />
  return (
    <Page documentTitle={model.event.title} width="full">
      <LiveLanding key={model.event.id} model={model} refresh={refresh} />
    </Page>
  )
}

/**
 * A version of the page as guests will see it, for organizers: the form works,
 * so a test reservation is real and shows up under Guests.
 */
export function PreviewPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const navigate = useNavigate()
  const version = Number(params.version) || undefined
  const { data, error, refresh } = useReadAction<{ model: LandingModel }>(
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
      <LiveLanding key={model.event.id} model={model} refresh={refresh} />
    </Page>
  )
}

function LiveLanding({ model, refresh }: { model: LandingModel; refresh: () => Promise<unknown> | void }) {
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
        const r = await reserve.run({ event: model.event.id, ...m.input })
        setToken(!r.again && r.status !== 'declined' ? r.token : null)
        setOutcome({
          n,
          value: r.again ? { status: r.status, code: '', email: m.input.email, again: true } : { status: r.status, code: r.code ?? '', email: m.input.email },
        })
        void Promise.resolve(refresh()).catch(() => undefined)
      } catch (err) {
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
        props={{ model, canManage: !!token, mode: 'live', accountLocale: user && user.role !== 'visitor' ? (language ?? locale) : undefined, outcome, resend }}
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
