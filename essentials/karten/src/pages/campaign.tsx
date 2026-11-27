import { useMemo, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Canvas,
  Checkbox,
  ColorField,
  Dialog,
  EmptyState,
  FileField,
  Grid,
  Page,
  Pane,
  Progress,
  Section,
  Select,
  SegmentedControl,
  Split,
  Stack,
  Stat,
  Table,
  Text,
  TextField,
  notify,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { BATCH_INTERVALS, BATCH_SIZES, CAMPAIGN_LIMITS, fillTemplate, SEAL_COLORS } from '../../shared/catalog'
import { campaignMail, valuesOf } from '../../shared/mail-compose'
import type { CardCanvasMessage, CardCanvasProps, Job } from '../canvas/card'
import type { MailCanvasProps } from '../canvas/mail'
import { useCardScene } from '../card-scene'
import { CAMPAIGNS_QUERY, CARDS_QUERY, CONTACTS_QUERY, errorText, linkOf, type CampaignPatch, type CampaignRow, type CardRow, type SendRow } from '../data'
import { useDraft } from '../draft'
import { fill, useFormat, useStrings } from '../i18n'
import { SenderPicker, senderLine, useSenders } from './mail-sender'

type View = 'setup' | 'audience' | 'card' | 'message' | 'mail' | 'send'
type Summary = { status: string; card: string; recipients: number; counts: Record<string, number>; fields: string[]; missing: { key: string; recipients: number; fallback: string | null }[]; expiresAt: string | null }
type Ctx = { campaign: CampaignRow; card: CardRow; sends: SendRow[]; save: (patch: CampaignPatch) => void; base: string | null; draft: boolean; summary: Summary | null }

const SEND_TONES = { sent: 'success', scheduled: 'warning', sending: 'warning', failed: 'danger', suppressed: 'danger', cancelled: 'neutral', draft: 'neutral' } as const

export function CampaignPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const { items: campaigns, loading, update } = useCollection(app, 'campaigns', CAMPAIGNS_QUERY)
  const { items: cards, loading: cardsLoading } = useCollection(app, 'cards', CARDS_QUERY)
  const campaign = campaigns.find((c) => c.id === params.id)
  const card = campaign ? cards.find((c) => c.campaign === campaign.id) : undefined
  if (!campaign || !card) return <Page title={t.titles.campaign}>{loading || cardsLoading ? null : <EmptyState icon="megaphone" title={t.common.notFound} />}</Page>
  return <CampaignEditor key={campaign.id} campaign={campaign} card={card} update={update as (id: string, patch: CampaignPatch) => Promise<unknown>} />
}

