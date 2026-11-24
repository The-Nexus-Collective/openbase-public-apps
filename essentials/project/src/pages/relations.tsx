import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Disclosure, Form, Link, List, ListItem, Menu, Stack, Switch, Text, TextField, type ListItemProperty } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CLOSED, RELATION_VIEWS, type KeyedTask, type RelationView, type Task, type TaskDetail } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, CATEGORY_KEYS, CATEGORY_STATES, priorityLevels } from '../project'

const RELATION_KEYS: Record<RelationView, Key> = { blocks: 'relBlocks', blockedBy: 'relBlockedBy', relates: 'relRelates', duplicates: 'relDuplicates', duplicatedBy: 'relDuplicatedBy' }
export const RELATION_CHOICES = ['relates', 'duplicates', 'blockedBy', 'blocks'] as const
export type RelationChoice = (typeof RELATION_CHOICES)[number]

export function useFolds() {
  const [closed, setClosed] = useState<string[]>([])
  return { open: (id: string) => !closed.includes(id), toggle: (id: string) => (open: boolean) => setClosed((c) => (open ? c.filter((x) => x !== id) : [...c, id])) }
}

export function taskChips(task: Task, t: ReturnType<typeof useT>['t']): ListItemProperty[] {
  const levels = priorityLevels(t)
  return [
    { type: 'state', name: t('stage'), state: { group: CATEGORY_STATES[task.state], label: t(CATEGORY_KEYS[task.state]) } },
    ...(task.priority > 0 ? [{ type: 'level' as const, name: t('priority'), level: levels[String(task.priority)]! }] : []),
    ...(task.assignees?.length ? [{ type: 'people' as const, name: t('assignees'), people: task.assignees }] : []),
  ]
}

export function TaskPicker({ open, title, space, topLevel, exclude, multiple, workspace, busy, onPick, onClose }: { open: boolean; title: string; space: string; topLevel?: boolean; exclude: string[]; multiple?: boolean; workspace?: boolean; busy?: boolean; onPick: (picked: KeyedTask[]) => void; onClose: () => void }) {
  const { t } = useT()
  const [query, setQuery] = useState('')
  const [wide, setWide] = useState(false)
  const [chosen, setChosen] = useState<KeyedTask[]>([])
  const text = query.trim()
  const filter = { group: 'all', limit: 50, ...(text ? { title: text.slice(0, 100) } : {}) }
  const found = useReadAction<{ tasks: KeyedTask[] }>(app, wide ? 'findTasks' : 'listTasks', open ? (wide ? filter : { ...filter, space, ...(topLevel ? { topLevel: true } : {}) }) : null, { collections: ['tasks'] })
  const rows = (found.data?.tasks ?? []).filter((r) => !exclude.includes(r.task.id))
  const close = () => {
    setQuery('')
    setChosen([])
    onClose()
  }
  const isChosen = (id: string) => chosen.some((c) => c.task.id === id)
  const toggle = (r: KeyedTask) => setChosen((c) => (c.some((x) => x.task.id === r.task.id) ? c.filter((x) => x.task.id !== r.task.id) : [...c, r]))
  const all = rows.length > 0 && rows.every((r) => isChosen(r.task.id))
  return (
    <Dialog
      open={open}
      title={title}
      onClose={close}
      actions={
        multiple ? (
          <>
            <Button variant="ghost" disabled={!rows.length} onPress={() => setChosen(all ? chosen.filter((c) => !rows.some((r) => r.task.id === c.task.id)) : [...chosen, ...rows.filter((r) => !isChosen(r.task.id))])}>
              {t(all ? 'deselectAll' : 'selectAll')}
            </Button>
            <Button onPress={close}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!chosen.length} loading={busy} onPress={() => onPick(chosen)}>
              {t('addSelected')}
            </Button>
          </>
        ) : (
          <Button onPress={close}>{t('cancel')}</Button>
        )
      }
    >
      <Stack gap="sm">
        <TextField placeholder={t('typeToSearch')} value={query} onChange={setQuery} autoFocus />
        {workspace ? <Switch label={t('workspaceLevel')} checked={wide} onChange={setWide} /> : null}
        {multiple ? (
          chosen.length ? (
            <Stack direction="horizontal" gap="xs" wrap>
              {chosen.map((c) => (
                <Button key={c.task.id} size="sm" variant="secondary" icon="x" onPress={() => toggle(c)}>
                  {c.key}
                </Button>
              ))}
            </Stack>
          ) : (
            <Text tone="muted" size="sm">
              {t('noneSelected')}
            </Text>
          )
        ) : null}
        <List>
          {rows.map((r) => (
            <ListItem key={r.task.id} caption={r.key} title={r.task.title} properties={taskChips(r.task, t)} selectable={multiple} checked={isChosen(r.task.id)} onCheckChange={() => toggle(r)} menu={[{ id: 'tab', label: t('openInNewTab'), icon: 'external', openInNewTab: `/tasks/${r.task.id}` }]} onMenuSelect={() => undefined} onPress={() => (multiple ? toggle(r) : onPick([r]))} />
          ))}
        </List>
        {!rows.length && !found.loading ? <Text tone="muted">{t('noTasksFound')}</Text> : null}
      </Stack>
    </Dialog>
  )
}

