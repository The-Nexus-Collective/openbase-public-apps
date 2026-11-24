import { useState } from 'react'
import { useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, EmptyState, Form, Page, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { FavoritePlace } from '../../shared/project'
import { useT } from '../i18n'
import { attempt } from '../project'

export function FavoriteFolderPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const places = useCollection(app, 'favoritePlaces', me ? { where: { person: me }, limit: 500 } : { where: { person: '' }, limit: 1 })
  const folder = (places.items as unknown as FavoritePlace[]).find((p) => p.id === params.id && !p.path)
  const [name, setName] = useState<string | null>(null)
  if (!folder) return <Page title={t('favorites')}>{places.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  const value = name ?? folder.name ?? ''
  const save = () => void attempt(places.update(folder.id, { name: value.trim() }), t).then((ok) => ok && setName(null))
  return (
    <Page title={folder.name || t('newFolder')} icon="folder" breadcrumbs={[{ label: t('favorites') }]}>
      <Form onSubmit={save}>
        <TextField label={t('folderName')} value={value} onChange={setName} autoFocus required />
        <Button type="submit" variant="primary" disabled={!value.trim() || value === folder.name}>
          {t('save')}
        </Button>
      </Form>
      <Text tone="muted">{t('folderHelp')}</Text>
    </Page>
  )
}
