import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, List, ListItem, Page, Section, Switch, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { PrivateSpace, Space } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, errorText } from '../project'

function keyFrom(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z ]/g, '').split(' ').filter(Boolean)
  return (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '')).slice(0, 4)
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

export function SpacesPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const admin = useMe(app).access?.isAdmin === true
  const spaces = useCollection(app, 'spaces', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const create = useAction<{ id: string }>(app, 'createSpace')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [key, setKey] = useState<string | null>(null)
  const [description, setDescription] = useState('')
  const [secret, setSecret] = useState(false)
  const [problem, setProblem] = useState('')
  const items = spaces.items as unknown as Space[]
  const submit = () =>
    create.run({ name, key: key ?? keyFrom(name), description: description || undefined, private: secret }).then(
      (made) => {
        setCreating(false)
        setName('')
        setKey(null)
        setDescription('')
        setSecret(false)
        setProblem('')
        if (made) navigate(`/spaces/${made.id}`)
      },
      (err: unknown) => setProblem(errorText(err, t)),
    )
  return (
    <Page
      title={t('spaces')}
      onRefresh={spaces.refresh}
      actions={
        <>
          {admin ? <Button variant="ghost" icon="upload" onPress={() => navigate('/import')}>{t('jiraImport')}</Button> : null}
          <Button variant="primary" icon="add" onPress={() => setCreating(true)}>{t('newSpace')}</Button>
        </>
      }
    >
      {!spaces.loading && !items.length ? <EmptyState icon="folder" title={t('noSpaces')} description={t('noSpacesText')} /> : null}
      <List>
        {items.map((s) => (
          <ListItem
            key={s.id}
            title={s.name}
            subtitle={s.key}
            preview={s.description ?? ''}
            icon="folder"
            quiet={!!s.archived}
            marker={s.archived ? 'archive' : s.open ? undefined : 'lock'}
            markerLabel={s.archived ? t('archivedMark') : s.open ? undefined : t('privateMark')}
            onPress={() => navigate(`/spaces/${s.id}`)}
          />
        ))}
      </List>
      <PrivateSpaces />
      <Dialog
        open={creating}
        title={t('newSpace')}
        onClose={() => setCreating(false)}
        actions={
          <>
            <Button onPress={() => setCreating(false)}>{t('cancel')}</Button>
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
    </Page>
  )
}
