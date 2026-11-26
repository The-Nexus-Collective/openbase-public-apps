import { useMemo, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { notify, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { DatabaseMoveMessage, DatabaseMoveProps } from '../canvas/database-moves'
import { editorWordsFor } from '../canvas/words-editor'

export function useDatabaseBlocks() {
  const { locale } = useShellContext()
  const words = editorWordsFor(locale)
  const duplicate = useAction<{ id: string }>(app, 'duplicateDatabase')
  const toTable = useAction<{ columns: string[]; rows: string[][] }>(app, 'databaseToTable')
  const [copy, setCopy] = useState<DatabaseMoveProps['databaseCopy']>(null)
  const [table, setTable] = useState<DatabaseMoveProps['databaseTable']>(null)
  const fail = (err: unknown) => void notify(err instanceof Error && err.message ? err.message : words.failed)
  const message = (m: { type: string }): boolean => {
    const own = m as DatabaseMoveMessage
    if (own.type === 'duplicateDatabase') {
      if (!own.page) return true
      void duplicate.run({ id: own.page, title: own.title || words.database }).then((made) => setCopy({ block: own.block, page: made.id, title: own.title, at: Date.now() }), fail)
      return true
    }
    if (own.type === 'databaseToTable') {
      if (!own.page) return true
      void toTable.run({ database: own.page, name: words.nameColumn }).then((done) => setTable({ block: own.block, columns: done.columns, rows: done.rows, at: Date.now() }), fail)
      return true
    }
    return false
  }
  const props = useMemo<DatabaseMoveProps>(() => ({ databaseCopy: copy, databaseTable: table }), [copy, table])
  return { props, message }
}
