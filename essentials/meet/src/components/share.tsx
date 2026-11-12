import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, List, ListItem, Menu, notify, PeopleField, Section, Stack, Switch, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ADDRESS, type RoomDetail } from '../../shared/meet'
import { useT } from '../i18n'
import { errorCode, errorText } from '../meet'

export function ShareDialog({ room, onClose }: { room: RoomDetail; onClose: () => void }) {
  const { t, locale } = useT()
  const guestLink = useAction<{ url: string }>(app, 'guestLink')
  const dialIn = useAction<{ numbers: string[]; pin: string | null }>(app, 'dialIn')
  const send = useAction<{ sent: number; suppressed: string[] }>(app, 'sendInvites')
  const invite = useAction<{ added: number }>(app, 'invite')
  const [addresses, setAddresses] = useState('')
  const [note, setNote] = useState('')
  const [people, setPeople] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [dialError, setDialError] = useState<string | null>(null)
  const [mailError, setMailError] = useState<string | null>(null)

  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what)
    try {
      await fn()
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  async function toggleDialIn(open: boolean, renew = false) {
    setBusy('dial')
    setDialError(null)
    try {
      await dialIn.run({ id: room.id, open, ...(renew ? { renew: true } : {}) })
    } catch (err) {
      setDialError(errorCode(err) === 'unavailable' ? t('dialInUnavailable') : errorText(err))
    } finally {
      setBusy(null)
    }
  }

  async function sendMail() {
    const list = addresses
      .split(/[,;\s]+/)
      .map((a) => a.trim())
      .filter(Boolean)
    const bad = list.find((a) => !ADDRESS.test(a))
    if (bad) return setMailError(t('badAddress', { a: bad }))
    setMailError(null)
    await run('mail', async () => {
      const r = await send.run({ id: room.id, addresses: list, ...(note.trim() ? { note: note.trim() } : {}) })
      void notify({ message: t('sentTo', { n: r.sent }), tone: 'success' })
      setAddresses('')
      setNote('')
    })
  }

  const expires = room.guestExpires ? new Date(room.guestExpires).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) : ''
  const copyMenu = (text: string, label: string) => <Menu variant="secondary" size="sm" icon="copy" label={label} items={[{ id: 'copy', label, icon: 'copy', copy: text }]} />

  return (
    <Dialog open size="md" side="right" title={t('share')} description={room.title} onClose={onClose}>
      <Stack gap="lg">
        <Section title={t('link')} description={t('memberLinkHint')}>
          <List>
            <ListItem icon="link" title={room.code} subtitle={room.link} actions={<Menu variant="secondary" size="sm" icon="copy" label={t('copyLink')} items={[{ id: 'copy', label: t('copyLink'), icon: 'copy', copy: room.link }, { id: 'share', label: t('shareLink'), icon: 'share', share: { path: `/j/${room.code}`, title: room.title } }]} />} />
          </List>
        </Section>

        <Section title={t('guestLink')} description={room.guestUrl ? t('guestLinkHint', { date: expires }) : t('guestsOff')}>
          {room.guestUrl ? (
            <Stack gap="sm">
              <List>
                <ListItem icon="globe" title={t('guestLink')} subtitle={room.guestUrl} actions={copyMenu(room.guestUrl, t('copyGuestLink'))} />
              </List>
              {room.canEdit ? (
                <Stack direction="horizontal">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="refresh"
                    loading={busy === 'guest'}
                    onPress={() =>
                      void run('guest', async () => {
                        await guestLink.run({ id: room.id })
                        void notify({ message: t('newGuestLinkDone') })
                      })
                    }
                  >
                    {t('newGuestLink')}
                  </Button>
                </Stack>
              ) : null}
            </Stack>
          ) : null}
        </Section>

        {room.canEdit ? (
          <Section title={t('inviteColleagues')} description={t('invitedHint')}>
            <Stack gap="sm">
              <PeopleField label={t('people')} value={people} onChange={setPeople} />
              <Stack direction="horizontal">
                <Button
                  variant="secondary"
                  icon="add"
                  disabled={!people.length}
                  loading={busy === 'invite'}
                  onPress={() =>
                    void run('invite', async () => {
                      const r = await invite.run({ id: room.id, people })
                      setPeople([])
                      void notify({ message: t('invitedDone', { n: r.added }), tone: 'success' })
                    })
                  }
                >
                  {t('invite')}
                </Button>
              </Stack>
            </Stack>
          </Section>
        ) : null}

        {room.canEdit && room.guestUrl ? (
          <Section title={t('emailGuests')} description={t('emailGuestsHint')}>
            <Stack gap="sm">
              {mailError ? <Banner tone="danger">{mailError}</Banner> : null}
              <TextField label={t('addresses')} placeholder={t('addressesPlaceholder')} type="email" value={addresses} onChange={setAddresses} />
              <TextField label={t('note')} multiline value={note} onChange={setNote} />
              <Stack direction="horizontal">
                <Button variant="secondary" icon="send" disabled={!addresses.trim()} loading={busy === 'mail'} onPress={() => void sendMail()}>
                  {t('send')}
                </Button>
              </Stack>
            </Stack>
          </Section>
        ) : null}

        {room.canEdit || room.dialIn ? (
          <Section title={t('dialIn')} description={t('dialInHint')}>
            <Stack gap="sm">
              {room.canEdit ? <Switch label={t('dialInOpen')} checked={Boolean(room.dialIn)} disabled={busy === 'dial'} onChange={(on) => void toggleDialIn(on)} /> : null}
              {dialError ? <Banner tone="warning">{dialError}</Banner> : null}
              {room.dialIn ? (
                <>
                  <List>
                    {room.dialIn.numbers.map((n) => (
                      <ListItem key={n} icon="mic" title={n} subtitle={t('dialInNumbers')} actions={copyMenu(`${n},,${room.dialIn!.pin}#`, t('copyLink'))} />
                    ))}
                    <ListItem icon="lock" title={`${room.dialIn.pin}#`} subtitle={t('dialInPin')} actions={copyMenu(room.dialIn.pin, t('dialInPin'))} />
                  </List>
                  {room.canEdit ? (
                    <Stack direction="horizontal">
                      <Button variant="ghost" size="sm" icon="refresh" loading={busy === 'dial'} onPress={() => void toggleDialIn(true, true)}>
                        {t('dialInRenew')}
                      </Button>
                    </Stack>
                  ) : null}
                </>
              ) : null}
            </Stack>
          </Section>
        ) : null}
      </Stack>
    </Dialog>
  )
}
