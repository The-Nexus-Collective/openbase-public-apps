import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, ColorField, Dialog, EmptyState, Form, List, ListItem, Page, PeopleField, Section, SegmentedControl, Select, Sortable, SortableItem, Stack, Switch, Text, TextField, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, ESTIMATE_PRESETS, MAX_ESTIMATES, SPACE_COLORS, SPACE_ICONS, type Category, type SpaceColor, type Estimate, type EstimateKind, type Member, type Space, type Stage, type TaskList } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, CATEGORY_KEYS, stageOptions } from '../project'
import { Templates } from './templates'
import { TaskTypes } from './types'

const SWATCHES: Record<SpaceColor, string> = { gray: '#6b7280', red: '#ef4444', orange: '#f97316', amber: '#f59e0b', green: '#22c55e', teal: '#14b8a6', blue: '#3b82f6', indigo: '#6366f1', violet: '#8b5cf6', pink: '#ec4899' }

function Stages({ space, stages }: { space: string; stages: Stage[] }) {
  const { t } = useT()
  const add = useAction(app, 'addStage')
  const rename = useAction(app, 'renameStage')
  const move = useAction(app, 'moveStage')
  const empty = useAction<{ moved: number; left: number }>(app, 'emptyStage')
  const remove = useAction(app, 'removeStage')
  const [name, setName] = useState('')
  const [category, setCategory] = useState<Category>('started')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<{ id: string; to: string; left: number | null } | null>(null)
  const tasksIn = useReadAction<TaskList>(app, 'listTasks', removing ? { space, stage: removing.id, group: 'all', limit: 1 } : null, { collections: ['tasks'] })
  const left = removing?.left ?? tasksIn.data?.total ?? 0
  return (
    <Section title={t('stages')} description={t('stagesText')}>
      <Sortable
        label={t('stages')}
        onReorder={({ order, moved, to }) => void attempt(move.run({ id: moved, ...(order[to + 1] ? { before: order[to + 1] } : {}) }), t)}
      >
        {stages.map((s) => (
          <SortableItem key={s.id} id={s.id}>
            <ListItem
              title={s.name}
              subtitle={t(CATEGORY_KEYS[s.category])}
              menu={[
                { id: 'rename', label: t('rename'), icon: 'edit' },
                { id: 'remove', label: t('removeStage'), icon: 'trash', tone: 'danger' },
              ]}
              onMenuSelect={(id) => (id === 'rename' ? setRenaming({ id: s.id, name: s.name }) : setRemoving({ id: s.id, to: '', left: null }))}
            />
          </SortableItem>
        ))}
      </Sortable>
      <Form onSubmit={() => void attempt(add.run({ space, name, category }), t).then((ok) => ok && setName(''))}>
        <Stack direction="horizontal" gap="sm" align="end" wrap>
          <TextField label={t('name')} value={name} onChange={setName} />
          <Select label={t('category')} value={category} options={CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) }))} onChange={(v) => setCategory(v as Category)} />
          <Button type="submit" icon="add" disabled={!name.trim()} loading={add.loading}>
            {t('addStage')}
          </Button>
        </Stack>
      </Form>
      <Dialog
        open={renaming !== null}
        title={t('rename')}
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button onPress={() => setRenaming(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!renaming?.name.trim()} onPress={() => renaming && void attempt(rename.run(renaming), t).then((ok) => ok && setRenaming(null))}>
              {t('save')}
            </Button>
          </>
        }
      >
        <TextField label={t('name')} value={renaming?.name ?? ''} onChange={(v) => renaming && setRenaming({ ...renaming, name: v })} autoFocus />
      </Dialog>
      <Dialog
        open={removing !== null}
        title={t('removeStage')}
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button onPress={() => setRemoving(null)}>{t('cancel')}</Button>
            <Button variant="danger" disabled={left > 0} loading={remove.loading} onPress={() => removing && void attempt(remove.run({ id: removing.id }), t).then((ok) => ok && setRemoving(null))}>
              {t('removeStage')}
            </Button>
          </>
        }
      >
        {left > 0 ? (
          <Stack gap="md">
            <Text>{t('tasksLeft', { n: left })}</Text>
            <Select label={t('moveTasksTo')} value={removing?.to} options={stageOptions(stages.filter((s) => s.id !== removing?.id))} onChange={(to) => removing && setRemoving({ ...removing, to })} />
            <Button disabled={!removing?.to} loading={empty.loading} onPress={() => removing && void empty.run({ from: removing.id, to: removing.to }).then((r) => r && setRemoving({ ...removing, left: r.left }))}>
              {t('moveTasks')}
            </Button>
          </Stack>
        ) : (
          <Text>{t('stageEmpty')}</Text>
        )}
      </Dialog>
    </Section>
  )
}

