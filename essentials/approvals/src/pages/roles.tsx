import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Page, PeopleField, Switch, Table, TextField } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { attempt, useAdmin, useT } from '../i18n'

type Role = RecordOf<(typeof app)['collections']['roles']>

function RoleDialog({ role, onClose }: { role: Role | 'new' | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveRole')
  const remove = useAction(app, 'deleteRole')
  const existing = role && role !== 'new' ? role : null
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [people, setPeople] = useState<string[]>([])
  useEffect(() => {
    setName(existing?.name ?? '')
    setDescription(existing?.description ?? '')
    setPeople([...(existing?.people ?? [])])
    // Filled when another role is opened, not on every live update of the open one.
  }, [role === null ? null : (existing?.id ?? 'new')])
  async function submit() {
    if (await attempt(t, () => save.run({ ...(existing ? { role: existing.id } : {}), name, description, people }))) onClose()
  }
  async function drop() {
    if (existing && (await attempt(t, () => remove.run({ role: existing.id })))) onClose()
  }
  return (
    <Dialog
      open={role !== null}
      title={existing ? existing.name : t('newRole')}
      onClose={onClose}
      actions={
        <>
          {existing && (
            <Button variant="danger" onPress={() => void drop()}>
              {t('delete')}
            </Button>
          )}
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading} disabled={!name.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('name')} value={name} required onChange={setName} />
        <TextField label={t('description')} value={description} multiline onChange={setDescription} />
        <PeopleField label={t('people')} value={people} onChange={setPeople} />
      </Form>
    </Dialog>
  )
}

export function RolesPage() {
  const { t } = useT()
  const { admin } = useAdmin()
  const { items } = useCollection(app, 'roles', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const [editing, setEditing] = useState<Role | 'new' | null>(null)
  if (!admin) return <Page title={t('roles')} icon="users"><EmptyState icon="lock" title={t('adminsOnly')} description={t('adminsOnlyHint')} /></Page>
  return (
    <Page
      title={t('roles')}
      icon="users"
      breadcrumbs={[{ label: t('policies'), path: '/policies' }]}
      actions={
        <Button variant="primary" icon="add" onPress={() => setEditing('new')}>
          {t('newRole')}
        </Button>
      }
    >
      {items.length ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'people', label: t('people'), type: 'people' },
            { key: 'description', label: t('description') },
          ]}
          rows={items.map((r) => ({ id: r.id, name: r.name, people: [...(r.people ?? [])], description: r.description ?? '' }))}
          onRowPress={(id) => setEditing(items.find((r) => r.id === id) ?? null)}
        />
      ) : (
        <EmptyState icon="users" title={t('noRoles')} description={t('noRolesHint')} />
      )}
      <RoleDialog role={editing} onClose={() => setEditing(null)} />
    </Page>
  )
}

type CallingApp = { id: string; name: string; asks: boolean; allowed: boolean; policies: number }

export function AppsPage() {
  const { t } = useT()
  const { admin } = useAdmin()
  const allow = useAction(app, 'allowApp')
  const listed = useReadAction<{ items: CallingApp[] }>(app, 'callingApps', admin ? {} : null, { collections: ['connections', 'policies'] })
  if (!admin) return <Page title={t('apps')} icon="grid"><EmptyState icon="lock" title={t('adminsOnly')} description={t('adminsOnlyHint')} /></Page>
  const items = listed.data?.items ?? []
  return (
    <Page title={t('apps')} subtitle={t('appsHint')} icon="grid">
      {items.length ? (
        <Table
          columns={[
            { key: 'name', label: t('app') },
            { key: 'asks', label: t('asksForIt'), type: 'checkbox', width: 'sm' },
            { key: 'policies', label: t('policyCount'), type: 'number', width: 'sm' },
          ]}
          rows={items.map((a) => ({ id: a.id, name: a.name, asks: a.asks, policies: a.policies }))}
        />
      ) : (
        <EmptyState icon="grid" title={t('noApps')} />
      )}
      {items.map((a) => (
        <Switch key={a.id} label={a.name} description={t('allowed')} checked={a.allowed} onChange={(on) => void attempt(t, () => allow.run({ app: a.id, allowed: on }).then(() => listed.refresh()))} />
      ))}
    </Page>
  )
}
