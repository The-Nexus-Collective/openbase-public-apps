import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import { Banner, Button, Card, EmptyState, Icon, openLink, Page, Progress, Section, Stack, Text, useFragment } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { openShare, type ShareField, type ShareSnapshot } from '../crypto/share'
import { parseTotp } from '../crypto/totp'
import { cardBrand, displayed, localDate, warning } from '../field-kinds'
import { useT } from '../i18n'
import { categoryOf, fieldKey, hasTemplate, templateField, templateOptionLabel, typeIcon, typeName } from '../item-types'
import { formatOneTimeCode, oneTimeCode, watchCodeSeconds } from '../one-time-code'
import { HIDDEN_SECRET, isPrivateField } from '../secret-ui'
import { website } from '../website'

type ShareRecord = RecordOf<typeof app.collections.shares>

type LoadState =
  | { kind: 'loading' }
  | { kind: 'confirm' }
  | { kind: 'ended' }
  | { kind: 'error' }
  | { kind: 'ready'; record: ShareRecord }

export function classifyShareError(error: unknown): 'not_opened' | 'ended' | 'error' {
  if (error && typeof error === 'object') {
    const { code, status } = error as { code?: unknown; status?: unknown }
    if (code === 'link_not_opened') return 'not_opened'
    if (
      code === 'not_found'
      || code === 'forbidden'
      || code === 'unauthorized'
      || code === 'link_ended'
      || status === 401
      || status === 403
      || status === 404
      || status === 410
    ) {
      return 'ended'
    }
  }
  return 'error'
}

