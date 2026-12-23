import { useMemo, useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Stack, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { MAX_WORDS_PER_SCOPE, type DictationScope } from '../../shared/dictation'
import { EntriesPage, EntryDialog, type Entry } from '../entries'
import { useT, type T } from '../strings'

type WordEntry = Entry & { soundsLike: string }

const toEntry = (t: T) => (row: { id: string; word: string; soundsLike?: string | null }): WordEntry => ({
  id: row.id,
  title: row.word,
  soundsLike: row.soundsLike ?? '',
  subtitle: row.soundsLike ? t('misheard', { words: row.soundsLike }) : undefined,
})

function WordForm({ scope, entry, onClose }: { scope: DictationScope; entry: WordEntry | null; onClose: () => void }) {
  const { t } = useT()
  const saveWord = useAction(app, 'saveWord')
  const [word, setWord] = useState(entry?.title ?? '')
  const [soundsLike, setSoundsLike] = useState(entry?.soundsLike ?? '')
  return (
    <EntryDialog
      title={t(entry ? 'editWord' : 'addWord')}
      isNew={!entry}
      complete={word.trim() !== ''}
      save={() => saveWord.run({ ...(entry ? { id: entry.id } : {}), scope, word, soundsLike })}
      onClose={onClose}
    >
      {(error) => (
        <Stack gap="md">
          <TextField label={t('word')} placeholder={t('wordExample')} value={word} onChange={setWord} error={error} required autoFocus />
          <TextField label={t('soundsLike')} description={t('soundsLikeHint')} placeholder={t('soundsLikeExample')} value={soundsLike} onChange={setSoundsLike} />
        </Stack>
      )}
    </EntryDialog>
  )
}

export function WordsPage() {
  const { t, locale } = useT()
  const mine = useCollection(app, 'myWords', { limit: MAX_WORDS_PER_SCOPE })
  const team = useCollection(app, 'teamWords', { limit: MAX_WORDS_PER_SCOPE })
  const removeWord = useAction(app, 'removeWord')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` is new on every render and changes only with the locale
  const lists = useMemo(() => ({ mine: mine.items.map(toEntry(t)), team: team.items.map(toEntry(t)) }), [mine.items, team.items, locale])
  return (
    <EntriesPage
      titleKey="words"
      icon="type"
      addKey="addWord"
      hints={{ mine: 'wordsHint', team: 'wordsTeamHint' }}
      empty={{ mine: { title: 'noWords', hint: 'noWordsHint' }, team: { title: 'noTeamWords', hint: 'noTeamWordsHint' } }}
      lists={{ mine: { entries: lists.mine, loading: mine.loading }, team: { entries: lists.team, loading: team.loading } }}
      remove={(scope, id) => removeWord.run({ scope, id })}
      form={(props) => <WordForm {...props} />}
    />
  )
}
