import { useMemo, useState } from 'react'
import { useAction, useReadAction, useTeams } from '@openbase/app-sdk/react'
import { notify, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { EditorMessage, EditorProps } from '../canvas/editor'
import type { SavedSkill } from '../canvas/block-menu'
import type { SyncedOriginal } from '../canvas/synced-original'
import { SkillsDialog } from './skills-dialog'
import { wordsFor } from '../canvas/words'
import { editorWordsFor } from '../canvas/words-editor'
import { useButtonBlock } from './button-block'
import { useDatabaseBlocks } from './database-blocks'
import { usePageIn } from './page-in'

type ExtrasPage = { id: string; status: string }

export function useEditorExtras(route: string, page: ExtrasPage | null, menus: boolean) {
  const { locale } = useShellContext()
  const words = editorWordsFor(locale)
  const id = page?.status === 'active' ? page.id : ''
  const copies = useReadAction<{ copies: SyncedOriginal[] }>(app, 'syncedCopies', route ? { page: route } : null, { collections: ['pages'] })
  const unsync = useAction<{ unsynced: number; skipped: number }>(app, 'unsyncAll')
  const unsyncCopy = useAction<{ blocks: unknown[] }>(app, 'unsyncCopy')
  const editSynced = useAction<{ blocks: unknown[] }>(app, 'editSyncedBlock')
  const [unsynced, setUnsynced] = useState<EditorProps['unsynced']>(null)
  const toDatabase = useAction<{ id: string; title: string }>(app, 'tableToDatabase')
  const createPage = useAction<{ id: string; slug: string }>(app, 'createPage')
  const teams = useTeams(app, menus ? undefined : { ids: [] })
  const navigate = useNavigate()
  const skills = useReadAction<{ skills: SavedSkill[] }>(app, 'aiSkills', menus ? {} : null, { collections: ['aiSkills'] })
  const saveSkill = useAction(app, 'saveAiSkill')
  const deleteSkill = useAction(app, 'deleteAiSkill')
  const [managing, setManaging] = useState(false)
  const [filled, setFilled] = useState<EditorProps['filled']>(null)
  const buttons = useButtonBlock(id)
  const databaseBlocks = useDatabaseBlocks()
  const pageIn = usePageIn()
  const fail = (err: unknown) => void notify(err instanceof Error && err.message ? err.message : words.failed)
  const groups = useMemo(() => teams.teams.map((t) => ({ id: t.id, name: t.name })), [teams.teams])
  const props = useMemo<Partial<EditorProps>>(() => ({ originals: copies.data?.copies ?? [], filled, unsynced, groups, skills: skills.data?.skills ?? [], ...buttons.props, ...databaseBlocks.props, ...pageIn.props }), [copies.data, filled, unsynced, groups, skills.data, buttons.props, databaseBlocks.props, pageIn.props])
  const message = (m: EditorMessage): boolean => {
    if (buttons.message(m)) return true
    if (databaseBlocks.message(m)) return true
    if (pageIn.message(m)) return true
    if (m.type === 'unsyncAll') {
      void unsync.run({ page: id, block: m.block }).then((done) => {
        void notify([done.unsynced === 1 ? words.unsyncedOne : words.unsyncedMany.replace('{n}', String(done.unsynced)), done.skipped ? words.unsyncSkipped.replace('{n}', String(done.skipped)) : ''].filter(Boolean).join('. '))
        void copies.refresh()
      }, fail)
      return true
    }
    if (m.type === 'unsync') {
      const at = m.at
      void unsyncCopy.run({ page: id, source: m.page, block: m.block }).then((done) => setUnsynced({ at, blocks: done.blocks }), fail)
      return true
    }
    if (m.type === 'editSynced') {
      void editSynced.run({ page: id, source: m.page, block: m.block, blocks: m.blocks, base: m.base }).then(() => void notify(words.syncedEdited), fail)
      return true
    }
    if (m.type === 'syncedCopied') {
      void notify(words.syncedCopied)
      return true
    }
    if (m.type === 'manageSkills') {
      setManaging(true)
      return true
    }
    if (m.type === 'newPage') {
      void createPage.run({ parent: m.parent ?? id, title: wordsFor(locale).untitled, ready: true }).then((made) => navigate(`/pages/${made.id}`), fail)
      return true
    }
    if (m.type === 'newSubpage') {
      const block = m.block
      void createPage.run({ parent: id, title: m.title }).then(
        (made) => setFilled({ block, page: made.id, title: m.title }),
        (err: unknown) => {
          setFilled({ block, failed: true })
          fail(err)
        },
      )
      return true
    }
    if (m.type === 'tableToDatabase') {
      const block = m.block
      void toDatabase.run({ parent: id, title: words.database, columns: m.columns, rows: m.rows }).then(
        (made) => setFilled({ block, page: made.id, title: made.title }),
        () => {
          setFilled({ block, failed: true })
          void notify(words.tableNotTurned)
        },
      )
      return true
    }
    return false
  }
  const dialog = (
    <>
      {buttons.dialog}
      {pageIn.dialog}
      <SkillsDialog
        open={managing}
        words={words}
        skills={skills.data?.skills ?? []}
        busy={saveSkill.loading}
        onClose={() => setManaging(false)}
        onSave={async (draft) => {
          try {
            await saveSkill.run({ ...(draft.id ? { id: draft.id } : {}), name: draft.name, prompt: draft.prompt })
            void skills.refresh()
            return true
          } catch (err) {
            fail(err)
            return false
          }
        }}
        onDelete={(skill) => void deleteSkill.run({ id: skill }).then(() => skills.refresh(), fail)}
      />
    </>
  )
  return { props, message, dialog }
}
