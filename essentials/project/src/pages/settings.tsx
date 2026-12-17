import { useState } from 'react'
import { useAction, useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, ColorField, Dialog, Disclosure, EmptyState, Filter, FilterBar, Form, Heading, Icon, List, ListItem, Page, PeopleField, Section, SegmentedControl, Select, Sortable, SortableItem, Stack, Switch, Text, TextField, notify, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEFAULT_WINDOW, CATEGORIES, ESTIMATE_PRESETS, MAX_ESTIMATES, SPACE_COLORS, SPACE_ICONS, type Category, type SpaceColor, type Estimate, type EstimateKind, type Member, type Space, type Stage, type TaskList } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, CATEGORY_KEYS, CATEGORY_STATES, LABEL_COLORS, stageOptions, timezones } from '../project'
import { windowOptions } from '../visibility'
import { Templates } from './templates'
import { TaskTypes } from './types'

const SWATCHES: Record<SpaceColor, string> = { gray: '#6b7280', red: '#ef4444', orange: '#f97316', amber: '#f59e0b', green: '#22c55e', teal: '#14b8a6', blue: '#3b82f6', indigo: '#6366f1', violet: '#8b5cf6', pink: '#ec4899' }
const MONTHS = [0, 1, 3, 6, 9, 12]

type Tab = 'general' | 'features' | 'structure' | 'automations'
type StageDraft = { id: string | null; name: string; category: Category; color: string; description: string }

function defaultStageOf(space: Space, stages: Stage[]): string | undefined {
  return (stages.find((s) => s.id === space.defaultStage) ?? stages.find((s) => s.category === 'todo') ?? stages[0])?.id
}

function Stages({ space, stages, admin }: { space: Space; stages: Stage[]; admin: boolean }) {
  const { t } = useT()
  const add = useAction(app, 'addStage')
  const edit = useAction(app, 'renameStage')
  const move = useAction(app, 'moveStage')
  const update = useAction(app, 'updateSpace')
  const empty = useAction<{ moved: number; left: number }>(app, 'emptyStage')
  const remove = useAction(app, 'removeStage')
  const [draft, setDraft] = useState<StageDraft | null>(null)
  const [removing, setRemoving] = useState<{ id: string; to: string; left: number | null } | null>(null)
  const tasksIn = useReadAction<TaskList>(app, 'listTasks', removing ? { space: space.id, stage: removing.id, group: 'all', limit: 1 } : null, { collections: ['tasks'] })
  const left = removing?.left ?? tasksIn.data?.total ?? 0
  const fallback = defaultStageOf(space, stages)
  const reorder = (group: Stage[], moved: string, order: string[], to: number) => {
    const next = order[to + 1] ?? stages[stages.indexOf(group[group.length - 1]!) + 1]?.id
    void attempt(move.run({ id: moved, ...(next && next !== moved ? { before: next } : {}) }), t)
  }
  const save = () => {
    if (!draft?.name.trim()) return
    const run = draft.id ? edit.run({ id: draft.id, name: draft.name, color: draft.color, description: draft.description }) : add.run({ space: space.id, name: draft.name, category: draft.category, color: draft.color, description: draft.description })
    void attempt(run, t).then((ok) => ok && setDraft(null))
  }
  const select = (s: Stage, id: string) => {
    if (id === 'edit') setDraft({ id: s.id, name: s.name, category: s.category, color: s.color ?? '', description: s.description ?? '' })
    else if (id === 'default') void attempt(update.run({ id: space.id, defaultStage: s.id }), t)
    else setRemoving({ id: s.id, to: '', left: null })
  }
  return (
    <Section title={t('stages')} description={t('stagesText')}>
      <Stack gap="sm">
        {CATEGORIES.map((category) => {
          const group = stages.filter((s) => s.category === category)
          return (
            <Disclosure
              key={category}
              title={t(CATEGORY_KEYS[category])}
              state={CATEGORY_STATES[category]}
              count={group.length}
              actions={admin ? <Button size="sm" variant="ghost" icon="add" label={t('addStage')} onPress={() => setDraft({ id: null, name: '', category, color: '', description: '' })} /> : null}
            >
              {!group.length ? (
                <Text tone="muted">{t('noStagesIn', { group: t(CATEGORY_KEYS[category]) })}</Text>
              ) : (
                <Sortable label={t(CATEGORY_KEYS[category])} disabled={!admin} onReorder={({ order, moved, to }) => reorder(group, moved, order, to)}>
                  {group.map((s) => (
                    <SortableItem key={s.id} id={s.id}>
                      <ListItem
                        title={s.name}
                        subtitle={s.description ?? undefined}
                        meta={s.id === fallback ? t('defaultMark') : undefined}
                        properties={s.color ? [{ type: 'tag', name: t('labelColor'), label: t(CATEGORY_KEYS[s.category]), color: s.color }] : []}
                        menu={
                          admin
                            ? [
                                { id: 'edit', label: t('edit'), icon: 'edit' },
                                ...(s.id !== fallback ? [{ id: 'default', label: t('makeDefault'), icon: 'star' }] : []),
                                { id: 'remove', label: t('removeStage'), icon: 'trash', tone: 'danger' as const, disabled: s.id === space.defaultStage || group.length < 2 },
                              ]
                            : undefined
                        }
                        onMenuSelect={(id) => select(s, id)}
                      />
                    </SortableItem>
                  ))}
                </Sortable>
              )}
            </Disclosure>
          )
        })}
      </Stack>
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('edit') : t('addStage')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!draft?.name.trim()} loading={add.loading || edit.loading} onPress={save}>
              {draft?.id ? t('save') : t('create')}
            </Button>
          </>
        }
      >
        <Form onSubmit={save}>
          <TextField label={t('name')} value={draft?.name ?? ''} onChange={(name) => draft && setDraft({ ...draft, name })} autoFocus required />
          {draft && !draft.id ? <Select label={t('category')} value={draft.category} options={CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) }))} onChange={(v) => setDraft({ ...draft, category: v as Category })} /> : null}
          <ColorField label={t('labelColor')} value={draft?.color || undefined} swatches={[...LABEL_COLORS]} onChange={(color) => draft && setDraft({ ...draft, color })} />
          <TextField label={t('description')} value={draft?.description ?? ''} onChange={(description) => draft && setDraft({ ...draft, description })} description={t('stageDescriptionHelp')} multiline />
        </Form>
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
const KIND_KEYS: Record<EstimateKind, Key> = { points: 'estimatePoints', categories: 'estimateCategories' }

