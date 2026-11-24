import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, Disclosure, Form, List, ListItem, Property, Section, Select, Stack, Text, TextField, type PropertyType } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { FIELD_KINDS, SPACE_ICONS, type FieldKind, type FieldValue, type SpaceIcon, type TaskField, type TaskType } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt } from '../project'

export const KIND_KEYS: Record<FieldKind, Key> = { text: 'kindText', number: 'kindNumber', select: 'kindSelect', 'multi-select': 'kindMultiSelect', date: 'kindDate', person: 'kindPerson', checkbox: 'kindCheckbox', url: 'kindUrl' }
const KIND_ICONS: Record<FieldKind, string> = { text: 'text', number: 'hash', select: 'list', 'multi-select': 'list', date: 'calendar', person: 'user', checkbox: 'check', url: 'link' }
const PROPERTY_TYPES: Record<FieldKind, PropertyType> = { text: 'text', number: 'number', select: 'select', 'multi-select': 'multi-select', date: 'date', person: 'person', checkbox: 'checkbox', url: 'url' }

export function useTypes(space: string | undefined) {
  const types = useCollection(app, 'taskTypes', space ? { where: { space }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 } : { where: { space: '' }, limit: 1 }).items as unknown as TaskType[]
  const fields = useCollection(app, 'taskFields', space ? { where: { space }, orderBy: { field: 'position', direction: 'asc' }, limit: 500 } : { where: { space: '' }, limit: 1 }).items as unknown as TaskField[]
  return { types, fieldsOf: (type: string | null | undefined) => (type ? fields.filter((f) => f.taskType === type) : []) }
}

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

type FieldDraft = { id: string | null; taskType: string; name: string; kind: FieldKind; options: string }

