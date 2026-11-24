import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, List, ListItem, PeopleField, Properties, Property, Section, Select, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { FieldValue, Label, TaskTemplate } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, priorityOptions } from '../project'
import { TypeProperties, useTypes } from './types'

export function useTemplates(space: string | undefined) {
  return useCollection(app, 'taskTemplates', space ? { where: { space }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 } : { where: { space: '' }, limit: 1 }).items as unknown as TaskTemplate[]
}

type Draft = { id: string | null; name: string; title: string; description: string; type: string; priority: string; labels: string[]; assignees: string[]; values: Record<string, FieldValue> }

const EMPTY: Draft = { id: null, name: '', title: '', description: '', type: '', priority: '', labels: [], assignees: [], values: {} }

export function Templates({ space }: { space: string }) {
  const { t } = useT()
  const templates = useTemplates(space)
  const { types, fieldsOf } = useTypes(space)
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const save = useAction(app, 'saveTemplate')
  const remove = useAction(app, 'removeTemplate')
  const [draft, setDraft] = useState<Draft | null>(null)
  const submit = () =>
    draft?.name.trim() &&
    void attempt(
      save.run({
        space,
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name,
        title: draft.title,
        description: draft.description,
        ...(draft.type ? { type: draft.type, values: draft.values } : {}),
        priority: Number(draft.priority || 0),
        labels: draft.labels,
        assignees: draft.assignees,
      }),
      t,
    ).then((ok) => ok && setDraft(null))
  const open = (x: TaskTemplate) =>
    setDraft({ id: x.id, name: x.name, title: x.title ?? '', description: x.description ?? '', type: x.type ?? '', priority: x.priority ? String(x.priority) : '', labels: x.labels ?? [], assignees: x.assignees ?? [], values: x.values ?? {} })
  return (
    <Section
      title={t('templates')}
      description={t('templatesText')}
      actions={
        <Button size="sm" icon="add" onPress={() => setDraft(EMPTY)}>
          {t('newTemplate')}
        </Button>
      }
    >
      {templates.length ? (
        <List>
          {templates.map((x) => (
            <ListItem
              key={x.id}
              icon={types.find((ty) => ty.id === x.type)?.icon ?? 'document'}
              title={x.name}
              subtitle={x.title ?? undefined}
              menu={[
                { id: 'edit', label: t('edit'), icon: 'edit' },
                { id: 'remove', label: t('removeTemplate'), icon: 'trash', tone: 'danger' },
              ]}
              onMenuSelect={(id) => (id === 'edit' ? open(x) : void attempt(remove.run({ id: x.id }), t))}
              onPress={() => open(x)}
            />
          ))}
        </List>
      ) : (
        <Text tone="muted">{t('noTemplates')}</Text>
      )}
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('edit') : t('newTemplate')}
        size="lg"
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={save.loading} disabled={!draft?.name.trim()} onPress={submit}>
              {t('save')}
            </Button>
          </>
        }
      >
        {draft ? (
          <Form onSubmit={submit}>
            <TextField label={t('templateName')} value={draft.name} onChange={(name) => setDraft({ ...draft, name })} placeholder={t('templateExample')} autoFocus required />
            <TextField label={t('title')} value={draft.title} onChange={(title) => setDraft({ ...draft, title })} />
            <TextField label={t('description')} value={draft.description} onChange={(description) => setDraft({ ...draft, description })} multiline />
            {types.length ? <Select label={t('type')} value={draft.type} options={[{ value: '', label: t('noType') }, ...types.map((x) => ({ value: x.id, label: x.name, icon: x.icon ?? undefined }))]} onChange={(type) => setDraft({ ...draft, type, values: {} })} /> : null}
            <Select label={t('priority')} value={draft.priority} options={priorityOptions(t)} onChange={(priority) => setDraft({ ...draft, priority })} />
            <PeopleField label={t('assignees')} value={draft.assignees} onChange={(assignees) => setDraft({ ...draft, assignees })} />
            <Properties>
              <Property label={t('labels')} icon="tag" type="multi-select" value={draft.labels} options={labels.map((l) => ({ value: l.id, label: l.name, color: l.color ?? undefined }))} onChange={(v) => setDraft({ ...draft, labels: Array.isArray(v) ? v : [] })} />
              <TypeProperties
                fields={fieldsOf(draft.type)}
                values={draft.values}
                readOnly={false}
                onChange={(id, value) => {
                  const values = { ...draft.values }
                  if (value === null) delete values[id]
                  else values[id] = value
                  setDraft({ ...draft, values })
                }}
              />
            </Properties>
          </Form>
        ) : null}
      </Dialog>
    </Section>
  )
}