function Estimates({ space }: { space: Space }) {
  const { t } = useT()
  const values = useCollection(app, 'estimates', { where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_ESTIMATES * 2 }).items as unknown as Estimate[]
  const set = useAction(app, 'setEstimates')
  const [kind, setKind] = useState<EstimateKind | '' | null>(null)
  const [edited, setEdited] = useState<string[] | null>(null)
  const [entry, setEntry] = useState('')
  const [renaming, setRenaming] = useState<{ at: number; name: string } | null>(null)
  const [turningOff, setTurningOff] = useState(false)
  const current = values.map((v) => v.name)
  const chosen = kind ?? space.estimates ?? ''
  const list = edited ?? (chosen && chosen === space.estimates ? current : [])
  const presets = chosen ? ESTIMATE_PRESETS[chosen] : {}
  const preset = Object.entries(presets).find(([, v]) => v.join(',') === list.join(','))?.[0] ?? 'custom'
  const changed = chosen !== (space.estimates ?? '') || (!!chosen && list.join(',') !== current.join(','))
  const run = (input: Record<string, unknown>) =>
    void attempt(set.run({ space: space.id, ...input }), t).then((ok) => {
      if (!ok) return
      setKind(null)
      setEdited(null)
      setTurningOff(false)
    })
  const save = () => (chosen ? run({ kind: chosen, values: list }) : setTurningOff(true))
  const addValue = () => {
    const value = entry.trim()
    if (!value || list.includes(value) || list.length >= MAX_ESTIMATES) return
    setEdited([...list, value])
    setEntry('')
  }
  return (
    <Section title={t('estimates')} description={t('estimatesText')}>
      {space.estimates && !changed ? (
        <List>
          <ListItem
            icon="hash"
            title={t(KIND_KEYS[space.estimates])}
            subtitle={current.join(', ')}
            menu={[{ id: 'off', label: t('estimatesTurnOff'), icon: 'trash', tone: 'danger' }]}
            quickActions={['off']}
            onMenuSelect={() => setTurningOff(true)}
          />
        </List>
      ) : null}
      <Form onSubmit={save}>
        <SegmentedControl
          label={t('estimates')}
          value={chosen}
          options={[{ value: '', label: t('estimatesOff') }, { value: 'points', label: t('estimatePoints') }, { value: 'categories', label: t('estimateCategories') }]}
          onChange={(v) => {
            const next = v as EstimateKind | ''
            setKind(next)
            setEdited(next && next === space.estimates ? current : next ? Object.values(ESTIMATE_PRESETS[next])[0]! : [])
          }}
        />
        {chosen ? (
          <>
            <Select
              label={t('startFrom')}
              value={preset}
              options={[...Object.keys(presets).map((p) => ({ value: p, label: t(PRESET_KEYS[p]!) })), { value: 'custom', label: t('presetCustom') }]}
              onChange={(p) => presets[p] && setEdited(presets[p])}
            />
            <Text tone="muted" size="sm">{t('estimateValuesText')}</Text>
            <Sortable label={t('estimateValues')} disabled={chosen === 'points'} onReorder={({ order }) => setEdited(order)}>
              {list.map((v, i) => (
                <SortableItem key={v} id={v}>
                  <ListItem
                    title={v}
                    menu={[
                      { id: 'edit', label: t('edit'), icon: 'edit' },
                      { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' },
                    ]}
                    onMenuSelect={(id) => (id === 'edit' ? setRenaming({ at: i, name: v }) : setEdited(list.filter((x) => x !== v)))}
                  />
                </SortableItem>
              ))}
            </Sortable>
            <Stack direction="horizontal" gap="sm" align="end" wrap>
              <TextField label={t('estimateValue')} value={entry} onChange={setEntry} />
              <Button icon="add" disabled={!entry.trim() || list.includes(entry.trim()) || list.length >= MAX_ESTIMATES} onPress={addValue}>
                {t('add')}
              </Button>
            </Stack>
          </>
        ) : null}
        <Button type="submit" variant="primary" disabled={!changed || (!!chosen && !list.length)} loading={set.loading}>
          {t('save')}
        </Button>
      </Form>
      <Dialog
        open={renaming !== null}
        title={t('edit')}
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button onPress={() => setRenaming(null)}>{t('cancel')}</Button>
            <Button
              variant="primary"
              disabled={!renaming?.name.trim() || list.some((x, i) => i !== renaming.at && x === renaming.name.trim())}
              onPress={() => {
                if (renaming) setEdited(list.map((x, i) => (i === renaming.at ? renaming.name.trim() : x)))
                setRenaming(null)
              }}
            >
              {t('save')}
            </Button>
          </>
        }
      >
        <TextField label={t('estimateValue')} value={renaming?.name ?? ''} onChange={(name) => renaming && setRenaming({ ...renaming, name })} autoFocus />
      </Dialog>
      <Dialog
        open={turningOff}
        title={t('estimatesTurnOff')}
        onClose={() => setTurningOff(false)}
        actions={
          <>
            <Button onPress={() => setTurningOff(false)}>{t('cancel')}</Button>
            <Button variant="danger" loading={set.loading} onPress={() => run({})}>
              {t('estimatesTurnOff')}
            </Button>
          </>
        }
      >
        <Text>{t('estimatesTurnOffText')}</Text>
      </Dialog>
    </Section>
  )
}

