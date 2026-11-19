import { useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, List, ListItem, Page, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Label } from '../../shared/project'
import { useT } from '../i18n'
import { attempt } from '../project'

type Draft = { id: string | null; name: string }

export function LabelsPage() {
  const { t } = useT()
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const [draft, setDraft] = useState<Draft | null>(null)
  const items = labels.items as unknown as Label[]
  const save = () => {
    if (!draft) return
    const data = { name: draft.name.trim() }
    void attempt(draft.id ? labels.update(draft.id, data) : labels.insert(data), t).then((ok) => ok && setDraft(null))
  }
  return (
    <Page title={t('labels')} subtitle={t('deleteLabelText')} actions={<Button variant="primary" icon="add" onPress={() => setDraft({ id: null, name: '' })}>{t('newLabel')}</Button>}>
      {!labels.loading && !items.length ? <EmptyState icon="tag" title={t('noLabels')} description={t('noLabelsText')} /> : null}
      <List>
        {items.map((l) => (
          <ListItem
            key={l.id}
            title={l.name}
            icon="tag"
            menu={[
              { id: 'edit', label: t('rename'), icon: 'edit' },
              { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
            ]}
            onMenuSelect={(id) => (id === 'edit' ? setDraft({ id: l.id, name: l.name }) : void attempt(labels.remove(l.id), t))}
            onPress={() => setDraft({ id: l.id, name: l.name })}
          />
        ))}
      </List>
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('rename') : t('newLabel')}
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
        </Form>
      </Dialog>
    </Page>
  )
}
