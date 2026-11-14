import { useMemo, useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Canvas, Conversation, Pane, SegmentedControl, Select, Split, Stack, Text, notify, useNavigate } from '@openbase/app-sdk/ui'
import type { ConversationMessage } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DESIGN_STALE_MS } from '../../shared/doc'
import type { LandingModel } from '../../shared/render'
import type { LandingMessage, LandingProps } from '../canvas/landing'
import { fill, useStrings } from '../i18n'
import type { EventRow } from './event'

const STARTER = '—'

/**
 * The page is made by talking to the designer agent: each request becomes a
 * version, the preview shows it, pointing at an element in the preview
 * aims the next request at it, and one click puts a version live.
 */
export function DesignView({ event }: { event: EventRow }) {
  const t = useStrings()
  const navigate = useNavigate()
  const me = useMe(app)
  const { items: designs } = useCollection(app, 'designs', { where: { event: event.id }, orderBy: { field: 'number', direction: 'asc' }, limit: 500 })
  const { items: assets } = useCollection(app, 'assets', { where: { event: event.id }, limit: 200 })
  const ask = useAction<{ version: number }>(app, 'ask')
  const restore = useAction<{ version: number }>(app, 'restore')
  const goLive = useAction(app, 'goLive')
  const [chosen, setChosen] = useState<number | null>(null)
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [picked, setPicked] = useState<{ ref: string; text: string } | null>(null)

  const ready = designs.filter((d) => d.status === 'ready')
  const latest = ready[ready.length - 1]?.number ?? null
  const shown = chosen ?? latest
  const working = designs.some((d) => d.status === 'working' && Date.now() - new Date(d.createdAt).getTime() < DESIGN_STALE_MS)
  const { data: preview } = useReadAction<{ model: LandingModel }>(app, 'preview', shown ? { event: event.id, version: shown } : null, {
    collections: ['designs', 'events', 'ticketTypes', 'assets', 'reservations'],
  })
  const files: FileRef[] = useMemo(() => assets.map((a) => a.file), [assets])

  const messages = useMemo<ConversationMessage[]>(() => {
    const out: ConversationMessage[] = []
    for (const d of designs) {
      if (d.instruction === STARTER) {
        out.push({ id: `${d.id}:a`, at: d.createdAt, author: { name: t.design.agent }, text: t.design.hello, menu: [], badges: [{ icon: 'layout', label: fill(t.design.version, { n: d.number }) }] })
        continue
      }
      if (d.instruction.startsWith('↺ ')) {
        out.push({ id: `${d.id}:s`, kind: 'system', at: d.createdAt, text: fill(t.design.restored, { n: d.instruction.slice(2) }) })
        continue
      }
      out.push({ id: `${d.id}:q`, at: d.createdAt, author: d.createdBy ? { person: d.createdBy } : { name: '—' }, text: d.instruction, mine: d.createdBy === me.user?.id, menu: [] })
      const text =
        d.status === 'working'
          ? `_${t.design.working}_`
          : d.status === 'failed'
            ? `${t.design.failed} ${t.design.errors[d.error ?? 'failed'] ?? t.design.errors.failed}`
            : [d.reply ?? '', d.changes ? `\n\n**${t.design.changes}**\n${d.changes.split('\n').map((c) => `- ${c}`).join('\n')}` : ''].join('')
      out.push({
        id: `${d.id}:a`,
        at: d.updatedAt,
        author: { name: t.design.agent },
        text: text || '✓',
        badges: d.status === 'ready' ? [{ icon: 'layout', label: fill(t.design.version, { n: d.number }) }] : [],
        menu:
          d.status === 'ready'
            ? [
                { id: `show:${d.number}`, label: fill(t.design.version, { n: d.number }), icon: 'eye' },
                { id: `restore:${d.number}`, label: t.design.restore, icon: 'restore' },
              ]
            : [],
      })
    }
    return out
  }, [designs, me.user?.id, t])

  const send = async ({ value, attachments }: { value: string; attachments: FileRef[] }) => {
    const instruction = value.trim()
    if (!instruction) return
    try {
      await ask.run({ event: event.id, instruction, ...(picked ? { focus: picked.ref } : {}), ...(attachments.length ? { pictures: attachments } : {}) })
      setPicked(null)
      setChosen(null)
    } catch (err) {
      void notify(err instanceof OpenBaseError && err.code === 'busy' ? t.design.busy : t.common.error)
    }
  }

  const onMenu = async ({ actionId }: { messageId: string; actionId: string }) => {
    const [what, v] = actionId.split(':')
    const version = Number(v)
    if (what === 'show') setChosen(version)
    if (what === 'restore') {
      await restore.run({ event: event.id, version })
      setChosen(null)
    }
  }

  const onCanvas = (m: LandingMessage) => {
    if (m.type === 'pick') setPicked(picked?.ref === m.ref ? null : { ref: m.ref, text: m.text })
  }

  const live = event.published ? (event.pageVersion ?? null) : null
  const publicUrl = new URL(`e/${encodeURIComponent(event.slug)}`, document.baseURI).href
  const versionLabel = (d: { number: number; instruction: string }) => fill(t.design.version, { n: d.number }) + (d.instruction === STARTER ? ` · ${t.design.starter}` : '')
  const publish = async () => {
    await goLive.run({ event: event.id, published: true, ...(shown ? { version: shown } : {}) })
    void notify(t.design.published)
  }
  const unpublish = async () => {
    await goLive.run({ event: event.id, published: false })
    void notify(t.design.unpublished)
  }

  return (
    <Split sizes={[36, 64]} resizable fill>
      <Pane minSize={24} label={t.design.agent}>
        <Stack gap="sm">
          {picked ? (
            <Stack direction="horizontal" gap="sm" align="center" justify="between">
              <Text size="sm" truncate>
                {fill(t.design.pointing, { text: picked.text || picked.ref })}
              </Text>
              <Button size="sm" variant="ghost" icon="x" label={t.design.clearPoint} onPress={() => setPicked(null)} />
            </Stack>
          ) : null}
          {designs.length <= 1 && !working ? (
            <Stack direction="horizontal" gap="xs" wrap>
              {t.design.suggestions.map((s) => (
                <Button key={s} size="sm" variant="secondary" onPress={() => void send({ value: s, attachments: [] })}>
                  {s}
                </Button>
              ))}
            </Stack>
          ) : null}
        </Stack>
        <Conversation
          messages={messages}
          scrollKey={`design:${event.id}`}
          placeholder={t.design.placeholder}
          collection="assets"
          field="file"
          fill
          label={t.design.agent}
          composer={!working}
          onSend={(d) => void send(d)}
          onMessageMenu={(d) => void onMenu(d)}
        />
      </Pane>
      <Pane minSize={40} label={t.design.preview}>
        <Stack direction="horizontal" gap="sm" align="center" justify="between" wrap>
          <Stack direction="horizontal" gap="sm" align="center" wrap>
            <SegmentedControl
              label={t.design.preview}
              value={device}
              options={[
                { value: 'desktop', label: t.design.desktop, icon: 'monitor' },
                { value: 'mobile', label: t.design.mobile, icon: 'phone' },
              ]}
              onChange={(v) => setDevice(v === 'mobile' ? 'mobile' : 'desktop')}
            />
            {ready.length > 1 ? (
              <Select
                value={String(shown ?? '')}
                options={[...ready].reverse().map((d) => ({ value: String(d.number), label: versionLabel(d) + (d.number === live ? ' · live' : '') }))}
                onChange={(v) => setChosen(Number(v) || null)}
              />
            ) : null}
            <Badge tone={live ? 'success' : 'neutral'}>{live ? fill(t.design.liveVersion, { n: live }) : t.design.notLive}</Badge>
          </Stack>
          <Stack direction="horizontal" gap="sm" align="center">
            {shown ? (
              <Button size="sm" variant="secondary" icon="eye" onPress={() => navigate(`/events/${event.id}/preview/${shown}`)}>
                {t.design.openPreview}
              </Button>
            ) : null}
            {event.published ? (
              <>
                <Button size="sm" variant="secondary" icon="external" href={publicUrl}>
                  {t.design.openPage}
                </Button>
                <Button size="sm" variant="ghost" icon="copy" label={t.design.copyLink} copy={publicUrl} />
              </>
            ) : null}
            {shown && shown !== latest ? (
              <Button size="sm" variant="secondary" icon="restore" loading={restore.loading} onPress={() => void onMenu({ messageId: '', actionId: `restore:${shown}` })}>
                {t.design.restore}
              </Button>
            ) : null}
            {event.published && shown === live ? (
              <Button size="sm" variant="ghost" onPress={() => void unpublish()} loading={goLive.loading}>
                {t.design.offline}
              </Button>
            ) : (
              <Button size="sm" variant="primary" icon="globe" onPress={() => void publish()} loading={goLive.loading} disabled={!shown}>
                {event.published ? t.design.update : t.design.goLive}
              </Button>
            )}
          </Stack>
        </Stack>
        {preview ? (
          <Canvas<LandingProps & { device: 'desktop' | 'mobile' }, LandingMessage>
            entry="landing"
            fill
            label={t.design.preview}
            files={files}
            props={{ model: preview.model, mode: 'edit', picked: picked?.ref ?? null, device }}
            onMessage={onCanvas}
          />
        ) : null}
      </Pane>
    </Split>
  )
}