const ROLE_FILTERS = ['owner', 'admin', 'member'] as const

function Members({ space, admin }: { space: Space; admin: boolean }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const navigate = useNavigate()
  const owners = space.owners
  const members = useCollection(app, 'members', { where: { space: space.id }, limit: 500 }).items as unknown as Member[]
  const people = usePeople(app, { ids: members.map((m) => m.person) })
  const set = useAction(app, 'setMember')
  const remove = useAction(app, 'removeMember')
  const transfer = useAction(app, 'transferSpace')
  const invite = useAction(app, 'addMembers')
  const update = useAction(app, 'updateSpace')
  const [adding, setAdding] = useState<string[]>([])
  const [role, setRole] = useState<'admin' | 'member'>('member')
  const [search, setSearch] = useState('')
  const [only, setOnly] = useState('')
  const roleOf = (m: Member) => (owners.includes(m.person) ? 'owner' : m.role)
  const shown = members.filter((m) => (!only || roleOf(m) === only) && (!search.trim() || people.name(m.person).toLowerCase().includes(search.trim().toLowerCase())))
  const choices = [{ value: '', label: t('noOne') }, ...members.map((m) => ({ value: m.person, label: people.name(m.person) }))]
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
    if (id === 'admin' || id === 'member') void attempt(set.run({ space: space.id, person: m.person, role: id }), t)
    else if (id === 'owner') void attempt(transfer.run({ space: space.id, person: m.person }), t)
    else void attempt(remove.run({ space: space.id, person: m.person }), t).then((ok) => ok && id === 'leave' && navigate('/spaces'))
  }
  return (
    <Section title={t('people')} description={t('peopleText')}>
      <Stack direction="horizontal" gap="sm" wrap>
        <Select label={t('spaceLead')} value={space.lead ?? ''} options={choices} disabled={!admin || !!space.archived} searchable onChange={(lead) => void attempt(update.run({ id: space.id, lead }), t)} />
        <Select label={t('defaultAssignee')} value={space.defaultAssignee ?? ''} options={choices} disabled={!admin || !!space.archived} searchable onChange={(defaultAssignee) => void attempt(update.run({ id: space.id, defaultAssignee }), t)} />
      </Stack>
      <FilterBar search={search} searchPlaceholder={t('searchMembers')} onSearchChange={setSearch} onClear={() => setOnly('')}>
        <Filter id="role" label={t('role')} value={only} options={ROLE_FILTERS.map((r) => ({ value: r, label: t(r) }))} onChange={(v) => setOnly(typeof v === 'string' ? v : '')} />
      </FilterBar>
      {members.length && !shown.length ? (
        <EmptyState icon="search" title={t('noMatchingMembers')} />
      ) : (
        <List>
          {shown.map((m) => (
            <ListItem
              key={m.id}
              title=""
              person={m.person}
              properties={[
                admin && !owners.includes(m.person)
                  ? { type: 'text', id: 'role', name: t('role'), label: t(m.role), value: m.role, edit: { type: 'select', options: [{ value: 'admin', label: t('admin') }, { value: 'member', label: t('member') }] } }
                  : { type: 'text', name: t('role'), label: t(roleOf(m)) },
                ...(m.createdAt ? [{ type: 'date' as const, name: t('joined'), date: m.createdAt.slice(0, 10) }] : []),
              ]}
              onPropertyChange={({ value }) => typeof value === 'string' && value !== m.role && select(m, value)}
              menu={menuFor(m)}
              onMenuSelect={(id) => select(m, id)}
              onPress={() => navigate(`/people/${m.person}`)}
            />
          ))}
        </List>
      )}
      {admin ? (
        <Form onSubmit={() => void attempt(invite.run({ space: space.id, people: adding, role }), t).then((ok) => ok && setAdding([]))}>
          <Stack direction="horizontal" gap="sm" align="end" wrap>
            <PeopleField label={t('addPeople')} value={adding} onChange={setAdding} />
            <Select label={t('role')} value={role} options={[{ value: 'member', label: t('member') }, { value: 'admin', label: t('admin') }]} onChange={(v) => setRole(v as 'admin' | 'member')} />
            <Button type="submit" icon="add" disabled={!adding.length} loading={invite.loading}>
              {t('add')}
            </Button>
          </Stack>
        </Form>
      ) : null}
    </Section>
  )
}

