import { useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, ColorField, Dialog, EmptyState, Form, List, ListItem, Page, Select, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Label } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, LABEL_COLORS } from '../project'

type Draft = { id: string | null; name: string; color: string; parent: string }

export function LabelsPage() {
  const { t } = useT()
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const [draft, setDraft] = useState<Draft | null>(null)
  const items = labels.items as unknown as Label[]
  const groups = items.filter((l) => !l.parent)
  const ordered = groups.flatMap((g) => [g, ...items.filter((l) => l.parent === g.id)])
  const open = (l: Label) => setDraft({ id: l.id, name: l.name, color: l.color ?? '', parent: l.parent ?? '' })
  const save = () => {
    if (!draft) return
    const data = { name: draft.name.trim(), color: draft.color || null, parent: draft.parent || null }
    void attempt(draft.id ? labels.update(draft.id, data) : labels.insert(data), t).then((ok) => ok && setDraft(null))
  }
  const parents = groups.filter((g) => g.id !== draft?.id && !items.some((l) => l.parent === draft?.id))
  return (
    <Page title={t('labels')} width="full" bar icon="tag" actions={<Button size="sm" variant="primary" icon="add" onPress={() => setDraft({ id: null, name: '', color: LABEL_COLORS[0]!, parent: '' })}>{t('newLabel')}</Button>}>
      {!labels.loading && !items.length ? <EmptyState icon="tag" title={t('noLabels')} description={t('noLabelsText')} /> : null}
      <List>
        {ordered.map((l) => (
          <ListItem
            key={l.id}
            title={l.parent ? `↳ ${l.name}` : l.name}
            subtitle={l.color ?? undefined}
            icon="tag"
            menu={[
              { id: 'edit', label: t('edit'), icon: 'edit' },
              { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
            ]}
            onMenuSelect={(id) => (id === 'edit' ? open(l) : void attempt(labels.remove(l.id), t))}
            onPress={() => open(l)}
          />
        ))}
      </List>
      {items.length ? <Text tone="muted" size="sm">{t('deleteLabelText')}</Text> : null}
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
    </Page>
  )
}
