import { useMemo, useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Stack, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { MAX_SNIPPETS_PER_SCOPE, type DictationScope } from '../../shared/dictation'
import { EntriesPage, EntryDialog, type Entry } from '../entries'
import { useT } from '../strings'

type SnippetEntry = Entry & { text: string }

const toEntry = (row: { id: string; cue: string; text: string }): SnippetEntry => ({ id: row.id, title: row.cue, subtitle: row.text, text: row.text })

function SnippetForm({ scope, entry, onClose }: { scope: DictationScope; entry: SnippetEntry | null; onClose: () => void }) {
  const { t } = useT()
  const saveSnippet = useAction(app, 'saveSnippet')
  const [cue, setCue] = useState(entry?.title ?? '')
  const [text, setText] = useState(entry?.text ?? '')
  return (
    <EntryDialog
      title={t(entry ? 'editSnippet' : 'addSnippet')}
      isNew={!entry}
      complete={cue.trim() !== '' && text.trim() !== ''}
      save={() => saveSnippet.run({ ...(entry ? { id: entry.id } : {}), scope, cue, text })}
      onClose={onClose}
    >
      {(error) => (
        <Stack gap="md">
          <TextField label={t('cue')} placeholder={t('cueExample')} value={cue} onChange={setCue} error={error} required autoFocus />
          <TextField label={t('snippetText')} multiline value={text} onChange={setText} required />
        </Stack>
      )}
    </EntryDialog>
  )
}

export function SnippetsPage() {
  const mine = useCollection(app, 'mySnippets', { limit: MAX_SNIPPETS_PER_SCOPE })
  const team = useCollection(app, 'teamSnippets', { limit: MAX_SNIPPETS_PER_SCOPE })
  const removeSnippet = useAction(app, 'removeSnippet')
  const lists = useMemo(() => ({ mine: mine.items.map(toEntry), team: team.items.map(toEntry) }), [mine.items, team.items])
  return (
    <EntriesPage
      titleKey="snippets"
      icon="quote"
      addKey="addSnippet"
      hints={{ mine: 'snippetsHint', team: 'snippetsTeamHint' }}
      empty={{ mine: { title: 'noSnippets', hint: 'noSnippetsHint' }, team: { title: 'noTeamSnippets', hint: 'noTeamSnippetsHint' } }}
      lists={{ mine: { entries: lists.mine, loading: mine.loading }, team: { entries: lists.team, loading: team.loading } }}
      remove={(scope, id) => removeSnippet.run({ scope, id })}
      form={(props) => <SnippetForm {...props} />}
    />
  )
}
