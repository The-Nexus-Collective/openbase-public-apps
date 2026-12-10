import { useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, List, ListItem, Page, Progress, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { NoteSummary } from '../../shared/notes'
import { useT } from '../i18n'
import { noteTitle, StatusBadge } from '../notes'

/** The notes the person hosted or that were shared with them, newest first. */
export function HomePage() {
  const { t, when } = useT()
  const navigate = useNavigate()
  const res = useReadAction<NoteSummary[]>(app, 'myNotes', {}, { collections: ['notes'] })
  const items = res.data ?? []
  return (
    <Page title={t('yourNotes')} icon="note">
      {!res.data && res.loading ? (
        <Progress label={t('loading')} />
      ) : items.length ? (
        <List>
          {items.map((n) => (
            <ListItem key={n.id} title={noteTitle(n, when)} preview={n.summary || undefined} icon="note" actions={<StatusBadge status={n.status} />} onPress={() => navigate(`/n/${n.id}`)} />
          ))}
        </List>
      ) : (
        <EmptyState icon="note" title={t('noNotes')} description={t('noNotesHint')} />
      )}
    </Page>
  )
}