function MonthSelect({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (n: number) => void }) {
  const { t } = useT()
  const [custom, setCustom] = useState<string | null>(null)
  const months = MONTHS.includes(value) ? MONTHS : [...MONTHS, value].sort((a, b) => a - b)
  const typed = Number(custom)
  const valid = Number.isInteger(typed) && typed >= 1 && typed <= 12
  return (
    <>
      <Select
        label={label}
        value={String(value)}
        disabled={disabled}
        options={[...months.map((n) => ({ value: String(n), label: n ? t('afterMonths', { n }) : t('never') })), { value: 'custom', label: t('customMonths') }]}
        onChange={(v) => (v === 'custom' ? setCustom(value ? String(value) : '') : onChange(Number(v)))}
      />
      <Dialog
        open={custom !== null}
        title={label}
        onClose={() => setCustom(null)}
        actions={
          <>
            <Button onPress={() => setCustom(null)}>{t('cancel')}</Button>
            <Button
              variant="primary"
              disabled={!valid}
              onPress={() => {
                onChange(typed)
                setCustom(null)
              }}
            >
              {t('save')}
            </Button>
          </>
        }
      >
        <TextField label={t('months')} type="number" value={custom ?? ''} onChange={setCustom} description={t('monthsHelp')} autoFocus />
      </Dialog>
    </>
  )
}