const PRESET_KEYS: Record<string, Key> = { linear: 'presetLinear', fibonacci: 'presetFibonacci', squares: 'presetSquares', tshirt: 'presetTshirt', difficulty: 'presetDifficulty' }

function Estimates({ space }: { space: Space }) {
  const { t } = useT()
  const values = useCollection(app, 'estimates', { where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_ESTIMATES * 2 }).items as unknown as Estimate[]
  const set = useAction(app, 'setEstimates')
  const [kind, setKind] = useState<EstimateKind | '' | null>(null)
  const [text, setText] = useState<string | null>(null)
  const current = values.map((v) => v.name).join(', ')
  const chosen = kind ?? space.estimates ?? ''
  const shown = text ?? (chosen && chosen === space.estimates ? current : '')
  const presets = chosen ? ESTIMATE_PRESETS[chosen] : {}
  const preset = Object.entries(presets).find(([, v]) => v.join(', ') === shown)?.[0] ?? 'custom'
  const list = shown.split(',').map((v) => v.trim()).filter(Boolean)
  const changed = chosen !== (space.estimates ?? '') || (!!chosen && shown !== current)
  const save = () =>
    void attempt(set.run({ space: space.id, ...(chosen ? { kind: chosen, values: list } : {}) }), t).then((ok) => {
      if (!ok) return
      setKind(null)
      setText(null)
    })
  return (
    <Section title={t('estimates')} description={t('estimatesText')}>
      <Form onSubmit={save}>
        <SegmentedControl
          label={t('estimates')}
          value={chosen}
          options={[{ value: '', label: t('estimatesOff') }, { value: 'points', label: t('estimatePoints') }, { value: 'categories', label: t('estimateCategories') }]}
          onChange={(v) => {
            const next = v as EstimateKind | ''
            setKind(next)
            setText(next && next === space.estimates ? current : next ? Object.values(ESTIMATE_PRESETS[next])[0]!.join(', ') : '')
          }}
        />
        {chosen ? (
          <>
            <Select
              label={t('startFrom')}
              value={preset}
              options={[...Object.keys(presets).map((p) => ({ value: p, label: t(PRESET_KEYS[p]!) })), { value: 'custom', label: t('presetCustom') }]}
              onChange={(p) => presets[p] && setText(presets[p].join(', '))}
            />
            <TextField label={t('estimateValues')} value={shown} onChange={setText} description={t('estimateValuesText')} />
          </>
        ) : null}
        <Button type="submit" variant="primary" disabled={!changed || (!!chosen && !list.length)} loading={set.loading}>
          {t('save')}
        </Button>
      </Form>
    </Section>
  )
}

