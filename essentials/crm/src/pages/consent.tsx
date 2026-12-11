import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, List, ListItem, Properties, Property, Section, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CONSENT_CHANNELS, LEGAL_BASES, OBJECTION_CHANNELS, type ConsentChannel, type MayContactReason, type ObjectionChannel } from '../../shared/constants'
import type { Key } from '../../shared/strings'
import { attempt, legalBasisKey, useCrm, type Rec } from '../lib'

const CHANNEL_ICON: Record<ConsentChannel, string> = { email: 'mail', phone: 'phone', post: 'send' }
const channelKey = (c: ObjectionChannel): Key => `channel.${c}` as Key
const reasonKey = (r: MayContactReason): Key => `contactReason.${r}` as Key
const OBJECTED_FIELD = { email: 'objectedEmailAt', phone: 'objectedPhoneAt', post: 'objectedPostAt' } as const

type MayContact = { allowed: boolean; basis: string | null; consumer: boolean; reason: MayContactReason }

/** What the law lets the team do with a person's marketing: the basis, consents per channel, objections, and the answer per channel. */
export function ConsentView({ person, canEdit }: { person: Rec<'people'>; canEdit: boolean }) {
  const { t, dateTime } = useCrm()
  const update = useAction(app, 'updatePerson')
  const withdraw = useAction(app, 'withdrawConsent')
  const consents = useCollection(app, 'consents', { where: { person: person.id }, orderBy: { field: 'givenAt', direction: 'desc' }, limit: 200 })
  const [recording, setRecording] = useState(false)
  const [objecting, setObjecting] = useState(false)
  const [clearing, setClearing] = useState<ObjectionChannel | null>(null)
  const objected = CONSENT_CHANNELS.filter((c) => person[OBJECTED_FIELD[c]])
  const basisOptions = LEGAL_BASES.map((b) => ({ value: b, label: t(legalBasisKey(b)) }))
  return (
    <Stack gap="lg">
      <Section title={t('mayContactTitle')} description={person.organization ? t('mayContactBusiness') : t('mayContactConsumer')}>
        <List>
          {CONSENT_CHANNELS.map((c) => (
            <ChannelStatus key={c} person={person} channel={c} />
          ))}
        </List>
      </Section>
      <Section title={t('legalBasis')}>
        <Properties>
          <Property label={t('legalBasis')} type="select" value={person.legalBasis ?? ''} options={basisOptions} placeholder={t('legalBasisNone')} readOnly={!canEdit} onChange={canEdit ? (v) => void attempt(t, () => update.run({ person: person.id, legalBasis: v || null })) : undefined} />
          <Property label={t('source')} value={person.source ?? ''} placeholder={t('sourceExample')} readOnly={!canEdit} onChange={canEdit ? (v) => void attempt(t, () => update.run({ person: person.id, source: typeof v === 'string' ? v.trim() || null : null })) : undefined} />
        </Properties>
      </Section>
      <Section
        title={t('consents')}
        actions={
          canEdit ? (
            <Button icon="add" onPress={() => setRecording(true)}>
              {t('recordConsent')}
            </Button>
          ) : undefined
        }
      >
        {consents.items.length ? (
          <List>
            {consents.items.map((c) => (
              <ListItem
                key={c.id}
                icon={CHANNEL_ICON[c.channel as ConsentChannel]}
                title={t(channelKey(c.channel as ConsentChannel))}
                subtitle={c.withdrawnAt ? t('consentWithdrawnOn', { given: dateTime(c.givenAt), withdrawn: dateTime(c.withdrawnAt) }) : t('consentGivenOn', { date: dateTime(c.givenAt) })}
                preview={c.sourceText}
                quiet={Boolean(c.withdrawnAt)}
                properties={[{ type: 'tag', label: c.withdrawnAt ? t('consentWithdrawn') : t('consentActive'), color: c.withdrawnAt ? '#6b7280' : '#16a34a', name: t('consentState') }]}
                {...(c.recordedBy ? { person: c.recordedBy } : {})}
                {...(canEdit && !c.withdrawnAt
                  ? { menu: [{ id: 'withdraw', label: t('withdrawConsent'), icon: 'x', tone: 'danger' as const }], onMenuSelect: () => void attempt(t, () => withdraw.run({ consent: c.id }), t('consentWithdrawnNotice')) }
                  : {})}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="check" title={t('consentsEmpty')} description={t('consentsEmptyHint')} />
        )}
      </Section>
      <Section
        title={t('objections')}
        description={t('objectionsHint')}
        actions={
          canEdit ? (
            <Button icon="x" onPress={() => setObjecting(true)}>
              {t('recordObjection')}
            </Button>
          ) : undefined
        }
      >
        {objected.length ? (
          <List>
            {objected.map((c) => (
              <ListItem
                key={c}
                icon={CHANNEL_ICON[c]}
                title={t(channelKey(c))}
                subtitle={t('objectedSince', { date: dateTime(person[OBJECTED_FIELD[c]]) })}
                {...(canEdit ? { menu: [{ id: 'clear', label: t('clearObjection'), icon: 'undo' }], onMenuSelect: () => setClearing(c) } : {})}
              />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t('noObjections')}</Text>
        )}
      </Section>
      <ConsentDialog open={recording} person={person.id} onClose={() => setRecording(false)} />
      <ObjectionDialog open={objecting} person={person.id} onClose={() => setObjecting(false)} />
      <ClearObjectionDialog channel={clearing} person={person.id} onClose={() => setClearing(null)} />
    </Stack>
  )
}

function ChannelStatus({ person, channel }: { person: Rec<'people'>; channel: ConsentChannel }) {
  const { t } = useCrm()
  const { data } = useReadAction<MayContact>(app, 'mayContact', { person: person.id, channel }, { collections: ['people', 'consents', 'affiliations'] })
  return (
    <ListItem
      icon={CHANNEL_ICON[channel]}
      title={t(channelKey(channel))}
      subtitle={data ? t(reasonKey(data.reason)) : undefined}
      properties={data ? [{ type: 'tag', label: data.allowed ? t('contactAllowed') : t('contactBlocked'), color: data.allowed ? '#16a34a' : '#dc2626', name: t('mayContactTitle') }] : []}
    />
  )
}

function ConsentDialog({ open, person, onClose }: { open: boolean; person: string; onClose: () => void }) {
  const { t } = useCrm()
  const record = useAction(app, 'recordConsent')
  const [channel, setChannel] = useState<ConsentChannel>('email')
  const [text, setText] = useState('')
  const [day, setDay] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setChannel('email')
    setText('')
    setDay('')
  }, [open])
  async function submit() {
    if (!text.trim()) return
    setBusy(true)
    const ok = await attempt(t, () => record.run({ person, channel, sourceText: text.trim(), ...(day ? { givenAt: new Date(`${day}T12:00:00`).toISOString() } : {}) }), t('consentRecorded'))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('recordConsent')}
      description={t('recordConsentHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!text.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('channel')} value={channel} options={CONSENT_CHANNELS.map((c) => ({ value: c, label: t(channelKey(c)), icon: CHANNEL_ICON[c] }))} onChange={(v) => setChannel(v as ConsentChannel)} />
          <TextField label={t('consentWording')} value={text} placeholder={t('consentWordingExample')} multiline onChange={setText} required autoFocus />
          <TextField label={t('consentGivenDay')} type="date" value={day} description={t('consentGivenDayHint')} onChange={setDay} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function ObjectionDialog({ open, person, onClose }: { open: boolean; person: string; onClose: () => void }) {
  const { t } = useCrm()
  const object = useAction(app, 'objectPerson')
  const [channel, setChannel] = useState<ObjectionChannel>('all')
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setChannel('all')
    setSource('')
  }, [open])
  async function submit() {
    if (!source.trim()) return
    setBusy(true)
    const ok = await attempt(t, () => object.run({ person, channel, source: source.trim() }), t('objectionRecorded'))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('recordObjection')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!source.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('channel')} value={channel} options={OBJECTION_CHANNELS.map((c) => ({ value: c, label: t(channelKey(c)) }))} onChange={(v) => setChannel(v as ObjectionChannel)} />
          <TextField label={t('objectionSource')} value={source} placeholder={t('objectionSourceExample')} multiline onChange={setSource} required autoFocus />
        </Stack>
      </Form>
    </Dialog>
  )
}

function ClearObjectionDialog({ channel, person, onClose }: { channel: ObjectionChannel | null; person: string; onClose: () => void }) {
  const { t } = useCrm()
  const clear = useAction(app, 'clearObjection')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (channel) setReason('')
  }, [channel])
  async function submit() {
    if (!channel || !reason.trim()) return
    setBusy(true)
    const ok = await attempt(t, () => clear.run({ person, channel, reason: reason.trim() }), t('objectionCleared'))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={channel !== null}
      title={t('clearObjection')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!reason.trim()}>
            {t('clearObjection')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Banner tone="warning">{t('clearObjectionHint', { channel: channel ? t(channelKey(channel)) : '' })}</Banner>
          <TextField label={t('clearObjectionReason')} value={reason} multiline onChange={setReason} required autoFocus />
        </Stack>
      </Form>
    </Dialog>
  )
}
