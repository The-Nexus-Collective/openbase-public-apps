import { useMemo, useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, ColorField, Grid, Section, Select, SegmentedControl, Slider, Stack, Switch, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ALIGNS, BACK_LAYOUTS, BACK_PLACEMENTS, BACK_SIZES, BUILTIN_FIELDS, INKS, LIMITS, PAPER_COLORS, type Align, type BackFont, type BackLayout, type BackPlacement, type BackSize, type Ink } from '../../shared/catalog'
import { CAMPAIGNS_QUERY, errorText, type CardRow } from '../data'
import { useDraft } from '../draft'
import { useLang, useStrings } from '../i18n'
import { backFontOptions, LANGUAGE_OPTIONS } from '../options'
import type { Editor } from './card'

function Message({ editor }: { editor: Editor }) {
  const t = useStrings()
  const { card, save, scene } = editor
  const { update: updateCampaign } = useCollection(app, 'campaigns', CAMPAIGNS_QUERY)
  const { items: sends } = useCollection(app, 'sends', { where: { card: card.id }, limit: 1000 })
  const suggest = useAction<{ message: string }>(app, 'suggestMessage')
  const campaign = scene.campaign
  const released = !!campaign && campaign.status !== 'draft'
  const [message, setMessage] = useDraft(campaign ? (campaign.template ?? '') : (card.backMessage ?? ''), (v) => {
    if (campaign) updateCampaign(campaign.id, { template: v }).catch((err: unknown) => void notify(errorText(t, err)))
    else save({ backMessage: v })
  })
  const [signature, setSignature] = useDraft(card.signature ?? '', (v) => save({ signature: v }))
  const [wish, setWish] = useState('')
  const fields = useMemo(() => {
    const keys = new Set<string>(BUILTIN_FIELDS.filter((k) => k !== 'EMAIL'))
    for (const s of sends) for (const k of Object.keys(s.values ?? {})) if (k !== 'LANGUAGE') keys.add(k)
    return [...keys]
  }, [sends])
  return (
    <Stack gap="md">
      <TextField
        label={campaign ? t.back.template : t.back.message}
        description={campaign ? t.back.templateHint : undefined}
        placeholder={t.back.messagePlaceholder}
        multiline
        disabled={released}
        value={message}
        onChange={(v) => setMessage(v.slice(0, LIMITS.backMessage))}
      />
      {campaign && !released ? (
        <Stack direction="horizontal" gap="xs" wrap align="center">
          <Text size="sm" tone="muted">
            {t.back.insert}
          </Text>
          {fields.map((k) => (
            <Button key={k} size="sm" variant="secondary" onPress={() => setMessage(`${message}${message && !message.endsWith(' ') && !message.endsWith('\n') ? ' ' : ''}{${k}}`)}>{`{${k}}`}</Button>
          ))}
        </Stack>
      ) : null}
      {released ? null : (
        <Stack gap="sm">
          <TextField label={t.back.wish} value={wish} onChange={setWish} />
          <Button
            variant="secondary"
            icon="sparkles"
            loading={suggest.loading}
            onPress={() =>
              void suggest
                .run({ card: card.id, ...(wish.trim() ? { wish: wish.trim() } : {}) })
                .then((r) => setMessage(r.message))
                .catch((err: unknown) => void notify(errorText(t, err)))
            }
          >
            {message.trim() ? t.back.suggestAgain : t.back.suggest}
          </Button>
        </Stack>
      )}
      <TextField label={t.back.signature} placeholder={t.back.signaturePlaceholder} value={signature} onChange={setSignature} />
    </Stack>
  )
}

/** The back: the message in a hand, ink and size, on the paper and layout chosen. */
export function BackPanel({ editor }: { editor: Editor }) {
  const t = useStrings()
  const lang = useLang()
  const { card, save, scene } = editor
  const handwriting = card.backFont === 'handwriting' || card.backFont === 'dancing_script' || !card.backFont
  return (
    <Stack gap="lg">
      <Switch label={t.back.enabled} description={t.back.enabledHint} checked={!!card.backEnabled} onChange={(v) => save({ backEnabled: v })} />
      {card.backEnabled ? (
        <>
          <Message editor={editor} />
          <Section title={t.back.layout}>
            <Stack gap="md">
              <SegmentedControl value={card.backLayout ?? 'clean'} options={BACK_LAYOUTS.map((l) => ({ value: l, label: t.back.layouts[l] ?? l }))} onChange={(v) => save({ backLayout: v as BackLayout })} />
              {card.backLayout === 'postcard' ? <Text size="sm" tone="muted">{t.back.postcardHint}</Text> : null}
              <Grid columns={2} phoneColumns={1} gap="sm">
                <Select label={t.back.font} value={card.backFont ?? 'handwriting'} options={backFontOptions()} onChange={(v) => save({ backFont: v as BackFont })} />
                <SegmentedControl label={t.back.ink} value={card.backInk ?? 'blue'} options={INKS.map((i) => ({ value: i, label: t.back.inks[i] ?? i }))} onChange={(v) => save({ backInk: v as Ink })} />
              </Grid>
              <SegmentedControl label={t.back.size} value={card.backSize ?? 'medium'} options={BACK_SIZES.map((s) => ({ value: s, label: t.back.sizes[s] ?? s }))} onChange={(v) => save({ backSize: v as BackSize })} />
              <Grid columns={2} phoneColumns={1} gap="sm">
                <SegmentedControl label={t.back.placement} value={card.backPlacement ?? 'top'} options={BACK_PLACEMENTS.map((p) => ({ value: p, label: t.back.placements[p] ?? p }))} onChange={(v) => save({ backPlacement: v as BackPlacement })} />
                <SegmentedControl label={t.back.align} value={card.backAlign ?? 'left'} options={ALIGNS.map((a) => ({ value: a, label: t.front.aligns[a] ?? a }))} onChange={(v) => save({ backAlign: v as Align })} />
              </Grid>
              <Slider label={t.back.spacing} min={0.75} max={1.5} step={0.05} value={card.backSpacing ?? 1} onChange={(v) => save({ backSpacing: v })} />
              {handwriting ? <Switch label={t.back.varied} description={t.back.variedHint} checked={!!card.backVaried} onChange={(v) => save({ backVaried: v })} /> : null}
              <ColorField label={t.back.paper} value={card.backPaper ?? '#fffdf6'} swatches={[...PAPER_COLORS]} onChange={(v) => save({ backPaper: v })} />
              {scene.campaign ? <Switch label={t.back.logo} checked={!!card.backLogo} disabled={!scene.campaign.logo} onChange={(v) => save({ backLogo: v })} /> : null}
            </Stack>
          </Section>
        </>
      ) : null}
      <Select label={t.back.language} value={card.language ?? lang} options={LANGUAGE_OPTIONS} onChange={(v) => save({ language: v as CardRow['language'] })} />
    </Stack>
  )
}
