import { useState } from 'react'
import { useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, EmptyState, Form, Grid, Heading, Icon, Link, List, ListItem, Menu, Page, Section, Stack, Text, TextField, useNavigate, type IconName } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { taskKey, type KeyedTask, type QuickLink, type Recent as Visit, type Space, type Sticky, type Task } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt } from '../project'

const RECENT = 8
const WEB = /^https?:\/\/\S+$/i

function greeting(hour: number): Key {
  return hour < 12 ? 'goodMorning' : hour < 18 ? 'goodAfternoon' : 'goodEvening'
}

function QuickLinks({ me }: { me: string }) {
  const { t } = useT()
  const links = useCollection(app, 'quickLinks', { where: { person: me }, orderBy: { field: 'title', direction: 'asc' }, limit: 50 })
  const [draft, setDraft] = useState<{ title: string; url: string } | null>(null)
  const items = links.items as unknown as QuickLink[]
  const valid = !!draft && !!draft.title.trim() && WEB.test(draft.url.trim())
  const save = () => valid && void attempt(links.insert({ person: me, title: draft.title.trim(), url: draft.url.trim() }), t).then((ok) => ok && setDraft(null))
  return (
    <Section title={t('quickLinks')} actions={<Button size="sm" variant="ghost" icon="add" onPress={() => setDraft({ title: '', url: '' })}>{t('addLink')}</Button>}>
      {items.length ? (
        <Stack direction="horizontal" gap="sm" wrap>
          {items.map((l) => (
            <Card key={l.id} padding="sm">
              <Stack direction="horizontal" gap="sm">
                <Icon name="link" tone="muted" size="sm" />
                <Link href={l.url}>{l.title}</Link>
                <Menu size="sm" icon="more" variant="ghost" tooltip={l.title} items={[{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' }]} onSelect={() => void attempt(links.remove(l.id), t)} />
              </Stack>
            </Card>
          ))}
        </Stack>
      ) : links.loading ? null : (
        <Text tone="muted">{t('noQuickLinks')}</Text>
      )}
      <Dialog
        open={draft !== null}
        title={t('addLink')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!valid} onPress={save}>
              {t('add')}
            </Button>
          </>
        }
      >
        <Form onSubmit={save}>
          <TextField label={t('linkUrl')} value={draft?.url ?? ''} onChange={(url) => draft && setDraft({ ...draft, url })} placeholder="https://" autoFocus required />
          <TextField label={t('linkTitle')} value={draft?.title ?? ''} onChange={(title) => draft && setDraft({ ...draft, title })} required />
        </Form>
      </Dialog>
    </Section>
  )
}

function Recent({ me }: { me: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const spaces = new Map((useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).map((s) => [s.id, s]))
  const visits = useCollection(app, 'recents', { where: { person: me }, orderBy: { field: 'at', direction: 'desc' }, limit: RECENT * 2 })
  const items = visits.items as unknown as Visit[]
  const taskIds = items.filter((r) => r.kind === 'task').map((r) => r.target)
  const opened = new Map((useCollection(app, 'tasks', taskIds.length ? { where: { id: { in: taskIds } }, limit: taskIds.length } : { where: { id: '' }, limit: 1 }).items as unknown as Task[]).map((x) => [x.id, x]))
  const updated = useReadAction<{ tasks: KeyedTask[] }>(app, 'findTasks', !visits.loading && !items.length ? { mine: 'subscribed', group: 'all', orderBy: 'updatedAt', limit: RECENT } : null, { collections: ['tasks'] })
  const shown = items
    .map((r) => {
      if (r.kind === 'space') {
        const space = spaces.get(r.target)
        return space ? { id: r.id, icon: (space.icon ?? 'folder') as IconName, title: space.name, caption: space.key, space: null, path: `/spaces/${space.id}` } : null
      }
      const task = opened.get(r.target)
      const space = task ? spaces.get(task.space) : undefined
      return task ? { id: r.id, icon: 'check' as IconName, title: task.title, caption: space ? taskKey(space.key, task.number) : undefined, space: space?.name ?? null, path: `/tasks/${task.id}` } : null
    })
    .filter((x) => x !== null)
    .slice(0, RECENT)
  if (visits.loading) return null
  if (!shown.length) {
    if (!updated.data) return null
    return (
      <Section title={t('recentWork')}>
        {updated.data.tasks.length ? (
          <List>
            {updated.data.tasks.map(({ task, key }) => (
              <ListItem key={task.id} caption={key} title={task.title} properties={spaces.get(task.space) ? [{ type: 'text', name: t('space'), icon: 'folder', label: spaces.get(task.space)!.name }] : []} onPress={() => navigate(`/tasks/${task.id}`)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t('noRecentWork')}</Text>
        )}
      </Section>
    )
  }
  return (
    <Section title={t('recents')}>
      <List>
        {shown.map((r) => (
          <ListItem key={r.id} icon={r.icon} caption={r.caption} title={r.title} properties={r.space ? [{ type: 'text', name: t('space'), icon: 'folder', label: r.space }] : []} onPress={() => navigate(r.path)} />
        ))}
      </List>
    </Section>
  )
}

function Stickies({ me }: { me: string }) {
  const { t } = useT()
  const notes = useCollection(app, 'stickies', { where: { person: me }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 60 })
  const items = notes.items as unknown as Sticky[]
  const [editing, setEditing] = useState<{ id: string | null; text: string } | null>(null)
  const close = () => {
    const e = editing
    setEditing(null)
    if (!e || !e.text.trim()) return
    void attempt(e.id ? notes.update(e.id, { text: e.text }) : notes.insert({ person: me, text: e.text }), t)
  }
  return (
    <Section title={t('stickies')} actions={<Button size="sm" variant="ghost" icon="add" onPress={() => setEditing({ id: null, text: '' })}>{t('addSticky')}</Button>}>
      {items.length ? (
        <Grid columns={3} phoneColumns={2}>
          {items.map((n) => (
            <Card key={n.id} padding="md" label={t('editSticky')} onPress={() => setEditing({ id: n.id, text: n.text ?? '' })}>
              <Text>{n.text ?? ''}</Text>
            </Card>
          ))}
        </Grid>
      ) : notes.loading ? null : (
        <EmptyState icon="edit" title={t('noStickies')} description={t('noStickiesText')} />
      )}
      <Dialog
        open={editing !== null}
        title={t(editing?.id ? 'editSticky' : 'addSticky')}
        onClose={close}
        actions={
          <>
            {editing?.id ? (
              <Button
                variant="danger"
                onPress={() => {
                  const id = editing.id!
                  setEditing(null)
                  void attempt(notes.remove(id), t)
                }}
              >
                {t('delete')}
              </Button>
            ) : null}
            <Button variant="primary" onPress={close}>
              {t('done')}
            </Button>
          </>
        }
      >
        <TextField label={t('stickies')} value={editing?.text ?? ''} onChange={(text) => editing && setEditing({ ...editing, text })} multiline autoFocus />
      </Dialog>
    </Section>
  )
}

export function HomePage() {
  const { t, locale } = useT()
  const me = useMe(app).user?.id
  const name = usePeople(app, { ids: me ? [me] : [] }).name(me ?? '')
  const now = new Date()
  const first = name.split(' ')[0]
  return (
    <Page title={t('home')} width="full" bar icon="home">
      {me ? (
        <Stack gap="lg">
          <Stack gap="xs" align="center">
            <Heading>{first ? `${t(greeting(now.getHours()))}, ${first}` : t(greeting(now.getHours()))}</Heading>
            <Text tone="muted">{now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
          </Stack>
          <QuickLinks me={me} />
          <Recent me={me} />
          <Stickies me={me} />
        </Stack>
      ) : null}
    </Page>
  )
}
