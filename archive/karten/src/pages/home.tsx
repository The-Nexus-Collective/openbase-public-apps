import { useMemo } from 'react'
import { useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Card, EmptyState, Grid, List, ListItem, Page, Section, Stack, Stat, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, useStrings } from '../i18n'
import { CardThumb } from './card-thumb'
import { useCardLists, useWhen, type Upcoming } from './library'

/** The start: what is coming up, what was edited last, which links are open and which campaigns run. */
export function HomePage() {
  const t = useStrings()
  const navigate = useNavigate()
  const when = useWhen()
  const me = useMe(app)
  const { cards, loading, artworks, names, shared, campaigns, publications } = useCardLists()
  const { items: sends } = useCollection(app, 'sends', { limit: 5000 })
  const { data: upcoming } = useReadAction<Upcoming>(app, 'upcomingOccasions', { days: 30 }, { collections: ['occasions', 'cards', 'recipients'] })
  const canCampaign = !!me.access?.roles.includes('campaigns')
  const personal = cards.filter((c) => !c.campaign)
  const recent = personal.slice(0, 4)
  const running = campaigns.filter((c) => c.status === 'released' || c.status === 'sending' || c.status === 'paused')
  const linkCount = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of sends) counts.set(s.card, (counts.get(s.card) ?? 0) + 1)
    return counts
  }, [sends])
  const sharedCards = personal.filter((c) => shared.has(c.id))
  const name = (me.user as { name?: string } | null)?.name?.split(' ')[0]

  return (
    <Page
      title={name ? fill(t.home.hello, { name }) : t.home.helloAnon}
      subtitle={t.home.subtitle}
      icon="gift"
      width="wide"
      actions={
        <>
          {canCampaign ? <Button variant="secondary" icon="megaphone" onPress={() => navigate('/campaigns')}>{t.home.newCampaign}</Button> : null}
          <Button variant="primary" icon="plus" onPress={() => navigate('/new')}>{t.home.newCard}</Button>
        </>
      }
    >
      <Stack gap="lg">
        <Grid columns={canCampaign ? 3 : 2} phoneColumns={2}>
          <Stat label={t.home.cards} value={loading ? '' : String(personal.length)} />
          <Stat label={t.home.links} value={loading ? '' : String(publications.filter((p) => personal.some((c) => c.id === p.card)).length)} />
          {canCampaign ? <Stat label={t.home.campaigns} value={loading ? '' : String(running.length)} tone={running.length ? 'info' : 'neutral'} /> : null}
        </Grid>

        {!loading && !cards.length ? (
          <Card padding="lg">
            <Stack gap="md" align="start">
              <Text size="lg" weight="semibold">
                {t.home.emptyTitle}
              </Text>
              <Text tone="muted">{t.home.emptyText}</Text>
              <Button variant="primary" icon="sparkles" onPress={() => navigate('/new')}>{t.home.newCard}</Button>
            </Stack>
          </Card>
        ) : null}

        <Section title={t.home.soon} actions={<Button size="sm" variant="ghost" icon="plus" onPress={() => navigate('/occasions')}>{t.home.addOccasion}</Button>}>
          {upcoming?.items.length ? (
            <Grid columns={3} phoneColumns={1}>
              {upcoming.items.slice(0, 6).map((o) => (
                <Card key={o.id} padding="md">
                  <Stack gap="xs">
                    <Text weight="semibold">{o.title}</Text>
                    <Text size="sm" tone="muted">
                      {[when(o.inDays), o.years ? fill(t.library.turns, { n: o.years }) : null, o.recipient?.name].filter(Boolean).join(' · ')}
                    </Text>
                    <Stack direction="horizontal" gap="sm" align="center" justify="between">
                      {o.cards.length ? <Badge tone="success">{fill(t.library.cardsMade, { n: o.cards.length })}</Badge> : <Text size="xs" tone="muted">{t.occasions.kinds[o.kind] ?? ''}</Text>}
                      <Button size="sm" variant={o.cards.length ? 'ghost' : 'secondary'} icon="plus" onPress={() => navigate(`/new/${o.id}`)}>{t.library.makeCard}</Button>
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Grid>
          ) : (
            <Text tone="muted">{t.home.soonEmpty}</Text>
          )}
        </Section>

        {recent.length ? (
          <Section title={t.home.recent} actions={<Button size="sm" variant="ghost" onPress={() => navigate('/cards')}>{t.home.allCards}</Button>}>
            <Grid columns={4} phoneColumns={2}>
              {recent.map((c) => (
                <CardThumb key={c.id} card={c} art={c.artwork ? artworks.get(c.artwork) : undefined} who={c.recipient ? (names.get(c.recipient) ?? null) : null} campaign={null} shared={shared.has(c.id)} />
              ))}
            </Grid>
          </Section>
        ) : null}

        <Section title={t.home.activeLinks}>
          {sharedCards.length ? (
            <List>
              {sharedCards.slice(0, 8).map((c) => (
                <ListItem key={c.id} title={c.title ?? t.titles.card} subtitle={fill(t.home.recipients, { n: linkCount.get(c.id) ?? 0 })} icon="link" onPress={() => navigate(`/cards/${c.id}`)} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t.home.noLinks}</Text>
          )}
        </Section>

        {canCampaign ? (
          <Section title={t.home.campaignList} actions={<Button size="sm" variant="ghost" onPress={() => navigate('/campaigns')}>{t.titles.campaigns}</Button>}>
            {campaigns.length ? (
              <List>
                {campaigns.slice(0, 5).map((c) => (
                  <ListItem key={c.id} title={c.name} meta={t.campaigns.states[c.status] ?? c.status} icon="megaphone" onPress={() => navigate(`/campaigns/${c.id}`)} />
                ))}
              </List>
            ) : (
              <EmptyState icon="megaphone" title={t.campaigns.empty} description={t.campaigns.emptyText} />
            )}
          </Section>
        ) : null}
      </Stack>
    </Page>
  )
}
