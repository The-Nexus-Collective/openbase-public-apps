import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Canvas,
  ColorField,
  Dialog,
  EmptyState,
  FileLink,
  Grid,
  List,
  ListItem,
  Section,
  Select,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextField,
  notify,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { LIMITS, PAGE_SHADOWS, SCENE_COLORS, SCENES, SEAL_COLORS, type PageShadow, type SceneId } from '../../shared/catalog'
import { personalMail } from '../../shared/mail-compose'
import type { DownloadKind } from '../canvas/card'
import type { MailCanvasProps } from '../canvas/mail'
import { errorText, linkOf, PEOPLE_QUERY, type SendRow } from '../data'
import { useDraft } from '../draft'
import { fill, useFormat, useLang, useStrings } from '../i18n'
import type { Editor } from './card'
import { SenderPicker, senderLine, useSenders } from './mail-sender'


const TONES: Record<string, 'default' | 'success' | 'warning' | 'danger'> = { sent: 'success', scheduled: 'warning', sending: 'warning', failed: 'danger', suppressed: 'danger' }

function RecipientDialog({ send, onClose }: { send: SendRow; onClose: () => void }) {
  const t = useStrings()
  const update = useAction(app, 'updateRecipient')
  const [name, setName] = useState(send.name ?? '')
  const [email, setEmail] = useState(send.emailAddress ?? '')
  const [address, setAddress] = useState(send.address ?? '')
  const [message, setMessage] = useState(send.message ?? '')
  return (
    <Dialog
      open
      side="right"
      title={t.send.editRecipient}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>{t.common.cancel}</Button>
          <Button
            variant="primary"
            loading={update.loading}
            onPress={() =>
              void update
                .run({ send: send.id, name, emailAddress: email, address, message })
                .then(onClose)
                .catch((err: unknown) => void notify(errorText(t, err)))
            }
          >
            {t.common.save}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <TextField label={t.send.name} value={name} onChange={setName} />
        <TextField label={t.send.email} type="email" value={email} onChange={setEmail} />
        <TextField label={t.send.address} multiline value={address} onChange={setAddress} />
        <TextField label={t.send.ownMessage} description={t.send.ownMessageHint} multiline value={message} onChange={(v) => setMessage(v.slice(0, LIMITS.backMessage))} />
      </Stack>
    </Dialog>
  )
}

