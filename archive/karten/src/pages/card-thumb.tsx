import { Badge, Card, Icon, Image, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import { FORMATS } from '../../shared/catalog'
import type { ArtworkRow, CardRow } from '../data'
import { useLang, useStrings } from '../i18n'

/** A card in a grid: its artwork, name, for whom and the format, and whether it is shared. */
export function CardThumb({ card, art, who, shared, campaign }: { card: CardRow; art: ArtworkRow | undefined; who: string | null; shared: boolean; campaign: string | null }) {
  const t = useStrings()
  const lang = useLang()
  const navigate = useNavigate()
  const f = FORMATS[card.format]
  const aspect = f.widthMm > f.heightMm ? 'video' : f.widthMm === f.heightMm ? 'square' : 'portrait'
  return (
    <Card padding="sm" onPress={() => navigate(`/cards/${card.id}`)} label={card.title ?? t.titles.card}>
      <Stack gap="sm">
        {art?.image ? (
          <Image file={art.image} alt={card.title ?? ''} aspect={aspect} rounded />
        ) : (
          <Stack align="center" justify="center" gap="xs">
            <Icon name={card.kind === 'photo' ? 'image' : 'sparkles'} tone="muted" size="xl" />
            <Text size="xs" tone="muted">
              {card.kind === 'photo' ? t.create.photo : t.library.noArtwork}
            </Text>
          </Stack>
        )}
        <Stack gap="xs">
          <Text weight="medium" truncate>
            {card.title ?? t.titles.card}
          </Text>
          <Stack direction="horizontal" gap="xs" align="center" wrap>
            <Text size="xs" tone="muted" truncate>
              {[campaign ?? who, f.label[lang]].filter(Boolean).join(' · ')}
            </Text>
            {campaign ? <Badge tone="warning">{t.library.campaign}</Badge> : null}
            {shared ? <Badge tone="info">{t.library.shared}</Badge> : null}
          </Stack>
        </Stack>
      </Stack>
    </Card>
  )
}
