import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Canvas, Card, Grid, Icon, Page, Section, Select, Stack, Text, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { EDGE_IDS, FORMATS, type CardKind, type EdgeId, type FormatId } from '../../shared/catalog'
import type { GalleryMessage, GalleryProps } from '../canvas/gallery'
import { errorText, OCCASIONS_QUERY, PEOPLE_QUERY } from '../data'
import { useLang, useStrings } from '../i18n'
import { formatItems } from '../options'

const NOBODY = '-'

/** A new card: how its front comes about, its format and corners, and whom it is for. */
export function NewCardPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const lang = useLang()
  const navigate = useNavigate()
  const createCard = useAction<{ id: string }>(app, 'createCard')
  const { items: people } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const { items: occasions } = useCollection(app, 'occasions', OCCASIONS_QUERY)
  const [kind, setKind] = useState<CardKind>('illustration')
  const [format, setFormat] = useState<FormatId>('a6_portrait')
  const [edges, setEdges] = useState<EdgeId>('sm')
  const [occasion, setOccasion] = useState<string>(params.occasion ?? NOBODY)
  const [person, setPerson] = useState<string>(params.recipient ?? NOBODY)
  const chosen = occasion !== NOBODY ? occasions.find((o) => o.id === occasion) : undefined
  const forWhom = chosen?.recipient ?? (person !== NOBODY ? person : null)

  const create = async () => {
    try {
      const card = await createCard.run({ kind, format, edges, ...(forWhom ? { recipient: forWhom } : {}), ...(chosen ? { occasion: chosen.id } : {}), language: lang })
      navigate(`/cards/${card.id}`)
    } catch (err) {
      void notify(errorText(t, err))
    }
  }

  const kinds: { id: CardKind; icon: string; title: string; hint: string }[] = [
    { id: 'illustration', icon: 'sparkles', title: t.create.illustration, hint: t.create.illustrationHint },
    { id: 'photo', icon: 'image', title: t.create.photo, hint: t.create.photoHint },
  ]

  return (
    <Page title={t.create.title} icon="gift" width="wide" actions={<Button variant="primary" icon="arrow-right" label={t.create.start} loading={createCard.loading} onPress={() => void create()} />}>
      <Stack gap="lg">
        <Section title={t.create.kind}>
          <Grid columns={2} phoneColumns={1} gap="md">
            {kinds.map((k) => (
              <Card key={k.id} padding="lg" selected={kind === k.id} label={k.title} onPress={() => setKind(k.id)}>
                <Stack direction="horizontal" gap="md" align="center">
                  <Icon name={k.icon} size="xl" tone={kind === k.id ? 'primary' : 'muted'} />
                  <Stack gap="xs">
                    <Text weight="semibold" size="lg">
                      {k.title}
                    </Text>
                    <Text tone="muted" size="sm">
                      {k.hint}
                    </Text>
                  </Stack>
                </Stack>
              </Card>
            ))}
          </Grid>
        </Section>
        <Section title={t.create.format} description={`${FORMATS[format].label[lang]} · ${FORMATS[format].widthMm} × ${FORMATS[format].heightMm} mm`}>
          <Canvas<GalleryProps, GalleryMessage> entry="gallery" bare height={300} label={t.create.format} props={{ kind: 'format', items: formatItems(lang), value: format }} onMessage={(m) => setFormat(m.id as FormatId)} />
        </Section>
        <Section title={t.create.edges}>
          <Canvas<GalleryProps, GalleryMessage>
            entry="gallery"
            bare
            height={170}
            label={t.create.edges}
            props={{ kind: 'edges', items: EDGE_IDS.map((id) => ({ id, label: t.edges[id] ?? id })), value: edges, columns: 3 }}
            onMessage={(m) => setEdges(m.id as EdgeId)}
          />
        </Section>
        <Grid columns={2} phoneColumns={1} gap="md">
          <Select
            label={t.create.occasion}
            value={occasion}
            searchable
            options={[{ value: NOBODY, label: t.create.noOccasion }, ...occasions.map((o) => ({ value: o.id, label: o.title }))]}
            onChange={setOccasion}
          />
          {chosen ? null : (
            <Select
              label={t.create.recipient}
              value={person}
              searchable
              options={[{ value: NOBODY, label: t.create.noRecipient }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
              onChange={setPerson}
            />
          )}
        </Grid>
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="arrow-right" label={t.create.start} loading={createCard.loading} onPress={() => void create()} />
        </Stack>
      </Stack>
    </Page>
  )
}