function Automations({ space, stages }: { space: Space; stages: Stage[] }) {
  const { t } = useT()
  const update = useAction(app, 'updateSpace')
  const cancelled = stages.filter((s) => s.category === 'cancelled')
  const closeTo = cancelled.find((s) => s.id === space.closeStage) ?? cancelled[0]
  const off = !!space.archived
  return (
    <Section title={t('automations')} description={t('automationsText')}>
      <MonthSelect label={t('autoArchive')} value={space.autoArchive ?? 0} disabled={off} onChange={(autoArchive) => void attempt(update.run({ id: space.id, autoArchive }), t)} />
      <MonthSelect label={t('autoClose')} value={space.autoClose ?? 0} disabled={off} onChange={(autoClose) => void attempt(update.run({ id: space.id, autoClose }), t)} />
      {space.autoClose ? (
        <Select label={t('autoCloseTo')} value={closeTo?.id} disabled={off || cancelled.length < 2} options={stageOptions(cancelled)} onChange={(closeStage) => void attempt(update.run({ id: space.id, closeStage }), t)} />
      ) : null}
    </Section>
  )
}

export function Features({ space }: { space: Space }) {
  const { t } = useT()
  const update = useAction(app, 'updateSpace')
  const toggle = (patch: Record<string, boolean>) =>
    void attempt(update.run({ id: space.id, ...patch }), t).then((ok) => ok && void notify({ message: t('featureSaved'), tone: 'success' }))
  const off = !!space.archived
  return (
    <Section title={t('features')} description={t('featuresText')}>
      <Switch label={t('planInCycles')} description={t('planInCyclesText')} checked={!!space.cycles} disabled={off} onChange={(cycles) => toggle({ cycles })} />
      <Switch label={t('useModules')} description={t('useModulesText')} checked={!!space.modules} disabled={off} onChange={(modules) => toggle({ modules })} />
      <Switch label={t('useViews')} description={t('useViewsText')} checked={space.views !== false} disabled={off} onChange={(views) => toggle({ views })} />
      <Switch label={t('useIntake')} description={t('useIntakeText')} checked={!!space.intake} disabled={off} onChange={(intake) => toggle({ intake })} />
    </Section>
  )
}

function General({ space, admin, role }: { space: Space; admin: boolean; role: Key }) {
  const { t, locale } = useT()
  const update = useAction(app, 'updateSpace')
  const archive = useAction(app, 'archiveSpace')
  const [name, setName] = useState<string | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const [description, setDescription] = useState<string | null>(null)
  const [archiving, setArchiving] = useState(false)
  const locked = !admin || !!space.archived
  const changed = (name !== null && name !== space.name) || (key !== null && key !== space.key) || (description !== null && description !== (space.description ?? ''))
  const submit = () =>
    void attempt(update.run({ id: space.id, name: name ?? space.name, description: description ?? space.description ?? '', ...(key !== null && key !== space.key ? { key } : {}) }), t).then((ok) => {
      if (!ok) return
      setName(null)
      setKey(null)
      setDescription(null)
    })
  const toggleArchive = () => void attempt(archive.run({ id: space.id, archived: !space.archived }), t).then((ok) => ok && setArchiving(false))
  return (
    <Section title={t('general')}>
      <Stack direction="horizontal" gap="md" align="center">
        <Icon name={space.icon ?? 'folder'} size="xl" tone="primary" />
        <Stack gap="xs">
          <Heading level={3}>{space.name}</Heading>
          <Stack direction="horizontal" gap="xs" align="center">
            <Icon name={space.open ? 'globe' : 'lock'} size="sm" tone="muted" />
            <Text tone="muted" size="sm">
              {[space.key, t(space.open ? 'publicMark' : 'privateMark'), t('yourRole', { role: t(role) })].join(' · ')}
            </Text>
          </Stack>
        </Stack>
      </Stack>
      <Form onSubmit={submit}>
        <TextField label={t('name')} value={name ?? space.name} onChange={setName} disabled={locked} />
        <TextField label={t('key')} value={key ?? space.key} onChange={(v) => setKey(v.toUpperCase())} description={t('keyChangeHelp')} disabled={locked} />
        <TextField label={t('description')} value={description ?? space.description ?? ''} onChange={setDescription} multiline disabled={locked} />
        <Stack direction="horizontal" gap="sm" wrap>
          <Select label={t('spaceIcon')} value={space.icon ?? 'folder'} disabled={locked} options={SPACE_ICONS.map((i) => ({ value: i, label: i, icon: i }))} onChange={(icon) => void attempt(update.run({ id: space.id, icon }), t)} />
          <ColorField label={t('spaceColor')} value={SWATCHES[space.color ?? 'blue']} swatches={Object.values(SWATCHES)} disabled={locked} onChange={(hex) => {
            const color = SPACE_COLORS.find((c) => SWATCHES[c] === hex.toLowerCase())
            if (color) void attempt(update.run({ id: space.id, color }), t)
          }} />
        </Stack>
        {admin ? (
          <Button type="submit" variant="primary" disabled={!changed || !(name ?? space.name).trim()} loading={update.loading}>
            {t('save')}
          </Button>
        ) : null}
      </Form>
      <Select label={t('closedVisibility')} value={space.closedWindow ?? DEFAULT_WINDOW} options={windowOptions(t)} disabled={locked} onChange={(closedWindow) => void attempt(update.run({ id: space.id, closedWindow }), t)} />
      <Select label={t('spaceTimezone')} value={space.timezone ?? ''} searchable disabled={locked} options={[{ value: '', label: t('none') }, ...timezones().map((z) => ({ value: z, label: z }))]} onChange={(timezone) => void attempt(update.run({ id: space.id, timezone }), t)} />
      <Switch label={t('privateSpace')} description={t('privateHelp')} checked={!space.open} disabled={locked} onChange={(secret) => void attempt(update.run({ id: space.id, private: secret }), t)} />
      {space.createdAt ? <Text tone="muted" size="sm">{t('createdOn', { date: new Date(space.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) })}</Text> : null}
      {admin ? (
        <Button variant={space.archived ? 'secondary' : 'danger'} icon="archive" loading={archive.loading} onPress={() => (space.archived ? toggleArchive() : setArchiving(true))}>
          {t(space.archived ? 'unarchiveSpace' : 'archiveSpace')}
        </Button>
      ) : null}
      <Dialog
        open={archiving}
        title={t('archiveSpace')}
        onClose={() => setArchiving(false)}
        actions={
          <>
            <Button onPress={() => setArchiving(false)}>{t('cancel')}</Button>
            <Button variant="danger" loading={archive.loading} onPress={toggleArchive}>
              {t('archive')}
            </Button>
          </>
        }
      >
        <Text>{t('archiveSpaceText')}</Text>
      </Dialog>
    </Section>
  )
}

