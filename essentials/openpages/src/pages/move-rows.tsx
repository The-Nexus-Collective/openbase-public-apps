import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, notify, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { TreeResult } from '../../server/index'
import { fill, useStrings } from '../i18n'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>

export function MoveRowsDialog({ rows, database, run, onClose }: { rows: string[] | null; database: string; run: Run; onClose: () => void }) {
  const t = useStrings()
  const tree = useReadAction<TreeResult>(app, 'tree', rows ? {} : null, { collections: ['pages'] })
  const move = useAction<{ moved: string[] }>(app, 'moveRows')
  const [to, setTo] = useState('')
  const places = (tree.data?.nodes ?? []).filter((n) => n.id !== database).map((n) => ({ value: n.id, label: n.title || t.untitled, icon: n.kind === 'database' ? 'sheet' : 'document' }))
  const close = () => {
    setTo('')
    onClose()
  }
  const save = () => {
    if (!rows || !to) return
    void run(async () => {
      const done = await move.run({ rows, to })
      close()
      void notify(fill(t.rowsMoved, { n: done.moved.length }))
    })
  }
  return (
    <Dialog
      open={rows !== null}
      title={t.moveRowsTo}
      onClose={close}
      actions={
        <>
          <Button onPress={close}>{t.cancel}</Button>
          <Button variant="primary" loading={move.loading} disabled={!to} onPress={save}>
            {t.moveRows}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Select label={t.moveRowsPlace} searchable value={to || undefined} options={places} onChange={setTo} />
        <Text tone="muted">{t.moveRowsHint}</Text>
      </Stack>
    </Dialog>
  )
}
