import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Badge, Button, Card, Dialog, EmptyState, FilterBar, Form, Grid, Icon, List, ListItem, Page, Section, Stack, Switch, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { PrivateSpace, Space } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, errorText } from '../project'
import { Features } from './settings'

function keyFrom(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z ]/g, '').split(' ').filter(Boolean)
  return (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '')).slice(0, 4)
}

const FACES = 4

function SpaceCard({ space, people, starred, onOpen }: { space: Space; people: string[]; starred: boolean; onOpen: () => void }) {
  const { t } = useT()
  const mark = space.archived ? 'archive' : space.open ? null : 'lock'
  return (
    <Card onPress={onOpen} label={space.name}>
      <Stack gap="sm">
        <Stack direction="horizontal" gap="sm" align="center">
          <Icon name={space.icon ?? 'folder'} tone="muted" />
          <Text weight="semibold" truncate>
            {space.name}
          </Text>
          <Badge>{space.key}</Badge>
          {mark ? <Icon name={mark} tone="muted" size="sm" /> : null}
          {starred ? <Icon name="star-filled" tone="warning" size="sm" /> : null}
        </Stack>
        <Text tone="muted" size="sm" truncate>
          {space.description || t('noDescription')}
        </Text>
        <Stack direction="horizontal" gap="xs" align="center">
          {people.slice(0, FACES).map((p) => (
            <Avatar key={p} person={p} size="sm" />
          ))}
          {people.length > FACES ? (
            <Text tone="muted" size="xs">
              +{people.length - FACES}
            </Text>
          ) : null}
        </Stack>
      </Stack>
    </Card>
  )
}

function PrivateSpaces() {
  const { t } = useT()
  const me = useMe(app)
  const navigate = useNavigate()
  const hidden = useReadAction<{ spaces: PrivateSpace[] }>(app, 'privateSpaces', me.access?.isAdmin ? {} : null, { collections: ['members', 'spaces'] })
  const join = useAction(app, 'setMember')
  const spaces = hidden.data?.spaces ?? []
  if (!spaces.length || !me.user) return null
  const user = me.user.id
  return (
    <Section title={t('privateWithoutYou')} description={t('privateWithoutYouText')}>
      <List>
        {spaces.map((s) => (
          <ListItem
            key={s.space}
            title={t('members', { n: s.members.length })}
            people={s.members.map((m) => m.person)}
            actions={
              <Button size="sm" onPress={() => void attempt(join.run({ space: s.space, person: user, role: 'admin' }), t).then((ok) => ok && navigate(`/spaces/${s.space}`))}>
                {t('join')}
              </Button>
            }
          />
        ))}
      </List>
    </Section>
  )
}

export function NewSpacePage() {
  return <SpacesPage creatingAtStart />
}

export function SpacesPage({ creatingAtStart }: { params?: Record<string, string>; creatingAtStart?: boolean }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app)
  const admin = me.access?.isAdmin === true
  const [show, setShow] = useState<'all' | 'favorites'>('all')
  const [search, setSearch] = useState('')
  const spaces = useCollection(app, 'spaces', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const create = useAction<{ id: string }>(app, 'createSpace')
  const [creating, setCreating] = useState(!!creatingAtStart)
  const close = () => (creatingAtStart ? navigate('/spaces') : setCreating(false))
  const [name, setName] = useState('')
  const [key, setKey] = useState<string | null>(null)
  const [description, setDescription] = useState('')
  const [secret, setSecret] = useState(false)
  const [problem, setProblem] = useState('')
  const [made, setMade] = useState<string | null>(null)
  const all = spaces.items as unknown as Space[]
  const starred = (s: Space) => !!me.user && !!s.favorites?.includes(me.user.id)
  const items = all.filter((s) => (show === 'all' || starred(s)) && (!search.trim() || `${s.name} ${s.key}`.toLowerCase().includes(search.trim().toLowerCase())))
  const memberships = useCollection(app, 'members', { limit: 2000 }).items as unknown as Array<{ space: string; person: string }>
  const peopleOf = (s: Space) => [...new Set([...s.owners, ...memberships.filter((m) => m.space === s.id).map((m) => m.person)])]
  const submit = () =>
    create.run({ name, key: key ?? keyFrom(name), description: description || undefined, private: secret }).then(
      (made) => {
        setCreating(false)
        setName('')
        setKey(null)
        setDescription('')
        setSecret(false)
        setProblem('')
        if (made) setMade(made.id)
      },
      (err: unknown) => setProblem(errorText(err, t)),
    )
  return (
    <Page
      title={t('spaces')}
      width="full"
      bar
      icon="folder"
      count={all.length}
      onRefresh={spaces.refresh}
      views={[{ value: 'all', label: t('all') }, { value: 'favorites', label: t('favorites') }]}
      view={show}
      onViewChange={(v) => setShow(v as 'all' | 'favorites')}
      actions={
        <>
          {admin ? <Button size="sm" variant="ghost" icon="upload" onPress={() => navigate('/import')}>{t('jiraImport')}</Button> : null}
          <Button size="sm" variant="ghost" icon="archive" onPress={() => navigate('/archives')}>{t('archivedSpaces')}</Button>
          <Button size="sm" variant="primary" icon="add" onPress={() => setCreating(true)}>{t('newSpace')}</Button>
        </>
      }
    >
      {all.length > 6 ? <FilterBar search={search} searchPlaceholder={t('searchSpaces')} onSearchChange={setSearch} /> : null}
      {!spaces.loading && !all.length ? <EmptyState icon="folder" title={t('noSpaces')} description={t('noSpacesText')} /> : null}
      {all.length && !items.length ? <EmptyState icon={show === 'favorites' ? 'star' : 'search'} title={t(show === 'favorites' && !search ? 'noFavoriteSpaces' : 'nothingFound')} description={show === 'favorites' && !search ? t('noFavoriteSpacesText') : undefined} /> : null}
      <Grid columns={3} gap="md">
        {items.map((s) => (
          <SpaceCard key={s.id} space={s} people={peopleOf(s)} starred={starred(s)} onOpen={() => navigate(`/spaces/${s.id}`)} />
        ))}
      </Grid>
      <PrivateSpaces />
      <Dialog
        open={creating}
        title={t('newSpace')}
        onClose={close}
        actions={
          <>
            <Button onPress={close}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!name.trim()} onPress={() => void submit()}>
              {t('create')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void submit()}>
          <TextField label={t('name')} value={name} onChange={setName} autoFocus required />
          <TextField label={t('key')} value={key ?? keyFrom(name)} onChange={(v) => setKey(v.toUpperCase())} description={t('keyHelp')} error={problem || undefined} required />
          <TextField label={t('description')} value={description} onChange={setDescription} multiline />
          <Switch label={t('privateSpace')} description={t('privateHelp')} checked={secret} onChange={setSecret} />
        </Form>
      </Dialog>
      <Dialog
        open={made !== null}
        title={t('features')}
        onClose={() => (creatingAtStart ? navigate('/spaces') : setMade(null))}
        actions={
          <>
            <Button onPress={() => (creatingAtStart ? navigate('/spaces') : setMade(null))}>{t('close')}</Button>
            <Button variant="primary" onPress={() => made && navigate(`/spaces/${made}`)}>
              {t('openSpace')}
            </Button>
          </>
        }
      >
        {all.find((s) => s.id === made) ? <Features space={all.find((s) => s.id === made)!} /> : null}
      </Dialog>
    </Page>
  )
}