export function SpaceSettingsPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const me = useMe(app).user?.id
  const [tab, setTab] = useState<Tab>('general')
  const list = useReadAction<TaskList>(app, 'listTasks', id ? { space: id, limit: 1 } : null, { collections: ['spaces'] })
  const stages = useCollection(app, 'stages', { where: { space: id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const mine = useCollection(app, 'members', { where: { space: id, person: me ?? '' }, limit: 1 }).items as unknown as Member[]
  const space = list.data?.space
  if (!space) {
    return <Page title={t('settings')}>{list.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  const owner = !!me && space.owners.includes(me)
  const admin = owner || mine[0]?.role === 'admin'
  const role: Key = owner ? 'owner' : (mine[0]?.role ?? 'member')
  const shown: Tab = admin ? tab : tab === 'structure' ? 'structure' : 'general'
  return (
    <Page
      title={t('settings')}
      width="full"
      bar
      icon="settings"
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }]}
      views={[
        { value: 'general', label: t('general'), icon: 'settings' },
        ...(admin ? [{ value: 'features', label: t('features'), icon: 'layers' }] : []),
        { value: 'structure', label: t('workStructure'), icon: 'list' },
        ...(admin ? [{ value: 'automations', label: t('automations'), icon: 'refresh' }] : []),
      ]}
      view={shown}
      onViewChange={(v) => setTab(v as Tab)}
    >
      {!admin ? <Banner tone="info">{t('onlyAdmins')}</Banner> : null}
      {shown === 'general' ? (
        <>
          <General space={space} admin={admin} role={role} />
          <Members space={space} admin={admin} />
        </>
      ) : null}
      {shown === 'features' ? <Features space={space} /> : null}
      {shown === 'structure' ? (
        <>
          <Stages space={space} stages={stages} admin={admin && !space.archived} />
          <Section title={t('labels')} description={t('noLabelsText')} actions={<Button size="sm" variant="ghost" icon="tag" onPress={() => navigate('/labels')}>{t('openLabels')}</Button>} />
          {admin && !space.archived ? <Estimates space={space} /> : null}
          {admin && !space.archived ? <TaskTypes space={space.id} /> : null}
          {admin && !space.archived ? <Templates space={space.id} /> : null}
        </>
      ) : null}
      {shown === 'automations' ? <Automations space={space} stages={stages} /> : null}
    </Page>
  )
}
