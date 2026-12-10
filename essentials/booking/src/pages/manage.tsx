import { useMemo, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Page, Skeleton, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { SlotPicker } from '../components/slot-picker'
import { browserTimeZone, formatRange, zoneName } from '../format'
import { errorKey, useT } from '../i18n'
import type { PublicBooking } from '../types'
import { BookingCard } from './book'

/** A guest's booking, opened from the link in their mail: see it, pick another time, or cancel it. */
export function ManagePage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const { data, error, refresh } = useReadAction<PublicBooking>(app, 'lookup', { token: params.token }, { collections: ['bookings'] })
  const cancel = useAction(app, 'cancel')
  const reschedule = useAction(app, 'reschedule')
  const guestZone = useMemo(() => browserTimeZone(data?.timeZone ?? 'UTC'), [data?.timeZone])
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [moving, setMoving] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)

  if (error) return <Page title={t('manageTitle')}><EmptyState title={t('bookingGone')} icon="calendar" /></Page>
  if (!data) return <Page title={t('manageTitle')}><Skeleton lines={4} /></Page>

  const confirmCancel = async () => {
    setAsking(false)
    try {
      await cancel.run({ token: params.token, ...(reason.trim() ? { reason: reason.trim() } : {}) })
      setNotice({ tone: 'success', text: t('cancelledText') })
    } catch (err) {
      setNotice({ tone: 'danger', text: t(errorKey(err)) })
    }
    void refresh()
  }

  const confirmMove = async () => {
    if (!picked) return
    try {
      await reschedule.run({ token: params.token, start: picked })
      setNotice({ tone: 'success', text: t('movedText') })
      setMoving(false)
      setPicked(null)
    } catch (err) {
      setNotice({ tone: 'danger', text: t(errorKey(err)) })
      if (errorKey(err) === 'errorSlotTaken') setPicked(null)
    }
    void refresh()
  }

  const open = data.status !== 'cancelled' && data.canChange
  const newEnd = picked ? new Date(new Date(picked).getTime() + (new Date(data.end).getTime() - new Date(data.start).getTime())).toISOString() : null

  return (
    <Page title={data.eventTitle} subtitle={t('manageTitle')}>
      <Stack gap="lg">
        {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
        <BookingCard booking={data} zone={guestZone} />
        <Text size="sm" tone="muted">{t('shownIn', { zone: zoneName(guestZone, locale) })}</Text>
        {open && !moving ? (
          <Stack direction="horizontal" gap="sm" wrap>
            <Button variant="secondary" icon="calendar" onPress={() => setMoving(true)}>{t('reschedule')}</Button>
            <Button variant="danger" loading={cancel.loading} onPress={() => setAsking(true)}>{t('cancelBooking')}</Button>
          </Stack>
        ) : null}
        {!open && data.status !== 'cancelled' ? <Text tone="muted">{t('tooLateToChange')}</Text> : null}
        {moving ? (
          <Stack gap="md">
            <SlotPicker handle={data.handle} slug={data.slug} token={params.token} guestZone={guestZone} selected={picked} onPick={setPicked} />
            {picked && newEnd ? <Banner tone="info">{t('moveTo', { when: formatRange(picked, newEnd, locale, guestZone) })}</Banner> : null}
            <Stack direction="horizontal" gap="sm">
              <Button variant="primary" disabled={!picked} loading={reschedule.loading} onPress={() => void confirmMove()}>{t('confirmMove')}</Button>
              <Button variant="ghost" onPress={() => { setMoving(false); setPicked(null) }}>{t('keepTime')}</Button>
            </Stack>
          </Stack>
        ) : null}
      </Stack>
      <Dialog
        open={asking}
        title={t('cancelBooking')}
        description={t('cancelConfirm')}
        size="sm"
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setAsking(false)}>{t('keepBooking')}</Button>
            <Button variant="danger" onPress={() => void confirmCancel()}>{t('cancelBooking')}</Button>
          </>
        }
      >
        <TextField label={t('cancelReason')} multiline value={reason} onChange={setReason} />
      </Dialog>
    </Page>
  )
}
