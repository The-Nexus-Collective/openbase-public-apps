import { useMemo, useState, type ReactNode } from 'react'
import { useMe } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, FilterBar, List, ListItem, notify, Page, Progress, Stack, Text, type KnownIconName } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { DictationScope } from '../shared/dictation'
import { errorText, useT, type Key } from './strings'

const SEARCH_FROM = 10

export type Entry = { id: string; title: string; subtitle?: string }

type EntriesPageProps<E extends Entry> = {
  titleKey: Key
  icon: KnownIconName
  addKey: Key
  hints: Record<DictationScope, Key>
  empty: Record<DictationScope, { title: Key; hint: Key }>
  lists: Record<DictationScope, { entries: E[]; loading: boolean }>
  remove: (scope: DictationScope, id: string) => Promise<unknown>
  form: (props: { scope: DictationScope; entry: E | null; onClose: () => void }) => ReactNode
}

/** The page of words and of snippets: one list for the person, one for the team, the same way to change both. */
export function EntriesPage<E extends Entry>({ titleKey, icon, addKey, hints, empty, lists, remove, form }: EntriesPageProps<E>) {
  const { t, locale } = useT()
  const { access } = useMe(app)
  const [scope, setScope] = useState<DictationScope>('mine')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ entry: E | null } | null>(null)
  const [removing, setRemoving] = useState<E | null>(null)
  const { entries, loading } = lists[scope]
  const mayChange = scope === 'mine' || Boolean(access?.isAdmin || access?.roles.includes('editor'))

  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(locale)
    const compare = new Intl.Collator(locale).compare
    return entries
      .filter((e) => !needle || `${e.title}\n${e.subtitle ?? ''}`.toLocaleLowerCase(locale).includes(needle))
      .sort((a, b) => compare(a.title, b.title))
  }, [entries, query, locale])

  async function confirmRemove(entry: E) {
    try {
      await remove(scope, entry.id)
    } catch (err) {
      void notify({ message: errorText(err, t), tone: 'danger' })
    }
    setRemoving(null)
  }

  return (
    <Page
      title={t(titleKey)}
      icon={icon}
      views={[
        { value: 'mine', label: t('mine'), count: lists.mine.entries.length },
        { value: 'team', label: t('team'), count: lists.team.entries.length },
      ]}
      view={scope}
      onViewChange={(value) => {
        setScope(value === 'team' ? 'team' : 'mine')
        setQuery('')
      }}
      actions={
        mayChange ? (
          <Button variant="primary" icon="add" onPress={() => setEditing({ entry: null })}>
            {t(addKey)}
          </Button>
        ) : undefined
      }
    >
      <Stack gap="md">
        <Text tone="muted">{t(hints[scope])}</Text>
        {mayChange ? null : <Text tone="muted">{t('readOnlyHint')}</Text>}
        {entries.length >= SEARCH_FROM ? <FilterBar search={query} onSearchChange={setQuery} searchPlaceholder={t('search')} /> : null}
        {loading && !entries.length ? (
          <Progress label={t('loading')} />
        ) : shown.length ? (
          <List>
            {shown.map((entry) => (
              <ListItem
                key={entry.id}
                title={entry.title}
                subtitle={entry.subtitle}
                onPress={mayChange ? () => setEditing({ entry }) : undefined}
                menu={
                  mayChange
                    ? [
                        { id: 'edit', label: t('edit'), icon: 'edit' },
                        { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' },
                      ]
                    : undefined
                }
                onMenuSelect={(id) => (id === 'edit' ? setEditing({ entry }) : setRemoving(entry))}
              />
            ))}
          </List>
        ) : entries.length ? (
          <EmptyState icon="search" title={t('noHits')} />
        ) : (
          <EmptyState icon={icon} title={t(empty[scope].title)} description={t(empty[scope].hint)} />
        )}
      </Stack>
      {editing ? form({ scope, entry: editing.entry, onClose: () => setEditing(null) }) : null}
      <Dialog
        open={removing !== null}
        size="sm"
        title={t('removeWordTitle', { name: removing?.title ?? '' })}
        description={t(scope === 'team' ? 'removeTeamHint' : 'removeMineHint')}
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button onPress={() => setRemoving(null)}>{t('cancel')}</Button>
            <Button variant="danger" onPress={() => (removing ? void confirmRemove(removing) : undefined)}>
              {t('remove')}
            </Button>
          </>
        }
      />
    </Page>
  )
}

type EntryDialogProps = {
  title: string
  isNew: boolean
  complete: boolean
  save: () => Promise<unknown>
  onClose: () => void
  children: (error: string | undefined) => ReactNode
}

/** The form around one entry. A refusal stays in the dialog, so nothing typed is lost. */
export function EntryDialog({ title, isNew, complete, save, onClose, children }: EntryDialogProps) {
  const { t } = useT()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  async function submit() {
    if (!complete || saving) return
    setSaving(true)
    setError(undefined)
    try {
      await save()
      onClose()
    } catch (err) {
      setError(errorText(err, t))
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!complete || saving} onPress={() => void submit()}>
            {t(isNew ? 'add' : 'save')}
          </Button>
        </>
      }
    >
      {children(error)}
    </Dialog>
  )
}
