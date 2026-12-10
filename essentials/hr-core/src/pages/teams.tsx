import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { TEAM_KINDS } from '../../shared/hr'
import { CostCenterField } from '../components/fields'
import { attempt, useChoices, useHr, type Rec } from '../hr'
import { useT } from '../i18n'
import { picked, shown } from '../select'
import { Intro, needOf } from '../help'

/** The teams tab of the Organisation page; `adding` opens a new team from the page's button. */
export function TeamsTab({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const { t } = useT()
  const { hr } = useHr()
  const choices = useChoices()
  const [editing, setEditing] = useState<Rec<'teams'> | 'new' | null>(null)
  const open = adding ? 'new' : editing
  const names = new Map(choices.teams.map((x) => [x.id, x.name]))
  const people = new Map(choices.people.map((p) => [p.id, p.name]))
  const members = (id: string) => choices.people.filter((p) => p.team === id).length
  const rows = choices.teams.map((x) => ({
    id: x.id,
    name: x.name,
    kind: t(`teamKind_${x.kind ?? 'team'}`),
    parent: x.parent ? (names.get(x.parent) ?? '') : '',
    lead: x.lead ? (people.get(x.lead) ?? '') : '',
    costCenter: x.costCenter ?? '',
    members: members(x.id),
  }))
  return (
    <Stack gap="md">
      <Intro text={t('teamsHint')} area="teams" />
      {rows.length ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'kind', label: t('kind') },
            { key: 'parent', label: t('partOf') },
            { key: 'lead', label: t('lead') },
            { key: 'costCenter', label: t('costCenter') },
            { key: 'members', label: t('people'), type: 'number' },
          ]}
          rows={rows}
          onRowPress={hr ? (id) => setEditing(choices.teams.find((x) => x.id === id) ?? null) : undefined}
        />
      ) : (
        <EmptyState icon="layers" title={t('noTeams')} description={hr ? `${t('noTeamsHint')} ${t(needOf('teams'))}` : t('noTeamsAsk')} />
      )}
      <TeamDialog
        team={open}
        onClose={() => {
          setEditing(null)
          onAdded()
        }}
      />
    </Stack>
  )
}

function TeamDialog({ team, onClose }: { team: Rec<'teams'> | 'new' | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveTeam')
  const remove = useAction(app, 'deleteTeam')
  const choices = useChoices()
  const existing = team && team !== 'new' ? team : null
  const [form, setForm] = useState({ name: '', kind: 'team', parent: '', lead: '', coLead: '', deputyLead: '', code: '', description: '', costCenter: '' })
  useEffect(() => {
    setForm({
      name: existing?.name ?? '',
      kind: existing?.kind ?? 'team',
      parent: existing?.parent ?? '',
      lead: existing?.lead ?? '',
      coLead: existing?.coLead ?? '',
      deputyLead: existing?.deputyLead ?? '',
      code: existing?.code ?? '',
      description: existing?.description ?? '',
      costCenter: existing?.costCenter ?? '',
    })
    // Filled when another team is opened, not on every live update of the open one.
  }, [team === null ? null : (existing?.id ?? 'new')])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function submit() {
    const ok = await attempt(() =>
      save.run({ ...(existing ? { team: existing.id } : {}), name: form.name.trim(), kind: form.kind as 'department' | 'team', parent: form.parent || null, lead: form.lead || null, coLead: form.coLead || null, deputyLead: form.deputyLead || null, code: form.code.trim() || null, description: form.description.trim() || null, costCenter: form.costCenter.trim() || null }),
    )
    if (ok) onClose()
  }
  async function del() {
    if (existing && (await attempt(() => remove.run({ team: existing.id })))) onClose()
  }
  return (
    <Dialog
      open={team !== null}
      title={existing ? existing.name : t('newTeam')}
      onClose={onClose}
      actions={
        <>
          {existing ? (
            <Button variant="danger" onPress={() => void del()} loading={remove.loading}>
              {t('delete')}
            </Button>
          ) : null}
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.name.trim()} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={form.name} onChange={set('name')} required autoFocus />
          <Select label={t('kind')} value={form.kind} options={TEAM_KINDS.map((k) => ({ value: k, label: t(`teamKind_${k}`) }))} onChange={set('kind')} />
          <Select label={t('partOf')} value={shown(form.parent)} options={[{ value: shown(''), label: t('none') }, ...choices.teamOptions.filter((o) => o.value !== existing?.id)]} onChange={(v) => set('parent')(picked(v))} />
          <TextField label={t('teamCode')} value={form.code} placeholder="FIN" onChange={set('code')} />
          <Select label={t('lead')} value={form.lead} searchable placeholder={t('none')} options={[{ value: '', label: t('none') }, ...choices.peopleOptions]} onChange={set('lead')} />
          <Select label={t('coLead')} value={form.coLead} searchable placeholder={t('none')} options={[{ value: '', label: t('none') }, ...choices.peopleOptions]} onChange={set('coLead')} />
          <Select label={t('deputyLead')} value={form.deputyLead} searchable placeholder={t('none')} options={[{ value: '', label: t('none') }, ...choices.peopleOptions]} onChange={set('deputyLead')} />
          <TextField label={t('description')} value={form.description} multiline onChange={set('description')} />
          <CostCenterField value={form.costCenter} legalEntity={null} onChange={set('costCenter')} />
          {existing ? <Text tone="muted" size="sm">{t('deleteTeamHint')}</Text> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}
