import { useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Canvas,
  Card,
  Checkbox,
  ColorField,
  Disclosure,
  FileField,
  Grid,
  Image,
  Section,
  Select,
  SegmentedControl,
  Slider,
  Stack,
  Tabs,
  Text,
  TextField,
  UploadButton,
  notify,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import {
  AREA_LIMITS,
  EDGE_IDS,
  FORMATS,
  FRAME_SHAPES,
  INSPIRATION_LIMITS,
  INSPIRATION_ROLES,
  LIMITS,
  LOOK_CHIPS,
  PAPER_COLORS,
  PHOTO_BACKGROUNDS,
  PHOTO_LIMITS,
  PHOTO_LAYOUTS,
  type EdgeId,
  type FormatId,
  type FrameShape,
  type InspirationRole,
  type PhotoBackground,
  type PhotoLayoutId,
} from '../../shared/catalog'
import type { GalleryMessage, GalleryProps } from '../canvas/gallery'
import { errorText, PEOPLE_QUERY, type CardRow } from '../data'
import { useDraft } from '../draft'
import { fill, useLang, useStrings } from '../i18n'
import { compositionItems, formatItems, layoutItems, styleItems, toneOptions } from '../options'
import type { Editor } from './card'

export type DesignTab = 'idea' | 'look' | 'area' | 'versions'

function Gallery({ kind, items, value, onPick, height, landscape, label, columns }: { kind: GalleryProps['kind']; items: GalleryProps['items']; value: string | null; onPick: (id: string) => void; height: number; landscape?: boolean; label: string; columns?: number }) {
  return (
    <Canvas<GalleryProps, GalleryMessage>
      entry="gallery"
      bare
      height={height}
      label={label}
      props={{ kind, items, value, ...(landscape !== undefined ? { landscape } : {}), ...(columns ? { columns } : {}) }}
      onMessage={(m) => onPick(m.id)}
    />
  )
}

function useRun() {
  const t = useStrings()
  return async (action: { run: (input: Record<string, unknown>) => Promise<unknown> }, input: Record<string, unknown>) => {
    try {
      await action.run(input)
      return true
    } catch (err) {
      void notify(errorText(t, err))
      return false
    }
  }
}

function References({ card }: { card: CardRow }) {
  const t = useStrings()
  const { items, insert, update, remove } = useCollection(app, 'references', { where: { card: card.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 10 })
  const full = items.length >= INSPIRATION_LIMITS.count
  return (
    <Section
      title={t.design.references}
      description={t.design.referencesHint}
      actions={
        full ? null : (
          <UploadButton
            label={t.design.addReference}
            icon="image-plus"
            variant="secondary"
            size="sm"
            collection="references"
            field="image"
            accept={['image/jpeg', 'image/png', 'image/webp']}
            onUpload={([file]) => {
              if (file) insert({ card: card.id, image: file, role: 'person' }).catch(() => void notify(t.common.error))
            }}
          />
        )
      }
    >
      {items.length ? (
        <Grid columns={2} phoneColumns={1} gap="sm">
          {items.map((r) => (
            <Card key={r.id} padding="sm">
              <Stack gap="sm">
                <Image file={r.image} alt={t.design.roles[r.role] ?? r.role} aspect="video" rounded />
                <Select label={t.design.role} value={r.role} options={INSPIRATION_ROLES.map((role) => ({ value: role, label: t.design.roles[role] ?? role }))} onChange={(v) => void update(r.id, { role: v as InspirationRole })} />
                <ReferenceNote id={r.id} value={r.note ?? ''} onSave={(note) => void update(r.id, { note })} />
                <Button size="sm" variant="ghost" icon="trash" onPress={() => void remove(r.id)}>{t.common.remove}</Button>
              </Stack>
            </Card>
          ))}
        </Grid>
      ) : null}
    </Section>
  )
}

function ReferenceNote({ value, onSave }: { id: string; value: string; onSave: (v: string) => void }) {
  const t = useStrings()
  const [note, setNote] = useDraft(value, (v) => onSave(v.slice(0, INSPIRATION_LIMITS.note)))
  return <TextField label={t.design.note} placeholder={t.design.notePlaceholder} value={note} onChange={setNote} />
}

function Versions({ editor }: { editor: Editor }) {
  const t = useStrings()
  const run = useRun()
  const choose = useAction(app, 'chooseArtwork')
  const { card, scene } = editor
  const f = FORMATS[card.format]
  const ready = scene.versions.filter((v) => v.status === 'ready' && v.image)
  if (!ready.length) return <Text tone="muted">{t.design.noVersions}</Text>
  return (
    <Grid columns={3} phoneColumns={2} gap="sm">
      {[...ready].reverse().map((v) => (
        <Card key={v.id} padding="none" selected={v.id === card.artwork} label={fill(t.design.version, { n: v.number })} onPress={() => void run(choose, { card: card.id, version: v.number })}>
          <Stack gap="xs">
            <Image file={v.image!} alt={v.instruction ?? fill(t.design.version, { n: v.number })} aspect={f.widthMm > f.heightMm ? 'video' : f.widthMm === f.heightMm ? 'square' : 'portrait'} />
            <Stack direction="horizontal" gap="xs" align="center" justify="between">
              <Text size="xs" weight="medium">
                {fill(t.design.version, { n: v.number })}
              </Text>
              {v.id === card.artwork ? <Badge tone="success">{t.design.onCard}</Badge> : <Badge>{t.design.sources[v.source] ?? ''}</Badge>}
            </Stack>
          </Stack>
        </Card>
      ))}
    </Grid>
  )
}

function Change({ editor, tab, setTab, description }: { editor: Editor; tab: DesignTab; setTab: (t: DesignTab) => void; description: string }) {
  const t = useStrings()
  const lang = useLang()
  const run = useRun()
  const generate = useAction(app, 'generateArtwork')
  const revise = useAction(app, 'reviseArtwork')
  const [look, setLook] = useState('')
  const [area, setArea] = useState('')
  const { card, scene } = editor
  const busy = !!scene.working || !!scene.composing || editor.busy !== null
  return (
    <Section title={t.design.change}>
      <Stack gap="md">
        <Tabs value={tab} tabs={(['idea', 'look', 'area', 'versions'] as const).map((v) => ({ value: v, label: t.design.tabs[v] ?? v, ...(v === 'versions' ? { count: scene.versions.filter((x) => x.status === 'ready').length } : {}) }))} onChange={(v) => setTab(v as DesignTab)} />
        {tab === 'idea' ? (
          <Stack gap="sm">
            <Text tone="muted" size="sm">
              {t.design.newIdeaHint}
            </Text>
            <Button variant="secondary" icon="sparkles" disabled={busy || description.trim().length < 3} loading={generate.loading} onPress={() => void run(generate, { card: card.id, description })}>{t.design.paintAgain}</Button>
          </Stack>
        ) : tab === 'look' ? (
          <Stack gap="sm">
            <Text tone="muted" size="sm">
              {t.design.lookHint}
            </Text>
            <Stack direction="horizontal" gap="xs" wrap>
              {Object.entries(LOOK_CHIPS).map(([id, label]) => (
                <Button key={id} size="sm" variant="secondary" onPress={() => setLook((v) => (v.trim() ? `${v.trim()}, ${label[lang]}` : label[lang]))}>{label[lang]}</Button>
              ))}
            </Stack>
            <TextField placeholder={t.design.lookPlaceholder} multiline value={look} onChange={setLook} />
            <Button
              variant="primary"
              icon="wand"
              disabled={busy || !look.trim() || look.length > LIMITS.instruction}
              loading={revise.loading}
              onPress={() => void run(revise, { card: card.id, instruction: look }).then((ok) => ok && setLook(''))}
            >
              {t.design.lookButton}
            </Button>
          </Stack>
        ) : tab === 'area' ? (
          card.kind !== 'illustration' ? (
            <Text tone="muted">{t.design.areaOnlyIllustration}</Text>
          ) : (
            <Stack gap="sm">
              <Text tone="muted" size="sm">
                {t.design.areaHint}
              </Text>
              <Slider label={t.design.brush} min={AREA_LIMITS.minBrush} max={AREA_LIMITS.maxBrush} step={0.005} value={editor.area.brush} onChange={editor.area.setBrush} />
              <Stack direction="horizontal" gap="sm">
                <Button size="sm" variant="secondary" icon="undo" disabled={!editor.area.strokes} onPress={editor.area.undo}>{t.design.undo}</Button>
                <Button size="sm" variant="ghost" icon="eraser" disabled={!editor.area.strokes} onPress={editor.area.clear}>{t.design.clear}</Button>
              </Stack>
              <TextField placeholder={t.design.areaPlaceholder} multiline value={area} onChange={setArea} />
              {!editor.area.strokes ? <Text size="sm" tone="muted">{t.design.areaEmpty}</Text> : null}
              <Button
                variant="primary"
                icon="brush"
                disabled={busy || !editor.area.strokes || area.trim().length < 3 || area.length > LIMITS.instruction}
                loading={editor.busy === 'mask' || editor.busy === 'guide'}
                onPress={() => {
                  editor.area.repaint(area.trim())
                  setArea('')
                }}
              >
                {t.design.areaButton}
              </Button>
            </Stack>
          )
        ) : (
          <Versions editor={editor} />
        )}
      </Stack>
    </Section>
  )
}

function Status({ editor }: { editor: Editor }) {
  const t = useStrings()
  const { scene } = editor
  if (scene.working || scene.composing) return <Banner tone="info" title={scene.composing ? t.design.setting : t.design.working} />
  if (scene.failed) return <Banner tone="warning" title={fill(t.design.failed, { reason: scene.failed.error ?? '' })} />
  return null
}

function FormatChoice({ editor }: { editor: Editor }) {
  const t = useStrings()
  const lang = useLang()
  const { card, save } = editor
  return (
    <Disclosure title={t.design.format} description={`${FORMATS[card.format].label[lang]} · ${t.edges[card.edges ?? 'sm'] ?? ''}`}>
      <Stack gap="md">
        <Gallery kind="format" label={t.create.format} items={formatItems(lang)} value={card.format} height={300} onPick={(id) => save({ format: id as FormatId })} />
        <Gallery kind="edges" label={t.create.edges} items={EDGE_IDS.map((id) => ({ id, label: t.edges[id] ?? id }))} value={card.edges ?? 'sm'} height={170} columns={3} onPick={(id) => save({ edges: id as EdgeId })} />
        <Slider label={t.design.paperBorder} min={0} max={10} step={0.5} unit="mm" value={card.paperBorder ?? 0} onChange={(v) => save({ paperBorder: v })} />
        {card.paperBorder ? <ColorField label={t.design.paperColor} value={card.paperColor ?? '#fffdf6'} swatches={[...PAPER_COLORS]} onChange={(v) => save({ paperColor: v })} /> : null}
      </Stack>
    </Disclosure>
  )
}

function Looks({ editor }: { editor: Editor }) {
  const t = useStrings()
  const lang = useLang()
  const { card, save } = editor
  const landscape = FORMATS[card.format].widthMm > FORMATS[card.format].heightMm
  return (
    <>
      <Section title={t.design.style}>
        <Gallery kind="style" label={t.design.style} items={styleItems(lang)} value={card.style} height={470} onPick={(id) => save({ style: id as CardRow['style'] })} />
      </Section>
      <Grid columns={2} phoneColumns={1} gap="md">
        <Select label={t.design.tone} value={card.tone} options={toneOptions(lang)} onChange={(v) => save({ tone: v as CardRow['tone'] })} />
      </Grid>
      {card.kind === 'illustration' ? (
        <Section title={t.design.composition}>
          <Gallery kind="composition" label={t.design.composition} items={compositionItems(lang)} value={card.composition} height={200} landscape={landscape} columns={3} onPick={(id) => save({ composition: id as CardRow['composition'] })} />
        </Section>
      ) : null}
    </>
  )
}

function IllustrationDesign({ editor, tab, setTab }: { editor: Editor; tab: DesignTab; setTab: (t: DesignTab) => void }) {
  const t = useStrings()
  const run = useRun()
  const generate = useAction(app, 'generateArtwork')
  const { card, scene, save } = editor
  const { items: people } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const [description, setDescription] = useDraft(card.description ?? '', (v) => save({ description: v }))
  const recipient = card.recipient ? people.find((p) => p.id === card.recipient) : undefined
  const busy = !!scene.working || !!scene.composing
  return (
    <Stack gap="lg">
      <TextField label={t.design.idea} description={t.design.ideaHint} placeholder={t.design.ideaPlaceholder} multiline value={description} onChange={setDescription} />
      {card.campaign ? null : (
        <Grid columns={2} phoneColumns={1} gap="sm">
          <Select
            label={t.design.recipient}
            value={card.recipient ?? '-'}
            searchable
            options={[{ value: '-', label: t.create.noRecipient }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
            onChange={(v) => save({ recipient: v === '-' ? null : v })}
          />
          {recipient?.interests ? <Checkbox label={t.design.interests} checked={!!card.useInterests} onChange={(v) => save({ useInterests: v })} /> : null}
        </Grid>
      )}
      <References card={card} />
      <Looks editor={editor} />
      <FormatChoice editor={editor} />
      <Status editor={editor} />
      {scene.shown ? (
        <Change editor={editor} tab={tab} setTab={setTab} description={description} />
      ) : (
        <Button variant="primary" icon="sparkles" disabled={busy || description.trim().length < 3} loading={generate.loading} onPress={() => void run(generate, { card: card.id, description })}>{t.design.paint}</Button>
      )}
    </Stack>
  )
}

function PhotoSlot({ editor, index }: { editor: Editor; index: number }) {
  const t = useStrings()
  const { card, scene } = editor
  const { insert, update, remove } = useCollection(app, 'photos', { where: { card: card.id }, limit: 20 })
  const photo = scene.photos.find((p) => p.slot === index)
  const onChange = (file: FileRef | null) => {
    if (!file) {
      if (photo) remove(photo.id).catch(() => void notify(t.common.error))
    } else if (photo) update(photo.id, { image: file, zoom: 1, offsetX: 0, offsetY: 0 }).catch(() => void notify(t.common.error))
    else insert({ card: card.id, slot: index, image: file }).catch(() => void notify(t.common.error))
  }
  return (
    <Card padding="sm" selected={editor.slot === index} label={fill(t.design.frame, { n: index + 1 })} onPress={() => editor.setSlot(index)}>
      <Stack gap="sm">
        <FileField label={fill(t.design.frame, { n: index + 1 })} collection="photos" field="image" accept={['image/jpeg', 'image/png', 'image/webp', 'image/heic']} value={photo?.image ?? null} onChange={onChange} />
        {photo ? <Slider label={t.design.zoom} min={PHOTO_LIMITS.minZoom} max={PHOTO_LIMITS.maxZoom} step={0.05} value={photo.zoom ?? 1} onChange={(v) => void update(photo.id, { zoom: v })} /> : null}
      </Stack>
    </Card>
  )
}

function PhotoDesign({ editor, tab, setTab }: { editor: Editor; tab: DesignTab; setTab: (t: DesignTab) => void }) {
  const t = useStrings()
  const lang = useLang()
  const { card, scene, save } = editor
  const layout = card.photoLayout ?? 'single'
  const frames = PHOTO_LAYOUTS[layout].frames.length
  const landscape = FORMATS[card.format].widthMm > FORMATS[card.format].heightMm
  const background = card.photoBackground ?? 'paper'
  const busy = !!scene.working || editor.busy !== null
  return (
    <Stack gap="lg">
      <Section title={t.design.layout}>
        <Gallery kind="layout" label={t.design.layout} items={layoutItems(lang)} value={layout} height={420} landscape={landscape} onPick={(id) => save({ photoLayout: id as PhotoLayoutId })} />
      </Section>
      <Section title={t.design.photos} description={t.design.photosHint}>
        <Grid columns={2} phoneColumns={1} gap="sm">
          {Array.from({ length: frames }, (_, i) => (
            <PhotoSlot key={i} editor={editor} index={i} />
          ))}
        </Grid>
      </Section>
      <Grid columns={2} phoneColumns={1} gap="md">
        <SegmentedControl label={t.design.frameShape} value={card.frameShape ?? 'rect'} options={FRAME_SHAPES.map((s) => ({ value: s, label: t.design.shapes[s] ?? s }))} onChange={(v) => save({ frameShape: v as FrameShape })} />
        <Slider label={t.design.frameBorder} min={0} max={6} step={0.5} unit="mm" value={card.frameBorder ?? 0} onChange={(v) => save({ frameBorder: v })} />
      </Grid>
      <SegmentedControl label={t.design.background} value={background} options={PHOTO_BACKGROUNDS.map((b) => ({ value: b, label: t.design.backgrounds[b] ?? b }))} onChange={(v) => save({ photoBackground: v as PhotoBackground })} />
      {background === 'paper' ? (
        <ColorField label={t.design.paperColor} value={card.paperColor ?? '#fffdf6'} swatches={[...PAPER_COLORS]} onChange={(v) => save({ paperColor: v })} />
      ) : (
        <>
          <Text tone="muted" size="sm">
            {t.design.surroundingsHint}
          </Text>
          <Looks editor={editor} />
          <Status editor={editor} />
          <Button variant="primary" icon="sparkles" disabled={busy} loading={editor.busy === 'surroundings'} onPress={editor.paintSurroundings}>{scene.shown ? t.design.surroundingsAgain : t.design.surroundings}</Button>
          {scene.versions.some((v) => v.status === 'ready') ? (
            <Section title={t.design.versions}>
              <Versions editor={editor} />
            </Section>
          ) : null}
        </>
      )}
      <FormatChoice editor={editor} />
      {tab === 'area' ? <Button variant="ghost" onPress={() => setTab('idea')}>{t.common.back}</Button> : null}
    </Stack>
  )
}

export function DesignPanel({ editor, tab, setTab }: { editor: Editor; tab: DesignTab; setTab: (t: DesignTab) => void }) {
  return editor.card.kind === 'photo' ? <PhotoDesign editor={editor} tab={tab} setTab={setTab} /> : <IllustrationDesign editor={editor} tab={tab} setTab={setTab} />
}