function Line({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return <Stack direction="horizontal" justify="between" align="center">
    <Stack gap="xs" grow>
      <Text size="sm" tone="muted">{label}</Text>
      {typeof value === 'string' ? <Text>{value}</Text> : value}
    </Stack>
    <Stack direction="horizontal">{children}</Stack>
  </Stack>
}

export function SharedItemPage({ params }: { params: Record<string, string> }) {
  const shareId = params.id ?? ''
  const client = useClient(app)
  const fragment = useFragment()
  const { t, locale } = useT()
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [opening, setOpening] = useState(false)
  const [openFailed, setOpenFailed] = useState(false)
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set())
  const [, refreshCodes] = useState(0)

  const loadShare = useCallback(async (isCurrent: () => boolean) => {
    if (!shareId) {
      if (isCurrent()) setState({ kind: 'ended' })
      return
    }
    setState({ kind: 'loading' })
    setOpenFailed(false)
    try {
      const record = await client.collection('shares').get(shareId)
      if (!isCurrent()) return
      if (!record || Date.parse(record.expiresAt) <= Date.now()) {
        setState({ kind: 'ended' })
        return
      }
      setState({ kind: 'ready', record })
    } catch (error) {
      if (!isCurrent()) return
      const kind = classifyShareError(error)
      setState(kind === 'not_opened' ? { kind: 'confirm' } : kind === 'ended' ? { kind: 'ended' } : { kind: 'error' })
    }
  }, [client, shareId])

  useEffect(() => {
    let active = true
    setRevealed(new Set())
    void loadShare(() => active)
    return () => { active = false }
  }, [loadShare])

  async function revealOneTime() {
    if (opening) return
    setOpening(true)
    setOpenFailed(false)
    try {
      const outcome = await openLink()
      if (outcome === 'ended') {
        setState({ kind: 'ended' })
        return
      }
      await loadShare(() => true)
    } catch {
      setOpenFailed(true)
    } finally {
      setOpening(false)
    }
  }

  const decrypted = useMemo<{ ok: true; snapshot: ShareSnapshot } | { ok: false } | null>(() => {
    if (state.kind !== 'ready') return null
    if (!fragment) return { ok: false }
    try {
      return { ok: true, snapshot: openShare(state.record.payload, fragment, state.record.keyId) }
    } catch {
      return { ok: false }
    }
  }, [state, fragment])

  const snapshot = decrypted?.ok ? decrypted.snapshot : null
  const totp = snapshot?.totp ? parseTotp(snapshot.totp) : null
  const hasOtpField = !!snapshot?.sections.some((section) => section.fields.some((field) => field.kind?.toLowerCase() === 'otp' && field.value))
  const ticking = !!totp || hasOtpField

  useEffect(() => (ticking ? watchCodeSeconds(() => refreshCodes((n) => n + 1)) : undefined), [ticking])

  const now = ticking ? Date.now() : 0
  const otp = totp ? oneTimeCode(totp, now) : null
  const fieldCode = (value: string) => {
    const config = parseTotp(value)
    return config ? oneTimeCode(config, now) : null
  }

  const toggleReveal = (key: string) => {
    setRevealed((old) => {
      const next = new Set(old)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  if (state.kind === 'loading') {
    return <Page title={t('sharedItem')} icon="lock">
      <Section><Progress label={t('sharedLoading')} /></Section>
    </Page>
  }

  if (state.kind === 'confirm') {
    return <Page title={t('sharedItem')} icon="lock">
      <Card>
        <Stack gap="lg">
          <Text>{t('sharedOneTimePrompt')}</Text>
          {openFailed && <Banner tone="danger">{t('somethingWrong')}</Banner>}
          <Stack direction="horizontal">
            <Button variant="primary" loading={opening} onPress={() => void revealOneTime()}>{t('show')}</Button>
          </Stack>
        </Stack>
      </Card>
    </Page>
  }

  if (state.kind === 'error') {
    return <Page title={t('sharedItem')} icon="lock">
      <Stack gap="lg">
        <Banner tone="danger">{t('somethingWrong')}</Banner>
        <Stack direction="horizontal">
          <Button icon="rotate" onPress={() => void loadShare(() => true)}>{t('retryProfile')}</Button>
        </Stack>
      </Stack>
    </Page>
  }

  if (state.kind === 'ended') {
    return <Page title={t('sharedItem')} icon="lock">
      <EmptyState icon="link" title={t('sharedEndedTitle')} description={t('sharedEndedText')} />
    </Page>
  }

  if (!snapshot) {
    return <Page title={t('sharedItem')} icon="lock">
      <EmptyState icon="link" title={t('sharedIncompleteTitle')} description={t('sharedIncompleteText')} />
    </Page>
  }

  const availableUntil = new Date(state.record.expiresAt).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
  const lines = (text: string) => <Stack gap="none">{text.split('\n').map((line, k) => <Text key={k}>{line || '\u00a0'}</Text>)}</Stack>
  const fieldLabel = (field: ShareField) => {
    const fixed = templateField(snapshot.type, field.id)
    return fixed ? t(fieldKey(fixed)) : field.label
  }
  const secretRow = (key: string, label: string, value: string, shown: ReactNode = value) => {
    const isShown = revealed.has(key)
    return <Line key={key} label={label} value={isShown ? shown : HIDDEN_SECRET}>
      <Button icon={isShown ? 'eye-off' : 'eye'} onPress={() => toggleReveal(key)}>{isShown ? t('hide') : t('show')}</Button>
      <Button icon="copy" copy={value}>{t('copy')}</Button>
    </Line>
  }
  const title = snapshot.title || t('sharedItem')

  return <Page title={title} documentTitle={title} icon="lock" subtitle={t('sharedAvailableUntil', { date: availableUntil })}>
    <Card>
      <Stack gap="lg">
        <Stack direction="horizontal" align="center" gap="xs">
          <Icon name={typeIcon(categoryOf({ type: snapshot.type, kind: snapshot.kind }))} tone="muted" size="sm" />
          <Text tone="muted">{typeName(categoryOf({ type: snapshot.type, kind: snapshot.kind }), t)}</Text>
        </Stack>
        {snapshot.username && <Line label={t('username')} value={snapshot.username}>
          <Button icon="copy" copy={snapshot.username}>{t('copy')}</Button>
        </Line>}
        {snapshot.password && secretRow('password', t('password'), snapshot.password, snapshot.password)}
        {otp && <Line label={t('oneTimeCode')} value={formatOneTimeCode(otp)}>
          <Button icon="copy" copy={otp.code}>{t('copy')}</Button>
        </Line>}
        {snapshot.totp && !otp && <Text tone="muted">{t('totpUnsupported')}</Text>}
        {snapshot.websites.map((link, i) => {
          const href = website(link.url)?.href
          return <Line key={`url-${i}`} label={link.label || t('website')} value={link.url}>
            {href && <Button icon="external" href={href}>{t('open')}</Button>}
            <Button icon="copy" copy={link.url}>{t('copy')}</Button>
          </Line>
        })}
        {snapshot.sections.map((section, i) => section.fields.some((field) => field.value) && <Section key={`section-${i}`} title={section.title || (hasTemplate(snapshot.type) ? undefined : t('details'))}>
          <Stack gap="lg">
            {section.fields.map((field, j) => {
              if (!field.value) return null
              const brand = field.kind === 'cardNumber' ? cardBrand(field.value) : null
              const label = `${fieldLabel(field)}${brand ? ` · ${brand}` : ''}`
              const key = `field-${i}-${j}`
              if (field.kind?.toLowerCase() === 'otp') {
                const code = fieldCode(field.value)
                return code
                  ? <Line key={key} label={label} value={formatOneTimeCode(code)}><Button icon="copy" copy={code.code}>{t('copy')}</Button></Line>
                  : <Line key={key} label={label} value={t('totpUnsupported')} />
              }
              const href = field.kind === 'url' ? website(field.value)?.href : undefined
              const shown = field.kind === 'multiline' || field.kind === 'address'
                ? lines(field.value)
                : field.kind === 'date'
                  ? localDate(field.value, locale)
                  : displayed(field.kind, templateOptionLabel(templateField(snapshot.type, field.id), field.value, t))
              return isPrivateField(field)
                ? secretRow(key, label, field.value, shown)
                : <Line key={key} label={label} value={shown}>
                  {href && <Button icon="external" href={href}>{t('open')}</Button>}
                  {field.kind === 'email' && !warning('email', field.value) && <Button icon="mail" href={`mailto:${field.value.trim()}`}>{t('writeEmail')}</Button>}
                  {field.kind === 'phone' && !warning('phone', field.value) && <Button icon="phone" href={`tel:${field.value.replace(/[^\d+]/g, '')}`}>{t('call')}</Button>}
                  <Button icon="copy" copy={field.value}>{t('copy')}</Button>
                </Line>
            })}
          </Stack>
        </Section>)}
        {snapshot.notes && <Section title={t('notes')} actions={<Button icon="copy" copy={snapshot.notes}>{t('copy')}</Button>}>
          {lines(snapshot.notes)}
        </Section>}
      </Stack>
    </Card>
  </Page>
}
