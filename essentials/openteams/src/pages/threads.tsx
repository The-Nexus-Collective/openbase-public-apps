import { useMemo, useRef, useState } from 'react'
import { useAction, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Badge, Button, Card, EmptyState, Icon, List, ListItem, notify, Page, Progress, RichText, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { authorIds, type FileRef, type MessageRecord, plainText, type SavedMessages, type ThreadRow, type Threads } from '../../shared/teams'
import { useT } from '../i18n'
import { errorText, lastActivity, messageText, useSidebar, useTitle } from '../teams'

const PAGE = 20

/** The threads the person follows, the one with the newest reply first, as Slack's Threads: each with the message it answers and its newest replies. */
export function ThreadsPage() {
  const { t } = useT()
  const me = useMe(app).user?.id
  const [limit, setLimit] = useState(PAGE)
  const unread = useSidebar().data?.threads ?? 0
  const markRead = useAction(app, 'readThreads')
  const found = useReadAction<Threads>(app, 'threads', { limit }, {
    collections: ['messages', 'attachments', 'unread', 'threadReads', 'channels', 'memberships', 'blocks'],
    touches: ({ collection, record }) =>
      !record || (collection === 'messages' ? Boolean(record.parent || record.lastReplyAt) : collection === 'unread' ? record.person === me && Boolean(record.thread) : collection !== 'memberships' && collection !== 'blocks' && collection !== 'threadReads' ? true : record.person === me),
  })
  const items = found.data?.items ?? []
  const authors = useMemo(() => [...new Set((found.data?.items ?? []).flatMap((r) => [...authorIds(r.root), ...r.latest.flatMap(authorIds), ...r.channel.people]))], [found.data])
  const { name } = usePeople(app, { ids: authors })
  const readAll = () => void markRead.run({}).catch((err: unknown) => notify({ message: errorText(err, t), tone: 'danger' }))
  return (
    <Page title={t('threads')} icon="thread" actions={unread ? <Button icon="check" loading={markRead.loading} onPress={readAll}>{t('markAllRead')}</Button> : undefined}>
      {!found.data ? (
        found.error ? <EmptyState icon="thread" title={t('notFound')} description={errorText(found.error, t)} /> : <Progress label={t('loading')} />
      ) : !items.length ? (
        <EmptyState icon="thread" title={t('noThreads')} description={t('noThreadsText')} />
      ) : (
        <Stack gap="lg">
          {items.map((row) => <ThreadCard key={row.root.id} row={row} files={found.data?.files ?? {}} name={name} />)}
          {found.data.more && (
            <Stack direction="horizontal" justify="center">
              <Button loading={found.loading} onPress={() => setLimit(limit + PAGE)}>{t('showMore')}</Button>
            </Stack>
          )}
        </Stack>
      )}
    </Page>
  )
}

function ThreadCard({ row, files, name }: { row: ThreadRow; files: Record<string, FileRef[]>; name: (id: string) => string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const title = useTitle()
  const c = row.channel
  const open = () => navigate(`/t/${row.root.id}`)
  return (
    <Stack gap="xs">
      <Stack direction="horizontal" justify="between" align="center" gap="sm">
        <Button variant="ghost" icon={c.kind === 'direct' ? 'message' : c.public ? 'hash' : 'lock'} onPress={() => navigate(`/c/${c.id}/m/${row.root.id}`)}>{title(c, t)}</Button>
        {row.unread > 0 && <Badge tone="info">{t('newCount', { count: row.unread })}</Badge>}
      </Stack>
      <Card>
        <Stack gap="md">
          <Line m={row.root} files={files[row.root.id] ?? []} name={name} />
          {row.replies > row.latest.length && (
            <Stack direction="horizontal">
              <Button variant="ghost" size="sm" onPress={open}>{t('allReplies', { n: row.replies })}</Button>
            </Stack>
          )}
          {row.latest.map((m) => <Line key={m.id} m={m} files={files[m.id] ?? []} name={name} />)}
          <Stack direction="horizontal">
            <Button size="sm" icon="thread" onPress={open}>{t('reply')}</Button>
          </Stack>
        </Stack>
      </Card>
    </Stack>
  )
}

/** A message in the list: who wrote it and when, its text and the names of its files. */
function Line({ m, files, name }: { m: MessageRecord; files: FileRef[]; name: (id: string) => string }) {
  const { t, locale } = useT()
  const app = m.bot || m.from
  return (
    <Stack direction="horizontal" gap="sm" align="start">
      {app ? <Avatar name={app} size="sm" status="none" /> : <Avatar person={m.author} size="sm" status="none" />}
      <Stack gap="xs" grow>
        <Stack direction="horizontal" gap="sm" align="baseline">
          <Text weight="semibold">{app || (m.author && name(m.author)) || '…'}</Text>
          <Text size="sm" tone="muted">{lastActivity(m.createdAt, locale) ?? ''}</Text>
        </Stack>
        <RichText value={messageText(m, t, locale)} clamp={8} />
        {files.map((f) => (
          <Stack key={f.id} direction="horizontal" gap="xs" align="center">
            <Icon name="file" size="sm" tone="muted" />
            <Text size="sm" tone="muted" truncate>{f.name}</Text>
          </Stack>
        ))}
      </Stack>
    </Stack>
  )
}

/** The messages the person saved, the last saved first, with what they say, who wrote them and where. */
export function SavedPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const title = useTitle()
  const me = useMe(app).user?.id
  const shown = useRef(new Set<string>())
  const [limit, setLimit] = useState(PAGE)
  const unsave = useAction(app, 'saveMessage')
  const saved = useReadAction<SavedMessages>(app, 'savedMessages', { limit }, {
    collections: ['saved', 'messages', 'memberships', 'blocks'],
    touches: ({ collection, record, id }) => !record || (collection === 'messages' ? shown.current.has(id) : record.person === me),
  })
  const items = saved.data?.items ?? []
  shown.current = new Set(items.map((s) => s.message.id))
  const { name } = usePeople(app, { ids: useMemo(() => [...new Set((saved.data?.items ?? []).flatMap((s) => [...authorIds(s.message), ...s.channel.people]))], [saved.data]) })
  const remove = (id: string) =>
    void unsave.run({ id, saved: false }).then(
      () => notify({ message: t('removedFromSaved') }),
      (err: unknown) => notify({ message: errorText(err, t), tone: 'danger' }),
    )
  return (
    <Page title={t('saved')} icon="save">
      {!saved.data ? (
        saved.error ? <EmptyState icon="save" title={t('notFound')} description={errorText(saved.error, t)} /> : <Progress label={t('loading')} />
      ) : !items.length ? (
        <EmptyState icon="save" title={t('noSaved')} description={t('noSavedText')} />
      ) : (
        <Stack gap="md">
          <List>
            {items.map(({ message: m, channel, savedAt }) => {
              const files = saved.data?.files[m.id] ?? []
              return (
                <ListItem
                  key={m.id}
                  {...(m.bot || m.from ? { icon: 'grid' } : { person: m.author })}
                  title={m.bot || m.from || (m.author && name(m.author)) || '…'}
                  subtitle={title(channel, t, { hash: true })}
                  preview={plainText(messageText(m, t, locale), 300) || files.map((f) => f.name).join(', ')}
                  meta={lastActivity(savedAt, locale) ?? ''}
                  menu={[{ id: 'unsave', label: t('unsave'), icon: 'trash' }]}
                  onMenuSelect={() => remove(m.id)}
                  onPress={() => navigate(m.parent ? `/t/${m.parent}/m/${m.id}` : `/c/${m.channel}/m/${m.id}`)}
                />
              )
            })}
          </List>
          {saved.data.more && (
            <Stack direction="horizontal" justify="center">
              <Button loading={saved.loading} onPress={() => setLimit(limit + PAGE)}>{t('showMore')}</Button>
            </Stack>
          )}
        </Stack>
      )}
    </Page>
  )
}