function CampaignEditor({ campaign, card, update }: { campaign: CampaignRow; card: CardRow; update: (id: string, patch: CampaignPatch) => Promise<unknown> }) {
  const t = useStrings()
  const scene = useCardScene(card)
  const [view, setView] = useState<View>(campaign.status === 'draft' ? 'setup' : 'send')
  const [base, setBase] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  const release = useAction(app, 'releaseCampaign')
  const { items: sends } = useCollection(app, 'sends', { where: { card: card.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: CAMPAIGN_LIMITS.recipients })
  const { data: summary } = useReadAction<Summary>(app, 'campaignSummary', { campaign: campaign.id }, { collections: ['campaigns', 'sends'] })
  const save = (patch: CampaignPatch) => {
    update(campaign.id, patch).catch((err: unknown) => void notify(errorText(t, err)))
  }
  const root = (base ?? '').replace(/\/+$/, '')
  const ctx: Ctx = { campaign, card, sends, save, base, draft: campaign.status === 'draft', summary }

  const onMessage = (m: CardCanvasMessage) => {
    if (m.type === 'base') setBase(m.url)
    else if (m.type === 'failed') {
      setJob(null)
      void notify(t.common.error)
    } else if (m.type === 'saved' && m.what === 'share') {
      setJob(null)
      release
        .run({ campaign: campaign.id, base: root, front: m.file })
        .then(() => void notify(t.campaigns.released))
        .catch((err: unknown) => void notify(errorText(t, err)))
    }
  }
  const props: CardCanvasProps = {
    ...scene.canvas,
    back: { ...scene.back, message: sends[0] ? fillTemplate(campaign.template ?? '', valuesOf(sends[0]), campaign.fallbacks ?? {}) : scene.back.message },
    mode: 'flip',
    selected: null,
    brush: 0,
    clear: 0,
    undo: 0,
    job,
    labels: { empty: t.library.noArtwork, working: t.design.working, seconds: t.design.seconds, almost: t.design.almost, emptyFrame: t.design.photos, turn: t.shared.turn, front: t.shared.front, back: t.shared.back, area: '' },
  }
  const views: View[] = ['setup', 'audience', 'card', 'message', 'mail', 'send']
  return (
    <Page
      title={campaign.name}
      subtitle={t.campaigns.states[campaign.status] ?? campaign.status}
      icon="megaphone"
      width="full"
      views={views.map((v) => ({ value: v, label: t.campaigns.views[v] ?? v, ...(v === 'audience' ? { count: sends.length } : {}) }))}
      view={view}
      onViewChange={(v) => setView(v as View)}
    >
      <Split sizes={[50, 50]} resizable fill>
        <Pane minSize={34} label={t.campaigns.views[view] ?? view}>
          {view === 'setup' ? (
            <Setup ctx={ctx} />
          ) : view === 'audience' ? (
            <Audience ctx={ctx} />
          ) : view === 'card' ? (
            <CardStep ctx={ctx} />
          ) : view === 'message' ? (
            <Messages ctx={ctx} />
          ) : view === 'mail' ? (
            <MailStep ctx={ctx} />
          ) : (
            <Sending ctx={ctx} releasing={job?.what === 'share' || release.loading} onRelease={() => setJob({ what: 'share', n: Date.now() })} />
          )}
        </Pane>
        <Pane minSize={30} label={t.titles.card}>
          <Canvas<CardCanvasProps, CardCanvasMessage> entry="card" fill bare label={campaign.name} props={props} files={scene.files} saveTo={{ collection: 'publications', field: 'front' }} onMessage={onMessage} />
        </Pane>
      </Split>
    </Page>
  )
}

function Setup({ ctx }: { ctx: Ctx }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { campaign, card, save, draft } = ctx
  const { update: updateCard } = useCollection(app, 'cards', CARDS_QUERY)
  const remove = useAction(app, 'deleteCampaign')
  const [confirm, setConfirm] = useState(false)
  const [name, setName] = useDraft(campaign.name, (v) => v.trim() && save({ name: v.trim() }))
  const [description, setDescription] = useDraft(campaign.description ?? '', (v) => save({ description: v }))
  const [sender, setSender] = useDraft(card.senderName ?? '', (v) => {
    updateCard(card.id, { senderName: v }).catch(() => void notify(t.common.error))
  })
  const [days, setDays] = useDraft(String(campaign.availabilityDays ?? CAMPAIGN_LIMITS.availabilityDays), (v) => {
    const n = Math.round(Number(v))
    if (n >= 1 && n <= CAMPAIGN_LIMITS.availabilityDays) save({ availabilityDays: n })
  })
  return (
    <Stack gap="lg">
      <TextField label={t.campaigns.name} value={name} onChange={setName} />
      <TextField label={t.campaigns.description} multiline value={description} onChange={setDescription} />
      <FileField label={t.campaigns.logo} description={t.campaigns.logoHint} collection="campaigns" field="logo" accept={['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']} value={campaign.logo ?? null} disabled={!draft} onChange={(file) => save({ logo: file })} />
      <TextField label={t.campaigns.senderName} value={sender} disabled={!draft} onChange={setSender} />
      <TextField label={t.campaigns.availability} type="number" min="1" max={String(CAMPAIGN_LIMITS.availabilityDays)} suffix={fill(t.campaigns.days, { n: '' }).trim()} value={days} disabled={!draft} onChange={setDays} />
      <ColorField label={t.send.seal} value={card.sealColor ?? SEAL_COLORS[0]} swatches={[...SEAL_COLORS]} onChange={(v) => void updateCard(card.id, { sealColor: v }).catch(() => void notify(t.common.error))} />
      <Stack direction="horizontal" gap="sm">
        <Button variant="danger" icon="trash" onPress={() => setConfirm(true)}>{t.campaigns.deleteCampaign}</Button>
      </Stack>
      <Dialog
        open={confirm}
        size="sm"
        title={t.campaigns.deleteCampaign}
        description={t.campaigns.deleteConfirm}
        onClose={() => setConfirm(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setConfirm(false)}>{t.common.cancel}</Button>
            <Button
              variant="danger"
              loading={remove.loading}
              onPress={() =>
                void remove
                  .run({ campaign: campaign.id })
                  .then(() => navigate('/campaigns', { replace: true }))
                  .catch((err: unknown) => void notify(errorText(t, err)))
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

function Audience({ ctx }: { ctx: Ctx }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { campaign, sends, draft } = ctx
  const { items: contacts } = useCollection(app, 'contacts', CONTACTS_QUERY)
  const { items: groups } = useCollection(app, 'groups', { orderBy: { field: 'name', direction: 'asc' }, limit: 200 })
  const { items: memberships } = useCollection(app, 'memberships', { limit: 20000 })
  const setAudience = useAction<{ recipients: number }>(app, 'setCampaignAudience')
  const [chosenGroups, setChosenGroups] = useState<string[]>([])
  const [chosen, setChosen] = useState<string[]>(() => sends.map((s) => s.contact).filter((c): c is string => !!c))
  const [query, setQuery] = useState('')
  const sizes = useMemo(() => {
    const m = new Map<string, number>()
    for (const x of memberships) m.set(x.group, (m.get(x.group) ?? 0) + 1)
    return m
  }, [memberships])
  const q = query.trim().toLowerCase()
  const rows = contacts.filter((c) => !q || `${c.firstName ?? ''} ${c.lastName ?? ''} ${c.emailAddress} ${c.company ?? ''}`.toLowerCase().includes(q))
  if (!contacts.length) {
    return (
      <Stack gap="md" align="center">
        <EmptyState icon="contact" title={t.campaigns.noContacts} />
        <Button variant="primary" icon="contact" onPress={() => navigate('/contacts')}>{t.campaigns.toContacts}</Button>
      </Stack>
    )
  }
  return (
    <Stack gap="lg">
      <Text tone="muted">{t.campaigns.audienceHint}</Text>
      <Badge tone="info">{fill(t.campaigns.audienceSaved, { n: sends.length })}</Badge>
      {draft ? (
        <>
          {groups.length ? (
            <Section title={t.campaigns.chooseGroups}>
              <Stack gap="xs">
                {groups.map((g) => (
                  <Checkbox
                    key={g.id}
                    label={`${g.name} (${sizes.get(g.id) ?? 0})`}
                    checked={chosenGroups.includes(g.id)}
                    onChange={(on) => setChosenGroups(on ? [...chosenGroups, g.id] : chosenGroups.filter((x) => x !== g.id))}
                  />
                ))}
              </Stack>
            </Section>
          ) : null}
          <Section title={t.campaigns.chooseContacts}>
            <Stack gap="sm">
              <TextField placeholder={t.common.search} value={query} onChange={setQuery} />
              <Table
                selectable
                selected={chosen}
                onSelectionChange={setChosen}
                density="compact"
                columns={[
                  { key: 'name', label: t.contacts.firstName },
                  { key: 'email', label: t.contacts.email, type: 'subtitle' },
                  { key: 'company', label: t.contacts.company },
                ]}
                rows={rows.map((c) => ({ id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.emailAddress, email: c.emailAddress, company: c.company ?? '' }))}
              />
            </Stack>
          </Section>
          <Button
            variant="primary"
            icon="users"
            loading={setAudience.loading}
            disabled={!chosen.length && !chosenGroups.length}
            onPress={() =>
              void setAudience
                .run({ campaign: campaign.id, contacts: chosen, groups: chosenGroups })
                .then((r) => void notify(fill(t.campaigns.audienceSaved, { n: r.recipients })))
                .catch((err: unknown) => void notify(errorText(t, err)))
            }
          >
            {t.campaigns.saveAudience}
          </Button>
        </>
      ) : (
        <Table
          density="compact"
          columns={[
            { key: 'name', label: t.campaigns.recipient },
            { key: 'email', label: t.contacts.email, type: 'subtitle' },
          ]}
          rows={sends.map((s) => ({ id: s.id, name: s.name ?? '', email: s.emailAddress ?? '' }))}
        />
      )}
    </Stack>
  )
}

function CardStep({ ctx }: { ctx: Ctx }) {
  const t = useStrings()
  const navigate = useNavigate()
  return (
    <Stack gap="md">
      <Text tone="muted">{t.campaigns.cardHint}</Text>
      <Button variant="primary" icon="pen" onPress={() => navigate(`/cards/${ctx.card.id}`)}>{t.campaigns.editCard}</Button>
      {!ctx.draft ? <Banner tone="info">{t.design.errors.released}</Banner> : null}
    </Stack>
  )
}

function Fallback({ ctx, field }: { ctx: Ctx; field: { key: string; recipients: number; fallback: string | null } }) {
  const t = useStrings()
  const [value, setValue] = useDraft(field.fallback ?? '', (v) => ctx.save({ fallbacks: { ...(ctx.campaign.fallbacks ?? {}), [field.key]: v } }))
  return <TextField label={`{${field.key}}`} description={fill(t.campaigns.fallbackHint, { n: field.recipients, key: `{${field.key}}` })} placeholder={t.campaigns.fallbackPlaceholder} value={value} disabled={!ctx.draft} onChange={setValue} />
}

function Messages({ ctx }: { ctx: Ctx }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { campaign, sends, summary, draft } = ctx
  const update = useAction(app, 'updateRecipient')
  const [editing, setEditing] = useState<SendRow | null>(null)
  const [text, setText] = useState('')
  const filled = (s: SendRow) => (s.message?.trim() ? s.message : fillTemplate(campaign.template ?? '', valuesOf(s), campaign.fallbacks ?? {}))
  return (
    <Stack gap="lg">
      <Section title={t.campaigns.template} actions={<Button size="sm" variant="secondary" icon="pen" onPress={() => navigate(`/cards/${ctx.card.id}`)}>{t.common.edit}</Button>}>
        <Text>{campaign.template?.trim() || t.design.errors.no_message}</Text>
      </Section>
      {summary?.missing.length ? (
        <Section title={t.campaigns.fallbacks}>
          <Stack gap="md">
            {summary.missing.map((m) => (
              <Fallback key={m.key} ctx={ctx} field={m} />
            ))}
          </Stack>
        </Section>
      ) : null}
      <Section title={t.campaigns.personal} description={t.campaigns.personalHint}>
        <Table
          density="compact"
          onRowPress={(id) => {
            const s = sends.find((x) => x.id === id)
            if (!s || !draft) return
            setEditing(s)
            setText(filled(s))
          }}
          columns={[
            { key: 'name', label: t.campaigns.recipient },
            { key: 'message', label: t.campaigns.message },
          ]}
          rows={sends.map((s) => ({ id: s.id, name: s.name ?? s.emailAddress ?? '', message: filled(s) }))}
        />
      </Section>
      <Dialog
        open={!!editing}
        side="right"
        title={editing?.name ?? t.campaigns.recipient}
        onClose={() => setEditing(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setEditing(null)}>{t.common.cancel}</Button>
            <Button
              variant="primary"
              loading={update.loading}
              onPress={() =>
                editing &&
                void update
                  .run({ send: editing.id, message: text })
                  .then(() => setEditing(null))
                  .catch((err: unknown) => void notify(errorText(t, err)))
              }
            >
              {t.common.save}
            </Button>
          </>
        }
      >
        <TextField label={t.campaigns.message} multiline value={text} onChange={setText} />
      </Dialog>
    </Stack>
  )
}

function MailStep({ ctx }: { ctx: Ctx }) {
  const t = useStrings()
  const { campaign, card, sends, save, base } = ctx
  const senders = useSenders()
  const test = useAction<{ to: string }>(app, 'sendTestMail')
  const [subject, setSubject] = useDraft(campaign.subject ?? '', (v) => save({ subject: v }))
  const [body, setBody] = useDraft(campaign.body ?? '', (v) => save({ body: v }))
  const [button, setButton] = useDraft(campaign.button ?? '', (v) => save({ button: v }))
  const accounts = senders.accounts
  const account = accounts.find((a) => a.id === campaign.senderAccount) ?? accounts[0]
  const root = (base ?? '').replace(/\/+$/, '')
  const sample = sends.find((s) => s.emailAddress)
  const mail = sample ? campaignMail(campaign, card, sample, root) : null
  const preview: MailCanvasProps | null = mail
    ? { subject: mail.subject, from: senderLine(card.senderName ?? '', account, campaign.fromAddress), to: sample?.emailAddress ?? '', html: mail.html, labels: { subject: t.campaigns.subject, from: t.campaigns.mailbox, to: t.campaigns.recipient } }
    : null
  return (
    <Stack gap="lg">
      <SenderPicker accounts={accounts} checkedAt={senders.checkedAt} loading={senders.loading} account={account} from={campaign.fromAddress} onChange={(senderAccount, fromAddress) => save({ senderAccount, fromAddress: fromAddress || null })} />
      <TextField label={t.campaigns.subject} value={subject} onChange={(v) => setSubject(v.slice(0, CAMPAIGN_LIMITS.subject))} />
      <TextField label={t.campaigns.body} description={t.back.templateHint} multiline value={body} onChange={(v) => setBody(v.slice(0, CAMPAIGN_LIMITS.body))} />
      <Grid columns={2} phoneColumns={1} gap="sm">
        <TextField label={t.campaigns.button} value={button} onChange={(v) => setButton(v.slice(0, CAMPAIGN_LIMITS.button))} />
        <ColorField label={t.campaigns.accent} value={campaign.accent ?? SEAL_COLORS[0]} swatches={[...SEAL_COLORS]} onChange={(v) => save({ accent: v })} />
      </Grid>
      <Button
        variant="secondary"
        icon="send"
        loading={test.loading}
        disabled={!sends.length || !accounts.length || !base}
        onPress={() =>
          void test
            .run({ campaign: campaign.id, base: root })
            .then((r) => void notify(fill(t.campaigns.tested, { to: r.to })))
            .catch((err: unknown) => void notify(errorText(t, err)))
        }
      >
        {t.campaigns.test}
      </Button>
      {campaign.testMail ? (
        <Text size="sm" tone={campaign.testMail.startsWith('sent: ') ? 'success' : 'danger'}>
          {campaign.testMail.startsWith('sent: ') ? fill(t.campaigns.testSent, { to: campaign.testMail.slice(6) }) : t.campaigns.testFailed}
        </Text>
      ) : null}
      {preview ? <Canvas<MailCanvasProps> entry="mail" height={520} label={t.send.preview} props={preview} /> : null}
    </Stack>
  )
}

function Sending({ ctx, releasing, onRelease }: { ctx: Ctx; releasing: boolean; onRelease: () => void }) {
  const t = useStrings()
  const fmt = useFormat()
  const { campaign, sends, summary, draft, base } = ctx
  const schedule = useAction<{ mails: number; batches: number }>(app, 'scheduleCampaign')
  const pause = useAction(app, 'pauseCampaign')
  const resume = useAction(app, 'resumeCampaign')
  const stop = useAction(app, 'stopCampaign')
  const retry = useAction(app, 'retryCampaign')
  const [batchSize, setBatchSize] = useState(String(BATCH_SIZES.includes(campaign.batchSize as 10) ? campaign.batchSize : 25))
  const [interval, setInterval] = useState(String(BATCH_INTERVALS.includes(campaign.intervalMinutes as 5) ? campaign.intervalMinutes : 15))
  const [date, setDate] = useState('')
  const [time, setTime] = useState('09:00')
  const [consent, setConsent] = useState(false)
  const [link, setLink] = useState<SendRow | null>(null)
  const failed = (err: unknown) => void notify(errorText(t, err))
  const counts = summary?.counts ?? {}
  const sent = counts.sent ?? 0
  const total = sends.length
  const status = campaign.status
  return (
    <Stack gap="lg">
      {draft ? (
        <Section title={t.campaigns.releaseTitle} description={t.campaigns.releaseHint}>
          <Button variant="primary" icon="share" loading={releasing} disabled={!total || !base || !campaign.template?.trim()} onPress={onRelease}>{t.campaigns.release}</Button>
          {!total ? <Text tone="muted">{t.design.errors.no_audience}</Text> : !campaign.template?.trim() ? <Text tone="muted">{t.design.errors.no_message}</Text> : null}
        </Section>
      ) : (
        <Stack gap="sm">
          {summary?.expiresAt ? <Text tone="muted">{fill(t.campaigns.expires, { date: fmt.dateTime(summary.expiresAt) })}</Text> : null}
          <Grid columns={4} phoneColumns={2}>
            <Stat label={t.campaigns.recipients} value={String(total)} />
            <Stat label={t.send.states.sent ?? ''} value={String(sent)} tone="success" />
            <Stat label={t.send.states.scheduled ?? ''} value={String(counts.scheduled ?? 0)} tone="warning" />
            <Stat label={t.send.states.failed ?? ''} value={String(counts.failed ?? 0)} tone={counts.failed ? 'danger' : 'neutral'} />
          </Grid>
          <Progress value={sent} max={Math.max(1, total)} label={fill(t.campaigns.progress, { sent, total })} />
        </Stack>
      )}
      {status === 'released' ? (
        <Section title={t.campaigns.scheduleTitle}>
          <Stack gap="md">
            <Grid columns={2} gap="sm">
              <TextField label={`${t.campaigns.startAt} · ${t.send.date}`} type="date" value={date} onChange={setDate} />
              <TextField label={t.send.time} type="time" value={time} onChange={setTime} />
            </Grid>
            <SegmentedControl label={t.campaigns.batchSize} value={batchSize} options={BATCH_SIZES.map((n) => ({ value: String(n), label: String(n) }))} onChange={setBatchSize} />
            <SegmentedControl label={t.campaigns.interval} value={interval} options={BATCH_INTERVALS.map((n) => ({ value: String(n), label: String(n) }))} onChange={setInterval} />
            <Checkbox label={t.campaigns.consent} checked={consent} onChange={setConsent} />
            <Text size="sm" tone="muted">
              {t.campaigns.consentHint}
            </Text>
            <Button
              variant="primary"
              icon="send"
              disabled={!consent}
              loading={schedule.loading}
              onPress={() =>
                void schedule
                  .run({ campaign: campaign.id, batchSize, intervalMinutes: interval, consent, ...(date ? { startAt: new Date(`${date}T${time || '09:00'}`).toISOString() } : {}) })
                  .then((r) => void notify(fill(t.campaigns.scheduled, { n: r.mails, b: r.batches })))
                  .catch(failed)
              }
            >
              {t.campaigns.schedule}
            </Button>
          </Stack>
        </Section>
      ) : null}
      {!draft ? (
        <Stack direction="horizontal" gap="sm" wrap>
          {status === 'sending' ? <Button variant="secondary" icon="pause" loading={pause.loading} onPress={() => void pause.run({ campaign: campaign.id }).catch(failed)}>{t.campaigns.pause}</Button> : null}
          {status === 'paused' ? <Button variant="primary" icon="play" loading={resume.loading} onPress={() => void resume.run({ campaign: campaign.id }).catch(failed)}>{t.campaigns.resume}</Button> : null}
          {status === 'sending' || status === 'paused' ? <Button variant="danger" icon="square" loading={stop.loading} onPress={() => void stop.run({ campaign: campaign.id }).catch(failed)}>{t.campaigns.stop}</Button> : null}
          {counts.failed ? <Button variant="secondary" icon="rotate-ccw" loading={retry.loading} onPress={() => void retry.run({ campaign: campaign.id }).catch(failed)}>{t.campaigns.retry}</Button> : null}
        </Stack>
      ) : null}
      {!draft ? (
        <Section title={t.campaigns.links}>
          <Table
            density="compact"
            columns={[
              { key: 'name', label: t.campaigns.recipient },
              { key: 'email', label: t.contacts.email, type: 'subtitle' },
              { key: 'state', label: t.campaigns.state, type: 'badge', tones: Object.fromEntries(Object.entries(SEND_TONES).map(([k, v]) => [t.send.states[k] ?? k, v])) },
              { key: 'at', label: t.campaigns.at },
            ]}
            rowActions={[{ id: 'link', label: t.campaigns.links, icon: 'link' }]}
            onRowAction={({ rowId }) => setLink(sends.find((x) => x.id === rowId) ?? null)}
            onRowPress={(id) => setLink(sends.find((x) => x.id === id) ?? null)}
            rows={sends.map((s) => ({
              id: s.id,
              name: s.name ?? '',
              email: s.emailAddress ?? '',
              state: t.send.states[s.status] ?? s.status,
              at: s.sentAt ? fmt.dateTime(s.sentAt) : s.scheduledAt ? fmt.dateTime(s.scheduledAt) : '',
            }))}
          />
        </Section>
      ) : null}
      <Dialog open={!!link} size="sm" title={link?.name || t.campaigns.recipient} onClose={() => setLink(null)} actions={<Button variant="secondary" onPress={() => setLink(null)}>{t.common.close}</Button>}>
        {link ? (
          <Stack gap="sm">
            <Text truncate>{linkOf(base, link.token)}</Text>
            <Stack direction="horizontal" gap="sm">
              <Button variant="primary" icon="copy" copy={linkOf(base, link.token)}>{t.common.copy}</Button>
              <Button variant="secondary" icon="external-link" href={linkOf(base, link.token)}>{t.send.open}</Button>
            </Stack>
          </Stack>
        ) : null}
      </Dialog>
    </Stack>
  )
}
