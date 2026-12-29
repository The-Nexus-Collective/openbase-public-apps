import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, ColorField, EmojiPicker, EmptyState, Grid, List, ListItem, Section, Select, SegmentedControl, Slider, Stack, Switch, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ALIGNS, ELEMENT_LIMITS, FONTS, LETTERING_COLORS, type Align, type FontId } from '../../shared/catalog'
import { errorText, type ElementRow } from '../data'
import { useDraft } from '../draft'
import { fill, useStrings } from '../i18n'
import { frontFontOptions } from '../options'
import type { Editor } from './card'

function LayerText({ layer, onSave }: { layer: ElementRow; onSave: (text: string) => void }) {
  const t = useStrings()
  const [text, setText] = useDraft(layer.text ?? '', (v) => onSave(v.slice(0, ELEMENT_LIMITS.text)))
  return <TextField label={t.front.text} multiline value={text} onChange={setText} />
}

function LayerEditor({ layer, editor }: { layer: ElementRow; editor: Editor }) {
  const t = useStrings()
  const { update, remove } = useCollection(app, 'elements', { where: { card: editor.card.id }, limit: 50 })
  const arrange = useAction(app, 'arrangeElement')
  const save = (patch: Parameters<typeof update>[1]) => {
    update(layer.id, patch).catch(() => void notify(t.common.error))
  }
  const move = (to: 'forward' | 'backward') => {
    arrange.run({ element: layer.id, move: to }).catch((err: unknown) => void notify(errorText(t, err)))
  }
  const text = layer.kind === 'text'
  return (
    <Section title={text ? t.front.text : layer.kind === 'emoji' ? t.front.emoji : t.front.logo}>
      <Stack gap="md">
        {text ? <LayerText key={layer.id} layer={layer} onSave={(v) => save({ text: v })} /> : null}
        {layer.kind === 'emoji' ? <EmojiPicker label={layer.text ?? '❤️'} variant="secondary" onSelect={(e) => save({ text: e })} /> : null}
        {text ? (
          <Grid columns={2} gap="sm">
            <Select label={t.front.font} value={layer.font ?? 'serif'} options={frontFontOptions()} onChange={(v) => save({ font: v as FontId })} />
            <Switch label={t.front.bold} checked={!!layer.bold} disabled={FONTS[(layer.font ?? 'serif') as FontId].bold === FONTS[(layer.font ?? 'serif') as FontId].weight} onChange={(v) => save({ bold: v })} />
          </Grid>
        ) : null}
        {text ? <ColorField label={t.front.color} value={layer.color ?? '#283d35'} swatches={[...LETTERING_COLORS]} onChange={(v) => save({ color: v })} /> : null}
        <Slider label={t.front.size} min={ELEMENT_LIMITS.minSize} max={ELEMENT_LIMITS.maxSize} step={0.005} value={layer.size ?? 0.07} onChange={(v) => save({ size: v })} />
        {text ? (
          <>
            <Slider label={t.front.width} min={0.1} max={1} step={0.05} value={layer.width ?? 0.8} onChange={(v) => save({ width: v })} />
            <SegmentedControl label={t.front.align} value={layer.align ?? 'center'} options={ALIGNS.map((a) => ({ value: a, label: t.front.aligns[a] ?? a }))} onChange={(v) => save({ align: v as Align })} />
            <Grid columns={2} gap="sm">
              <Switch label={t.front.outline} checked={!!layer.outline} onChange={(v) => save({ outline: v })} />
              <Switch label={t.front.shadow} checked={!!layer.shadow} onChange={(v) => save({ shadow: v })} />
            </Grid>
            <Switch label={t.front.backdrop} checked={!!layer.background} onChange={(v) => save({ background: v ? '#fffaf0' : null })} />
            {layer.background ? <ColorField label={t.front.backdrop} value={layer.background} swatches={['#fffaf0', '#ffffff', '#202020', '#283d35', '#b94f35']} onChange={(v) => save({ background: v })} /> : null}
          </>
        ) : null}
        <Slider label={t.front.opacity} min={0.1} max={1} step={0.05} value={layer.opacity ?? 1} onChange={(v) => save({ opacity: v })} />
        <Stack direction="horizontal" gap="sm" wrap>
          <Button size="sm" variant="secondary" icon="bring-forward" loading={arrange.loading} onPress={() => move('forward')}>{t.front.forward}</Button>
          <Button size="sm" variant="secondary" icon="send-backward" loading={arrange.loading} onPress={() => move('backward')}>{t.front.backward}</Button>
          <Button
            size="sm"
            variant="danger"
            icon="trash"
            onPress={() => {
              editor.select(null)
              remove(layer.id).catch(() => void notify(t.common.error))
            }}
          >
            {t.common.delete}
          </Button>
        </Stack>
      </Stack>
    </Section>
  )
}