export function RelationsSection({ detail, locked, relating, onRelating, onOpen, onDelete }: { detail: TaskDetail; locked: boolean; relating: RelationChoice | null; onRelating: (kind: RelationChoice | null) => void; onOpen: (id: string) => void; onDelete: (id: string, key: string) => void }) {
  const { t } = useT()
  const relate = useAction(app, 'relate')
  const unrelate = useAction(app, 'unrelate')
  const folds = useFolds()
  const kinds = RELATION_VIEWS.filter((k) => detail.relations.some((r) => r.kind === k))
  const pick = (picked: KeyedTask[]) => {
    if (!relating) return
    void attempt(Promise.all(picked.map((p) => relate.run({ task: detail.task.id, other: p.task.id, kind: relating }))), t).then((ok) => ok && onRelating(null))
  }
  return (
    <>
      {detail.relations.length ? (
        <Disclosure title={t('relations')} count={detail.relations.length} open={folds.open('all')} onToggle={folds.toggle('all')} actions={locked ? null : <Menu size="sm" icon="add" tooltip={t('addRelation')} variant="ghost" items={RELATION_CHOICES.map((k) => ({ id: k, label: t(RELATION_KEYS[k]) }))} onSelect={(k) => onRelating(k as RelationChoice)} />}>
          <Stack gap="sm">
            {kinds.map((kind) => {
              const rows = detail.relations.filter((r) => r.kind === kind)
              return (
                <Disclosure key={kind} variant="group" title={t(RELATION_KEYS[kind])} count={rows.length} open={folds.open(kind)} onToggle={folds.toggle(kind)}>
                  <List>
                    {rows.map((r) => (
                      <ListItem
                        key={r.id}
                        caption={r.key}
                        title={r.task.title}
                        properties={taskChips(r.task, t)}
                        done={CLOSED.includes(r.task.state)}
                        marker={r.kind === 'blockedBy' && !CLOSED.includes(r.task.state) ? 'lock' : undefined}
                        markerLabel={r.kind === 'blockedBy' && !CLOSED.includes(r.task.state) ? t('relBlockedBy') : undefined}
                        menu={[
                          { id: 'open', label: t('open'), icon: 'arrow-right' },
                          { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/tasks/${r.task.id}`, title: `${r.key} ${r.task.title}` } },
                          ...(locked
                            ? []
                            : [
                                { type: 'separator' as const },
                                { id: 'remove', label: t('removeRelation'), icon: 'x' },
                                { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const },
                              ]),
                        ]}
                        onMenuSelect={(id) => {
                          if (id === 'open') onOpen(r.task.id)
                          else if (id === 'remove') void attempt(unrelate.run({ id: r.id }), t)
                          else if (id === 'delete') onDelete(r.task.id, r.key)
                        }}
                        onPress={() => onOpen(r.task.id)}
                      />
                    ))}
                  </List>
                </Disclosure>
              )
            })}
          </Stack>
        </Disclosure>
      ) : null}
      <TaskPicker
        open={relating !== null}
        title={relating ? `${t('addRelation')}: ${t(RELATION_KEYS[relating])}` : t('addRelation')}
        space={detail.space.id}
        exclude={[detail.task.id, ...detail.relations.map((r) => r.task.id)]}
        multiple
        workspace
        busy={relate.loading}
        onPick={pick}
        onClose={() => onRelating(null)}
      />
    </>
  )
}

export function LinksSection({ detail, locked, request = 0 }: { detail: TaskDetail; locked: boolean; request?: number }) {
  const { t, locale } = useT()
  const add = useAction(app, 'addLink')
  const edit = useAction(app, 'editLink')
  const remove = useAction(app, 'removeLink')
  const folds = useFolds()
  const [draft, setDraft] = useState<{ id: string | null; url: string; title: string } | null>(null)
  const wrong = !!draft?.url.trim() && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(draft.url.trim())
  const save = () => {
    if (!draft?.url.trim() || wrong) return
    const run = draft.id ? edit.run({ id: draft.id, url: draft.url, title: draft.title }) : add.run({ task: detail.task.id, url: draft.url, title: draft.title })
    void attempt(run, t).then((ok) => ok && setDraft(null))
  }
  const [asked, setAsked] = useState(request)
  if (asked !== request) {
    setAsked(request)
    if (request) setDraft({ id: null, url: '', title: '' })
  }
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso))
  return (
    <>
      {detail.links.length ? (
        <Disclosure title={t('links')} count={detail.links.length} open={folds.open('links')} onToggle={folds.toggle('links')} actions={locked ? null : <Button size="sm" variant="ghost" icon="add" label={t('addLink')} onPress={() => setDraft({ id: null, url: '', title: '' })} />}>
          <List>
            {detail.links.map((l) => (
              <ListItem
                key={l.id}
                title={l.title || l.url}
                subtitle={l.title ? l.url : undefined}
                icon="link"
                meta={when(l.createdAt)}
                actions={
                  <>
                    <Button size="sm" variant="ghost" icon="copy" label={t('copyLink')} copy={l.url} />
                    <Link href={l.url}>{t('open')}</Link>
                  </>
                }
                menu={
                  locked
                    ? undefined
                    : [
                        { id: 'edit', label: t('edit'), icon: 'edit' },
                        { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' },
                      ]
                }
                onMenuSelect={(id) => (id === 'edit' ? setDraft({ id: l.id, url: l.url, title: l.title ?? '' }) : void attempt(remove.run({ id: l.id }), t))}
              />
            ))}
          </List>
        </Disclosure>
      ) : null}
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('updateLink') : t('addLink')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!draft?.url.trim() || wrong} loading={add.loading || edit.loading} onPress={save}>
              {draft?.id ? t('updateLink') : t('addLink')}
            </Button>
          </>
        }
      >
        <Form onSubmit={save}>
          <TextField label={t('linkUrl')} placeholder="https://" value={draft?.url ?? ''} onChange={(url) => draft && setDraft({ ...draft, url })} error={wrong ? t('urlInvalid') : undefined} autoFocus required />
          <TextField label={t('linkTitle')} description={t('optional')} value={draft?.title ?? ''} onChange={(title) => draft && setDraft({ ...draft, title })} />
        </Form>
      </Dialog>
    </>
  )
}
