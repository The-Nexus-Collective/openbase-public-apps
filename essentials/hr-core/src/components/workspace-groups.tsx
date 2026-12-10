import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Section, Stack, Switch, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { RELATIONSHIPS } from '../../shared/hr'
import type { GroupKeepingStatus } from '../../shared/kept-groups'
import { attempt, teamPaths, type Rec } from '../hr'
import { useT, type Key } from '../i18n'
import { Help, needOf } from '../help'

type Last = { status: GroupKeepingStatus; sentAt: string; groups: number; people: number; message: string | null }

const STATUS: Record<GroupKeepingStatus, Key> = {
  applied: 'groupsApplied',
  notChosen: 'groupsNotChosen',
  failed: 'groupsFailed',
}

type Choice = 'legalEntities' | 'locations' | 'teams' | 'jobTitles' | 'relationships'

/**
 * The groups HR Core keeps in the workspace (ADR 0062, decision 7): HR names
 * a group and narrows who is in it; workspace admins decide which app roles
 * it holds under Manage → Groups.
 */
export function WorkspaceGroups() {
  const { t, locale } = useT()
  const groups = useCollection(app, 'workspaceGroups', { orderBy: { field: 'name' }, limit: 200 })
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'name' }, limit: 500 })
  const locations = useCollection(app, 'locations', { orderBy: { field: 'name' }, limit: 500 })
  const teams = useCollection(app, 'teams', { orderBy: { field: 'name' }, limit: 500 })
  const jobTitles = useCollection(app, 'jobTitles', { orderBy: { field: 'name' }, limit: 500 })
  const { data } = useReadAction<{ last: Last | null }>(app, 'workspaceGroupKeeping', {}, { collections: ['groupKeeping', 'workspaceGroups'] })
  const send = useAction(app, 'sendGroupsToWorkspace')
  const remove = useAction(app, 'deleteWorkspaceGroup')
  const [open, setOpen] = useState<Rec<'workspaceGroups'> | 'new' | null>(null)
  const last = data?.last ?? null
  const when = last ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(last.sentAt)) : null
  const names = new Map<string, string>([...entities.items, ...locations.items, ...teams.items].map((x) => [x.id, x.name]))
  const summary = (g: Rec<'workspaceGroups'>) => {
    const parts = [...(g.legalEntities ?? []), ...(g.locations ?? []), ...(g.teams ?? [])].map((id) => names.get(id)).filter((n): n is string => Boolean(n))
    parts.push(...(g.jobTitles ?? []), ...(g.relationships ?? []).map((r) => t(`rel_${r}` as Key)))
    return parts.length ? parts.join(' · ') : t('groupEveryone')
  }
  return (
    <Section
      title={t('workspaceGroups')}
      description={t('workspaceGroupsHint')}
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          <Help area="workspaceGroups" />
          <Button icon="add" onPress={() => setOpen('new')}>
            {t('newGroup')}
          </Button>
          <Button icon="send" loading={send.loading} onPress={() => void attempt(() => send.run({}))}>
            {t('sendGroups')}
          </Button>
        </Stack>
      }
    >
      <Stack gap="sm">
        <Text tone={last?.status === 'failed' ? 'danger' : last?.status === 'applied' ? undefined : 'muted'}>{last ? t(STATUS[last.status], { message: last.message ?? '' }) : t('groupsNever')}</Text>
        {last && when ? <Text tone="muted">{t('groupsCounts', { groups: last.groups, people: last.people, date: when })}</Text> : null}
        {groups.items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'who', label: t('groupMembers') },
            ]}
            rows={groups.items.map((g) => ({ id: g.id, name: g.name, who: summary(g) }))}
            onRowPress={(id) => setOpen(groups.items.find((g) => g.id === id) ?? null)}
            rowMenu={[{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }]}
            onRowAction={({ rowId }) => void attempt(() => remove.run({ group: rowId }))}
          />
        ) : (
          <EmptyState icon="users" title={t('noGroups')} description={t(needOf('workspaceGroups'))} />
        )}
      </Stack>
      <GroupDialog group={open} entities={entities.items} locations={locations.items} teams={teams.items} jobTitles={jobTitles.items} onClose={() => setOpen(null)} />
    </Section>
  )
}

function GroupDialog({ group, entities, locations, teams, jobTitles, onClose }: {
  group: Rec<'workspaceGroups'> | 'new' | null
  entities: readonly Rec<'legalEntities'>[]
  locations: readonly Rec<'locations'>[]
  teams: readonly Rec<'teams'>[]
  jobTitles: readonly Rec<'jobTitles'>[]
  onClose: () => void
}) {
  const { t } = useT()
  const save = useAction(app, 'saveWorkspaceGroup')
  const existing = group && group !== 'new' ? group : null
  const empty = { name: '', description: '', legalEntities: [] as string[], locations: [] as string[], teams: [] as string[], jobTitles: [] as string[], relationships: [] as string[] }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    setForm(
      existing
        ? {
            name: existing.name,
            description: existing.description ?? '',
            legalEntities: [...(existing.legalEntities ?? [])],
            locations: [...(existing.locations ?? [])],
            teams: [...(existing.teams ?? [])],
            jobTitles: [...(existing.jobTitles ?? [])],
            relationships: [...(existing.relationships ?? [])],
          }
        : empty,
    )
    // Filled when another group is opened, not on every live update of the open one.
  }, [group === null ? null : (existing?.id ?? 'new')])
  const toggle = (k: Choice, id: string) => (on: boolean) => setForm((f) => ({ ...f, [k]: on ? [...f[k], id] : f[k].filter((x) => x !== id) }))
  async function submit() {
    const ok = await attempt(() => save.run({ ...(existing ? { group: existing.id } : {}), ...form, name: form.name.trim(), description: form.description.trim() }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open={group !== null}
      size="sm"
      title={existing ? existing.name : t('newGroup')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.name.trim()} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={form.name} placeholder={t('groupExample')} onChange={(v) => setForm((f) => ({ ...f, name: v }))} required autoFocus />
          <TextField label={t('groupDescription')} value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} />
          <Text weight="semibold">{t('groupWho')}</Text>
          <Text tone="muted" size="sm">
            {t('groupWhoHint')}
          </Text>
          {entities.map((e) => (
            <Switch key={e.id} label={e.name} description={t('legalEntity')} checked={form.legalEntities.includes(e.id)} onChange={toggle('legalEntities', e.id)} />
          ))}
          {locations.map((l) => (
            <Switch key={l.id} label={l.name} description={t('location')} checked={form.locations.includes(l.id)} onChange={toggle('locations', l.id)} />
          ))}
          {teamPaths(teams).map((o) => (
            <Switch key={o.value} label={o.label} description={t('teamAndBelow')} checked={form.teams.includes(o.value)} onChange={toggle('teams', o.value)} />
          ))}
          {jobTitles.map((j) => (
            <Switch key={j.id} label={j.name} description={t('jobTitle')} checked={form.jobTitles.includes(j.name)} onChange={toggle('jobTitles', j.name)} />
          ))}
          {RELATIONSHIPS.map((r) => (
            <Switch key={r} label={t(`rel_${r}`)} description={t('relationship')} checked={form.relationships.includes(r)} onChange={toggle('relationships', r)} />
          ))}
        </Stack>
      </Form>
    </Dialog>
  )
}