/** The lettering of the front: text, emoji and the campaign's logo as layers over the artwork. */
export function FrontPanel({ editor }: { editor: Editor }) {
  const t = useStrings()
  const { card, scene } = editor
  const { insert } = useCollection(app, 'elements', { where: { card: card.id }, limit: 50 })
  const layers = scene.elements
  const full = layers.length >= ELEMENT_LIMITS.layers
  const order = layers.length
  const add = (data: Omit<Parameters<typeof insert>[0], 'card' | 'order'>) => {
    insert({ card: card.id, order, ...data })
      .then((e) => editor.select(e.id))
      .catch(() => void notify(t.common.error))
  }
  const selected = layers.find((l) => l.id === editor.selected)
  const logo = scene.campaign?.logo ?? null
  return (
    <Stack gap="lg">
      <Section title={t.front.layers} description={t.front.layersHint}>
        <Stack gap="md">
          <Stack direction="horizontal" gap="sm" wrap>
            <Button variant="primary" icon="type" disabled={full} onPress={() => add({ kind: 'text', text: t.front.newText, font: 'serif', color: '#283d35', size: 0.08, x: 0.5, y: 0.2, width: 0.8, align: 'center', opacity: 1 })}>{t.front.addText}</Button>
            {full ? null : <EmojiPicker label={t.front.addEmoji} icon="smile" variant="secondary" onSelect={(e) => add({ kind: 'emoji', text: e, size: 0.09, x: 0.8, y: 0.8, opacity: 1 })} />}
            {card.campaign ? <Button variant="secondary" icon="image" disabled={full || !logo} onPress={() => add({ kind: 'logo', size: 0.04, x: 0.5, y: 0.9, opacity: 1 })}>{t.front.addLogo}</Button> : null}
          </Stack>
          {card.campaign && !logo ? <Text size="sm" tone="muted">{t.front.logoMissing}</Text> : null}
          {full ? <Text size="sm" tone="muted">{fill(t.front.limit, { n: ELEMENT_LIMITS.layers })}</Text> : null}
          {layers.length ? (
            <List>
              {[...layers].reverse().map((l) => (
                <ListItem
                  key={l.id}
                  title={l.kind === 'logo' ? t.front.logo : l.text?.trim() || (l.kind === 'emoji' ? t.front.emoji : t.front.text)}
                  subtitle={l.kind === 'text' ? FONTS[(l.font ?? 'serif') as FontId].label : l.kind === 'emoji' ? t.front.emoji : undefined}
                  icon={l.kind === 'text' ? 'type' : l.kind === 'emoji' ? 'smile' : 'image'}
                  selected={l.id === editor.selected}
                  onPress={() => editor.select(l.id)}
                />
              ))}
            </List>
          ) : (
            <EmptyState icon="type" title={t.front.empty} />
          )}
        </Stack>
      </Section>
      {selected ? <LayerEditor key={selected.id} layer={selected} editor={editor} /> : layers.length ? <Text tone="muted">{t.front.select}</Text> : null}
    </Stack>
  )
}
