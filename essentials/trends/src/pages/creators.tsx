import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Dialog, EmptyState, List, ListItem, Page, Stack, Tabs } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useT, type Key } from '../i18n'
import { Missing } from '../missing'
import type { Creator, Overview, Topic } from '../types'
import { attempt, formatNumber, PLATFORM_KEYS, useStrategist } from '../ui'

type Tab = 'suggested' | 'watch' | 'all'

const TABS: Array<{ value: Tab; label: Key }> = [
  { value: 'suggested', label: 'tabSuggested' },
  { value: 'watch', label: 'tabWatching' },
  { value: 'all', label: 'tabAll' },
]

const WHERE: Record<Tab, { suggested?: boolean; watch?: boolean }> = { suggested: { suggested: true }, watch: { watch: true }, all: {} }

export function CreatorsPage() {
  const { t, locale } = useT()
  const strategist = useStrategist()
  const [tab, setTab] = useState<Tab>('suggested')
  const [removing, setRemoving] = useState<Creator | null>(null)
  const creators = useCollection(app, 'creators', { where: WHERE[tab], orderBy: { field: 'postsSeen', direction: 'desc' }, limit: 200 })
  const suggested = useCollection(app, 'creators', { where: { suggested: true }, limit: 200 })
  const topics = useCollection(app, 'topics', { orderBy: { field: 'name', direction: 'asc' }, limit: 100 })
  const overview = useReadAction<Overview>(app, 'overview', {}, { collections: ['settings', 'providers', 'topics'] })
  const setCreator = useAction(app, 'setCreator')
  const removeCreator = useAction<{ removed: boolean; posts: number }>(app, 'removeCreator')
  const names = new Map((topics.items as unknown as Topic[]).map((x) => [x.id, x.name]))
  const items = (creators.items as unknown as Creator[]).filter((c) => tab !== 'suggested' || !c.dismissed)

  const change = async (creator: string, patch: { watch?: boolean; dismissed?: boolean }) => {
    await attempt(setCreator.run({ creator, ...patch }), t)
    creators.refresh()
    suggested.refresh()
  }
  const remove = async () => {
    if (!removing) return
    await attempt(removeCreator.run({ creator: removing.id }), t)
    setRemoving(null)
    creators.refresh()
  }

  return (
    <Page title={t('creators')} onRefresh={creators.refresh}>
      <Missing codes={overview.data?.missing ?? []} />
      {!strategist ? <Banner tone="info">{t('strategistsOnly')}</Banner> : null}
      <Tabs
        value={tab}
        onChange={(v) => setTab(v as Tab)}
        label={t('creators')}
        tabs={TABS.map((x) => ({ value: x.value, label: t(x.label), ...(x.value === 'suggested' && suggested.items.length ? { count: suggested.items.length } : {}) }))}
      />
      {!creators.loading && !items.length ? <EmptyState icon="users" title={t('noCreators')} description={t('noCreatorsText')} /> : null}
      <List>
        {items.map((c) => (
          <ListItem
            key={c.id}
            title={c.name || c.handle}
            avatar={{ name: c.name || c.handle }}
            subtitle={[t(PLATFORM_KEYS[c.platform]), names.get(c.topic)].filter(Boolean).join(' · ')}
            meta={[
              c.followers !== null && c.followers !== undefined ? t('followers', { n: formatNumber(c.followers, locale) }) : null,
              c.baseline !== null && c.baseline !== undefined ? t('usual', { n: formatNumber(c.baseline, locale) }) : t('noBaseline'),
            ]
              .filter(Boolean)
              .join(' · ')}
            actions={
              <Stack direction="horizontal" gap="xs" align="center">
                {c.watch ? <Badge tone="info">{t('tabWatching')}</Badge> : null}
                {c.profileUrl ? <Button variant="ghost" size="sm" icon="external" label={t('open')} href={c.profileUrl} /> : null}
                {strategist ? (
                  <>
                    <Button variant="secondary" size="sm" onPress={() => void change(c.id, { watch: !c.watch })}>
                      {t(c.watch ? 'unwatch' : 'watch')}
                    </Button>
                    {c.suggested && !c.watch ? (
                      <Button variant="ghost" size="sm" onPress={() => void change(c.id, { dismissed: true })}>
                        {t('notSuggested')}
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="sm" icon="trash" label={t('remove')} onPress={() => setRemoving(c)} />
                  </>
                ) : null}
              </Stack>
            }
          />
        ))}
      </List>
      <Dialog
        open={!!removing}
        title={removing ? removing.name || removing.handle : t('remove')}
        description={t('removeCreatorText')}
        size="sm"
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setRemoving(null)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" loading={removeCreator.loading} onPress={() => void remove()}>
              {t('remove')}
            </Button>
          </>
        }
      />
    </Page>
  )
}