export function TaskTypes({ space }: { space: string }) {
  const { t } = useT()
  const { types, fieldsOf } = useTypes(space)
  const addType = useAction(app, 'addTaskType')
  const updateType = useAction(app, 'updateTaskType')
  const removeType = useAction(app, 'removeTaskType')
  const addField = useAction(app, 'addTaskField')
  const updateField = useAction(app, 'updateTaskField')
  const removeField = useAction(app, 'removeTaskField')
  const [typeDraft, setTypeDraft] = useState<{ id: string | null; name: string; icon: SpaceIcon } | null>(null)
  const [fieldDraft, setFieldDraft] = useState<FieldDraft | null>(null)
  const saveType = () =>
    typeDraft?.name.trim() &&
    void attempt(typeDraft.id ? updateType.run({ id: typeDraft.id, name: typeDraft.name, icon: typeDraft.icon }) : addType.run({ space, name: typeDraft.name, icon: typeDraft.icon }), t).then((ok) => ok && setTypeDraft(null))
  const choice = fieldDraft?.kind === 'select' || fieldDraft?.kind === 'multi-select'
  const saveField = () => {
    if (!fieldDraft?.name.trim()) return
    const before = fieldDraft.id ? fieldsOf(fieldDraft.taskType).find((f) => f.id === fieldDraft.id)?.options ?? [] : []
    const options = lines(fieldDraft.options).map((label) => ({ ...(before.find((o) => o.label === label) ? { id: before.find((o) => o.label === label)!.id } : {}), label }))
    const run = fieldDraft.id
      ? updateField.run({ id: fieldDraft.id, name: fieldDraft.name, ...(choice ? { options } : {}) })
      : addField.run({ taskType: fieldDraft.taskType, name: fieldDraft.name, kind: fieldDraft.kind, ...(choice ? { options } : {}) })
    void attempt(run, t).then((ok) => ok && setFieldDraft(null))
  }
  return (
    <Section
      title={t('workItemTypes')}
      description={t('workItemTypesText')}
      actions={
        <Button size="sm" icon="add" onPress={() => setTypeDraft({ id: null, name: '', icon: 'document' })}>
          {t('newType')}
        </Button>
      }
    >
      {types.length ? (
        <Stack gap="sm">
          {types.map((type) => (
            <Disclosure
              key={type.id}
              title={type.name}
              count={fieldsOf(type.id).length}
              actions={
                <Stack direction="horizontal" gap="xs">
                  <Button size="sm" variant="ghost" icon="add" onPress={() => setFieldDraft({ id: null, taskType: type.id, name: '', kind: 'text', options: '' })}>
                    {t('addProperty')}
                  </Button>
                  <Button size="sm" variant="ghost" icon="edit" label={t('rename')} onPress={() => setTypeDraft({ id: type.id, name: type.name, icon: type.icon ?? 'document' })} />
                  <Button size="sm" variant="ghost" icon="trash" label={t('removeType')} onPress={() => void attempt(removeType.run({ id: type.id }), t)} />
                </Stack>
              }
            >
              {fieldsOf(type.id).length ? (
                <List>
                  {fieldsOf(type.id).map((field) => (
                    <ListItem
                      key={field.id}
                      icon={KIND_ICONS[field.kind]}
                      title={field.name}
                      subtitle={[t(KIND_KEYS[field.kind]), ...(field.options ?? []).map((o) => o.label)].join(' · ')}
                      menu={[
                        { id: 'edit', label: t('edit'), icon: 'edit' },
                        { id: 'remove', label: t('removeProperty'), icon: 'trash', tone: 'danger' },
                      ]}
                      onMenuSelect={(id) =>
                        id === 'edit'
                          ? setFieldDraft({ id: field.id, taskType: type.id, name: field.name, kind: field.kind, options: (field.options ?? []).map((o) => o.label).join('\n') })
                          : void attempt(removeField.run({ id: field.id }), t)
                      }
                    />
                  ))}
                </List>
              ) : (
                <Text tone="muted">{t('noProperties')}</Text>
              )}
            </Disclosure>
          ))}
        </Stack>
      ) : (
        <Text tone="muted">{t('noTypes')}</Text>
      )}
      <Dialog
        open={typeDraft !== null}
        title={typeDraft?.id ? t('rename') : t('newType')}
        onClose={() => setTypeDraft(null)}
        actions={
          <>
            <Button onPress={() => setTypeDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!typeDraft?.name.trim()} onPress={saveType}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={saveType}>
          <TextField label={t('name')} value={typeDraft?.name ?? ''} onChange={(name) => typeDraft && setTypeDraft({ ...typeDraft, name })} placeholder={t('typeExample')} autoFocus required />
          <Select label={t('spaceIcon')} value={typeDraft?.icon ?? 'document'} options={SPACE_ICONS.map((i) => ({ value: i, label: i, icon: i }))} onChange={(icon) => typeDraft && setTypeDraft({ ...typeDraft, icon: icon as SpaceIcon })} />
        </Form>
      </Dialog>
      <Dialog
        open={fieldDraft !== null}
        title={fieldDraft?.id ? t('edit') : t('addProperty')}
        onClose={() => setFieldDraft(null)}
        actions={
          <>
            <Button onPress={() => setFieldDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!fieldDraft?.name.trim() || (choice && !lines(fieldDraft?.options ?? '').length)} onPress={saveField}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={saveField}>
          <TextField label={t('name')} value={fieldDraft?.name ?? ''} onChange={(name) => fieldDraft && setFieldDraft({ ...fieldDraft, name })} placeholder={t('propertyExample')} autoFocus required />
          <Select label={t('propertyKind')} value={fieldDraft?.kind ?? 'text'} disabled={!!fieldDraft?.id} options={FIELD_KINDS.map((k) => ({ value: k, label: t(KIND_KEYS[k]), icon: KIND_ICONS[k] }))} onChange={(kind) => fieldDraft && setFieldDraft({ ...fieldDraft, kind: kind as FieldKind })} />
          {choice ? <TextField label={t('options')} description={t('optionsHelp')} value={fieldDraft?.options ?? ''} onChange={(options) => fieldDraft && setFieldDraft({ ...fieldDraft, options })} multiline /> : null}
        </Form>
      </Dialog>
    </Section>
  )
}

export function TypeProperties({ fields, values, readOnly, onChange }: { fields: TaskField[]; values: Record<string, FieldValue>; readOnly: boolean; onChange: (id: string, value: FieldValue | null) => void }) {
  return (
    <>
      {fields.map((field) => (
        <Property
          key={field.id}
          label={field.name}
          icon={KIND_ICONS[field.kind]}
          type={PROPERTY_TYPES[field.kind]}
          value={values[field.id] ?? (field.kind === 'multi-select' ? [] : '')}
          options={(field.options ?? []).map((o) => ({ value: o.id, label: o.label }))}
          readOnly={readOnly}
          onChange={(v) => onChange(field.id, (Array.isArray(v) ? v.length : v !== '') ? v : null)}
        />
      ))}
    </>
  )
}
