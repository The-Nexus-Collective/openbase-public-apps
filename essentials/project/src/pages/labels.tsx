import { useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, ColorField, Dialog, Disclosure, EmptyState, FilterBar, Form, List, ListItem, Menu, Page, Select, Stack, Text, TextField, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Label } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, LABEL_COLORS } from '../project'

type Draft = { id: string | null; name: string; color: string; parent: string }

export function LabelsPage() {
  const { t } = useT()
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [deleting, setDeleting] = useState<Label | null>(null)
  const [search, setSearch] = useState('')
  const items = labels.items as unknown as Label[]
  const query = search.trim().toLowerCase()
  const matches = (l: Label) => !query || l.name.toLowerCase().includes(query)
  const childrenOf = (id: string) => items.filter((l) => l.parent === id)
  const roots = items.filter((l) => !l.parent && (matches(l) || childrenOf(l.id).some(matches)))
  const open = (l: Label) => setDraft({ id: l.id, name: l.name, color: l.color ?? '', parent: l.parent ?? '' })
  const save = () => {
    if (!draft) return
    const data = { name: draft.name.trim(), color: draft.color || null, parent: draft.parent || null }
    void attempt(draft.id ? labels.update(draft.id, data) : labels.insert(data), t).then((ok) => ok && setDraft(null))
  }
  const remove = () => deleting && void attempt(labels.remove(deleting.id), t).then((ok) => ok && setDeleting(null))
  const select = (l: Label, id: string) => {
    if (id === 'edit') open(l)
    else if (id === 'ungroup') void attempt(labels.update(l.id, { parent: null }), t)
    else setDeleting(l)
  }
  const menuOf = (l: Label): MenuEntry[] => [
    ...(l.parent ? [{ id: 'ungroup', label: t('removeFromGroup'), icon: 'x' }] : []),
    { id: 'edit', label: t('edit'), icon: 'edit' },
    { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const },
  ]
  const row = (l: Label) => <ListItem key={l.id} title={l.name} subtitle={l.color ?? undefined} icon="tag" menu={menuOf(l)} quickActions={['delete']} onMenuSelect={(id) => select(l, id)} onPress={() => open(l)} />
  const parents = items.filter((g) => !g.parent && g.id !== draft?.id && !items.some((l) => l.parent === draft?.id))
  return (
    <Page title={t('labels')} width="full" bar icon="tag" actions={<Button size="sm" variant="primary" icon="add" onPress={() => setDraft({ id: null, name: '', color: LABEL_COLORS[0]!, parent: '' })}>{t('newLabel')}</Button>}>
      <Text tone="muted">{t('labelsText')}</Text>
      {items.length ? <FilterBar search={search} searchPlaceholder={t('searchLabels')} onSearchChange={setSearch} /> : null}
      {!labels.loading && !items.length ? <EmptyState icon="tag" title={t('noLabels')} description={t('noLabelsText')} /> : null}
      {items.length && !roots.length ? <EmptyState icon="search" title={t('nothingFound')} /> : null}
      <Stack gap="sm">
        <List>{roots.filter((l) => !childrenOf(l.id).length).map(row)}</List>
        {roots
          .filter((g) => childrenOf(g.id).length)
          .map((g) => (
            <Disclosure key={g.id} variant="group" title={g.name} count={childrenOf(g.id).length} open={query ? true : undefined} actions={<Menu size="sm" variant="ghost" items={menuOf(g)} onSelect={(id) => select(g, id)} />}>
              <List>{childrenOf(g.id).filter((l) => matches(g) || matches(l)).map(row)}</List>
            </Disclosure>
          ))}
      </Stack>
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('edit') : t('newLabel')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!draft?.name.trim()} onPress={save}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={save}>
          <TextField label={t('name')} value={draft?.name ?? ''} onChange={(name) => draft && setDraft({ ...draft, name })} autoFocus required />
          <ColorField label={t('labelColor')} value={draft?.color || undefined} swatches={[...LABEL_COLORS]} onChange={(color) => draft && setDraft({ ...draft, color })} />
          <Select
            label={t('labelGroup')}
            value={draft?.parent ?? ''}
            options={[{ value: '', label: t('noLabelGroup') }, ...parents.map((g) => ({ value: g.id, label: g.name }))]}
            onChange={(parent) => draft && setDraft({ ...draft, parent })}
          />
        </Form>
      </Dialog>
      <Dialog
        open={deleting !== null}
        title={t('deleteLabel')}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button onPress={() => setDeleting(null)}>{t('cancel')}</Button>
            <Button variant="danger" onPress={remove}>
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{t('deleteLabelText')}</Text>
      </Dialog>
    </Page>
  )
}
