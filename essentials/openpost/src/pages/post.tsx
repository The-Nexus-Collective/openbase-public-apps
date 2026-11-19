import { useEffect, useMemo, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  Dialog,
  Disclosure,
  EmptyState,
  Grid,
  Image,
  Media as Player,
  Menu,
  Page,
  Section,
  Select,
  Stack,
  Text,
  TextField,
  UploadButton,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { isImage, problems, SPECS, textLength, type Channel, type Kind, type MediaRef, type PostDetail, type Privacy, type Variant } from '../../shared/openpost'
import { useT, type Key } from '../i18n'
import { attempt, channelLine, formatWhen, fromFields, problemLabel, STATE_KEYS, STATE_TONES, toFields, usePublisher } from '../ui'

type Own = { text: string; kind: Kind; title: string; link: string; privacy: Privacy | '' }
type Draft = { text: string; channels: string[]; media: { file: MediaRef; alt: string }[]; own: Record<string, Own>; date: string; time: string }

const KIND_KEYS: Record<Kind, Key> = { post: 'kindPost', reel: 'kindReel', story: 'kindStory', video: 'kindVideo', short: 'kindShort', pin: 'kindPin' }
const PRIVACY_KEYS: Record<Privacy, Key> = { public: 'privacyPublic', unlisted: 'privacyUnlisted', private: 'privacyPrivate' }

function draftOf(d: PostDetail): Draft {
  const own: Record<string, Own> = {}
  for (const v of d.variants) own[v.channel] = { text: v.text ?? '', kind: v.kind, title: v.title ?? '', link: v.link ?? '', privacy: v.privacy ?? '' }
  return { text: d.post.text ?? '', channels: [...d.post.channels], media: d.media.map((m) => ({ file: m.file, alt: m.alt ?? '' })), own, ...toFields(d.post.at) }
}

function ownOf(draft: Draft, c: Channel): Own {
  return draft.own[c.id] ?? { text: '', kind: SPECS[c.network].kinds[0]!, title: '', link: '', privacy: '' }
}

function ChannelVersion({ channel, draft, variant, editable, onChange }: { channel: Channel; draft: Draft; variant: Variant | undefined; editable: boolean; onChange: (own: Own) => void }) {
  const { t } = useT()
  const spec = SPECS[channel.network]
  const own = ownOf(draft, channel)
  const text = own.text.trim() ? own.text : draft.text
  const found = problems(channel.network, { kind: own.kind, text, title: own.title }, draft.media.map((m) => m.file))
  const count = `${textLength(text, spec)} / ${spec.maxText}`
  const description = found.length ? found.map((p) => problemLabel(p, t)).join(' · ') : count
  return (
    <Disclosure
      title={channel.name}
      description={description}
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          {variant?.url ? <Button size="sm" variant="ghost" icon="external" href={variant.url} label={t('openPost')} /> : null}
          {variant ? <Badge tone={STATE_TONES[variant.state]}>{t(STATE_KEYS[variant.state])}</Badge> : null}
          {found.length ? <Badge tone="danger">{t('doesNotFit')}</Badge> : null}
        </Stack>
      }
    >
      <Stack gap="md">
        {variant?.state === 'failed' && variant.error ? <Banner tone="danger">{variant.error}</Banner> : null}
        <Text tone="muted" size="sm">{channelLine(channel)}</Text>
        {spec.kinds.length > 1 ? (
          <Select label={t('kind')} value={own.kind} disabled={!editable} options={spec.kinds.map((k) => ({ value: k, label: t(KIND_KEYS[k]) }))} onChange={(v) => onChange({ ...own, kind: v as Kind })} />
        ) : null}
        {spec.maxTitle ? <TextField label={t('title')} value={own.title} disabled={!editable} required={!!spec.titleRequired} onChange={(v) => onChange({ ...own, title: v })} /> : null}
        <TextField label={t('ownText')} description={t('ownTextHelp')} value={own.text} placeholder={draft.text} multiline disabled={!editable} onChange={(v) => onChange({ ...own, text: v })} />
        {spec.link ? <TextField label={t('link')} type="url" value={own.link} disabled={!editable} onChange={(v) => onChange({ ...own, link: v })} /> : null}
        {spec.privacy ? (
          <Select label={t('privacy')} value={own.privacy || 'public'} disabled={!editable} options={(['public', 'unlisted', 'private'] as const).map((p) => ({ value: p, label: t(PRIVACY_KEYS[p]) }))} onChange={(v) => onChange({ ...own, privacy: v as Privacy })} />
        ) : null}
      </Stack>
    </Disclosure>
  )
}