function Recipients({ editor, sends }: { editor: Editor; sends: SendRow[] }) {
  const t = useStrings()
  const { card, base } = editor
  const { items: people } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const add = useAction(app, 'addRecipients')
  const remove = useAction(app, 'removeRecipient')
  const cancel = useAction(app, 'cancelMail')
  const [person, setPerson] = useState('')
  const [linkName, setLinkName] = useState('')
  const [editing, setEditing] = useState<SendRow | null>(null)
  const open = people.filter((p) => !sends.some((s) => s.recipient === p.id))
  const failed = (err: unknown) => void notify(errorText(t, err))
  return (
    <Section title={t.send.recipients} description={t.send.recipientsHint}>
      <Stack gap="md">
        <Stack direction="horizontal" gap="sm" align="end" wrap>
          <Stack grow>
            <Select label={t.send.addPerson} value={person} searchable options={open.map((p) => ({ value: p.id, label: p.name, ...(p.emailAddress ? { description: p.emailAddress } : {}) }))} onChange={setPerson} />
          </Stack>
          <Button
            variant="secondary"
            icon="plus"
            disabled={!person}
            loading={add.loading}
            onPress={() =>
              void add
                .run({ card: card.id, recipients: [person] })
                .then(() => setPerson(''))
                .catch(failed)
            }
          >
            {t.send.add}
          </Button>
        </Stack>
        <Stack direction="horizontal" gap="sm" align="end" wrap>
          <Stack grow>
            <TextField label={t.send.addLink} placeholder={t.send.linkName} value={linkName} onChange={setLinkName} />
          </Stack>
          <Button
            variant="secondary"
            icon="link"
            loading={add.loading}
            onPress={() =>
              void add
                .run({ card: card.id, recipients: [], name: linkName.trim() || t.shared.title })
                .then(() => setLinkName(''))
                .catch(failed)
            }
          >
            {t.send.add}
          </Button>
        </Stack>
        {sends.length ? (
          <List>
            {sends.map((s) => (
              <ListItem
                key={s.id}
                title={s.name?.trim() || t.shared.title}
                subtitle={s.emailAddress ?? t.send.noEmail}
                preview={s.message?.trim() ? `${t.send.ownMessage}: ${s.message.trim()}` : undefined}
                meta={t.send.states[s.status] ?? s.status}
                icon={s.status === 'sent' ? 'mail-check' : 'mail'}
                onPress={() => setEditing(s)}
                menu={[
                  { id: 'edit', label: t.common.edit, icon: 'pencil' },
                  { id: 'copy', label: t.common.copy, icon: 'copy', copy: linkOf(base, s.token) },
                  ...(s.status === 'scheduled' ? [{ id: 'cancel', label: t.send.cancelMail, icon: 'x' as const }] : []),
                  { id: 'remove', label: t.common.remove, icon: 'trash', tone: 'danger' as const },
                ]}
                quickActions={['copy']}
                onMenuSelect={(id) => {
                  if (id === 'edit') setEditing(s)
                  else if (id === 'cancel') cancel.run({ send: s.id }).catch(failed)
                  else if (id === 'remove') remove.run({ send: s.id }).catch(failed)
                }}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="users" title={t.send.noRecipients} />
        )}
      </Stack>
      {editing ? <RecipientDialog key={editing.id} send={editing} onClose={() => setEditing(null)} /> : null}
    </Section>
  )
}

function Share({ editor, sends }: { editor: Editor; sends: SendRow[] }) {
  const t = useStrings()
  const lang = useLang()
  const fmt = useFormat()
  const { card, save, base } = editor
  const { items: publications } = useCollection(app, 'publications', { where: { card: card.id }, limit: 1 })
  const stop = useAction(app, 'stopSharing')
  const publication = publications[0]
  const live = !!publication?.active
  const [ask, setAsk] = useState(false)
  const [password, setPassword] = useState('')
  const [sender, setSender] = useDraft(card.senderName ?? '', (v) => save({ senderName: v }))
  const working = editor.busy === 'share'
  const blocked = !editor.scene.shown && card.kind === 'illustration'
  const publish = () => {
    if (ask && password.length < LIMITS.password.min) return void notify(t.design.errors.weak_password ?? t.common.error)
    editor.publish(ask ? { password } : {})
    setPassword('')
  }
  return (
    <Section title={t.send.share} description={t.send.shareHint}>
      <Stack gap="md">
        <Stack direction="horizontal" gap="sm" align="center" wrap>
          <Badge tone={live ? 'success' : 'neutral'}>{live ? fill(t.send.published, { date: fmt.dateTime(publication?.publishedAt ?? publication?.updatedAt ?? '') }) : t.send.notPublished}</Badge>
          {publication?.passwordHash && live ? <Badge tone="warning">{t.send.passwordSet}</Badge> : null}
        </Stack>
        {blocked ? <Text tone="muted">{t.send.needArtwork}</Text> : null}
        <Switch label={t.send.passwordOn} description={t.send.passwordHint} checked={ask} onChange={setAsk} />
        {ask ? <TextField label={t.send.password} type="password" value={password} onChange={setPassword} /> : null}
        <Stack direction="horizontal" gap="sm" wrap>
          <Button variant="primary" icon="share" loading={working} disabled={blocked || !!editor.busy} onPress={publish}>{working ? t.send.publishing : live ? t.send.republish : t.send.publish}</Button>
          {publication?.passwordHash && live ? <Button variant="secondary" disabled={!!editor.busy} onPress={() => editor.publish({ removePassword: true })}>{t.send.removePassword}</Button> : null}
          {live ? (
            <Button
              variant="ghost"
              icon="link-off"
              loading={stop.loading}
              onPress={() =>
                void stop
                  .run({ card: card.id })
                  .then(() => void notify(t.send.stopped))
                  .catch((err: unknown) => void notify(errorText(t, err)))
              }
            >
              {t.send.stop}
            </Button>
          ) : null}
        </Stack>
        {live && sends.length ? (
          <Stack gap="xs">
            {sends.map((s) => (
              <Stack key={s.id} direction="horizontal" gap="sm" align="center">
                <Stack grow>
                  <Text truncate>{s.name?.trim() || t.shared.title}</Text>
                </Stack>
                <Button size="sm" variant="secondary" icon="copy" copy={linkOf(base, s.token)}>{t.common.copy}</Button>
                <Button size="sm" variant="ghost" icon="external-link" href={linkOf(base, s.token)}>{t.send.open}</Button>
              </Stack>
            ))}
          </Stack>
        ) : null}
        <Text weight="semibold">{t.send.page}</Text>
        <Grid columns={2} phoneColumns={1} gap="sm">
          <Select label={t.send.scene} value={card.scene ?? 'paper'} options={SCENES.map((s) => ({ value: s, label: SCENE_COLORS[s].label[lang] }))} onChange={(v) => save({ scene: v as SceneId })} />
          <TextField label={t.send.sender} value={sender} onChange={setSender} />
        </Grid>
        <ColorField label={t.send.seal} value={card.sealColor ?? SEAL_COLORS[0]} swatches={[...SEAL_COLORS]} onChange={(v) => save({ sealColor: v })} />
        <SegmentedControl label={t.send.shadow} value={card.pageShadow ?? 'soft'} options={PAGE_SHADOWS.map((s) => ({ value: s, label: t.send.shadows[s] ?? s }))} onChange={(v) => save({ pageShadow: v as PageShadow })} />
        <Switch label={t.send.tilt} checked={card.pageTilt ?? true} onChange={(v) => save({ pageTilt: v })} />
      </Stack>
    </Section>
  )
}

function Mail({ editor, sends }: { editor: Editor; sends: SendRow[] }) {
  const t = useStrings()
  const { card, base } = editor
  const { items: publications } = useCollection(app, 'publications', { where: { card: card.id }, limit: 1 })
  const senders = useSenders()
  const mail = useAction<{ scheduled: number }>(app, 'mailCard')
  const [pick, setPick] = useState<{ account: string; from: string } | null>(null)
  const [subject, setSubject] = useState('')
  const [note, setNote] = useState('')
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('09:00')
  const live = !!publications[0]?.active
  const reachable = sends.filter((s) => s.emailAddress)
  const accounts = senders.accounts
  const from = accounts.find((a) => a.id === pick?.account) ?? accounts[0]
  const fromAddress = pick?.from || from?.primary || ''
  const sample = reachable[0]
  const root = (base ?? '').replace(/\/+$/, '')
  const preview = sample ? personalMail(card, sample, root, { subject, text: note }) : null
  const mailProps: MailCanvasProps | null = preview
    ? { subject: preview.subject, from: senderLine(card.senderName ?? '', from, fromAddress), to: sample?.emailAddress ?? '', html: preview.html, labels: { subject: t.send.subject, from: t.campaigns.mailbox, to: t.campaigns.recipient } }
    : null
  const send = () => {
    const at = when === 'later' && date ? new Date(`${date}T${time || '09:00'}`).toISOString() : undefined
    if (!base) return void notify(t.common.error)
    mail
      .run({ card: card.id, base: root, ...(subject.trim() ? { subject: subject.trim() } : {}), ...(note.trim() ? { text: note.trim() } : {}), ...(at ? { at } : {}), ...(from ? { account: from.id, from: fromAddress } : {}) })
      .then((r) => void notify(fill(t.send.mailed, { n: r.scheduled })))
      .catch((err: unknown) => void notify(errorText(t, err)))
  }
  return (
    <Section title={t.send.mail} description={t.send.mailHint}>
      <Stack gap="md">
        <SenderPicker accounts={accounts} checkedAt={senders.checkedAt} loading={senders.loading} account={from} from={fromAddress} onChange={(account, address) => setPick({ account, from: address })} />
        {!live ? <Text tone="muted">{t.design.errors.not_published}</Text> : null}
        <Text size="sm" tone="muted">
          {fill(t.home.recipients, { n: reachable.length })} {t.send.mailTo}
        </Text>
        <TextField label={t.send.subject} value={subject} onChange={setSubject} />
        <TextField label={t.send.note} multiline value={note} onChange={setNote} />
        <SegmentedControl
          label={t.send.when}
          value={when}
          options={[
            { value: 'now', label: t.send.now },
            { value: 'later', label: t.send.later },
          ]}
          onChange={(v) => setWhen(v as 'now' | 'later')}
        />
        {when === 'later' ? (
          <Grid columns={2} gap="sm">
            <TextField label={t.send.date} type="date" value={date} onChange={setDate} />
            <TextField label={t.send.time} type="time" value={time} onChange={setTime} />
          </Grid>
        ) : null}
        <Button variant="primary" icon="send" loading={mail.loading} disabled={!live || !reachable.length || !accounts.length || (when === 'later' && !date)} onPress={send}>{when === 'later' ? t.send.planMail : t.send.sendMail}</Button>
        {mailProps ? (
          <Stack gap="xs">
            <Text weight="semibold">{t.send.preview}</Text>
            <Canvas<MailCanvasProps> entry="mail" height={460} label={t.send.preview} props={mailProps} />
          </Stack>
        ) : null}
      </Stack>
    </Section>
  )
}

function Downloads({ editor, sends }: { editor: Editor; sends: SendRow[] }) {
  const t = useStrings()
  const { card } = editor
  const [who, setWho] = useState('')
  const working = editor.busy === 'download'
  const send = sends.find((s) => s.id === who)
  const go = (kind: DownloadKind) =>
    editor.download({ kind, ...(send ? { message: send.message?.trim() ? send.message : undefined, address: send.address ?? null, name: send.name ?? '' } : {}) })
  const blocked = !editor.scene.shown && card.kind === 'illustration'
  return (
    <Section title={t.send.download} description={t.send.downloadHint}>
      <Stack gap="md">
        {sends.length && card.backEnabled ? (
          <Select label={t.send.forRecipient} value={who} options={[{ value: '', label: t.send.forNobody }, ...sends.map((s) => ({ value: s.id, label: s.name?.trim() || t.shared.title }))]} onChange={setWho} />
        ) : null}
        <Grid columns={2} gap="sm">
          <Button variant="secondary" icon="image" disabled={blocked || !!editor.busy} onPress={() => go('front')}>{t.send.frontPng}</Button>
          {card.backEnabled ? <Button variant="secondary" icon="pen" disabled={!!editor.busy} onPress={() => go('back')}>{t.send.backPng}</Button> : null}
          {card.backEnabled ? <Button variant="secondary" icon="printer" disabled={blocked || !!editor.busy} onPress={() => go('print')}>{t.send.sheet}</Button> : null}
          <Button variant="primary" icon="file-text" disabled={blocked || !!editor.busy} onPress={() => go('pdf')}>{t.send.pdf}</Button>
        </Grid>
        {working ? <Text tone="muted">{t.send.rendering}</Text> : null}
        {card.print && !working ? (
          <Stack gap="xs">
            <Text size="sm" tone="muted">
              {t.send.ready}
            </Text>
            <FileLink file={card.print} collection="cards" record={card.id} field="print" />
          </Stack>
        ) : null}
      </Stack>
    </Section>
  )
}

function Manage({ editor }: { editor: Editor }) {
  const t = useStrings()
  const navigate = useNavigate()
  const duplicate = useAction<{ card: string }>(app, 'duplicateCard')
  const remove = useAction(app, 'deleteCard')
  const [confirm, setConfirm] = useState(false)
  const failed = (err: unknown) => void notify(errorText(t, err))
  return (
    <Stack direction="horizontal" gap="sm" wrap>
      <Button
        variant="secondary"
        icon="copy"
        loading={duplicate.loading}
        onPress={() =>
          void duplicate
            .run({ card: editor.card.id })
            .then((r) => {
              void notify(t.send.duplicated)
              navigate(`/cards/${r.card}`)
            })
            .catch(failed)
        }
      >
        {t.send.duplicate}
      </Button>
      <Button variant="danger" icon="trash" onPress={() => setConfirm(true)}>{t.send.deleteCard}</Button>
      <Dialog
        open={confirm}
        size="sm"
        title={t.send.deleteCard}
        description={t.send.deleteConfirm}
        onClose={() => setConfirm(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setConfirm(false)}>{t.common.cancel}</Button>
            <Button
              variant="danger"
              loading={remove.loading}
              onPress={() =>
                void remove
                  .run({ card: editor.card.id })
                  .then(() => {
                    void notify(t.send.deleted)
                    navigate('/cards', { replace: true })
                  })
                  .catch(failed)
              }
            >
              {t.common.delete}
            </Button>
          </>
        }
      />
    </Stack>
  )
}

/** Where the card goes: its recipients with their own links, the shared page, mail, print files. */
export function SendPanel({ editor }: { editor: Editor }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { card } = editor
  const { items: sends } = useCollection(app, 'sends', { where: { card: card.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1000 })
  if (card.campaign) {
    return (
      <Stack gap="lg">
        <Banner tone="info">
          <Stack gap="sm">
            <Text>{t.send.campaignCard}</Text>
            <Button variant="secondary" icon="megaphone" onPress={() => navigate(`/campaigns/${card.campaign}`)}>{t.send.toCampaign}</Button>
          </Stack>
        </Banner>
        <Downloads editor={editor} sends={[]} />
      </Stack>
    )
  }
  return (
    <Stack gap="lg">
      <Recipients editor={editor} sends={sends} />
      <Share editor={editor} sends={sends} />
      <Mail editor={editor} sends={sends} />
      <Downloads editor={editor} sends={sends} />
      <Manage editor={editor} />
    </Stack>
  )
}
