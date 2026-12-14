import { useMemo, useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Canvas, Dialog, SegmentedControl, Select, Stack, Text, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DESIGN_STALE_MS } from '../../shared/doc'
import type { LandingModel } from '../../shared/render'
import { themeOf, type Theme } from '../../shared/starter'
import { ThemePicker } from './ThemePicker'
import type { LandingMessage, LandingProps } from '../canvas/landing'
import { fill, useStrings } from '../i18n'
import { LanguagesDialog } from './LanguagesDialog'
import { ButtonDialog } from './ButtonDialog'
import type { EventRow } from './event'

const STARTER = '—'

/**
 * The page is made by talking to the person's assistant, which hands each
 * request to the designer agent: every request becomes a version, the
 * preview shows it, pointing at an element in the preview aims the next
 * request at it, and one click puts a version live.
 */
export function DesignView({ event }: { event: EventRow }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { items: designs } = useCollection(app, 'designs', { where: { event: event.id }, orderBy: { field: 'number', direction: 'asc' }, limit: 500 })
  const { items: assets } = useCollection(app, 'assets', { where: { event: event.id }, limit: 200 })
  const { items: pointers } = useCollection(app, 'pointers', { where: { event: event.id }, limit: 1 })
  const restore = useAction<{ version: number }>(app, 'restore')
  const goLive = useAction(app, 'goLive')
  const point = useAction(app, 'point')
  const [chosen, setChosen] = useState<number | null>(null)
  const [languages, setLanguages] = useState(false)
  const apply = useAction<{ version: number }>(app, 'applyTheme')
  const [theme, setTheme] = useState<Theme | null>(null)
  const [editingButtons, setEditingButtons] = useState(false)
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')

  const pointer = pointers[0] ?? null
  const ready = designs.filter((d) => d.status === 'ready')
  const latest = ready[ready.length - 1]?.number ?? null
  const shown = chosen ?? latest
  const selected = ready.find((d) => d.number === shown)
  const last = designs[designs.length - 1] ?? null
  const working = last?.status === 'working' && Date.now() - new Date(last.createdAt).getTime() < DESIGN_STALE_MS ? last : null
  const failed = last && !working && last.status !== 'ready' ? last : null
  const { data: preview } = useReadAction<{ model: LandingModel }>(app, 'preview', shown ? { event: event.id, version: shown } : null, {
    collections: ['designs', 'events', 'ticketTypes', 'assets', 'reservations'],
  })
  const files: FileRef[] = useMemo(() => [...assets.map((a) => a.file), ...(event.socialImage ? [event.socialImage] : [])], [assets, event.socialImage])

  const onCanvas = (m: LandingMessage) => {
    if (m.type !== 'pick') return
    const again = pointer?.focus === m.ref
    point.run({ event: event.id, ...(again ? {} : { focus: m.ref, text: m.text }) }).catch(() => void notify(t.common.error))
  }
  const stopPointing = () => void point.run({ event: event.id }).catch(() => void notify(t.common.error))

  const live = event.published ? (event.pageVersion ?? null) : null
  const versionLabel = (d: { number: number; instruction: string }) =>
    fill(t.design.version, { n: d.number }) + (d.instruction === STARTER ? ` · ${t.design.starter}` : '')
  const publish = async () => {
    await goLive.run({ event: event.id, published: true, ...(shown ? { version: shown } : {}) })
    void notify(t.design.published)
  }
  const unpublish = async () => {
    await goLive.run({ event: event.id, published: false })
    void notify(t.design.unpublished)
  }
  const back = async (version: number) => {
    await restore.run({ event: event.id, version })
    setChosen(null)
  }

  return (
    <>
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
              options={[...ready].reverse().map((d) => ({ value: String(d.number), label: versionLabel(d) + (d.number === live ? ' · ' + t.home.live : '') }))}
              onChange={(v) => setChosen(Number(v) || null)}
            />
          ) : null}
          <Badge tone={live ? 'success' : 'neutral'}>{live ? fill(t.design.liveVersion, { n: live }) : t.design.notLive}</Badge>
        </Stack>
        <Stack direction="horizontal" gap="sm" align="center" wrap>
          {selected?.doc && (
            <Button size="sm" variant="secondary" icon="layout" disabled={!!working} onPress={() => setTheme(themeOf(selected.doc) ?? 'alpine')}>
              {t.experience.themes}
            </Button>
          )}
          {event.published ? (
            <Button size="sm" icon="globe" variant="secondary" onPress={() => setLanguages(true)}>
              {t.languages.button}
            </Button>
          ) : null}
          {selected?.doc ? (
            <Button size="sm" variant="secondary" onPress={() => setEditingButtons(true)} disabled={!!working}>
              {t.design.editButtons}
            </Button>
          ) : null}
          {shown ? (
            <Button size="sm" variant="secondary" icon="eye" onPress={() => navigate(`/events/${event.id}/preview/${shown}`)}>
              {t.design.openPreview}
            </Button>
          ) : null}
          {shown && shown !== latest ? (
            <Button size="sm" variant="secondary" icon="restore" loading={restore.loading} onPress={() => void back(shown).catch(() => notify(t.common.error))}>
              {t.design.restore}
            </Button>
          ) : null}
          {event.published && shown === live ? (
            <Button size="sm" variant="ghost" onPress={() => void unpublish().catch(() => notify(t.common.error))} loading={goLive.loading}>
              {t.design.offline}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              icon="globe"
              onPress={() => void publish().catch(() => notify(t.common.error))}
              loading={goLive.loading}
              disabled={!shown}
            >
              {event.published ? t.design.update : t.design.goLive}
            </Button>
          )}
        </Stack>
      </Stack>
      {working ? (
        <Text size="sm" tone="muted">
          {fill(t.design.workingOn, { n: working.number })}
        </Text>
      ) : failed ? (
        <Banner tone="danger">{`${t.design.failed} ${t.design.errors[failed.error ?? 'failed'] ?? t.design.errors.failed}`}</Banner>
      ) : null}
      {pointer ? (
        <Stack direction="horizontal" gap="sm" align="center" justify="between">
          <Text size="sm" truncate>
            {fill(t.design.pointing, { text: pointer.text || pointer.focus })}
          </Text>
          <Button size="sm" variant="ghost" icon="x" label={t.design.clearPoint} onPress={stopPointing} />
        </Stack>
      ) : !working ? (
        <Text size="sm" tone="muted">
          {t.design.askAssistant}
        </Text>
      ) : null}
      {theme && shown && (
        <Dialog
          open
          title={t.experience.themes}
          description={t.experience.hint}
          onClose={() => setTheme(null)}
          actions={
            <>
              <Button variant="secondary" onPress={() => setTheme(null)}>
                {t.common.cancel}
              </Button>
              <Button
                variant="primary"
                loading={apply.loading}
                onPress={() => {
                  void apply
                    .run({ event: event.id, version: shown, theme })
                    .then(() => {
                      setChosen(null)
                      setTheme(null)
                    })
                    .catch(() => notify(t.common.error))
                }}
              >
                {t.experience.apply}
              </Button>
            </>
          }
        >
          <ThemePicker selected={theme} onChange={setTheme} />
        </Dialog>
      )}
      {languages && event.published ? <LanguagesDialog event={event} onClose={() => setLanguages(false)} /> : null}
      {editingButtons && selected?.doc ? (
        <ButtonDialog
          key={selected.id}
          event={event}
          version={selected.number}
          doc={selected.doc}
          onClose={() => setEditingButtons(false)}
          onSaved={() => {
            setChosen(null)
            setEditingButtons(false)
          }}
        />
      ) : null}
      {preview ? (
        <Canvas<LandingProps & { device: 'desktop' | 'mobile' }, LandingMessage>
          entry="landing"
          fill
          label={t.design.preview}
          files={files}
          props={{ model: preview.model, mode: 'edit', picked: pointer?.focus ?? null, device }}
          onMessage={onCanvas}
        />
      ) : null}
    </>
  )
}
