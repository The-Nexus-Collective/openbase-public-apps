import { useMemo, useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, EmptyState, Grid, Page, SegmentedControl, Stack, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CAMPAIGNS_QUERY, CARDS_QUERY, PEOPLE_QUERY, useArtworks } from '../data'
import { fill, useStrings } from '../i18n'
import { CardThumb } from './card-thumb'

export type Upcoming = {
  items: { id: string; title: string; kind: string; on: string; inDays: number; years: number | null; recipient: { id: string; name: string | null } | null; cards: { id: string; title: string | null }[] }[]
}

export function useWhen() {
  const t = useStrings()
  return (inDays: number) => (inDays === 0 ? t.library.today : inDays === 1 ? t.library.tomorrow : fill(t.library.inDays, { n: inDays }))
}

/** Every card in one place, live: active links stay marked, campaigns stay apart from personal cards. */
export function useCardLists() {
  const { items: cards, loading } = useCollection(app, 'cards', CARDS_QUERY)
  const { items: people } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const { items: publications } = useCollection(app, 'publications', { where: { active: true }, limit: 1000 })
  const { items: campaigns } = useCollection(app, 'campaigns', CAMPAIGNS_QUERY)
  const artworks = useArtworks()
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people])
  const campaignNames = useMemo(() => new Map(campaigns.map((c) => [c.id, c.name])), [campaigns])
  const shared = useMemo(() => new Set(publications.map((p) => p.card)), [publications])
  return { cards, loading, artworks, names, campaignNames, shared, campaigns, publications }
}

const FILTERS = ['all', 'illustration', 'photo', 'shared', 'drafts'] as const
type Filter = (typeof FILTERS)[number]

export function LibraryPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const { cards, loading, artworks, names, campaignNames, shared } = useCardLists()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return cards.filter((c) => {
      if (filter === 'illustration' || filter === 'photo') {
        if (c.kind !== filter) return false
      } else if (filter === 'shared' && !shared.has(c.id)) return false
      else if (filter === 'drafts' && c.artwork) return false
      if (!q) return true
      const who = (c.recipient ? names.get(c.recipient) : null) ?? (c.campaign ? campaignNames.get(c.campaign) : null) ?? ''
      return `${c.title ?? ''} ${who} ${c.description ?? ''}`.toLowerCase().includes(q)
    })
  }, [cards, filter, query, shared, names, campaignNames])

  return (
    <Page title={t.titles.cards} icon="gift" width="wide" actions={<Button variant="primary" icon="plus" onPress={() => navigate('/new')}>{t.library.newCard}</Button>}>
      {!loading && !cards.length ? (
        <Stack gap="md" align="center">
          <EmptyState icon="gift" title={t.library.empty} description={t.library.emptyText} />
          <Button variant="primary" icon="plus" onPress={() => navigate('/new')}>{t.library.newCard}</Button>
        </Stack>
      ) : (
        <Stack gap="md">
          <Stack direction="horizontal" gap="sm" align="end" wrap>
            <SegmentedControl value={filter} options={FILTERS.map((f) => ({ value: f, label: t.library.filter[f] ?? f }))} onChange={(v) => setFilter(v as Filter)} />
            <Stack grow>
              <TextField placeholder={t.common.search} value={query} onChange={setQuery} />
            </Stack>
          </Stack>
          {shown.length ? (
            <Grid columns={4} phoneColumns={2}>
              {shown.map((c) => (
                <CardThumb
                  key={c.id}
                  card={c}
                  art={c.artwork ? artworks.get(c.artwork) : undefined}
                  who={c.recipient ? (names.get(c.recipient) ?? null) : null}
                  campaign={c.campaign ? (campaignNames.get(c.campaign) ?? null) : null}
                  shared={shared.has(c.id)}
                />
              ))}
            </Grid>
          ) : (
            <EmptyState icon="search" title={t.library.noMatch} />
          )}
        </Stack>
      )}
    </Page>
  )
}
