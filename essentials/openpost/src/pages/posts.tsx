import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Badge, Button, EmptyState, List, ListItem, Page, Tabs, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Post, PostDetail, PostState } from '../../shared/openpost'
import { useT, type Key } from '../i18n'
import { attempt, formatWhen, preview, STATE_KEYS, STATE_TONES } from '../ui'

const TABS: { value: string; label: Key; states: PostState[]; newest?: boolean }[] = [
  { value: 'planned', label: 'tabPlanned', states: ['scheduled', 'publishing'] },
  { value: 'review', label: 'tabReview', states: ['review'] },
  { value: 'drafts', label: 'tabDrafts', states: ['draft'], newest: true },
  { value: 'published', label: 'tabPublished', states: ['published', 'partial'], newest: true },
  { value: 'failed', label: 'tabFailed', states: ['failed'], newest: true },
]

export function PostsPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const [tab, setTab] = useState('planned')
  const current = TABS.find((x) => x.value === tab) ?? TABS[0]!
  const posts = useCollection(app, 'posts', {
    where: { state: { in: current.states } },
    orderBy: current.newest ? { field: 'updatedAt', direction: 'desc' } : { field: 'at', direction: 'asc' },
    limit: 200,
  })
  const review = useCollection(app, 'posts', { where: { state: 'review' }, limit: 100 })
  const failed = useCollection(app, 'posts', { where: { state: 'failed' }, limit: 100 })
  const save = useAction<PostDetail>(app, 'savePost')
  const items = posts.items as unknown as Post[]
  const counts: Record<string, number> = { review: review.items.length, failed: failed.items.length }
  return (
    <Page
      title={t('posts')}
      onRefresh={posts.refresh}
      actions={
        <Button variant="primary" icon="add" onPress={() => void attempt(save.run({ text: '', channels: [] }), t).then((made) => made && navigate(`/posts/${made.post.id}`))}>
          {t('newPost')}
        </Button>
      }
    >
      <Tabs value={tab} onChange={setTab} label={t('posts')} tabs={TABS.map((x) => ({ value: x.value, label: t(x.label), ...(counts[x.value] ? { count: counts[x.value] } : {}) }))} />
      {!posts.loading && !items.length ? <EmptyState icon="send" title={t('noPosts')} description={t('noPostsText')} /> : null}
      <List>
        {items.map((p) => (
          <ListItem
            key={p.id}
            title={preview(p.text) || t('untitled')}
            subtitle={p.at ? formatWhen(p.at, locale) : t('noTime')}
            person={p.author}
            meta={t(STATE_KEYS[p.state])}
            actions={<Badge tone={STATE_TONES[p.state]}>{t(STATE_KEYS[p.state])}</Badge>}
            onPress={() => navigate(`/posts/${p.id}`)}
          />
        ))}
      </List>
    </Page>
  )
}