export function PostPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const publisher = usePublisher()
  const detail = useReadAction<PostDetail>(app, 'postDetail', params.id ? { id: params.id } : null, { collections: ['posts', 'variants', 'media', 'channels'] })
  const all = useCollection(app, 'channels', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Channel[]
  const save = useAction<PostDetail>(app, 'savePost')
  const schedule = useAction(app, 'schedulePost')
  const unschedule = useAction(app, 'unschedulePost')
  const approve = useAction(app, 'approvePost')
  const reject = useAction(app, 'rejectPost')
  const retry = useAction(app, 'retryPost')
  const remove = useAction(app, 'deletePost')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loaded, setLoaded] = useState<string>('')
  const [dirty, setDirty] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const d = detail.data

  useEffect(() => {
    if (!d || dirty) return
    const version = `${d.post.id}:${d.post.version}:${d.variants.map((v) => v.version).join(',')}:${d.media.length}`
    if (version === loaded) return
    setDraft(draftOf(d))
    setLoaded(version)
  }, [d, dirty, loaded])

  const usable = useMemo(() => {
    const byId = new Map<string, Channel>()
    for (const c of all) if (c.scope === 'workspace' || c.addedBy === me) byId.set(c.id, c)
    for (const c of d?.channels ?? []) byId.set(c.id, c)
    return [...byId.values()]
  }, [all, d, me])

  if (!d || !draft) {
    return <Page title={t('post')}>{detail.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }

  const { post, variants } = d
  const variantOf = (channel: string) => variants.find((v) => v.channel === channel)
  const out = variants.some((v) => v.state === 'published' || v.state === 'publishing')
  const editable = !out
  const planned = post.state === 'scheduled' || post.state === 'review'
  const chosen = draft.channels.map((id) => usable.find((c) => c.id === id)).filter((c): c is Channel => !!c)
  const change = (patch: Partial<Draft>) => {
    setDraft({ ...draft, ...patch })
    setDirty(true)
  }
  const toggle = (id: string, on: boolean) => change({ channels: on ? [...draft.channels, id] : draft.channels.filter((c) => c !== id) })
  const at = fromFields(draft.date, draft.time)

  const persist = async (): Promise<boolean> => {
    if (!dirty) return true
    const made = await attempt(
      save.run({
        id: post.id,
        text: draft.text,
        channels: draft.channels,
        at: at ?? null,
        media: draft.media.map((m) => ({ file: m.file, alt: m.alt || null })),
        variants: chosen.map((c) => {
          const own = ownOf(draft, c)
          return { channel: c.id, text: own.text || null, kind: own.kind, title: own.title || null, link: own.link || null, privacy: own.privacy || null }
        }),
      }),
      t,
    )
    if (!made) return false
    setDirty(false)
    await detail.refresh()
    return true
  }
  const plan = async (when: 'at' | 'now' | 'queue') => {
    if (!(await persist())) return
    const done = await attempt(schedule.run({ id: post.id, when, ...(when === 'at' && at ? { at } : {}) }), t)
    if (done) await detail.refresh()
  }
  const run = (call: Promise<unknown>) => void attempt(call, t).then(() => detail.refresh())

  const menu = [
    ...(planned ? [{ id: 'unschedule', label: t('unschedule'), icon: 'undo' }] : []),
    { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const },
  ]
  const needsApproval = !publisher && chosen.some((c) => c.scope === 'workspace' && !!c.approval)

  return (
    <Page
      title={t('post')}
      subtitle={post.at ? formatWhen(post.at, locale) : t('noTime')}
      person={post.author}
      onRefresh={detail.refresh}
      actions={
        <>
          <Badge tone={STATE_TONES[post.state]}>{t(STATE_KEYS[post.state])}</Badge>
          <Menu
            icon="more"
            label={t('post')}
            variant="ghost"
            items={menu}
            onSelect={(id) => {
              if (id === 'unschedule') run(unschedule.run({ id: post.id }))
              else void attempt(remove.run({ id: post.id }), t).then((ok) => ok && navigate('/posts'))
            }}
          />
        </>
      }
    >
      <Stack gap="lg">
        {post.state === 'review' ? (
          <Banner tone="warning" title={t('waitsForApproval')}>
            {publisher ? (
              <Stack direction="horizontal" gap="sm">
                <Button variant="primary" icon="check" loading={approve.loading} onPress={() => run(approve.run({ id: post.id }))}>{t('approve')}</Button>
                <Button icon="reply" onPress={() => setRejecting(true)}>{t('sendBack')}</Button>
              </Stack>
            ) : (
              t('waitsForApprovalText')
            )}
          </Banner>
        ) : null}
        {post.reviewNote && post.state === 'draft' ? <Banner tone="warning" title={t('sentBack')}>{post.reviewNote}</Banner> : null}
        {post.state === 'failed' || post.state === 'partial' ? (
          <Banner tone="danger" title={t('failedSomewhere')}>
            <Button icon="refresh" loading={retry.loading} onPress={() => run(retry.run({ id: post.id }))}>{t('retry')}</Button>
          </Banner>
        ) : null}
        {out ? <Banner tone="info">{t('outAlready')}</Banner> : planned && dirty ? <Banner tone="info">{t('backToDraft')}</Banner> : null}

        <Section title={t('channels')} description={usable.length ? undefined : t('noChannelsYet')}>
          <Stack direction="horizontal" gap="md" wrap>
            {usable.map((c) => (
              <Checkbox key={c.id} label={`${c.name} (${SPECS[c.network].name})`} checked={draft.channels.includes(c.id)} disabled={!editable} onChange={(on) => toggle(c.id, on)} />
            ))}
          </Stack>
          {!usable.length ? <Button icon="add" onPress={() => navigate('/channels')}>{t('addChannel')}</Button> : null}
        </Section>

        <TextField label={t('text')} value={draft.text} multiline disabled={!editable} autoFocus={!draft.text} onChange={(text) => change({ text })} />

        <Section
          title={t('media')}
          actions={
            editable ? (
              <UploadButton
                size="sm"
                variant="ghost"
                icon="image"
                label={t('addMedia')}
                collection="media"
                field="file"
                accept={['image/*', 'video/*']}
                multiple
                onUpload={(files) => change({ media: [...draft.media, ...files.map((file) => ({ file: file as MediaRef, alt: '' }))] })}
              />
            ) : null
          }
        >
          {draft.media.length ? (
            <Grid columns={3} gap="md" phoneColumns={2}>
              {draft.media.map((m, i) => (
                <Card key={m.file.id} padding="sm">
                  <Stack gap="sm">
                    {isImage(m.file) ? <Image file={m.file} alt={m.alt || m.file.name} aspect="square" fit="cover" rounded /> : <Player file={m.file} label={m.file.name} height={200} />}
                    {isImage(m.file) ? (
                      <TextField size="sm" label={t('altText')} value={m.alt} disabled={!editable} onChange={(alt) => change({ media: draft.media.map((x, j) => (j === i ? { ...x, alt } : x)) })} />
                    ) : (
                      <Text size="sm" tone="muted" truncate>{m.file.name}</Text>
                    )}
                    {editable ? (
                      <Stack direction="horizontal" gap="xs">
                        <Button size="sm" variant="ghost" icon="arrow-left" label={t('earlier')} disabled={i === 0} onPress={() => change({ media: draft.media.map((x, j) => (j === i - 1 ? draft.media[i]! : j === i ? draft.media[i - 1]! : x)) })} />
                        <Button size="sm" variant="ghost" icon="arrow-right" label={t('later')} disabled={i === draft.media.length - 1} onPress={() => change({ media: draft.media.map((x, j) => (j === i + 1 ? draft.media[i]! : j === i ? draft.media[i + 1]! : x)) })} />
                        <Button size="sm" variant="ghost" icon="trash" label={t('remove')} onPress={() => change({ media: draft.media.filter((_, j) => j !== i) })} />
                      </Stack>
                    ) : null}
                  </Stack>
                </Card>
              ))}
            </Grid>
          ) : (
            <Text tone="muted">{t('noMedia')}</Text>
          )}
        </Section>

        {chosen.length ? (
          <Section title={t('perChannel')}>
            <Stack gap="sm">
              {chosen.map((c) => (
                <ChannelVersion key={c.id} channel={c} draft={draft} variant={variantOf(c.id)} editable={editable} onChange={(own) => change({ own: { ...draft.own, [c.id]: own } })} />
              ))}
            </Stack>
          </Section>
        ) : null}

        {editable ? (
          <Section title={t('when')}>
            <Stack direction="horizontal" gap="md" wrap align="end">
              <TextField label={t('date')} type="date" value={draft.date} onChange={(date) => change({ date })} />
              <TextField label={t('time')} type="time" value={draft.time} onChange={(time) => change({ time })} />
            </Stack>
            <Stack direction="horizontal" gap="sm" wrap>
              <Button variant="primary" icon="calendar" disabled={!at || !draft.channels.length} loading={schedule.loading} onPress={() => void plan('at')}>
                {t(needsApproval ? 'askApproval' : 'schedule')}
              </Button>
              <Button icon="clock" disabled={!draft.channels.length} onPress={() => void plan('queue')}>{t('addToQueue')}</Button>
              <Button icon="send" disabled={!draft.channels.length} onPress={() => void plan('now')}>{t('publishNow')}</Button>
              <Button variant="ghost" icon="save" disabled={!dirty} loading={save.loading} onPress={() => void persist()}>{t('saveDraft')}</Button>
            </Stack>
          </Section>
        ) : null}
      </Stack>

      <Dialog
        open={rejecting}
        title={t('sendBack')}
        onClose={() => setRejecting(false)}
        actions={
          <>
            <Button onPress={() => setRejecting(false)}>{t('cancel')}</Button>
            <Button
              variant="primary"
              loading={reject.loading}
              onPress={() =>
                void attempt(reject.run({ id: post.id, note }), t).then((ok) => {
                  if (!ok) return
                  setRejecting(false)
                  setNote('')
                  void detail.refresh()
                })
              }
            >
              {t('sendBack')}
            </Button>
          </>
        }
      >
        <TextField label={t('noteForAuthor')} value={note} onChange={setNote} multiline autoFocus />
      </Dialog>
    </Page>
  )
}
