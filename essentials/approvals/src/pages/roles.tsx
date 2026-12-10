import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, PeopleField, Section, Table, TextField } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { Confirm } from '../confirm'
import { Help } from '../help'
import { attempt, useT } from '../i18n'

type Role = RecordOf<(typeof app)['collections']['roles']>

function RoleDialog({ role, onClose }: { role: Role | 'new' | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveRole')
  const remove = useAction(app, 'deleteRole')
  const existing = role && role !== 'new' ? role : null
  const [confirming, setConfirming] = useState(false)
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
    const ok = Boolean(existing) && (await attempt(t, () => remove.run({ role: existing!.id })))
    if (ok) onClose()
    return ok
  }
  return (
    <Dialog
      open={role !== null}
      title={existing ? existing.name : t('newRole')}
      description={t('roleDialogHint')}
      onClose={onClose}
      actions={
        <>
          {existing && (
            <Button variant="danger" onPress={() => setConfirming(true)}>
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
      {confirming && existing && (
        <Confirm title={t('deleteRoleTitle', { name: existing.name })} text={t('deleteRoleText')} action={t('delete')} tone="danger" loading={remove.loading} onConfirm={() => drop()} onClose={() => setConfirming(false)} />
      )}
    </Dialog>
  )
}

/** Roles: named groups of people a policy asks or lets watch. Approval admins only. */
export function RolesSection() {
  const { t } = useT()
  const { items } = useCollection(app, 'roles', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const [editing, setEditing] = useState<Role | 'new' | null>(null)
  return (
    <Section
      title={t('roles')}
      description={t('rolesHint')}
      actions={
        <>
          <Help
            topic={t('roles')}
            terms={[
              { term: 'role', text: 'term_role' },
              { term: 'approvalAdmins', text: 'term_approvalAdmins' },
            ]}
          />
          <Button variant="secondary" size="sm" icon="add" onPress={() => setEditing('new')}>
            {t('newRole')}
          </Button>
        </>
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
    </Section>
  )
}

type CallingApp = { id: string; name: string; asks: boolean; allowed: boolean; policies: number }

/** The apps that may ask for approvals: one row per app, allowed or not in its own column. */
export function AppsSection() {
  const { t } = useT()
  const allow = useAction(app, 'allowApp')
  const listed = useReadAction<{ items: CallingApp[] }>(app, 'callingApps', {}, { collections: ['connections', 'policies'] })
  const items = listed.data?.items ?? []
  return (
    <Section title={t('apps')} description={t('appsHint')} actions={<Help topic={t('apps')} terms={[{ term: 'apps', text: 'term_apps' }]} />}>
      {items.length ? (
        <Table
          columns={[
            { key: 'name', label: t('app') },
            { key: 'asks', label: t('asksForIt'), type: 'checkbox', width: 'sm' },
            { key: 'allowed', label: t('allowed'), type: 'checkbox', width: 'sm', editor: { type: 'checkbox' } },
            { key: 'policies', label: t('policyCount'), type: 'number', width: 'sm' },
          ]}
          rows={items.map((a) => ({ id: a.id, name: a.name, asks: a.asks, allowed: a.allowed, policies: a.policies }))}
          onCellChange={(c) => {
            if (c.key === 'allowed' && typeof c.value === 'boolean') void attempt(t, () => allow.run({ app: c.rowId, allowed: c.value as boolean }).then(() => listed.refresh()))
          }}
        />
      ) : (
        <EmptyState icon="grid" title={t('noApps')} description={t('noAppsHint')} />
      )}
    </Section>
  )
}