function Members({ space, owners, admin }: { space: string; owners: string[]; admin: boolean }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const navigate = useNavigate()
  const members = useCollection(app, 'members', { where: { space }, limit: 500 }).items as unknown as Member[]
  const set = useAction(app, 'setMember')
  const remove = useAction(app, 'removeMember')
  const transfer = useAction(app, 'transferSpace')
  const invite = useAction(app, 'addMembers')
  const [adding, setAdding] = useState<string[]>([])
  const menuFor = (m: Member): MenuEntry[] | undefined => {
    const owner = owners.includes(m.person)
    const own: MenuEntry[] = m.person === me && !owner ? [{ id: 'leave', label: t('leave'), icon: 'arrow-right', tone: 'danger' }] : []
    if (!admin || owner) return own.length ? own : undefined
    return [
      m.role === 'admin' ? { id: 'member', label: t('makeMember'), icon: 'user' } : { id: 'admin', label: t('makeAdmin'), icon: 'lock' },
      ...(m.role === 'admin' ? [{ id: 'owner', label: t('makeOwner'), icon: 'star' }] : []),
      ...(m.person === me ? own : [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' as const }]),
    ]
  }
  const select = (m: Member, id: string) => {
    if (id === 'admin' || id === 'member') void attempt(set.run({ space, person: m.person, role: id }), t)
    else if (id === 'owner') void attempt(transfer.run({ space, person: m.person }), t)
    else void attempt(remove.run({ space, person: m.person }), t).then((ok) => ok && id === 'leave' && navigate('/spaces'))
  }
  return (
    <Section title={t('people')} description={t('peopleText')}>
      <List>
        {members.map((m) => (
          <ListItem key={m.id} title="" person={m.person} meta={owners.includes(m.person) ? t('owner') : t(m.role)} menu={menuFor(m)} onMenuSelect={(id) => select(m, id)} onPress={() => navigate(`/people/${m.person}`)} />
        ))}
      </List>
      {admin ? (
        <Form onSubmit={() => void attempt(invite.run({ space, people: adding }), t).then((ok) => ok && setAdding([]))}>
          <Stack direction="horizontal" gap="sm" align="end" wrap>
            <PeopleField label={t('addPeople')} value={adding} onChange={setAdding} />
            <Button type="submit" icon="add" disabled={!adding.length} loading={invite.loading}>
              {t('add')}
            </Button>
          </Stack>
        </Form>
      ) : null}
    </Section>
  )
}

export function SpaceSettingsPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const id = params.id ?? ''
  const me = useMe(app).user?.id
  const list = useReadAction<TaskList>(app, 'listTasks', id ? { space: id, limit: 1 } : null, { collections: ['spaces'] })
  const stages = useCollection(app, 'stages', { where: { space: id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const mine = useCollection(app, 'members', { where: { space: id, person: me ?? '' }, limit: 1 }).items as unknown as Member[]
  const update = useAction(app, 'updateSpace')
  const archive = useAction(app, 'archiveSpace')
  const [name, setName] = useState<string | null>(null)
  const [description, setDescription] = useState<string | null>(null)
  const space = list.data?.space
  if (!space) {
    return <Page title={t('settings')}>{list.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  const admin = !!me && (space.owners.includes(me) || mine[0]?.role === 'admin')
  const changed = (name !== null && name !== space.name) || (description !== null && description !== (space.description ?? ''))
  return (
    <Page title={t('settings')} subtitle={space.name} breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }]}>
      {!admin ? <Banner tone="info">{t('onlyAdmins')}</Banner> : null}
      {admin ? (
        <Section title={t('general')}>
          <Form onSubmit={() => void attempt(update.run({ id: space.id, name: name ?? space.name, description: description ?? space.description ?? '' }), t)}>
            <TextField label={t('name')} value={name ?? space.name} onChange={setName} disabled={!!space.archived} />
            <TextField label={t('description')} value={description ?? space.description ?? ''} onChange={setDescription} multiline disabled={!!space.archived} />
            <Stack direction="horizontal" gap="sm" wrap>
              <Select label={t('spaceIcon')} value={space.icon ?? 'folder'} disabled={!!space.archived} options={SPACE_ICONS.map((i) => ({ value: i, label: i, icon: i }))} onChange={(icon) => void attempt(update.run({ id: space.id, icon }), t)} />
              <ColorField label={t('spaceColor')} value={SWATCHES[space.color ?? 'blue']} swatches={Object.values(SWATCHES)} disabled={!!space.archived} onChange={(hex) => {
                const color = SPACE_COLORS.find((c) => SWATCHES[c] === hex.toLowerCase())
                if (color) void attempt(update.run({ id: space.id, color }), t)
              }} />
            </Stack>
            <Button type="submit" variant="primary" disabled={!changed || !(name ?? space.name).trim()} loading={update.loading}>
              {t('save')}
            </Button>
          </Form>
          <Switch label={t('privateSpace')} description={t('privateHelp')} checked={!space.open} disabled={!!space.archived} onChange={(secret) => void attempt(update.run({ id: space.id, private: secret }), t)} />
          <Switch label={t('planInCycles')} description={t('planInCyclesText')} checked={!!space.cycles} disabled={!!space.archived} onChange={(on) => void attempt(update.run({ id: space.id, cycles: on }), t)} />
          <Switch label={t('useModules')} description={t('useModulesText')} checked={!!space.modules} disabled={!!space.archived} onChange={(on) => void attempt(update.run({ id: space.id, modules: on }), t)} />
          <Switch label={t('useIntake')} description={t('useIntakeText')} checked={!!space.intake} disabled={!!space.archived} onChange={(on) => void attempt(update.run({ id: space.id, intake: on }), t)} />
          <Select label={t('autoArchive')} value={String(space.autoArchive ?? 0)} disabled={!!space.archived} options={[0, 1, 3, 6, 9, 12].map((n) => ({ value: String(n), label: n ? t('afterMonths', { n }) : t('never') }))} onChange={(v) => void attempt(update.run({ id: space.id, autoArchive: Number(v) }), t)} />
          <Select label={t('autoClose')} value={String(space.autoClose ?? 0)} disabled={!!space.archived} options={[0, 1, 3, 6, 9, 12].map((n) => ({ value: String(n), label: n ? t('afterMonths', { n }) : t('never') }))} onChange={(v) => void attempt(update.run({ id: space.id, autoClose: Number(v) }), t)} />
          <Button variant={space.archived ? 'secondary' : 'danger'} icon="archive" loading={archive.loading} onPress={() => void attempt(archive.run({ id: space.id, archived: !space.archived }), t)}>
            {t(space.archived ? 'unarchiveSpace' : 'archiveSpace')}
          </Button>
        </Section>
      ) : null}
      {admin && !space.archived ? <Stages space={space.id} stages={stages} /> : null}
      {admin && !space.archived ? <Estimates space={space} /> : null}
      {admin && !space.archived ? <TaskTypes space={space.id} /> : null}
      {admin && !space.archived ? <Templates space={space.id} /> : null}
      <Members space={space.id} owners={space.owners} admin={admin} />
    </Page>
  )
}
