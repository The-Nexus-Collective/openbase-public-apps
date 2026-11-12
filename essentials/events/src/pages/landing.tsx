import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Canvas, EmptyState, Page, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { LandingModel, ReserveOutcome } from '../../shared/render'
import type { LandingMessage, LandingProps } from '../canvas/landing'
import { useStrings } from '../i18n'

type ReserveAnswer = { status: 'confirmed' | 'waitlisted'; code: string | null; again: boolean }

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
  const { locale } = useShellContext()
  const { data, error, refresh } = useReadAction<{ model: LandingModel }>(app, 'page', { slug: params.slug }, { collections: ['events', 'ticketTypes', 'assets'] })
  const reserve = useAction<ReserveAnswer>(app, 'reserve')
  const resendLink = useAction(app, 'resendLink')
  const [outcome, setOutcome] = useState<LandingProps['outcome']>(null)
  const [resend, setResend] = useState<LandingProps['resend']>(null)
  const model = data?.model

  if (error) return <Page title={t.titles.page}><EmptyState title={t.common.error} icon="calendar" /></Page>
  if (!model) return <Page title={t.titles.page} width="full" />

  const onMessage = async (m: LandingMessage) => {
    const n = (outcome?.n ?? 0) + 1
    if (m.type === 'reserve') {
      try {
        const r = await reserve.run({ event: model.event.id, ...m.input, locale })
        setOutcome({ n, value: r.again ? { status: r.status, code: '', email: m.input.email, again: true } : { status: r.status, code: r.code ?? '', email: m.input.email } })
        void refresh()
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
    <Page title={model.event.title} width="full">
      <Canvas<LandingProps, LandingMessage> entry="landing" fill bare label={model.event.title} props={{ model, mode: 'live', outcome, resend }} onMessage={onMessage} />
    </Page>
  )
}
